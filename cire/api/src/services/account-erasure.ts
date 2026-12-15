import {
  directoryVendors,
  guestAccountLinks,
  guests,
  hostRsvpNotices,
  organiserSessions,
  ownerNoticeBudget,
  realtimeSubscribeBudget,
  registryClaims,
  registryContributions,
  registrySettings,
  registryStripeOAuthStates,
  rsvpChanges,
  rsvps,
  unlockCodeRedemptions,
  vendorEnquiries,
  weddingHosts,
  weddings,
  weddingUpgradePurchases,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, outerColumn } from "../db";
import type { Db } from "../db";
import { epochSeconds } from "../db/live-wedding";
import { countsOnProfileOf } from "../lib/notice-budget";
import { metricAccountDeletionWedding } from "../metrics";
import { archivePageOf, linkOrigin } from "./account-export";
import { accountLinksWhere, clearViaLinkFor } from "./account-link";
import { carryAccountStopStatements } from "./email-suppression";
import { noOwnerLeft, purgeHeld } from "./maintenance-sweeps";
import { holdsPayoutAccountSql } from "./payout-holder";

/**
 * What a column that cannot be NULL holds once the profile it named is erased,
 * and what a nullable one holds where NULL means something else: beside a
 * time that stays (a gift's `thanked_by` beside `thanked_at`), or where NULL
 * says the guest or household wrote it (`rsvps.recorded_by_osn_profile_id`,
 * the two attestation columns). Never a real OSN profile id, which starts
 * `usr_`; the same value Zap writes for an erased sender.
 */
export const DELETED_PROFILE = "deleted";

/**
 * Weddings the person owns that one erasure call takes, each its own batch.
 * Counting every statement singly, a call makes at most 1 (the read of owned
 * weddings) + 1 (ending the person's organiser sessions) + 3 per wedding + 24
 * (the account's clean-up), inside the 50 D1 queries one Worker invocation may
 * make on Workers Free; a host's removal, 1 + 3 per wedding + 19.
 */
export const MAX_OWNED_WEDDINGS_PER_CALL = 3;

/**
 * Seats below owner the account's clean-up takes in one call, so that every
 * seat a call removes fits its deletion record: with at most one seat per
 * profile on a wedding, a call removes at most
 * `MAX_OWNED_WEDDINGS_PER_CALL × profiles + MAX_LOWER_SEATS_PER_CALL` seats.
 * A call that leaves more answers `not_finished`.
 */
export const MAX_LOWER_SEATS_PER_CALL = 200;

const MAX_PREVIEW_ACTIONS = 100;

const MAX_PAYOUT_ACTIONS = 20;

const MAX_NAME_IN_TEXT = 120;

const ACTION_PREFIX = "cire:wedding:";
const ACTION_ALL = "cire:weddings:all";
const PAYOUT_PREFIX = "cire:payout:";
const PAYOUT_REST = "cire:payouts:rest";

/** One choice an open action offers, in the contract's field names. */
export interface ActionChoice {
  readonly choice: string;
  readonly description: string;
  /** Unix seconds anything kept is erased, or null. */
  readonly erasedOn: number | null;
}

/** What the account holds that needs, or is shown beside, the person's answer. */
export interface OpenAction {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly choices: ReadonlyArray<ActionChoice>;
  readonly defaultChoice: string | null;
  readonly link: string | null;
}

/** One thing cire keeps after the account is gone, in the contract's field names. */
export interface KeptItem {
  readonly what: string;
  readonly erasedOn: number | null;
  readonly requestUrl: string | null;
}

export type ErasureResult =
  | { readonly status: "done"; readonly kept: ReadonlyArray<KeptItem> }
  | { readonly status: "not_finished" };

const keptItems = (heldWeddings: number): ReadonlyArray<KeptItem> => {
  if (heldWeddings <= 0) return [];
  const what =
    heldWeddings === 1
      ? "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up."
      : `${heldWeddings} deleted weddings you owned, each kept until a payment or gift for it settles, then erased in Cire's daily clean-up.`;
  return [{ what, erasedOn: null, requestUrl: null }];
};

/** What one call did to a wedding a profile of the account owned. */
export interface OwnedOutcome {
  readonly weddingId: string;
  /**
   * `deleted`: this call deleted it, no other owner being left;
   * `seat_removed`: this call did not delete it — another owner keeps it, or
   * it was deleted already and stays so.
   */
  readonly outcome: "deleted" | "seat_removed";
  /**
   * The account's profiles whose owner seat on it went: the only profiles a
   * notice to its other owners may name, since naming another would tell
   * them two profiles are one person.
   */
  readonly leavers: ReadonlyArray<string>;
  /**
   * The batch took the owner seat of the profile holding the Stripe account
   * the wedding's money gifts are paid into, and the wedding is still live
   * after it, so another owner remains.
   */
  readonly payoutHolderLeft: boolean;
  /**
   * Every profile of the account whose seat on it this call removed, owner or
   * below: what a replay of the call's deletion record takes there, and no
   * other seat. A seat the holder rule kept is not among them.
   */
  readonly seatHolders: ReadonlyArray<string>;
}

class AccountErasureError extends Data.TaggedError("AccountErasureError")<{
  readonly reason: string;
}> {}

/**
 * What a call of {@link eraseWithOutcomes} has done so far, filled in only
 * from the answers of batches that answered: what each statement's
 * `RETURNING` confirmed. Each wedding's batch and the clean-up commit on their
 * own, so a caller whose call failed part way reads here what stands, and
 * which batch it had sent without an answer: that one is in doubt, and the
 * deletion record leaves it to a person. It stays with the caller and never
 * rides on the error, so no id reaches a span or a log line through the
 * failure.
 */
export interface ErasureProgress {
  /** Each wedding the person owned whose batch answered and took a seat of the account or deleted it. */
  readonly owned: OwnedOutcome[];
  /** Each seat below owner the account's clean-up removed. */
  readonly lowerSeats: { readonly weddingId: string; readonly profileId: string }[];
  /** The batch sent and not yet answered: a wedding's, the clean-up's, or none. */
  writing: { readonly weddingId: string } | "clean_up" | null;
  /** The account's clean-up batch answered. */
  cleanedUp: boolean;
}

export const erasureProgress = (): ErasureProgress => ({
  owned: [],
  lowerSeats: [],
  writing: null,
  cleanedUp: false,
});

const quoted = (name: string): string =>
  `"${name.length > MAX_NAME_IN_TEXT ? `${name.slice(0, MAX_NAME_IN_TEXT)}…` : name}"`;

const inProfiles = (column: AnySQLiteColumn, profileIds: ReadonlyArray<string>): SQL =>
  inArray(column, jsonEachIn(profileIds));

/**
 * An owner seat on `weddingId` held by none of `profileIds`: the rule both the
 * preview and a host's removal list (`services/account-removal.ts`) read sole
 * ownership by.
 */
export const otherOwnerOn = (weddingId: SQL | string, profileIds: ReadonlyArray<string>): SQL =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${weddingId} AND ${weddingHosts.role} = 'owner' AND ${weddingHosts.osnProfileId} NOT IN ${jsonEachIn(profileIds)})`;

/**
 * `profile`, one of `profileIds`, holds the Stripe account money gifts on the
 * live `weddingId` are paid into, and an owner outside the account's profiles
 * remains there: the seat a host's removal of their Cire data must not take
 * while they sit on it as an owner (the hosts writes refuse the same seat,
 * `services/hosts.ts`). A wedding the account alone owns is deleted with the
 * removal, its account with it, so it holds nothing back. The removal's route
 * refuses on it, the preview marks it, and the removal's own writes keep the
 * seat it names. An account's erasure takes the seat regardless.
 */
export const payoutHeldSeat = (
  weddingId: SQL | string,
  profile: SQL,
  profileIds: ReadonlyArray<string>,
): SQL =>
  sql`(${holdsPayoutAccountSql(sql`${weddingId}`, profile)} AND ${otherOwnerOn(weddingId, profileIds)} AND EXISTS (SELECT 1 FROM ${weddings} held_wedding WHERE held_wedding.id = ${weddingId} AND held_wedding.deleted_at IS NULL))`;

const heldOwnerSeat = (seat: "owner_seat" | "left_seat", profileIds: ReadonlyArray<string>): SQL =>
  sql`(${sql.raw(seat)}.role = 'owner' AND ${payoutHeldSeat(sql.raw(`${seat}.wedding_id`), sql.raw(`${seat}.osn_profile_id`), profileIds)})`;

const DELETE_ONE =
  "Deleted with its guests, replies and invite when your account is deleted. Download its guest list and other exports from Cire first if you want a copy. Any other wedding you are the only owner of by then is deleted too.";
const DELETE_MANY =
  "Deleted with their guests, replies and invites when your account is deleted. Download their guest lists and other exports from Cire first if you want a copy. Any other wedding you are the only owner of by then is deleted too.";

interface PreviewInput {
  readonly profileIds: ReadonlyArray<string>;
  readonly deletesAt: number;
  readonly organiserOrigin: string;
}

const soleOwnedQuery = (db: Db, profileIds: ReadonlyArray<string>) =>
  db
    .select({ weddingId: weddings.id, name: weddings.displayName })
    .from(weddingHosts)
    .innerJoin(weddings, eq(weddings.id, weddingHosts.weddingId))
    .where(
      and(
        inProfiles(weddingHosts.osnProfileId, profileIds),
        eq(weddingHosts.role, "owner"),
        isNull(weddings.deletedAt),
        sql`NOT ${otherOwnerOn(outerColumn(weddings.id), profileIds)}`,
      ),
    )
    .groupBy(weddings.id)
    .orderBy(asc(sql`min(${weddingHosts.createdAt})`), asc(weddings.id))
    .limit(MAX_PREVIEW_ACTIONS + 1);

const payoutHeldQuery = (db: Db, profileIds: ReadonlyArray<string>) =>
  db
    .select({
      weddingId: weddings.id,
      name: weddings.displayName,
      accountType: registrySettings.stripeAccountType,
    })
    .from(weddingHosts)
    .innerJoin(weddings, eq(weddings.id, weddingHosts.weddingId))
    .innerJoin(registrySettings, eq(registrySettings.weddingId, weddings.id))
    .where(
      and(
        inProfiles(weddingHosts.osnProfileId, profileIds),
        eq(weddingHosts.role, "owner"),
        payoutHeldSeat(
          outerColumn(weddings.id),
          outerColumn(weddingHosts.osnProfileId),
          profileIds,
        ),
      ),
    )
    .groupBy(weddings.id)
    .orderBy(asc(sql`min(${weddingHosts.createdAt})`), asc(weddings.id))
    .limit(MAX_PAYOUT_ACTIONS + 1);

function soleOwnerActions(
  sole: ReadonlyArray<{ weddingId: string; name: string }>,
  origin: string | null,
): ReadonlyArray<OpenAction> {
  if (sole.length > MAX_PREVIEW_ACTIONS) {
    return [
      {
        id: ACTION_ALL,
        kind: "weddings_sole_owner",
        label: `You are the only owner of more than ${MAX_PREVIEW_ACTIONS} weddings. Add another owner to each you want to keep, or they are deleted when your account is.`,
        choices: [{ choice: "delete", description: DELETE_MANY, erasedOn: null }],
        defaultChoice: null,
        link: origin ? `${origin}/` : null,
      },
    ];
  }
  return sole.map((row) => ({
    id: `${ACTION_PREFIX}${row.weddingId}`,
    kind: "wedding_sole_owner",
    label: `You are the only owner of ${quoted(row.name)}. Add another owner in Cire to keep it, or it is deleted when your account is.`,
    choices: [{ choice: "delete", description: DELETE_ONE, erasedOn: null }],
    defaultChoice: null,
    link: origin ? archivePageOf(origin, row.weddingId) : null,
  }));
}

/** The wedding's Money gifts, in its registry's Settings tab. */
export const moneyGiftsPageOf = (origin: string, weddingId: string): string =>
  `${origin}/#/w/${encodeURIComponent(weddingId)}/registry/settings`;

const PAYOUT_ONE =
  "Guests cannot give money on this wedding until another owner connects an account, and its other owners are told by email. The wedding and its other owners stay. Gifts already given, and any refund or dispute on them, stay with your Stripe account.";
const PAYOUT_EXPRESS =
  " Cire made that account for you, in your name: sign in at connect.stripe.com/express_login to see its payouts, refunds and disputes.";
const PAYOUT_MANY =
  "Guests cannot give money on those weddings until another owner connects an account, and their other owners are told by email. The weddings and their other owners stay. Gifts already given, and any refund or dispute on them, stay with your Stripe account. Any account Cire made for you is in your name: sign in at connect.stripe.com/express_login to see its payouts, refunds and disputes.";

const linkFree = (name: string): string =>
  name
    .replaceAll(/[.:/@\\]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

function payoutActions(
  held: ReadonlyArray<{
    weddingId: string;
    name: string;
    accountType: "express" | "standard" | null;
  }>,
  origin: string | null,
): ReadonlyArray<OpenAction> {
  const actions: OpenAction[] = held.slice(0, MAX_PAYOUT_ACTIONS).map((row) => ({
    id: `${PAYOUT_PREFIX}${row.weddingId}`,
    kind: "wedding_payout_account",
    label: `You connected the Stripe account for money gifts on ${quoted(linkFree(row.name))}. Hand money gifts to another owner in Cire to keep them open, or they close when your account is deleted.`,
    choices: [
      {
        choice: "close",
        description: row.accountType === "standard" ? PAYOUT_ONE : PAYOUT_ONE + PAYOUT_EXPRESS,
        erasedOn: null,
      },
    ],
    defaultChoice: "close",
    link: origin ? moneyGiftsPageOf(origin, row.weddingId) : null,
  }));
  if (held.length > MAX_PAYOUT_ACTIONS) {
    actions.push({
      id: PAYOUT_REST,
      kind: "weddings_payout_account",
      label: `You also connected the Stripe account for money gifts on other weddings that have another owner, beyond the ${MAX_PAYOUT_ACTIONS} above. Hand money gifts to another owner on each in Cire to keep them open, or they close when your account is deleted.`,
      choices: [{ choice: "close", description: PAYOUT_MANY, erasedOn: null }],
      defaultChoice: "close",
      link: origin ? `${origin}/` : null,
    });
  }
  return actions;
}

function preview(
  input: PreviewInput,
): Effect.Effect<ReadonlyArray<OpenAction>, AccountErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const sole = yield* Effect.tryPromise({
      try: () => Promise.resolve(soleOwnedQuery(db, input.profileIds).all()),
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    });
    return soleOwnerActions(sole, linkOrigin(input.organiserOrigin));
  }).pipe(Effect.withSpan("cire.account_deletion.preview"));
}

/**
 * The weddings the person agreed to delete, from their answers to the
 * sole-owner actions: every one (`deleteEverything`, or the action standing
 * for them all), or those answered by id. What `answeredDeletes` takes.
 */
export const answeredDeletes = (
  choices: Readonly<Record<string, "delete">> | undefined,
  deleteEverything: boolean | undefined,
): ReadonlySet<string> | "all" => {
  const ids = Object.keys(choices ?? {});
  if (deleteEverything === true || ids.includes(ACTION_ALL)) return "all";
  return new Set(
    ids.filter((id) => id.startsWith(ACTION_PREFIX)).map((id) => id.slice(ACTION_PREFIX.length)),
  );
};

/** A wedding the account alone owns as an operator's erasure asks about it: its action id and name. */
export interface SoleOwnerChoice {
  readonly id: string;
  /** Null for the one action standing for them all. */
  readonly weddingId: string | null;
  readonly name: string | null;
}

function soleOwnerChoices(
  profileIds: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<SoleOwnerChoice>, AccountErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const sole = yield* Effect.tryPromise({
      try: () => Promise.resolve(soleOwnedQuery(db, profileIds).all()),
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    });
    if (sole.length > MAX_PREVIEW_ACTIONS) return [{ id: ACTION_ALL, weddingId: null, name: null }];
    return sole.map((row) => ({
      id: `${ACTION_PREFIX}${row.weddingId}`,
      weddingId: row.weddingId,
      name: row.name,
    }));
  }).pipe(Effect.withSpan("cire.account_deletion.preview"));
}

function deletionPreview(
  input: PreviewInput,
): Effect.Effect<ReadonlyArray<OpenAction>, AccountErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const [sole, held] = yield* Effect.tryPromise({
      try: async () => {
        const [soleRead, heldRead] = await commitBatchResults(db, [
          soleOwnedQuery(db, input.profileIds),
          payoutHeldQuery(db, input.profileIds),
        ]);
        return [
          soleRead as ReadonlyArray<{ weddingId: string; name: string }>,
          heldRead as ReadonlyArray<{
            weddingId: string;
            name: string;
            accountType: "express" | "standard" | null;
          }>,
        ] as const;
      },
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    });
    const origin = linkOrigin(input.organiserOrigin);
    const payout = payoutActions(held, origin);
    yield* Effect.annotateCurrentSpan({ payoutActions: payout.length });
    return [...soleOwnerActions(sole, origin), ...payout];
  }).pipe(Effect.withSpan("cire.account_deletion.preview"));
}

interface EraseInput {
  readonly accountId: string;
  readonly profileIds: ReadonlyArray<string>;
  readonly now?: Date;
  readonly scope?: "account" | "host" | "all_but_payout";
  readonly answeredDeletes?: ReadonlySet<string> | "all";
  readonly onPayoutHolderLeft?: (weddingId: string) => Effect.Effect<void>;
}

function eraseOwnedWedding(
  weddingId: string,
  seats: ReadonlyArray<FirstReadSeat>,
  profileIds: ReadonlyArray<string>,
  now: Date,
  keepHeldSeat: boolean,
  mayDelete: boolean,
): Effect.Effect<OwnedOutcome | null, AccountErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const seatIds = seats.map((seat) => seat.id);
    const seatProfiles = seats.map((seat) => seat.profileId);
    const heldSeatOf = (profile: SQL) =>
      sql`EXISTS (SELECT 1 FROM ${weddingHosts} held_seat WHERE held_seat.wedding_id = ${weddingId} AND held_seat.osn_profile_id = ${profile} AND held_seat.role = 'owner' AND ${payoutHeldSeat(weddingId, profile, profileIds)})`;
    const seatsMayGo = mayDelete
      ? undefined
      : sql`(${otherOwnerOn(weddingId, profileIds)} OR NOT EXISTS (SELECT 1 FROM ${weddings} kept_wedding WHERE kept_wedding.id = ${weddingId} AND kept_wedding.deleted_at IS NULL))`;
    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .update(weddings)
            .set({
              deletedAt: now,
              deletedByOsnProfileId: sql`(SELECT ${weddingHosts.osnProfileId} FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${weddingId} AND ${weddingHosts.role} = 'owner' AND ${inProfiles(weddingHosts.osnProfileId, profileIds)} ORDER BY ${weddingHosts.createdAt}, ${weddingHosts.id} LIMIT 1)`,
            })
            .where(
              and(
                eq(weddings.id, weddingId),
                isNull(weddings.deletedAt),
                sql`NOT ${otherOwnerOn(weddingId, profileIds)}`,
                mayDelete ? undefined : sql`0`,
              ),
            )
            .returning({ id: weddings.id }),
          db
            .delete(hostRsvpNotices)
            .where(
              and(
                eq(hostRsvpNotices.weddingId, weddingId),
                inProfiles(hostRsvpNotices.osnProfileId, seatProfiles),
                keepHeldSeat
                  ? sql`NOT ${heldSeatOf(outerColumn(hostRsvpNotices.osnProfileId))}`
                  : undefined,
                seatsMayGo,
              ),
            ),
          db
            .delete(weddingHosts)
            .where(
              and(
                eq(weddingHosts.weddingId, weddingId),
                inArray(weddingHosts.id, jsonEachIn(seatIds)),
                inProfiles(weddingHosts.osnProfileId, profileIds),
                keepHeldSeat
                  ? sql`NOT ${heldSeatOf(outerColumn(weddingHosts.osnProfileId))}`
                  : undefined,
                seatsMayGo,
              ),
            )
            .returning({
              role: weddingHosts.role,
              osnProfileId: weddingHosts.osnProfileId,
              payoutHolder:
                sql<number>`(${holdsPayoutAccountSql(sql`${weddingId}`, outerColumn(weddingHosts.osnProfileId))} AND EXISTS (SELECT 1 FROM ${weddings} payout_wedding WHERE payout_wedding.id = ${weddingId} AND payout_wedding.deleted_at IS NULL))`.mapWith(
                  Number,
                ),
            }),
        ]),
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    }).pipe(
      Effect.tapError((err) =>
        Effect.logError("account erasure: a wedding's batch failed").pipe(
          Effect.annotateLogs({ weddingId, reason: err.reason }),
        ),
      ),
    );
    const deleted = (results[0] as ReadonlyArray<{ id: string }>).length > 0;
    const taken = results[2] as ReadonlyArray<{
      role: string;
      osnProfileId: string;
      payoutHolder: number;
    }>;
    if (!deleted && taken.length === 0) return null;
    const owners = taken.filter((seat) => seat.role === "owner");
    const leavers = owners.map((seat) => seat.osnProfileId);
    const payoutHolderLeft = owners.some((seat) => seat.payoutHolder === 1);
    const outcome = deleted ? "deleted" : "seat_removed";
    metricAccountDeletionWedding(outcome);
    yield* Effect.logInfo("account erasure: a wedding the person owned").pipe(
      Effect.annotateLogs({ weddingId, outcome, payoutHolderLeft }),
    );
    const seatHolders = taken.map((seat) => seat.osnProfileId);
    return { weddingId, outcome, leavers, payoutHolderLeft, seatHolders } as const;
  }).pipe(Effect.withSpan("cire.account_deletion.wedding", { attributes: { weddingId } }));
}

interface FirstReadSeat {
  readonly id: string;
  readonly profileId: string;
  readonly role: string;
}

const clearedIn = (column: AnySQLiteColumn, profiles: ReadonlyArray<string>, to: string | null) =>
  sql`CASE WHEN ${inProfiles(column, profiles)} THEN ${to} ELSE ${column} END`;

function eraseAccountRows(input: EraseInput, now: Date) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const p = input.profileIds;
    const host = input.scope === "host";
    const keepsHeld = input.scope === "all_but_payout";
    const ownerSeatOfRow = sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(hostRsvpNotices.weddingId)} AND ${weddingHosts.osnProfileId} = ${outerColumn(hostRsvpNotices.osnProfileId)} AND ${weddingHosts.role} = 'owner')`;
    const noSeatLeft = sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${inProfiles(weddingHosts.osnProfileId, p)})`;
    const nothingLeftToTake = keepsHeld
      ? sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} left_seat WHERE left_seat.osn_profile_id IN ${jsonEachIn(p)} AND NOT ${heldOwnerSeat("left_seat", p)})`
      : noSeatLeft;

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .delete(hostRsvpNotices)
            .where(and(inProfiles(hostRsvpNotices.osnProfileId, p), sql`NOT ${ownerSeatOfRow}`)),
          db
            .delete(weddingHosts)
            .where(
              inArray(
                weddingHosts.id,
                db
                  .select({ id: weddingHosts.id })
                  .from(weddingHosts)
                  .where(
                    and(inProfiles(weddingHosts.osnProfileId, p), ne(weddingHosts.role, "owner")),
                  )
                  .orderBy(asc(weddingHosts.id))
                  .limit(MAX_LOWER_SEATS_PER_CALL),
              ),
            )
            .returning({
              weddingId: weddingHosts.weddingId,
              osnProfileId: weddingHosts.osnProfileId,
            }),
          ...(host
            ? []
            : [
                db
                  .select({ held: count() })
                  .from(weddings)
                  .where(
                    and(
                      isNotNull(weddings.deletedAt),
                      inProfiles(weddings.deletedByOsnProfileId, p),
                      noOwnerLeft(),
                      purgeHeld(outerColumn(weddings.id), epochSeconds(now), now.getTime()),
                    ),
                  ),
              ]),
          ...(host
            ? [
                db
                  .delete(organiserSessions)
                  .where(and(inProfiles(organiserSessions.osnProfileId, p), noSeatLeft)),
              ]
            : []),
          ...(host
            ? []
            : [
                ...carryAccountStopStatements(db, accountLinksWhere(input.accountId, p), now),
                clearViaLinkFor(db, accountLinksWhere(input.accountId, p)),
                db.delete(guestAccountLinks).where(accountLinksWhere(input.accountId, p)),
              ]),
          db
            .delete(registryStripeOAuthStates)
            .where(inProfiles(registryStripeOAuthStates.osnProfileId, p)),
          db
            .delete(realtimeSubscribeBudget)
            .where(inProfiles(realtimeSubscribeBudget.osnProfileId, p)),
          db.delete(ownerNoticeBudget).where(countsOnProfileOf(p)),
          db
            .update(weddings)
            .set({
              updatedByOsnProfileId: clearedIn(weddings.updatedByOsnProfileId, p, null),
              deletedByOsnProfileId: sql`CASE WHEN ${inProfiles(weddings.deletedByOsnProfileId, p)} AND ${nothingLeftToTake} THEN NULL ELSE ${weddings.deletedByOsnProfileId} END`,
            })
            .where(
              or(
                inProfiles(weddings.updatedByOsnProfileId, p),
                inProfiles(weddings.deletedByOsnProfileId, p),
              ),
            ),
          db
            .update(guests)
            .set({ emailAttestedByOsnProfileId: DELETED_PROFILE })
            .where(inProfiles(guests.emailAttestedByOsnProfileId, p)),
          ...(host
            ? []
            : [
                db
                  .update(directoryVendors)
                  .set({
                    claimedByProfileId: clearedIn(directoryVendors.claimedByProfileId, p, null),
                    reviewOrgId: sql`CASE WHEN ${inProfiles(directoryVendors.reviewProfileId, p)} THEN NULL ELSE ${directoryVendors.reviewOrgId} END`,
                    reviewRequestedAt: sql`CASE WHEN ${inProfiles(directoryVendors.reviewProfileId, p)} THEN NULL ELSE ${directoryVendors.reviewRequestedAt} END`,
                    reviewProfileId: clearedIn(directoryVendors.reviewProfileId, p, null),
                  })
                  .where(
                    or(
                      inProfiles(directoryVendors.claimedByProfileId, p),
                      inProfiles(directoryVendors.reviewProfileId, p),
                    ),
                  ),
              ]),
          db
            .update(registrySettings)
            .set({ stripeConnectedByOsnProfileId: null })
            .where(
              and(
                inProfiles(registrySettings.stripeConnectedByOsnProfileId, p),
                host || keepsHeld
                  ? sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} held_seat WHERE held_seat.wedding_id = ${outerColumn(registrySettings.weddingId)} AND held_seat.osn_profile_id = ${outerColumn(registrySettings.stripeConnectedByOsnProfileId)} AND held_seat.role = 'owner')`
                  : undefined,
              ),
            ),
          db
            .update(registryClaims)
            .set({
              thankedBy: clearedIn(registryClaims.thankedBy, p, DELETED_PROFILE),
              noteHiddenByOsnProfileId: clearedIn(
                registryClaims.noteHiddenByOsnProfileId,
                p,
                DELETED_PROFILE,
              ),
            })
            .where(
              or(
                inProfiles(registryClaims.thankedBy, p),
                inProfiles(registryClaims.noteHiddenByOsnProfileId, p),
              ),
            ),
          db
            .update(registryContributions)
            .set({
              thankedBy: clearedIn(registryContributions.thankedBy, p, DELETED_PROFILE),
              noteHiddenByOsnProfileId: clearedIn(
                registryContributions.noteHiddenByOsnProfileId,
                p,
                DELETED_PROFILE,
              ),
            })
            .where(
              or(
                inProfiles(registryContributions.thankedBy, p),
                inProfiles(registryContributions.noteHiddenByOsnProfileId, p),
              ),
            ),
          db
            .update(rsvps)
            .set({
              recordedByOsnProfileId: clearedIn(rsvps.recordedByOsnProfileId, p, DELETED_PROFILE),
              dietaryAttestedByOsnProfileId: clearedIn(
                rsvps.dietaryAttestedByOsnProfileId,
                p,
                DELETED_PROFILE,
              ),
            })
            .where(
              or(
                inProfiles(rsvps.recordedByOsnProfileId, p),
                inProfiles(rsvps.dietaryAttestedByOsnProfileId, p),
              ),
            ),
          db
            .update(rsvpChanges)
            .set({ actorOsnProfileId: "" })
            .where(inProfiles(rsvpChanges.actorOsnProfileId, p)),
          db
            .update(unlockCodeRedemptions)
            .set({ redeemedByOsnProfileId: null })
            .where(inProfiles(unlockCodeRedemptions.redeemedByOsnProfileId, p)),
          db
            .update(weddingHosts)
            .set({ addedByOsnProfileId: DELETED_PROFILE })
            .where(inProfiles(weddingHosts.addedByOsnProfileId, p)),
          db
            .delete(vendorEnquiries)
            .where(
              and(inProfiles(vendorEnquiries.createdBy, p), isNull(vendorEnquiries.zapChatId)),
            ),
          db
            .update(vendorEnquiries)
            .set({ createdBy: DELETED_PROFILE })
            .where(inProfiles(vendorEnquiries.createdBy, p)),
          db
            .update(weddingUpgradePurchases)
            .set({ createdByOsnProfileId: DELETED_PROFILE })
            .where(inProfiles(weddingUpgradePurchases.createdByOsnProfileId, p)),
          db
            .select({
              owned: keepsHeld
                ? sql<number>`coalesce(sum(${weddingHosts.role} = 'owner'), 0) - (SELECT count(*) FROM ${weddingHosts} left_seat WHERE left_seat.osn_profile_id IN ${jsonEachIn(p)} AND ${heldOwnerSeat("left_seat", p)})`.mapWith(
                    Number,
                  )
                : sql<number>`coalesce(sum(${weddingHosts.role} = 'owner'), 0)`.mapWith(Number),
              lower: sql<number>`coalesce(sum(${weddingHosts.role} <> 'owner'), 0)`.mapWith(Number),
            })
            .from(weddingHosts)
            .where(inProfiles(weddingHosts.osnProfileId, p)),
        ]),
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    }).pipe(
      Effect.tapError((err) =>
        Effect.logError("account erasure: the account's clean-up failed").pipe(
          Effect.annotateLogs({ reason: err.reason }),
        ),
      ),
    );
    const lower = results[1] as ReadonlyArray<{ weddingId: string; osnProfileId: string }>;
    const [held] = host ? [] : (results[2] as ReadonlyArray<{ held: number }>);
    const [left] = results[results.length - 1] as ReadonlyArray<{ owned: number; lower: number }>;
    return {
      ownerSeatsLeft: left?.owned ?? 0,
      lowerSeatsLeft: left?.lower ?? 0,
      lowerSeats: lower.map((row) => ({ weddingId: row.weddingId, profileId: row.osnProfileId })),
      lowerSeatWeddings: [...new Set(lower.map((row) => row.weddingId))],
      heldWeddings: held?.held ?? 0,
    };
  }).pipe(Effect.withSpan("cire.account_deletion.cleanup"));
}

const ownedWeddings = (
  rows: ReadonlyArray<{
    id: string;
    weddingId: string;
    profileId: string;
    role: string;
    createdAt: Date;
  }>,
) => {
  const byWedding = new Map<string, { firstOwnerAt: number; seats: FirstReadSeat[] }>();
  for (const row of rows) {
    const entry = byWedding.get(row.weddingId) ?? { firstOwnerAt: Infinity, seats: [] };
    entry.seats.push({ id: row.id, profileId: row.profileId, role: row.role });
    if (row.role === "owner") {
      entry.firstOwnerAt = Math.min(entry.firstOwnerAt, row.createdAt.getTime());
    }
    byWedding.set(row.weddingId, entry);
  }
  return [...byWedding]
    .map(([weddingId, { firstOwnerAt, seats }]) => ({
      weddingId,
      firstOwnerAt,
      seats,
    }))
    .toSorted((a, b) =>
      a.firstOwnerAt !== b.firstOwnerAt
        ? a.firstOwnerAt - b.firstOwnerAt
        : a.weddingId < b.weddingId
          ? -1
          : 1,
    );
};

function eraseWithOutcomes(
  input: EraseInput,
  progress: ErasureProgress = erasureProgress(),
): Effect.Effect<
  {
    readonly result: ErasureResult;
    readonly owned: ReadonlyArray<OwnedOutcome>;
    readonly lowerSeatWeddings: ReadonlyArray<string>;
    readonly payoutHeld: ReadonlyArray<string>;
  },
  AccountErasureError,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const host = input.scope === "host";
    const keepsHeld = input.scope === "all_but_payout";
    const ownerSeat = alias(weddingHosts, "owner_seat");
    const seatRows = yield* Effect.tryPromise({
      try: () =>
        Promise.resolve(
          db
            .select({
              id: weddingHosts.id,
              weddingId: weddingHosts.weddingId,
              profileId: weddingHosts.osnProfileId,
              role: weddingHosts.role,
              createdAt: weddingHosts.createdAt,
            })
            .from(weddingHosts)
            .where(
              and(
                inProfiles(weddingHosts.osnProfileId, input.profileIds),
                inArray(
                  weddingHosts.weddingId,
                  db
                    .select({ weddingId: ownerSeat.weddingId })
                    .from(ownerSeat)
                    .where(
                      and(
                        inProfiles(ownerSeat.osnProfileId, input.profileIds),
                        eq(ownerSeat.role, "owner"),
                        keepsHeld
                          ? sql`NOT ${heldOwnerSeat("owner_seat", input.profileIds)}`
                          : undefined,
                      ),
                    )
                    .groupBy(ownerSeat.weddingId)
                    .orderBy(asc(sql`min(${ownerSeat.createdAt})`), asc(ownerSeat.weddingId))
                    .limit(MAX_OWNED_WEDDINGS_PER_CALL + 1),
                ),
              ),
            )
            .all(),
        ),
      catch: (e) => new AccountErasureError({ reason: String(e) }),
    });
    const owned = ownedWeddings(seatRows);

    if (!host) {
      yield* Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db
              .delete(organiserSessions)
              .where(inProfiles(organiserSessions.osnProfileId, input.profileIds))
              .run(),
          ),
        catch: (e) => new AccountErasureError({ reason: String(e) }),
      });
    }

    const now = input.now ?? new Date();
    const keepHeldSeat = host || keepsHeld;
    const outcomes = progress.owned;
    const payoutHeld: string[] = [];
    for (const { weddingId, seats } of owned.slice(0, MAX_OWNED_WEDDINGS_PER_CALL)) {
      progress.writing = { weddingId };
      const answered = input.answeredDeletes;
      const outcome = yield* eraseOwnedWedding(
        weddingId,
        seats,
        input.profileIds,
        now,
        keepHeldSeat,
        answered === undefined || answered === "all" || answered.has(weddingId),
      );
      progress.writing = null;
      if (outcome) outcomes.push(outcome);
      if (outcome?.payoutHolderLeft && input.onPayoutHolderLeft) {
        yield* input.onPayoutHolderLeft(weddingId);
      }
      const taken = new Set(outcome?.seatHolders ?? []);
      if (host && seats.some((seat) => seat.role === "owner" && !taken.has(seat.profileId))) {
        payoutHeld.push(weddingId);
      }
    }
    const notFinished = (lowerSeatWeddings: ReadonlyArray<string>) => ({
      result: { status: "not_finished" } as const,
      owned: outcomes,
      lowerSeatWeddings,
      payoutHeld,
    });
    if (payoutHeld.length > 0 || owned.length > MAX_OWNED_WEDDINGS_PER_CALL) return notFinished([]);

    progress.writing = "clean_up";
    const { ownerSeatsLeft, lowerSeatsLeft, lowerSeats, lowerSeatWeddings, heldWeddings } =
      yield* eraseAccountRows(input, now);
    progress.writing = null;
    progress.cleanedUp = true;
    progress.lowerSeats.push(...lowerSeats);
    if (ownerSeatsLeft > 0 || lowerSeatsLeft > 0) return notFinished(lowerSeatWeddings);
    yield* Effect.annotateCurrentSpan({ heldWeddings });
    if (heldWeddings > 0) {
      yield* Effect.logInfo("account erasure: deleted weddings the purge holds").pipe(
        Effect.annotateLogs({ held: heldWeddings }),
      );
    }
    return {
      result: { status: "done", kept: keptItems(heldWeddings) } as const,
      owned: outcomes,
      lowerSeatWeddings,
      payoutHeld,
    };
  }).pipe(
    Effect.withSpan("cire.account_deletion.erase", {
      attributes: { scope: input.scope ?? "account" },
    }),
  );
}

function erase(input: EraseInput): Effect.Effect<ErasureResult, AccountErasureError, DbService> {
  return eraseWithOutcomes(input).pipe(Effect.map(({ result }) => result));
}

export const accountErasureService = {
  preview,
  soleOwnerChoices,
  deletionPreview,
  erase,
  eraseWithOutcomes,
};
