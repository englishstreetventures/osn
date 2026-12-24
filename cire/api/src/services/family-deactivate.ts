import { families, sessions } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Data, Effect } from "effect";

import { commitBatch, DbService, dbQuery } from "../db";
import { metricFamilyDeactivated } from "../metrics";

class FamilyNotInWedding extends Data.TaggedError("FamilyNotInWedding") {}

class DeactivateWriteError extends Data.TaggedError("DeactivateWriteError")<{
  reason: string;
}> {}

interface DeactivateResult {
  familyId: string;
  /** Epoch-ms timestamp the family was deactivated, or `null` after a reactivate. */
  deactivatedAt: number | null;
}

export const familyDeactivateService = {
  /**
   * Toggle `familyId`'s deactivation. `deactivate === true` cuts the code off
   * (and revokes the family's sessions); `false` restores it. Idempotent: a
   * second deactivate just refreshes the timestamp, a second reactivate is a
   * no-op write. Fails `FamilyNotInWedding` if the family isn't a guest family
   * under `weddingId`.
   */
  setDeactivated(
    weddingId: string,
    familyId: string,
    deactivate: boolean,
  ): Effect.Effect<DeactivateResult, FamilyNotInWedding | DeactivateWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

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
      if (!row) {
        return yield* Effect.fail(new FamilyNotInWedding());
      }

      const now = Temporal.Now.instant();
      const deactivatedAt = deactivate ? now : null;

      const statements: BatchItem<"sqlite">[] = [
        db.update(families).set({ deactivatedAt, updatedAt: now }).where(eq(families.id, familyId)),
      ];
      if (deactivate) {
        statements.push(db.delete(sessions).where(eq(sessions.familyId, familyId)));
      }

      yield* Effect.tryPromise({
        try: () => commitBatch(db, statements),
        catch: (cause) => new DeactivateWriteError({ reason: String(cause) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("family deactivate write failed", { reason: err.reason }),
        ),
      );

      return {
        familyId,
        deactivatedAt: deactivatedAt === null ? null : deactivatedAt.epochMilliseconds,
      };
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => metricFamilyDeactivated(deactivate ? "deactivate" : "reactivate", "ok")),
      ),
      Effect.tapError((e) =>
        e._tag === "DeactivateWriteError"
          ? Effect.sync(() =>
              metricFamilyDeactivated(deactivate ? "deactivate" : "reactivate", "error"),
            )
          : Effect.void,
      ),
      Effect.withSpan("cire.family.deactivate"),
    );
  },
};
