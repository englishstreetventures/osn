import { families } from "@cire/db";
import { and, eq } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { metricFamilyCodeShared } from "../metrics";

class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding") {}

class MarkSharedWriteError extends Data.TaggedError("MarkSharedWriteError")<{
  reason: string;
}> {}

interface MarkSharedResult {
  familyId: string;
  /** Epoch-ms timestamp the family was marked shared. */
  codeSharedAt: number;
}

export const markSharedService = {
  markShared(
    weddingId: string,
    familyId: string,
  ): Effect.Effect<MarkSharedResult, FamilyNotInWedding | MarkSharedWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const [row] = yield* dbQuery(() =>
        db
          .select({ id: families.id })
          .from(families)
          .where(and(eq(families.id, familyId), eq(families.weddingId, weddingId)))
          .all(),
      );
      if (!row) {
        return yield* Effect.fail(new FamilyNotInWedding());
      }

      const sharedAt = new Date();
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .update(families)
              .set({ codeSharedAt: sharedAt, updatedAt: sharedAt })
              .where(eq(families.id, familyId))
              .run(),
          ),
        catch: (cause) => new MarkSharedWriteError({ reason: String(cause) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("mark-shared write failed", { reason: err.reason }),
        ),
      );

      return { familyId, codeSharedAt: sharedAt.getTime() };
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
