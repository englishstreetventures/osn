import { families } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { metricFamilyCodeShared } from "../metrics";

class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding") {}

class CodeReplaced extends Data.TaggedError("CodeReplaced") {}

class MarkSharedWriteError extends Data.TaggedError("MarkSharedWriteError")<{
  reason: string;
}> {}

interface MarkSharedResult {
  familyId: string;
  /** Epoch-ms timestamp the family was marked shared. */
  codeSharedAt: number;
}

export const markSharedService = {
  /**
   * Record that `publicId`, the code the caller copied, went to `familyId`.
   * Fails `FamilyNotInWedding` when `weddingId` has no such guest family (the
   * host preview family is not one), and `CodeReplaced`, marking nothing, when
   * the family has another code by now.
   */
  markShared(
    weddingId: string,
    familyId: string,
    publicId: string,
  ): Effect.Effect<
    MarkSharedResult,
    FamilyNotInWedding | CodeReplaced | MarkSharedWriteError,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const sharedAt = Temporal.Now.instant();
      const marked = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .update(families)
              .set({ codeSharedAt: sharedAt, updatedAt: sharedAt })
              .where(
                and(
                  eq(families.id, familyId),
                  eq(families.weddingId, weddingId),
                  eq(families.kind, "guest"),
                  eq(families.publicId, publicId),
                ),
              )
              .returning({ id: families.id })
              .all(),
          ),
        catch: (cause) => new MarkSharedWriteError({ reason: String(cause) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("mark-shared write failed", { reason: err.reason }),
        ),
      );

      if (marked.length === 0) {
        const [row] = yield* dbQuery(() =>
          db
            .select({ id: families.id })
            .from(families)
            .where(
              and(
                eq(families.id, familyId),
                eq(families.weddingId, weddingId),
                eq(families.kind, "guest"),
              ),
            )
            .all(),
        );
        return yield* Effect.fail(row ? new CodeReplaced() : new FamilyNotInWedding());
      }
      return { familyId, codeSharedAt: sharedAt.epochMilliseconds };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricFamilyCodeShared("ok"))),
      Effect.tapError((e) =>
        e._tag === "MarkSharedWriteError"
          ? Effect.sync(() => metricFamilyCodeShared("error"))
          : Effect.void,
      ),
      Effect.withSpan("cire.familyCode.markShared"),
    );
  },
};
