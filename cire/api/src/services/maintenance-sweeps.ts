import {
  events,
  imports,
  registryContributions,
  registryItems,
  registryRetiredAccounts,
  registrySettings,
  rsvps,
  vendorClaims,
  vendorInviteCounts,
  weddingHosts,
  weddingInviteCustomisations,
  weddingReplayHolds,
  weddings,
  weddingUpgradePurchases,
} from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  eq,
  isNotNull,
  isNull,
  lt,
  lte,
  min,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { Cause, Clock, Data, Effect } from "effect";

import { commitBatchResults, DbService, outerColumn } from "../db";
import { RESTORE_WINDOW_S } from "../db/live-wedding";
import { utcDay } from "../lib/calendar-day";
import {
  metricRegistryStripeHandBack,
  metricStalePreviewsSwept,
  metricVendorClaimsSwept,
  metricWeddingPurgeBacklog,
  metricWeddingPurged,
} from "../metrics";
import { INVITE_IMAGE_SLOTS } from "../schemas/invite";
import { queueGroupEnding } from "./ai-endings";
import { oneChunk, SWEEP_CHUNKS_PER_RUN, sweepInChunks } from "./chunked-sweep";
import { replayHoldStands } from "./deletion-replay-holds";
import { SLOT_COLUMNS } from "./invite";
import type { DeletableBucket } from "./r2-cleanup";
import { reapR2Objects } from "./r2-cleanup";
import { registryService } from "./registry";
import { dropSpentConsent, NO_HOST_RECORD } from "./rsvp-answers";
import type { StripeError } from "./stripe";
import { forgetAtOnce, queueWeddingForget, type SupportForgetting } from "./support-forgets";
import { changeClaimLive } from "./wedding-lifecycle";

class MaintenanceSweepError extends Data.TaggedError("MaintenanceSweepError")<{
  op:
    | "vendor_claims"
    | "stale_previews"
    | "vendor_invite_counts"
    | "declined_dietary"
    | "purge_deleted_weddings"
    | "hand_back_retired_accounts";
  reason: string;
}> {}

/**
 * Deleted weddings one daily run hard-deletes, oldest first. Each costs one
 * batch, which D1 counts as one query against the invocation's ceiling, and
 * at most one hand-back read; the run adds one batch of candidate reads. So
 * the purge spends at most 1 + 2 × this of the 50 queries the whole daily cron
 * shares on Workers Free. A run that leaves more due than this logs it and
 * records the backlog.
 *
 * @see wiki/shared/free-tier-limits.md — the rows one purge writes, and the
 *   daily run's query headroom this keeps.
 */
export const MAX_PURGES_PER_RUN = 3;

/**
 * Standard accounts one purge hands back: the wedding's own and the ones it
 * retired, oldest retire first. Each is a Stripe call in the invocation the
 * whole daily cron shares, so a run makes at most `MAX_PURGES_PER_RUN` times
 * this.
 */
export const PURGE_HAND_BACKS = 2;

/**
 * The `weddings` row the statement is about has no owner seat left. Only an
 * owner can restore a deleted wedding, so one with none has nothing to wait
 * for: the erasure of its only owner's account leaves it this way
 * (`account-erasure.ts`).
 */
export const noOwnerLeft = (): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(weddings.id)} AND ${weddingHosts.role} = 'owner')`;

const pastRestoreWindow = (cutoffS: number): SQL =>
  sql`(${weddings.deletedAt} IS NOT NULL AND (${weddings.deletedAt} <= ${cutoffS} OR ${noOwnerLeft()}))`;

/**
 * How long a pending upgrade purchase or gift holds a past-window wedding back
 * from the purge, from its `created_at` (SECONDS). No new pending row can be
 * started on a deleted wedding later than one request that passed its gate
 * just before the delete, and Stripe closes that request's session within a
 * day, so this always ends.
 */
export const PURGE_PENDING_HOLD_S = 14 * 24 * 60 * 60;

/**
 * How long a standing replay hold may keep a past-window wedding from the
 * purge before the run's `wedding purge held after a restore` line rises from
 * warning to error, from the hold's `placed_at` (SECONDS): the 7 days the
 * retention schedule gives a soft-deleted wedding.
 */
export const REPLAY_HOLD_OVERDUE_S = 7 * 24 * 60 * 60;

/**
 * Why a past-window wedding is not purged yet: money that can still move, or a
 * change still writing. The other hold, {@link replayHeld}, sits beside it:
 * a replay of the deletion records after a restore holds a wedding until the
 * operator releases it. `wedding` is a bound id or the outer row's id
 * (`outerColumn`); `nowS` is SECONDS, `nowMs` MILLISECONDS. The statement must
 * read `weddings` as its own table, for the change-claim half.
 *
 * A `disputed` gift holds however old it is: a dispute reaches the platform's
 * balance, and its close must find the row. An upgrade refund cire still owes
 * does not hold: its record (`platform_refunds`) is outside the cascade, and
 * the settle of the billing Worker's next purchase change completes it from
 * there. An old-shape record still `refunding` has nothing to complete it; the
 * daily count reports it to a person.
 *
 * The one definition of the money and change hold: an account's erasure reads
 * it too, to report the deleted weddings it leaves held (`account-erasure.ts`).
 */
export const purgeHeld = (wedding: SQL | string, nowS: number, nowMs: number): SQL =>
  sql`(EXISTS (SELECT 1 FROM ${weddingUpgradePurchases} WHERE ${weddingUpgradePurchases.weddingId} = ${wedding} AND ${weddingUpgradePurchases.status} = 'pending' AND ${weddingUpgradePurchases.createdAt} > ${nowS - PURGE_PENDING_HOLD_S}) OR EXISTS (SELECT 1 FROM ${registryContributions} WHERE ${registryContributions.weddingId} = ${wedding} AND (${registryContributions.status} = 'disputed' OR (${registryContributions.status} = 'pending' AND ${registryContributions.createdAt} > ${nowS - PURGE_PENDING_HOLD_S}))) OR ${changeClaimLive(nowMs)})`;

/**
 * A past-window wedding a replay of the deletion records holds after a restore
 * of the database: a `wedding_replay_holds` row of it still stands
 * (`replayHoldStands` in `deletion-replay-holds.ts`: unreleased, placed for
 * the `deleted_at` the wedding still carries, an owner seat left). Only the
 * operator's release, a restore of the wedding or the loss of its last owner
 * seat ends it. `wedding` is a bound id or the outer row's id
 * (`outerColumn`); the statement must read `weddings` as its own table, for
 * the `deleted_at` match.
 */
export const replayHeld = (wedding: SQL | string): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingReplayHolds} WHERE ${weddingReplayHolds.weddingId} = ${wedding} AND ${replayHoldStands()})`;

interface PurgeRunResult {
  purged: number;
  /** Weddings {@link purgeHeld} kept, or that a hold reached before their delete. */
  held: number;
  errors: number;
  /** Due, unheld weddings this run's cap left for a later one. */
  backlog: number;
  /** Due weddings {@link replayHeld} alone kept; absent when none. */
  replayHeld?: number;
}

type KeyRow = Record<string, string | null>;

const keysOf = (rows: readonly KeyRow[]): string[] =>
  rows.flatMap((row) => Object.values(row).filter((k): k is string => !!k));

const slotKeyFields = Object.fromEntries(
  INVITE_IMAGE_SLOTS.map((slot) => [slot, weddingInviteCustomisations[SLOT_COLUMNS[slot].key]]),
);

/**
 * A preview never applied within this window is abandoned: the organiser's
 * portal flow previews and applies in one sitting, so 7 days is generous while
 * still bounding how long an orphaned sheet upload (guest PII) can linger.
 */
export const PREVIEW_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

function purgeOne(
  candidate: { id: string; deletedBy: string | null },
  nowS: number,
  nowMs: number,
  cutoffS: number,
  reapTo: { sheets?: DeletableBucket; assets?: DeletableBucket },
  stripe: PurgeStripe,
  { aiExpected, support }: PurgeOptions,
): Effect.Effect<"ok" | "held", MaintenanceSweepError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const weddingId = candidate.id;
    const weddingGoes = and(
      eq(weddings.id, weddingId),
      pastRestoreWindow(cutoffS),
      not(purgeHeld(weddingId, nowS, nowMs)),
      not(replayHeld(weddingId)),
    );
    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .select({
              events: imports.eventsR2Key,
              guests: imports.guestsR2Key,
              beforeEvents: imports.beforeEventsR2Key,
              beforeGuests: imports.beforeGuestsR2Key,
            })
            .from(imports)
            .where(eq(imports.weddingId, weddingId)),
          db
            .select(slotKeyFields)
            .from(weddingInviteCustomisations)
            .where(eq(weddingInviteCustomisations.weddingId, weddingId)),
          db
            .select({ key: events.eventImageKey })
            .from(events)
            .where(and(eq(events.weddingId, weddingId), isNotNull(events.eventImageKey))),
          db
            .select({ key: registryItems.imageKey })
            .from(registryItems)
            .where(and(eq(registryItems.weddingId, weddingId), isNotNull(registryItems.imageKey))),
          db
            .select({
              stripeAccountId: registrySettings.stripeAccountId,
              stripeAccountType: registrySettings.stripeAccountType,
            })
            .from(registrySettings)
            .where(eq(registrySettings.weddingId, weddingId)),
          db
            .select({ stripeAccountId: registryRetiredAccounts.stripeAccountId })
            .from(registryRetiredAccounts)
            .where(
              and(
                eq(registryRetiredAccounts.weddingId, weddingId),
                eq(registryRetiredAccounts.stripeAccountType, "standard"),
                isNull(registryRetiredAccounts.releasedAt),
              ),
            )
            .groupBy(registryRetiredAccounts.stripeAccountId)
            .orderBy(
              min(registryRetiredAccounts.retiredAt),
              registryRetiredAccounts.stripeAccountId,
            ),
          ...(aiExpected ? [queueGroupEnding(db, weddingGoes, nowMs)] : []),
          ...(support.expected ? [queueWeddingForget(db, weddingGoes)] : []),
          db.delete(weddings).where(weddingGoes).returning({ id: weddings.id }),
        ]),
      catch: (e) => new MaintenanceSweepError({ op: "purge_deleted_weddings", reason: String(e) }),
    });

    const [deleted] = results.at(-1) as readonly { id: string }[];
    if (!deleted) return "held" as const;

    const sheetKeys = keysOf(results[0] as readonly KeyRow[]);
    const assetKeys = [
      ...keysOf(results[1] as readonly KeyRow[]),
      ...keysOf(results[2] as readonly KeyRow[]),
      ...keysOf(results[3] as readonly KeyRow[]),
    ];
    yield* reapR2Objects(reapTo.sheets, "sheets", sheetKeys);
    yield* reapR2Objects(reapTo.assets, "assets", assetKeys);
    const [settings] = results[4] as readonly {
      stripeAccountId: string | null;
      stripeAccountType: "express" | "standard" | null;
    }[];
    const retired = (results[5] as readonly { stripeAccountId: string }[]).map(
      (row) => row.stripeAccountId,
    );
    const current =
      settings?.stripeAccountId && settings.stripeAccountType === "standard"
        ? [settings.stripeAccountId]
        : [];
    yield* handBackStandardAccounts(weddingId, [...new Set([...current, ...retired])], stripe);
    yield* Effect.logInfo("wedding purged", {
      weddingId,
      deletedByProfileId: candidate.deletedBy,
      sheetKeys: sheetKeys.length,
      assetKeys: assetKeys.length,
    });
    return "ok" as const;
  }).pipe(Effect.withSpan("cire.wedding.purge"));
}

/** What the purge does beyond the wedding's own rows and files. */
export interface PurgeOptions {
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each wedding that goes is queued for it. */
  readonly aiExpected: boolean;
  /** The Musubi support Worker: each wedding that goes is queued for it where it is expected, and asked for once at the end of the run. */
  readonly support: SupportForgetting;
}

/** How the purge hands a Standard account back; absent where OAuth is not configured. */
export interface PurgeStripe {
  readonly deauthorize?: (accountId: string) => Effect.Effect<void, StripeError>;
}

function handBackStandardAccounts(
  weddingId: string,
  candidates: readonly string[],
  stripe: PurgeStripe,
): Effect.Effect<void, never, DbService> {
  return Effect.gen(function* () {
    const deauthorize = stripe.deauthorize;
    if (candidates.length === 0 || !deauthorize) return;
    const db = yield* DbService;
    const held = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db.all<{ id: string }>(
            sql`SELECT ${registrySettings.stripeAccountId} AS id FROM ${registrySettings}
                WHERE ${registrySettings.stripeAccountId} IN ${jsonEachIn(candidates)}
                UNION
                SELECT ${registryRetiredAccounts.stripeAccountId} AS id FROM ${registryRetiredAccounts}
                WHERE ${registryRetiredAccounts.releasedAt} IS NULL
                  AND ${registryRetiredAccounts.stripeAccountId} IN ${jsonEachIn(candidates)}`,
          ),
        ),
      catch: () => null,
    }).pipe(Effect.catch(() => Effect.succeed(null)));
    const notHandedBack = (accountId: string) =>
      Effect.logError("stripe account not handed back after purge").pipe(
        Effect.annotateLogs({ weddingId, stripeAccountId: accountId }),
      );
    if (held === null) {
      yield* Effect.forEach(candidates, notHandedBack, { discard: true });
      return;
    }
    const heldIds = new Set(held.map((row) => row.id));
    const free = candidates.filter((id) => !heldIds.has(id));
    yield* Effect.forEach(
      free,
      (accountId, i) =>
        i < PURGE_HAND_BACKS
          ? deauthorize(accountId).pipe(
              Effect.catchTag("StripeError", () => notHandedBack(accountId)),
            )
          : notHandedBack(accountId),
      { discard: true },
    );
  });
}

/**
 * How long a retired Standard account stays connected after its last retire
 * before cire hands it back (the owner's decision), in SECONDS: late refunds
 * and most disputes on its gifts still reach the gift log meanwhile.
 */
export const RETIRED_HAND_BACK_AFTER_S = 120 * 24 * 60 * 60;

/**
 * Retired Standard accounts one run of the hand-back sweep reaches. Each costs
 * at most two Stripe calls and six D1 statements (its re-check, the release
 * batch, the read for a late connect and that connect's clear), the run one
 * read more, and a control read and call once a run: 20 queries and 7 calls
 * at the cap. Two queues share its cron trigger: the Musubi AI endings
 * (`services/ai-endings.ts`) add at most 15 statements, 15 calls to their Worker
 * and 5 R2 reads, and the support forgets (`services/support-forgets.ts`) 8, 12
 * and 2. All together that bounds the invocation at 43 of the 50 statements it
 * may send, and 28 of the 32 Workers it may start with its own; the costliest
 * run its test builds sends 42.
 */
export const HAND_BACKS_PER_RUN = 3;

/** What the hand-back sweep needs of Stripe. */
export interface HandBackStripe {
  /** `POST /oauth/deauthorize`: give the account back to its holder. */
  readonly deauthorize: (accountId: string) => Effect.Effect<void, StripeError>;
  /** `GET /v1/accounts/:id`: whether cire still reaches the account. */
  readonly retrieveAccount: (accountId: string) => Effect.Effect<unknown, StripeError>;
}

interface HandBackRunResult {
  handedBack: number;
  /** Accounts Stripe no longer let cire reach: released without a call. */
  released: number;
  failed: number;
  /** Accounts a connect or a dispute held between the run's read and their call. */
  held: number;
  /** More accounts were due than the run's cap. */
  more: boolean;
}

const unreachable = (error: StripeError): boolean =>
  error.status === 403 && error.code === "account_invalid";

export const maintenanceSweeps = {
  /**
   * Delete vendor-claim tokens past their expiry in chunks, at most `maxChunks`
   * a run ({@link sweepInChunks}). Returns rows deleted.
   */
  sweepExpiredVendorClaims(
    now: Temporal.Instant = Temporal.Now.instant(),
    maxChunks: number = SWEEP_CHUNKS_PER_RUN,
  ): Effect.Effect<number, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const expired = lte(vendorClaims.expiresAt, now);
      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(vendorClaims)
              .where(oneChunk(db, vendorClaims, expired))
              .run(),
          ),
        catch: (e) => new MaintenanceSweepError({ op: "vendor_claims", reason: String(e) }),
      }).pipe(
        Effect.map(rowsChanged),
        Effect.tap((gone) => Effect.sync(() => metricVendorClaimsSwept("ok", gone))),
        Effect.tapError((err) =>
          Effect.logError("vendor-claim sweep failed", { reason: err.reason }),
        ),
      );
      const deleted = yield* sweepInChunks("vendor_claims", maxChunks, deleteChunk);
      yield* Effect.logInfo("vendor-claim sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricVendorClaimsSwept("error"))),
      Effect.withSpan("cire.maintenance.sweepExpiredVendorClaims"),
    );
  },

  /**
   * Delete the counts of vendor invites of every UTC day before `now`'s, in one
   * statement: a day leaves at most four rows an invite. Returns rows deleted.
   */
  sweepVendorInviteCounts(
    now: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<number, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const deleted = yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(vendorInviteCounts)
              .where(lt(vendorInviteCounts.day, utcDay(now)))
              .run(),
          ),
        catch: (e) => new MaintenanceSweepError({ op: "vendor_invite_counts", reason: String(e) }),
      }).pipe(Effect.map(rowsChanged));
      yield* Effect.logInfo("vendor invite count sweep complete", { deleted });
      return deleted;
    }).pipe(Effect.withSpan("cire.maintenance.sweepVendorInviteCounts"));
  },

  /**
   * Empty the dietary needs of every declined reply that still holds some, then
   * drop each no's consent record with nothing left under it
   * ({@link dropSpentConsent}), then clear a host's attestation from every reply
   * with no first record for it to stand beside, whatever its status, in one
   * batch. Every save keeps all three; this keeps them for rows an older Worker
   * writes, while a release lands or after a rollback. Returns the replies whose
   * needs it emptied.
   */
  sweepDeclinedDietary(): Effect.Effect<number, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const declined = eq(rsvps.status, "declined");
      const [emptied] = yield* Effect.tryPromise({
        try: () =>
          commitBatchResults(db, [
            db
              .update(rsvps)
              .set({ dietary: "", dietaryPresets: "" })
              .where(and(declined, or(ne(rsvps.dietary, ""), ne(rsvps.dietaryPresets, "")))),
            dropSpentConsent(db, declined),
            db
              .update(rsvps)
              .set(NO_HOST_RECORD)
              .where(
                and(isNull(rsvps.dietaryConsentVersion), isNotNull(rsvps.hostAttestedVersion)),
              ),
          ]),
        catch: (e) => new MaintenanceSweepError({ op: "declined_dietary", reason: String(e) }),
      });
      const cleared = rowsChanged(emptied);
      yield* Effect.logInfo("declined dietary sweep complete", { cleared });
      return cleared;
    }).pipe(Effect.withSpan("cire.maintenance.sweepDeclinedDietary"));
  },

  /**
   * Delete `preview` change rows older than the staleness window in chunks, at
   * most `maxChunks` a run ({@link sweepInChunks}), and reap the uploaded-sheet
   * R2 objects they reference. Each chunk's delete returns the keys of the rows
   * it took, and they are reaped before the next chunk, so the sheets reaped
   * are those of the rows deleted: a change applied meanwhile keeps its own,
   * and a later chunk's failure strands none. Returns rows deleted.
   */
  sweepStalePreviews(
    now: Temporal.Instant = Temporal.Now.instant(),
    buckets: { sheets?: DeletableBucket } = {},
    maxChunks: number = SWEEP_CHUNKS_PER_RUN,
  ): Effect.Effect<number, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const cutoff = now.epochMilliseconds - PREVIEW_STALE_AFTER_MS;

      const stale = and(eq(imports.status, "preview"), lt(imports.uploadedAt, cutoff));

      const deleteChunk = Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(imports)
              .where(oneChunk(db, imports, stale))
              .returning({ eventsKey: imports.eventsR2Key, guestsKey: imports.guestsR2Key })
              .all(),
          ),
        catch: (e) => new MaintenanceSweepError({ op: "stale_previews", reason: String(e) }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("stale-preview sweep failed", { reason: err.reason }),
        ),
        Effect.tap((gone) => Effect.sync(() => metricStalePreviewsSwept("ok", gone.length))),
        Effect.tap((gone) =>
          gone.length === 0
            ? Effect.void
            : reapR2Objects(
                buckets.sheets,
                "sheets",
                gone.flatMap((row) => [row.eventsKey, row.guestsKey]),
              ),
        ),
        Effect.map((gone) => gone.length),
      );
      const deleted = yield* sweepInChunks("stale_previews", maxChunks, deleteChunk);
      yield* Effect.logInfo("stale-preview sweep complete", { deleted });
      return deleted;
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricStalePreviewsSwept("error"))),
      Effect.withSpan("cire.maintenance.sweepStalePreviews"),
    );
  },

  /**
   * Hard-delete soft-deleted weddings whose restore window has passed, or that
   * no owner is left to restore ({@link pastRestoreWindow}), at most
   * {@link MAX_PURGES_PER_RUN} a run, oldest first, skipping any {@link purgeHeld}
   * or {@link replayHeld} holds so a held wedding never blocks the rest of the
   * queue. While any due wedding is held after a restore, the run logs
   * `wedding purge held after a restore` with the count of due weddings a
   * replay hold keeps, those money also holds included: at warning level, and
   * at error once one of their standing holds was placed more than
   * {@link REPLAY_HOLD_OVERDUE_S} before `now`.
   *
   * Per wedding, ONE batch: the R2 keys its rows name, then the guarded
   * delete. A D1 batch is one transaction, so the keys read are exactly the
   * rows deleted, and the delete re-checks the window (a restore that landed
   * after the candidate read wins) and the holds (a webhook that landed after
   * it wins). FK cascades take every child row; `platform_sales` has no FK and
   * survives. The R2 reap runs only after the delete returned its row, and is
   * best-effort: a failure is logged and counted, never a reason to fail the
   * sweep — the rows are already gone.
   *
   * A failure on one wedding is logged and counted, and the run goes on. Its
   * last act is to ask the support Worker, in one call, to forget the weddings
   * it deleted; the queue asks again whatever comes of it.
   */
  purgeDeletedWeddings(
    now: Temporal.Instant = Temporal.Now.instant(),
    buckets: { sheets?: DeletableBucket; assets?: DeletableBucket } = {},
    stripe: PurgeStripe = {},
    options: PurgeOptions,
  ): Effect.Effect<PurgeRunResult, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const nowS = toEpochSeconds(now);
      const nowMs = now.epochMilliseconds;
      const cutoffS = nowS - RESTORE_WINDOW_S;
      const pastWindow = pastRestoreWindow(cutoffS);
      const heldHere = purgeHeld(outerColumn(weddings.id), nowS, nowMs);
      const replayHeldHere = replayHeld(outerColumn(weddings.id));
      const failRead = (e: unknown) =>
        new MaintenanceSweepError({ op: "purge_deleted_weddings", reason: String(e) });

      const [totalRows, candidates] = yield* Effect.tryPromise({
        try: async () => {
          const [totalsRead, candidatesRead] = await commitBatchResults(db, [
            db
              .select({
                due: count(),
                held: sql<number>`coalesce(sum(CASE WHEN ${heldHere} THEN 1 ELSE 0 END), 0)`.mapWith(
                  Number,
                ),
                replayHeld:
                  sql<number>`coalesce(sum(CASE WHEN ${replayHeldHere} AND NOT ${heldHere} THEN 1 ELSE 0 END), 0)`.mapWith(
                    Number,
                  ),
                replayHeldAll:
                  sql<number>`coalesce(sum(CASE WHEN ${replayHeldHere} THEN 1 ELSE 0 END), 0)`.mapWith(
                    Number,
                  ),
                oldestHold: sql<
                  number | null
                >`min((SELECT min(${weddingReplayHolds.placedAt}) FROM ${weddingReplayHolds} WHERE ${weddingReplayHolds.weddingId} = ${outerColumn(weddings.id)} AND ${replayHoldStands()}))`.mapWith(
                  Number,
                ),
              })
              .from(weddings)
              .where(pastWindow),
            db
              .select({
                id: weddings.id,
                deletedBy: sql<
                  string | null
                >`CASE WHEN EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(weddings.id)} AND ${weddingHosts.osnProfileId} = ${outerColumn(weddings.deletedByOsnProfileId)}) THEN ${outerColumn(weddings.deletedByOsnProfileId)} END`,
              })
              .from(weddings)
              .where(and(pastWindow, not(heldHere), not(replayHeldHere)))
              .orderBy(asc(weddings.deletedAt))
              .limit(MAX_PURGES_PER_RUN),
          ]);
          return [
            totalsRead as readonly {
              due: number;
              held: number;
              replayHeld: number;
              replayHeldAll: number;
              oldestHold: number | null;
            }[],
            candidatesRead as readonly { id: string; deletedBy: string | null }[],
          ] as const;
        },
        catch: failRead,
      });
      const [totals] = totalRows;
      const due = totals?.due ?? 0;
      let held = totals?.held ?? 0;
      const restoreHeld = totals?.replayHeld ?? 0;
      const unheld = due - held - restoreHeld;
      const replayHolds = totals?.replayHeldAll ?? 0;
      const oldestHold = totals?.oldestHold ?? null;
      if (replayHolds > 0) {
        const overdue = oldestHold !== null && nowS - oldestHold > REPLAY_HOLD_OVERDUE_S;
        yield* (overdue ? Effect.logError : Effect.logWarning)(
          "wedding purge held after a restore",
          { held: replayHolds },
        );
      }
      if (unheld > MAX_PURGES_PER_RUN) {
        yield* Effect.logInfo("wedding purge hit its per-run cap", {
          cap: MAX_PURGES_PER_RUN,
          due: unheld,
        });
      }

      const gone: string[] = [];
      let errors = 0;
      for (const candidate of candidates) {
        const outcome = yield* purgeOne(
          candidate,
          nowS,
          nowMs,
          cutoffS,
          buckets,
          stripe,
          options,
        ).pipe(
          Effect.catch((err) =>
            Effect.logError("wedding purge failed", {
              weddingId: candidate.id,
              reason: err.reason,
            }).pipe(Effect.as("error" as const)),
          ),
        );
        if (outcome === "ok") gone.push(candidate.id);
        else if (outcome === "held") held += 1;
        else errors += 1;
      }

      if (options.support.expected) {
        yield* forgetAtOnce(options.support.binding, { weddings: gone });
      }

      const purged = gone.length;
      const backlog = Math.max(0, unheld - candidates.length);
      yield* Effect.sync(() => {
        metricWeddingPurged("ok", purged);
        metricWeddingPurged("held", held);
        metricWeddingPurged("error", errors);
        metricWeddingPurgeBacklog(backlog);
      });
      yield* Effect.logInfo("wedding purge sweep complete", { purged, held, errors, backlog });
      return restoreHeld > 0
        ? { purged, held, errors, backlog, replayHeld: restoreHeld }
        : { purged, held, errors, backlog };
    }).pipe(
      Effect.tapError(() => Effect.sync(() => metricWeddingPurged("error", 1))),
      Effect.withSpan("cire.maintenance.purgeDeletedWeddings"),
    );
  },

  /**
   * Hand back retired Standard accounts cire no longer needs: at most
   * {@link HAND_BACKS_PER_RUN} a run, never tried first, then the oldest
   * attempt, so a few failing accounts never hold the others back.
   *
   * An account is due when every unreleased retired row naming it, whatever its
   * type, is more than {@link RETIRED_HAND_BACK_AFTER_S} old and one is
   * Standard; no settings row names it; no gift on it is `disputed`, however
   * old, since once it is handed back Stripe stops sending the dispute's close;
   * and none is `pending` with a session and younger than
   * {@link PURGE_PENDING_HOLD_S}, the purge's bound on the same question. Each
   * account is judged again just before its call, so a connect or a dispute
   * that lands while an earlier account's calls run holds it.
   *
   * A success releases every row naming the account (`detachStripeAccount`,
   * timed a second before the call). A settings row that names the account
   * after that, a connect that landed while Stripe revoked it, is read at
   * Stripe: cleared when Stripe no longer reaches the account, kept when a new
   * grant does. A refused `deauthorize` proves nothing, since a bad client id
   * is refused the same way: the account is read, and released only when
   * Stripe answers 403 `account_invalid` and a control read of an account a
   * settings row still names succeeds, once a run, proving the key reaches
   * this platform. Any other answer sets `last_hand_back_at`, logs the id for a
   * hand fix and goes on. A failure of the run's own writes is logged with the
   * id and the run goes on, with no mark, since the write that would make it
   * may be what failed; a deauthorize that succeeded and whose release failed
   * is released on the next run, by the refusal path.
   */
  handBackRetiredAccounts(
    now: Temporal.Instant,
    stripe: HandBackStripe,
  ): Effect.Effect<HandBackRunResult, MaintenanceSweepError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const nowS = toEpochSeconds(now);
      const failRead = (e: unknown) =>
        new MaintenanceSweepError({ op: "hand_back_retired_accounts", reason: String(e) });
      const dueAccounts = (limit: number, accountId?: string) =>
        db.all<{ accountId: string }>(
          sql`SELECT candidate.account_id AS accountId FROM (
                SELECT ${registryRetiredAccounts.stripeAccountId} AS account_id,
                       max(${registryRetiredAccounts.lastHandBackAt}) AS last_try,
                       min(${registryRetiredAccounts.retiredAt}) AS first_retired
                  FROM ${registryRetiredAccounts}
                 WHERE ${registryRetiredAccounts.releasedAt} IS NULL
                   ${accountId === undefined ? sql`` : sql`AND ${registryRetiredAccounts.stripeAccountId} = ${accountId}`}
                 GROUP BY ${registryRetiredAccounts.stripeAccountId}
                HAVING max(${registryRetiredAccounts.stripeAccountType} = 'standard') = 1
                   AND max(${registryRetiredAccounts.retiredAt}) <= ${nowS - RETIRED_HAND_BACK_AFTER_S}
              ) candidate
              WHERE NOT EXISTS (SELECT 1 FROM ${registrySettings} WHERE ${registrySettings.stripeAccountId} = candidate.account_id)
                AND NOT EXISTS (SELECT 1 FROM ${registryContributions} WHERE ${registryContributions.stripeAccountId} = candidate.account_id AND (${registryContributions.status} = 'disputed' OR (${registryContributions.status} = 'pending' AND ${registryContributions.stripeCheckoutSessionId} IS NOT NULL AND ${registryContributions.createdAt} > ${nowS - PURGE_PENDING_HOLD_S})))
              ORDER BY candidate.last_try IS NOT NULL, candidate.last_try, candidate.first_retired, candidate.account_id
              LIMIT ${limit}`,
        );
      const due = yield* Effect.tryPromise({
        try: () => Promise.resolve(dueAccounts(HAND_BACKS_PER_RUN + 1)),
        catch: failRead,
      });
      const more = due.length > HAND_BACKS_PER_RUN;
      if (more) {
        yield* Effect.logInfo("retired stripe account hand-back hit its per-run cap", {
          cap: HAND_BACKS_PER_RUN,
        });
      }

      let control: boolean | undefined;
      const keyReachesPlatform = Effect.gen(function* () {
        if (control !== undefined) return control;
        const [named] = yield* Effect.tryPromise(() =>
          Promise.resolve(
            db
              .select({ accountId: registrySettings.stripeAccountId })
              .from(registrySettings)
              .where(isNotNull(registrySettings.stripeAccountId))
              .orderBy(sql`${registrySettings.stripeAccountUpdatedAt} DESC`)
              .limit(1)
              .all(),
          ),
        );
        control = named?.accountId
          ? yield* stripe.retrieveAccount(named.accountId).pipe(
              Effect.as(true),
              Effect.catchTag("StripeError", () => Effect.succeed(false)),
            )
          : false;
        return control;
      });

      const clockSeconds = Clock.currentTimeMillis.pipe(Effect.map((ms) => Math.floor(ms / 1000)));
      const clearedLog = (accountId: string) =>
        Effect.logError("stripe account handed back while a wedding connected it").pipe(
          Effect.annotateLogs({ stripeAccountId: accountId }),
        );
      const release = (accountId: string, observedAt: number) =>
        registryService
          .detachStripeAccount({ accountId, observedAt })
          .pipe(Effect.tap((cleared) => (cleared ? clearedLog(accountId) : Effect.void)));
      const settleLateConnect = (accountId: string) =>
        Effect.gen(function* () {
          const [named] = yield* Effect.tryPromise(() =>
            Promise.resolve(
              db
                .select({ weddingId: registrySettings.weddingId })
                .from(registrySettings)
                .where(eq(registrySettings.stripeAccountId, accountId))
                .limit(1)
                .all(),
            ),
          );
          if (!named) return;
          const gone = yield* stripe.retrieveAccount(accountId).pipe(
            Effect.as(false),
            Effect.catchTag("StripeError", (error) => Effect.succeed(unreachable(error))),
          );
          if (!gone) {
            yield* Effect.logInfo("stripe account connected again after its hand-back").pipe(
              Effect.annotateLogs({ stripeAccountId: accountId }),
            );
            return;
          }
          if (yield* registryService.detachStripeAccount({ accountId })) {
            yield* clearedLog(accountId);
          }
        });
      const notHandedBack = (accountId: string, why: string) =>
        Effect.gen(function* () {
          yield* Effect.tryPromise(() =>
            Promise.resolve(
              db
                .update(registryRetiredAccounts)
                .set({ lastHandBackAt: now })
                .where(
                  and(
                    eq(registryRetiredAccounts.stripeAccountId, accountId),
                    isNull(registryRetiredAccounts.releasedAt),
                  ),
                )
                .run(),
            ),
          );
          yield* Effect.logError("stripe account not handed back").pipe(
            Effect.annotateLogs({ stripeAccountId: accountId, why }),
          );
          return "failed" as const;
        });

      const handBack = (accountId: string) =>
        Effect.gen(function* () {
          const [stillDue] = yield* Effect.tryPromise(() =>
            Promise.resolve(dueAccounts(1, accountId)),
          );
          if (!stillDue) return "held" as const;
          const calledAt = (yield* clockSeconds) - 1;
          return yield* stripe
            .deauthorize(accountId)
            .pipe(
              Effect.andThen(release(accountId, calledAt)),
              Effect.andThen(settleLateConnect(accountId)),
              Effect.as("handed_back" as const),
            );
        }).pipe(
          Effect.catchTag("StripeError", () =>
            stripe.retrieveAccount(accountId).pipe(
              Effect.as(false),
              Effect.catchTag("StripeError", (error) => Effect.succeed(unreachable(error))),
              Effect.flatMap((gone) =>
                !gone
                  ? notHandedBack(accountId, "account_reachable_or_unknown")
                  : keyReachesPlatform.pipe(
                      Effect.flatMap((reaches) =>
                        reaches
                          ? clockSeconds.pipe(
                              Effect.flatMap((readAt) => release(accountId, readAt)),
                              Effect.as("released" as const),
                            )
                          : notHandedBack(accountId, "key_reach_unproved"),
                      ),
                    ),
              ),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logError("stripe account hand-back failed").pipe(
              Effect.annotateLogs({
                stripeAccountId: accountId,
                cause: Cause.pretty(cause).split("\n")[0] ?? "",
              }),
              Effect.as("failed" as const),
            ),
          ),
        );

      const result: HandBackRunResult = { handedBack: 0, released: 0, failed: 0, held: 0, more };
      for (const { accountId } of due.slice(0, HAND_BACKS_PER_RUN)) {
        const outcome = yield* handBack(accountId);
        if (outcome === "handed_back") result.handedBack += 1;
        else if (outcome === "released") result.released += 1;
        else if (outcome === "held") result.held += 1;
        else result.failed += 1;
      }
      yield* Effect.sync(() => {
        metricRegistryStripeHandBack("handed_back", result.handedBack);
        metricRegistryStripeHandBack("released", result.released);
        metricRegistryStripeHandBack("failed", result.failed);
      });
      yield* Effect.logInfo("retired stripe account hand-back sweep complete", { ...result });
      return result;
    }).pipe(Effect.withSpan("cire.maintenance.handBackRetiredAccounts"));
  },
};
