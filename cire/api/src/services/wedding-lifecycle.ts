import { registryContributions, weddingHosts, weddings, weddingUpgradePurchases } from "@cire/db";
import { toEpochSeconds } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";
import { and, eq, isNotNull, isNull, not, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService } from "../db";
import { RESTORE_WINDOW_S, restoreUntil } from "../db/live-wedding";
import { metricWeddingDeleted, metricWeddingRestored } from "../metrics";
import type { WeddingDeletedResult, WeddingRestoredResult } from "../metrics";
import { CLAIM_TTL_MS } from "./changes";
import { STALE_PENDING_MS } from "./upgrades";

const PURCHASE_SESSION_LIFETIME_S = 24 * 60 * 60;

const STALE_PENDING_S = Math.ceil(STALE_PENDING_MS / 1000);

const GIFT_SESSION_LIFETIME_S = 24 * 60 * 60;

const GIFT_IN_FLIGHT_S = 7 * 24 * 60 * 60;

/** A wedding reference inside a fragment: a bound id, or the outer row's id. */
type WeddingRef = SQL | string;

/** An upgrade purchase whose payment can still land. `nowS` in seconds. */
export const purchaseInFlight = (wedding: WeddingRef, nowS: number): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingUpgradePurchases} WHERE ${weddingUpgradePurchases.weddingId} = ${wedding} AND ${weddingUpgradePurchases.status} = 'pending' AND ((${weddingUpgradePurchases.checkoutSessionId} IS NOT NULL AND ${weddingUpgradePurchases.createdAt} > ${nowS - PURCHASE_SESSION_LIFETIME_S}) OR (${weddingUpgradePurchases.checkoutSessionId} IS NULL AND ${weddingUpgradePurchases.createdAt} > ${nowS - STALE_PENDING_S})))`;

const giftInFlight = (wedding: WeddingRef, nowS: number): SQL =>
  sql`EXISTS (SELECT 1 FROM ${registryContributions} WHERE ${registryContributions.weddingId} = ${wedding} AND ${registryContributions.status} = 'pending' AND ${registryContributions.stripeCheckoutSessionId} IS NOT NULL AND (${registryContributions.createdAt} > ${nowS - GIFT_SESSION_LIFETIME_S} OR (${registryContributions.stripePaymentIntentId} IS NOT NULL AND ${registryContributions.createdAt} > ${nowS - GIFT_IN_FLIGHT_S})))`;

/**
 * A change apply or revert holding the wedding right now. Reads the row the
 * statement is about (`weddings` must be the statement's table). `nowMs` in
 * MILLISECONDS, the unit of `change_claimed_at`.
 */
export const changeClaimLive = (nowMs: number): SQL =>
  sql`(${weddings.changeClaim} IS NOT NULL AND ${weddings.changeClaimedAt} > ${nowMs - CLAIM_TTL_MS})`;

const ownerSeat = (weddingId: string, osnProfileId: string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${weddingId} AND ${weddingHosts.osnProfileId} = ${osnProfileId} AND ${weddingHosts.role} = 'owner')`;

/** Why a delete or a restore wrote nothing. */
export type LifecycleRefusal =
  | "not_found"
  | "forbidden"
  | "confirmation_mismatch"
  | "purchase_in_flight"
  | "gift_in_flight"
  | "change_in_progress"
  | "not_deleted"
  | "restore_window_passed";

class WeddingLifecycleRefused extends Data.TaggedError("WeddingLifecycleRefused")<{
  readonly reason: LifecycleRefusal;
}> {}

class WeddingLifecycleWriteError extends Data.TaggedError("WeddingLifecycleWriteError")<{
  readonly op: "delete" | "restore";
  readonly reason: string;
}> {}

interface SoftDeleted {
  weddingId: string;
  deletedAt: Temporal.Instant;
  restoreUntil: Temporal.Instant;
}

type DeleteRefusalRow = {
  slug: string;
  deletedAt: Temporal.Instant | null;
  owner: number;
  purchase: number;
  gift: number;
  claimed: number;
};

function deleteBlock(
  row: DeleteRefusalRow | undefined,
  confirmSlug: string,
): LifecycleRefusal | null {
  if (!row || row.deletedAt !== null) return "not_found";
  if (!row.owner) return "forbidden";
  if (row.slug !== confirmSlug) return "confirmation_mismatch";
  if (row.purchase) return "purchase_in_flight";
  if (row.gift) return "gift_in_flight";
  if (row.claimed) return "change_in_progress";
  return null;
}

function deleteRefusal(row: DeleteRefusalRow | undefined, confirmSlug: string): LifecycleRefusal {
  return deleteBlock(row, confirmSlug) ?? "change_in_progress";
}

type RestoreRefusalRow = { deletedAt: Temporal.Instant | null; owner: number };

function restoreBlock(
  row: RestoreRefusalRow | undefined,
  windowStartS: number,
): LifecycleRefusal | null {
  if (!row) return "not_found";
  if (!row.owner) return "forbidden";
  if (row.deletedAt === null) return "not_deleted";
  if (toEpochSeconds(row.deletedAt) <= windowStartS) return "restore_window_passed";
  return null;
}

const deletedResult = (reason: LifecycleRefusal): WeddingDeletedResult =>
  reason === "not_deleted" || reason === "restore_window_passed" ? "error" : reason;

const restoredResult = (reason: LifecycleRefusal): WeddingRestoredResult =>
  reason === "not_deleted" ||
  reason === "restore_window_passed" ||
  reason === "forbidden" ||
  reason === "not_found"
    ? reason
    : "error";

export const weddingLifecycleService = {
  /**
   * Soft-delete a wedding. One guarded UPDATE that sets only `deleted_at` and
   * `deleted_by_osn_profile_id`, refused unless every one of these holds at
   * the moment it writes: the wedding is live, `confirmSlug` is its slug, the
   * caller holds an owner seat, no upgrade payment can still land, no gift
   * checkout is recent enough to settle, and no change is mid-apply.
   */
  softDelete<E = never>(input: {
    weddingId: string;
    osnProfileId: string;
    confirmSlug: string;
    now?: Temporal.Instant;
    /**
     * Runs once the delete is accepted — every guard holds on a read just
     * before the write — and before anything is written; its failure fails
     * the delete with nothing written. The route records the deletion here; a
     * caller re-applying a recorded one passes none. The guarded write still
     * re-proves every guard.
     */
    beforeWrite?: (deletion: { readonly at: number }) => Effect.Effect<void, E>;
  }): Effect.Effect<
    SoftDeleted,
    WeddingLifecycleRefused | WeddingLifecycleWriteError | E,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = input.now ?? Temporal.Now.instant();
      const nowS = toEpochSeconds(now);
      const nowMs = now.epochMilliseconds;
      const { weddingId, osnProfileId, confirmSlug, beforeWrite } = input;
      const guards = () =>
        db
          .select({
            slug: weddings.slug,
            deletedAt: weddings.deletedAt,
            owner: sql<number>`${ownerSeat(weddingId, osnProfileId)}`.mapWith(Number),
            purchase: sql<number>`${purchaseInFlight(weddingId, nowS)}`.mapWith(Number),
            gift: sql<number>`${giftInFlight(weddingId, nowS)}`.mapWith(Number),
            claimed: sql<number>`${changeClaimLive(nowMs)}`.mapWith(Number),
          })
          .from(weddings)
          .where(eq(weddings.id, weddingId));
      const refuse = (reason: LifecycleRefusal) =>
        Effect.logWarning("wedding delete refused").pipe(
          Effect.annotateLogs({ weddingId, profileId: osnProfileId, reason }),
          Effect.andThen(Effect.fail(new WeddingLifecycleRefused({ reason }))),
        );

      if (beforeWrite) {
        const [ahead] = yield* Effect.tryPromise({
          try: () => guards(),
          catch: (e) => new WeddingLifecycleWriteError({ op: "delete", reason: String(e) }),
        });
        const blocked = deleteBlock(ahead, confirmSlug);
        if (blocked !== null) return yield* refuse(blocked);
        yield* beforeWrite({ at: nowMs });
      }

      const update = db
        .update(weddings)
        .set({ deletedAt: now, deletedByOsnProfileId: osnProfileId })
        .where(
          and(
            eq(weddings.id, weddingId),
            eq(weddings.slug, confirmSlug),
            isNull(weddings.deletedAt),
            ownerSeat(weddingId, osnProfileId),
            not(purchaseInFlight(weddingId, nowS)),
            not(giftInFlight(weddingId, nowS)),
            not(changeClaimLive(nowMs)),
          ),
        )
        .returning({ id: weddings.id, deletedAt: weddings.deletedAt });
      const writeFailed = (e: unknown) =>
        new WeddingLifecycleWriteError({ op: "delete", reason: String(e) });
      const results = yield* Effect.tryPromise({
        try: () => commitBatchResults(db, beforeWrite ? [update] : [update, guards()]),
        catch: writeFailed,
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("wedding delete failed", { weddingId, reason: err.reason }),
        ),
      );

      const [written] = results[0] as readonly { id: string; deletedAt: Temporal.Instant | null }[];
      if (!written?.deletedAt) {
        const [row] = beforeWrite
          ? yield* Effect.tryPromise({ try: () => guards(), catch: writeFailed })
          : (results[1] as readonly DeleteRefusalRow[]);
        return yield* refuse(deleteRefusal(row, confirmSlug));
      }

      yield* Effect.logInfo("wedding soft-deleted").pipe(
        Effect.annotateLogs({ weddingId, profileId: osnProfileId }),
      );
      return {
        weddingId,
        deletedAt: written.deletedAt,
        restoreUntil: restoreUntil(written.deletedAt),
      };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricWeddingDeleted("ok"))),
      Effect.tapError((err) =>
        Effect.sync(() =>
          metricWeddingDeleted(
            err instanceof WeddingLifecycleRefused ? deletedResult(err.reason) : "error",
          ),
        ),
      ),
      Effect.withSpan("cire.wedding.delete"),
    );
  },

  /**
   * Restore a soft-deleted wedding. Any owner may, not only the one who
   * deleted it, until the restore window closes. One guarded UPDATE that
   * clears both columns; nothing else was ever changed, so nothing else needs
   * putting back.
   */
  restore<E = never>(input: {
    weddingId: string;
    osnProfileId: string;
    now?: Temporal.Instant;
    /**
     * Runs once the restore is accepted — every guard holds on a read just
     * before the write — and before anything is written. The route records
     * the restore here; a caller re-applying a recorded one passes none.
     */
    beforeWrite?: (restore: { readonly at: number }) => Effect.Effect<void, E>;
  }): Effect.Effect<
    { weddingId: string },
    WeddingLifecycleRefused | WeddingLifecycleWriteError | E,
    DbService
  > {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const now = input.now ?? Temporal.Now.instant();
      const windowStartS = toEpochSeconds(now) - RESTORE_WINDOW_S;
      const { weddingId, osnProfileId, beforeWrite } = input;
      const guards = () =>
        db
          .select({
            deletedAt: weddings.deletedAt,
            owner: sql<number>`${ownerSeat(weddingId, osnProfileId)}`.mapWith(Number),
          })
          .from(weddings)
          .where(eq(weddings.id, weddingId));
      const refuse = (reason: LifecycleRefusal) =>
        Effect.logWarning("wedding restore refused").pipe(
          Effect.annotateLogs({ weddingId, profileId: osnProfileId, reason }),
          Effect.andThen(Effect.fail(new WeddingLifecycleRefused({ reason }))),
        );

      const writeFailed = (e: unknown) =>
        new WeddingLifecycleWriteError({ op: "restore", reason: String(e) });
      let seen: Temporal.Instant | null = null;
      if (beforeWrite) {
        const [ahead] = yield* Effect.tryPromise({ try: () => guards(), catch: writeFailed });
        const blocked = restoreBlock(ahead, windowStartS);
        if (blocked !== null) return yield* refuse(blocked);
        seen = ahead?.deletedAt ?? null;
        yield* beforeWrite({ at: now.epochMilliseconds });
      }

      const update = db
        .update(weddings)
        .set({ deletedAt: null, deletedByOsnProfileId: null })
        .where(
          and(
            eq(weddings.id, weddingId),
            isNotNull(weddings.deletedAt),
            sql`${weddings.deletedAt} > ${windowStartS}`,
            ownerSeat(weddingId, osnProfileId),
            seen === null ? undefined : eq(weddings.deletedAt, seen),
          ),
        )
        .returning({ id: weddings.id });
      const results = yield* Effect.tryPromise({
        try: () => commitBatchResults(db, beforeWrite ? [update] : [update, guards()]),
        catch: writeFailed,
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("wedding restore failed", { weddingId, reason: err.reason }),
        ),
      );

      const [written] = results[0] as readonly { id: string }[];
      if (!written) {
        const [row] = beforeWrite
          ? yield* Effect.tryPromise({ try: () => guards(), catch: writeFailed })
          : (results[1] as readonly RestoreRefusalRow[]);
        return yield* refuse(restoreBlock(row, windowStartS) ?? "change_in_progress");
      }

      yield* Effect.logInfo("wedding restored").pipe(
        Effect.annotateLogs({ weddingId, profileId: osnProfileId }),
      );
      return { weddingId };
    }).pipe(
      Effect.tap(() => Effect.sync(() => metricWeddingRestored("ok"))),
      Effect.tapError((err) =>
        Effect.sync(() =>
          metricWeddingRestored(
            err instanceof WeddingLifecycleRefused ? restoredResult(err.reason) : "error",
          ),
        ),
      ),
      Effect.withSpan("cire.wedding.restore"),
    );
  },
};
