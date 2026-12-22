import { families, sessions, weddings as weddingsTable } from "@cire/db";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitBatch, DbService, dbQuery } from "../db";
import { metricFamilyCodeRegenerated } from "../metrics";
import { generateFamilyCode } from "./family-code";
import type { CodeStyle } from "./family-code";

class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding") {}

class RegenerateWriteError extends Data.TaggedError("RegenerateWriteError")<{
  reason: string;
  changedAt: number;
}> {}

interface RegeneratedCode {
  familyId: string;
  publicId: string;
  changedAt: number;
}

export const regenerateCodeService = {
  /**
   * Rotate `familyId`'s claim code and revoke its sessions, atomically. Fails
   * `FamilyNotInWedding` if the family doesn't exist under `weddingId`.
   * `changedAt` is the time the write gave the row, in unix milliseconds; a
   * failed write carries it too, since it may have landed.
   */
  regenerate(
    weddingId: string,
    familyId: string,
  ): Effect.Effect<RegeneratedCode, FamilyNotInWedding | RegenerateWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [row] = yield* dbQuery(() =>
        db
          .select({ codeStyle: weddingsTable.codeStyle, familyName: families.familyName })
          .from(families)
          .innerJoin(weddingsTable, eq(families.weddingId, weddingsTable.id))
          .where(and(eq(families.id, familyId), eq(families.weddingId, weddingId)))
          .all(),
      );
      if (!row) {
        return yield* Effect.fail(new FamilyNotInWedding());
      }
      const style: CodeStyle = row.codeStyle;
      const newCode = generateFamilyCode(row.familyName, style);
      const now = new Date();
      const changedAt = now.getTime();

      const statements: BatchItem<"sqlite">[] = [
        db
          .update(families)
          .set({ publicId: newCode, codeChangedAt: now })
          .where(eq(families.id, familyId)),
        db.delete(sessions).where(eq(sessions.familyId, familyId)),
      ];

      yield* Effect.tryPromise({
        try: () => commitBatch(db, statements),
        catch: (cause) => new RegenerateWriteError({ reason: String(cause), changedAt }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("family-code regenerate failed", { reason: err.reason }),
        ),
      );

      return { familyId, publicId: newCode, changedAt };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricFamilyCodeRegenerated("ok"))),
      Effect.tapError((e) =>
        e._tag === "RegenerateWriteError"
          ? Effect.sync(() => metricFamilyCodeRegenerated("error"))
          : Effect.void,
      ),
      Effect.withSpan("cire.familyCode.regenerate"),
    );
  },
};
