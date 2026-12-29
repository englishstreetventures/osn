import { families, sessions } from "@cire/db";
import { Temporal } from "@shared/temporal";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
import { metricFamilyDeactivated } from "../metrics";
import { turnOffDeletedStatement, turnOffRemovedStatement } from "./removed-households";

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
   * (and revokes the family's sessions), with the codes kept for deleted
   * households of its name ({@link turnOffRemovedStatement}); `false` restores
   * the family's own alone. A second deactivate keeps the time of the first and
   * a second reactivate writes nothing; neither is counted, and both answer
   * what the row holds. Fails `FamilyNotInWedding` if the family isn't a guest
   * family under `weddingId` when the batch runs; a deactivate still turns off
   * the code kept for one that a change has deleted.
   */
  setDeactivated(
    weddingId: string,
    familyId: string,
    deactivate: boolean,
  ): Effect.Effect<DeactivateResult, FamilyNotInWedding | DeactivateWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;

      const now = Temporal.Now.instant();
      const household = and(
        eq(families.id, familyId),
        eq(families.weddingId, weddingId),
        eq(families.kind, "guest"),
      );
      const [read] = deactivate
        ? yield* dbQuery(() =>
            db
              .select({
                id: families.id,
                publicId: families.publicId,
                familyName: families.familyName,
              })
              .from(families)
              .where(household)
              .all(),
          )
        : [];
      const turnOffKept = read
        ? turnOffRemovedStatement(db, weddingId, read, now)
        : turnOffDeletedStatement(db, weddingId, familyId, now);
      const toggle = db
        .update(families)
        .set({ deactivatedAt: deactivate ? now : null, updatedAt: now })
        .where(
          and(
            household,
            deactivate ? isNull(families.deactivatedAt) : isNotNull(families.deactivatedAt),
          ),
        )
        .returning({ id: families.id });
      const revoke = db
        .delete(sessions)
        .where(
          inArray(
            sessions.familyId,
            db.select({ id: families.id }).from(families).where(household),
          ),
        );
      const stored = db
        .select({ deactivatedAt: families.deactivatedAt })
        .from(families)
        .where(household);

      const results = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(
            db,
            deactivate ? [toggle, stored, revoke, turnOffKept] : [toggle, stored],
          ),
        catch: (cause) => new DeactivateWriteError({ reason: String(cause) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("family deactivate write failed", { reason: err.reason }),
        ),
      );

      const toggled = results[0] as readonly { id: string }[];
      const [row] = results[1] as readonly { deactivatedAt: Temporal.Instant | null }[];
      if (!row) return yield* Effect.fail(new FamilyNotInWedding());
      if (toggled.length > 0) {
        metricFamilyDeactivated(deactivate ? "deactivate" : "reactivate", "ok");
      }

      return { familyId, deactivatedAt: row.deactivatedAt?.epochMilliseconds ?? null };
    }).pipe(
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
