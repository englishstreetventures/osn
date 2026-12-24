import { families, sessions, weddings as weddingsTable } from "@cire/db";
import { and, eq, exists, isNull, lte, ne, or } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitGroupedBatchResults, DbService, dbQuery } from "../db";
import { metricWeddingReminted } from "../metrics";
import { codeChangeTime, generateFamilyCode } from "./family-code";
import type { CodeStyle } from "./family-code";

class WeddingNotFound extends Data.TaggedError("WeddingNotFound") {}

class CodesReplaced extends Data.TaggedError("CodesReplaced") {}

class RemintWriteError extends Data.TaggedError("RemintWriteError")<{
  reason: string;
  changedAt: number;
}> {}

interface RemintResult {
  /** The style every guest family now sits on. */
  codeStyle: CodeStyle;
  /** How many guest families had their code rotated: not one that a later change took first. */
  reminted: number;
  changedAt: number;
}

export const remintCodesService = {
  /**
   * Flip `weddingId` onto `codeStyle` and rotate every guest family's code onto
   * it, clearing each family's marks of a sent and an opened code and revoking
   * its sessions. Each family's writes are atomic; a wedding of more than 24
   * takes several batches, so one that fails may have rotated some. Fails
   * `WeddingNotFound` when the wedding doesn't exist, and `CodesReplaced`,
   * having changed nothing, when every family's code was changed by something
   * later than this run's stamp.
   *
   * Of two at once the one with the later stamp wins, whichever order their
   * batches land in: a family is rotated only while its stamp is no later than
   * this run's ({@link codeChangeTime}), and the wedding's style moves, with
   * the first family and again after the last, only while this run's stamp is
   * on one of them. `changedAt` is that stamp, in unix milliseconds; a failed
   * write carries it too, since some rows may have landed.
   */
  remint(
    weddingId: string,
    codeStyle: CodeStyle,
  ): Effect.Effect<RemintResult, WeddingNotFound | CodesReplaced | RemintWriteError, DbService> {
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
          .select({
            id: families.id,
            familyName: families.familyName,
            codeChangedAt: families.codeChangedAt,
            createdAt: families.createdAt,
          })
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

      const now = codeChangeTime(guestFamilies);
      const changedAt = now.epochMilliseconds;
      const holdsOne = exists(
        db
          .select({ id: families.id })
          .from(families)
          .where(
            and(
              eq(families.weddingId, weddingId),
              ne(families.kind, "host"),
              eq(families.codeChangedAt, now),
            ),
          ),
      );
      const moveStyle = () =>
        db
          .update(weddingsTable)
          .set({ codeStyle, updatedAt: now })
          .where(
            and(eq(weddingsTable.id, weddingId), guestFamilies.length > 0 ? holdsOne : undefined),
          );
      const groups: BatchItem<"sqlite">[][] = [];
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
            .where(
              and(
                eq(families.id, fam.id),
                or(isNull(families.codeChangedAt), lte(families.codeChangedAt, now)),
              ),
            )
            .returning({ id: families.id }),
          db.delete(sessions).where(
            and(
              eq(sessions.familyId, fam.id),
              exists(
                db
                  .select({ id: families.id })
                  .from(families)
                  .where(and(eq(families.id, fam.id), eq(families.publicId, code))),
              ),
            ),
          ),
        ]);
      }
      const last = groups.at(-1);
      if (last === undefined) groups.push([moveStyle()]);
      else for (const group of new Set([groups[0]!, last])) group.push(moveStyle());

      const results = yield* Effect.tryPromise({
        try: () => commitGroupedBatchResults(db, groups),
        catch: (cause) => new RemintWriteError({ reason: String(cause), changedAt }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("wedding-code remint failed", { reason: err.reason }),
        ),
      );

      const reminted = results.filter(Array.isArray).flat().length;
      if (guestFamilies.length > 0 && reminted === 0) {
        return yield* Effect.fail(new CodesReplaced());
      }
      yield* Effect.logInfo("wedding-code remint complete", { weddingId, codeStyle, reminted });

      return { codeStyle, reminted, changedAt };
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
