import { families, sessions, weddings as weddingsTable } from "@cire/db";
import { and, eq, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitGroupedBatches, DbService, dbQuery } from "../db";
import { metricWeddingReminted } from "../metrics";
import { generateFamilyCode } from "./family-code";
import type { CodeStyle } from "./family-code";

class WeddingNotFound extends Data.TaggedError("WeddingNotFound") {}

class RemintWriteError extends Data.TaggedError("RemintWriteError")<{
  reason: string;
  changedAt: number;
}> {}

interface RemintResult {
  /** The style every guest family now sits on. */
  codeStyle: CodeStyle;
  /** How many guest families had their code rotated. */
  reminted: number;
  changedAt: number;
}

export const remintCodesService = {
  /**
   * Flip `weddingId` onto `codeStyle` and rotate every guest family's code onto
   * it, clearing each family's `code_shared_at` and revoking its sessions —
   * atomically. Fails `WeddingNotFound` when the wedding doesn't exist.
   * `changedAt` is the time the write gave each row, in unix milliseconds; a
   * failed write carries it too, since some rows may have landed.
   */
  remint(
    weddingId: string,
    codeStyle: CodeStyle,
  ): Effect.Effect<RemintResult, WeddingNotFound | RemintWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [wedding] = yield* dbQuery(() =>
        db
          .select({ id: weddingsTable.id })
          .from(weddingsTable)
          .where(eq(weddingsTable.id, weddingId))
          .all(),
      );
      if (!wedding) {
        return yield* Effect.fail(new WeddingNotFound());
      }

      const guestFamilies = yield* dbQuery(() =>
        db
          .select({ id: families.id, familyName: families.familyName })
          .from(families)
          .where(and(eq(families.weddingId, weddingId), ne(families.kind, "host")))
          .all(),
      );

      const used = new Set<string>();
      const existing = yield* dbQuery(() =>
        db
          .select({ publicId: families.publicId })
          .from(families)
          .where(eq(families.weddingId, weddingId))
          .all(),
      );
      for (const r of existing) used.add(r.publicId);

      const groups: BatchItem<"sqlite">[][] = [
        [
          db
            .update(weddingsTable)
            .set({ codeStyle, updatedAt: new Date() })
            .where(eq(weddingsTable.id, weddingId)),
        ],
      ];
      const now = new Date();
      const changedAt = now.getTime();
      for (const fam of guestFamilies) {
        let code = generateFamilyCode(fam.familyName, codeStyle);
        while (used.has(code)) code = generateFamilyCode(fam.familyName, codeStyle);
        used.add(code);
        groups.push([
          db
            .update(families)
            .set({
              publicId: code,
              codeChangedAt: now,
              codeSharedAt: null,
              firstOpenedAt: null,
              updatedAt: now,
            })
            .where(eq(families.id, fam.id)),
          db.delete(sessions).where(eq(sessions.familyId, fam.id)),
        ]);
      }

      yield* Effect.tryPromise({
        try: () => commitGroupedBatches(db, groups),
        catch: (cause) => new RemintWriteError({ reason: String(cause), changedAt }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("wedding-code remint failed", { reason: err.reason }),
        ),
      );

      yield* Effect.logInfo("wedding-code remint complete", {
        weddingId,
        codeStyle,
        reminted: guestFamilies.length,
      });

      return { codeStyle, reminted: guestFamilies.length, changedAt };
    }).pipe(
      Effect.tap((r) => Effect.sync(() => metricWeddingReminted("ok", r.codeStyle))),
      Effect.tapError((e) =>
        e._tag === "RemintWriteError"
          ? Effect.sync(() => metricWeddingReminted("error", codeStyle))
          : Effect.void,
      ),
      Effect.withSpan("cire.wedding.remint"),
    );
  },
};
