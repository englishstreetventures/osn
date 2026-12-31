import { families, removedHouseholds, sessions, weddings as weddingsTable } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, exists, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { metricFamilyCodeRegenerated } from "../metrics";
import { codeChangeTime, generateFamilyCode } from "./family-code";
import { endDeletedStatements, endReplacedStatements } from "./removed-households";

class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding")<{
  changedAt?: number;
}> {}

class CodeReplaced extends Data.TaggedError("CodeReplaced") {}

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
   * Rotate `familyId`'s claim code and revoke its sessions, atomically; the
   * new code is neither sent nor opened. The old one ends for a deleted
   * household a revert may make again, too ({@link endReplacedStatements}).
   * Fails `FamilyNotInWedding` if `weddingId` has no such guest household (the
   * host's preview household has a code of its own kind, which this leaves
   * alone), having ended the code kept for one that a change has deleted
   * ({@link endDeletedStatements}); it then carries the time, as a new code
   * does. Fails `CodeReplaced` when the household's code or the wedding's code
   * style changed after it was read: nothing was written then. `changedAt` is
   * the time the write gave the row ({@link codeChangeTime}), in unix
   * milliseconds; a failed write carries it too, since it may have landed.
   */
  regenerate(
    weddingId: string,
    familyId: string,
  ): Effect.Effect<
    RegeneratedCode,
    FamilyNotInWedding | CodeReplaced | RegenerateWriteError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const read = dbQuery(() =>
        db
          .select({
            codeStyle: weddingsTable.codeStyle,
            familyName: families.familyName,
            publicId: families.publicId,
            codeChangedAt: families.codeChangedAt,
            createdAt: families.createdAt,
          })
          .from(families)
          .innerJoin(weddingsTable, eq(families.weddingId, weddingsTable.id))
          .where(
            and(
              eq(families.id, familyId),
              eq(families.weddingId, weddingId),
              eq(families.kind, "guest"),
            ),
          )
          .all(),
      );
      const [row] = yield* read;
      const endDeleted = endDeletedStatements(db, weddingId, familyId, Temporal.Now.instant());
      const commit = (statements: BatchItem<"sqlite">[], changedAt: number) =>
        Effect.tryPromise({
          try: () => commitBatchResults(db, statements),
          catch: (cause) => new RegenerateWriteError({ reason: String(cause), changedAt }),
        }).pipe(
          Effect.tapError((err) =>
            Effect.logError("family-code regenerate failed", { reason: err.reason }),
          ),
        );
      const notThere = (results: readonly unknown[]) => {
        const ended = results.at(-1) as ReadonlyArray<{
          codeChangedAt: Temporal.Instant | null;
          createdAt: Temporal.Instant;
        }>;
        return new FamilyNotInWedding(
          ended.length === 0 ? {} : { changedAt: codeChangeTime(ended).epochMilliseconds },
        );
      };
      if (!row) {
        const kept = yield* dbQuery(() =>
          db
            .select({
              codeChangedAt: removedHouseholds.codeChangedAt,
              createdAt: removedHouseholds.createdAt,
            })
            .from(removedHouseholds)
            .where(
              and(
                eq(removedHouseholds.weddingId, weddingId),
                eq(removedHouseholds.householdId, familyId),
              ),
            )
            .all(),
        );
        if (kept.length === 0) return yield* Effect.fail(new FamilyNotInWedding({}));
        const results = yield* commit(endDeleted, codeChangeTime(kept).epochMilliseconds);
        return yield* Effect.fail(notThere(results));
      }
      const newCode = generateFamilyCode(row.familyName, row.codeStyle);
      const now = codeChangeTime([row]);
      const changedAt = now.epochMilliseconds;

      const done = exists(
        db
          .select({ id: families.id })
          .from(families)
          .where(and(eq(families.id, familyId), eq(families.publicId, newCode))),
      );
      const statements: BatchItem<"sqlite">[] = [
        db
          .update(families)
          .set({
            publicId: newCode,
            codeChangedAt: now,
            codeSharedAt: null,
            firstOpenedAt: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(families.id, familyId),
              eq(families.publicId, row.publicId),
              inArray(
                families.weddingId,
                db
                  .select({ id: weddingsTable.id })
                  .from(weddingsTable)
                  .where(
                    and(
                      eq(weddingsTable.id, weddingId),
                      eq(weddingsTable.codeStyle, row.codeStyle),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: families.id }),
        db.delete(sessions).where(and(eq(sessions.familyId, familyId), done)),
        ...endReplacedStatements(db, weddingId, [row], now, done),
        ...endDeleted,
      ];

      const results = yield* commit(statements, changedAt);
      const [replaced] = results;

      if ((replaced as ReadonlyArray<unknown>).length === 0) {
        const [left] = yield* read;
        return yield* Effect.fail(left ? new CodeReplaced() : notThere(results));
      }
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
