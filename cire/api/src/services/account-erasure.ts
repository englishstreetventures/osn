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
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";
import type { AnySQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { Data, Effect } from "effect";

import { commitBatchResults, DbService, outerColumn } from "../db";
import type { Db } from "../db";
import { hostsNoticeUrl } from "../lib/hosts-notice-url";
import { countsOnProfileOf } from "../lib/notice-budget";
import { metricAccountDeletionWedding } from "../metrics";
import { archivePageOf, linkOrigin } from "./account-export";
import { accountLinksWhere } from "./account-link";
import { queueLoanEndings } from "./ai-endings";
import { clearViaLinkFor, viaLinkRepliesWhere } from "./linked-account-email";
import { noOwnerLeft, purgeHeld } from "./maintenance-sweeps";
import { holdsPayoutAccountSql } from "./payout-holder";
import { type ForgottenPerson, queuePeopleForgets } from "./support-forgets";

/**
 * What a column that cannot be NULL holds once the profile it named is erased,
 * and what a nullable one holds where NULL means something else: beside a
 * time that stays (a gift's `thanked_by` beside `thanked_at`), or where NULL
 * says the guest or household wrote it (`rsvps.recorded_by_osn_profile_id`,
 * the three attestation columns). Never a real OSN profile id, which starts
 * `usr_`; the same value Zap writes for an erased sender.
 */
export const DELETED_PROFILE = "deleted";

/**
 * Weddings the person owns that one erasure call takes, each its own batch.
 * Counting every statement singly, a call makes at most 1 (the read of owned
 * weddings) + 1 (ending the person's organiser sessions) + 3 per wedding + 22
 * (the account's clean-up), inside the 50 D1 queries one Worker invocation may
 * make on Workers Free; a host's removal, 1 + 3 per wedding + 19. The clean-up
 * sends one more where the Musubi support Worker is expected.
 */
export const MAX_OWNED_WEDDINGS_PER_CALL = 3;

/**
 * {@link MAX_OWNED_WEDDINGS_PER_CALL} where the Musubi AI Worker is expected.
 * There each wedding's batch, and the clean-up's, sends one statement more to
 * queue the end of the seats' loans, so a call takes one wedding fewer: at
 * most 1 + 1 + 4 per wedding + 23, and a host's removal 1 + 4 per wedding + 20.
 */
export const MAX_OWNED_WEDDINGS_PER_CALL_WITH_AI = 2;

/**
 * The account's owner seats a host's removal takes in one call, always whole
 * weddings and at least one. Each seat that goes sends its own notice to the
 * wedding's other owners, 3 statements, on top of the erasure's
 * 1 + 3 per wedding + 19 (4 per wedding and 20 where the Musubi AI Worker is
 * expected) and the 3 reads before it, so six keep a call at 50 or fewer.
 */
export const MAX_OWNER_SEATS_PER_HOST_REMOVAL = 6;

/**
 * {@link MAX_OWNER_SEATS_PER_HOST_REMOVAL} where the Musubi support Worker is
 * expected. There the clean-up sends one statement more, to queue the people
 * whose tickets go, which a call at 50 has no room for.
 */
export const MAX_OWNER_SEATS_PER_HOST_REMOVAL_WITH_SUPPORT = 5;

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

const keptItems = (heldWeddings: number, marketingOrigin?: string): ReadonlyArray<KeptItem> => {
  if (heldWeddings <= 0) return [];
  const what =
    heldWeddings === 1
      ? "A deleted wedding you owned, kept until a payment or gift for it settles, then erased in Cire's daily clean-up."
      : `${heldWeddings} deleted weddings you owned, each kept until a payment or gift for it settles, then erased in Cire's daily clean-up.`;
  return [{ what, erasedOn: null, requestUrl: hostsNoticeUrl(marketingOrigin) }];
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

const deleterAmong = (weddingId: SQL | string, profileIds: ReadonlyArray<string>): SQL =>
  sql`(SELECT ${weddingHosts.osnProfileId} FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${weddingId} AND ${weddingHosts.role} = 'owner' AND ${inProfiles(weddingHosts.osnProfileId, profileIds)} ORDER BY ${weddingHosts.createdAt}, ${weddingHosts.id} LIMIT 1)`;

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
  readonly now?: Temporal.Instant;
  readonly scope?: "account" | "host" | "all_but_payout";
  readonly answeredDeletes?: ReadonlySet<string> | "all";
  readonly onPayoutHolderLeft?: (weddingId: string) => Effect.Effect<void>;
  readonly aiExpected: boolean;
  readonly supportExpected: boolean;
  readonly marketingOrigin?: string;
}

const ownedWeddingsPerCall = (aiExpected: boolean): number =>
  aiExpected ? MAX_OWNED_WEDDINGS_PER_CALL_WITH_AI : MAX_OWNED_WEDDINGS_PER_CALL;

const withinOwnerSeats = <W extends { readonly seats: ReadonlyArray<FirstReadSeat> }>(
  owned: ReadonlyArray<W>,
  supportExpected: boolean,
): ReadonlyArray<W> => {
  const most = supportExpected
    ? MAX_OWNER_SEATS_PER_HOST_REMOVAL_WITH_SUPPORT
    : MAX_OWNER_SEATS_PER_HOST_REMOVAL;
  let ownerSeats = 0;
  const over = owned.findIndex(({ seats }, i) => {
    ownerSeats += seats.filter((seat) => seat.role === "owner").length;
    return i > 0 && ownerSeats > most;
  });
  return over === -1 ? owned : owned.slice(0, over);
};

function eraseOwnedWedding(
  weddingId: string,
  seats: ReadonlyArray<FirstReadSeat>,
  profileIds: ReadonlyArray<string>,
  now: Temporal.Instant,
  keepHeldSeat: boolean,
  mayDelete: boolean,
  aiExpected: boolean,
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
    const seatsGo = and(
      eq(weddingHosts.weddingId, weddingId),
      inArray(weddingHosts.id, jsonEachIn(seatIds)),
      inProfiles(weddingHosts.osnProfileId, profileIds),
      keepHeldSeat ? sql`NOT ${heldSeatOf(outerColumn(weddingHosts.osnProfileId))}` : undefined,
      seatsMayGo,
    );
    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          db
            .update(weddings)
            .set({
              deletedAt: now,
              deletedByOsnProfileId: deleterAmong(weddingId, profileIds),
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
          ...(aiExpected ? [queueLoanEndings(db, seatsGo, now.epochMilliseconds)] : []),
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
            .where(seatsGo)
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
    const taken = results.at(-1) as ReadonlyArray<{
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

interface CleanUpInput {
  readonly accountId: string;
  readonly profileIds: ReadonlyArray<string>;
  readonly scope?: "account" | "host" | "all_but_payout";
}

interface CleanUpStep {
  readonly write: BatchItem<"sqlite">;
  readonly table: SQLiteTable;
  readonly where: SQL;
  readonly countWhere?: SQL;
}

interface CleanUpSteps {
  readonly notices: CleanUpStep;
  readonly rest: ReadonlyArray<CleanUpStep>;
}

const allOf = (...conditions: ReadonlyArray<SQL | undefined>): SQL => sql`${and(...conditions)}`;

const anyOf = (...conditions: ReadonlyArray<SQL>): SQL => sql`${or(...conditions)}`;

const noSeatOf = (profileIds: ReadonlyArray<string>): SQL =>
  sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${inProfiles(weddingHosts.osnProfileId, profileIds)})`;

const noSeatToTakeOf = (profileIds: ReadonlyArray<string>, scope: CleanUpInput["scope"]): SQL =>
  scope === "all_but_payout"
    ? sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} left_seat WHERE left_seat.osn_profile_id IN ${jsonEachIn(profileIds)} AND NOT ${heldOwnerSeat("left_seat", profileIds)})`
    : noSeatOf(profileIds);

const linksOf = (
  accountId: string,
  profileIds: ReadonlyArray<string>,
  beforeS: number | null,
): SQL =>
  beforeS === null
    ? accountLinksWhere(accountId, profileIds)
    : allOf(
        accountLinksWhere(accountId, profileIds),
        sql`${guestAccountLinks.linkedAt} < ${beforeS}`,
      );

interface CleanUpBounds {
  readonly beforeS: number;
  readonly wideBeforeS: number;
  readonly dayBeforeS: number;
}

function cleanUpSteps(db: Db, input: CleanUpInput, bounds: CleanUpBounds | null): CleanUpSteps {
  const p = input.profileIds;
  const host = input.scope === "host";
  const keepsHeld = input.scope === "all_but_payout";
  const before = (written: AnySQLiteColumn): SQL | undefined =>
    bounds === null ? undefined : sql`${written} < ${bounds.beforeS}`;
  const wideBefore = (written: AnySQLiteColumn): SQL | undefined =>
    bounds === null ? undefined : sql`${written} < ${bounds.wideBeforeS}`;
  const dayBefore = (day: AnySQLiteColumn): SQL | undefined =>
    bounds === null
      ? undefined
      : sql`${day} < ${epochMillisecondsToIso(bounds.dayBeforeS * 1_000).slice(0, 10)}`;
  const step = (
    table: SQLiteTable,
    where: SQL,
    bound: SQL | undefined,
    write: (where: SQL) => BatchItem<"sqlite">,
  ): CleanUpStep => {
    const bounded = allOf(where, bound);
    return { table, where: bounded, write: write(bounded) };
  };
  const ownerSeatOfRow = sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(hostRsvpNotices.weddingId)} AND ${weddingHosts.osnProfileId} = ${outerColumn(hostRsvpNotices.osnProfileId)} AND ${weddingHosts.role} = 'owner')`;
  const nothingLeftToTake = noSeatToTakeOf(p, input.scope);
  const links = linksOf(input.accountId, p, bounds === null ? null : bounds.wideBeforeS);
  const deleterGoes = allOf(inProfiles(weddings.deletedByOsnProfileId, p), nothingLeftToTake);

  return {
    notices: step(
      hostRsvpNotices,
      allOf(inProfiles(hostRsvpNotices.osnProfileId, p), sql`NOT ${ownerSeatOfRow}`),
      before(hostRsvpNotices.updatedAt),
      (where) => db.delete(hostRsvpNotices).where(where),
    ),
    rest: [
      ...(host
        ? []
        : [
            step(rsvps, viaLinkRepliesWhere(db, links), undefined, () =>
              clearViaLinkFor(db, links),
            ),
            step(guestAccountLinks, links, undefined, (where) =>
              db.delete(guestAccountLinks).where(where),
            ),
          ]),
      step(
        registryStripeOAuthStates,
        inProfiles(registryStripeOAuthStates.osnProfileId, p),
        before(registryStripeOAuthStates.createdAt),
        (where) => db.delete(registryStripeOAuthStates).where(where),
      ),
      step(
        realtimeSubscribeBudget,
        inProfiles(realtimeSubscribeBudget.osnProfileId, p),
        dayBefore(realtimeSubscribeBudget.day),
        (where) => db.delete(realtimeSubscribeBudget).where(where),
      ),
      step(ownerNoticeBudget, countsOnProfileOf(p), dayBefore(ownerNoticeBudget.day), (where) =>
        db.delete(ownerNoticeBudget).where(where),
      ),
      step(
        weddings,
        bounds === null
          ? anyOf(
              inProfiles(weddings.updatedByOsnProfileId, p),
              inProfiles(weddings.deletedByOsnProfileId, p),
            )
          : anyOf(inProfiles(weddings.updatedByOsnProfileId, p), deleterGoes),
        before(weddings.createdAt),
        (where) =>
          db
            .update(weddings)
            .set({
              updatedByOsnProfileId: clearedIn(weddings.updatedByOsnProfileId, p, null),
              deletedByOsnProfileId: sql`CASE WHEN ${inProfiles(weddings.deletedByOsnProfileId, p)} AND ${nothingLeftToTake} THEN NULL ELSE ${weddings.deletedByOsnProfileId} END`,
            })
            .where(where),
      ),
      step(
        guests,
        inProfiles(guests.emailAttestedByOsnProfileId, p),
        before(guests.createdAt),
        (where) =>
          db.update(guests).set({ emailAttestedByOsnProfileId: DELETED_PROFILE }).where(where),
      ),
      ...(host
        ? []
        : [
            step(
              directoryVendors,
              anyOf(
                inProfiles(directoryVendors.claimedByProfileId, p),
                inProfiles(directoryVendors.reviewProfileId, p),
              ),
              wideBefore(directoryVendors.createdAt),
              (where) =>
                db
                  .update(directoryVendors)
                  .set({
                    claimedByProfileId: clearedIn(directoryVendors.claimedByProfileId, p, null),
                    reviewOrgId: sql`CASE WHEN ${inProfiles(directoryVendors.reviewProfileId, p)} THEN NULL ELSE ${directoryVendors.reviewOrgId} END`,
                    reviewRequestedAt: sql`CASE WHEN ${inProfiles(directoryVendors.reviewProfileId, p)} THEN NULL ELSE ${directoryVendors.reviewRequestedAt} END`,
                    reviewProfileId: clearedIn(directoryVendors.reviewProfileId, p, null),
                  })
                  .where(where),
            ),
          ]),
      step(
        registrySettings,
        allOf(
          inProfiles(registrySettings.stripeConnectedByOsnProfileId, p),
          host || keepsHeld
            ? sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} held_seat WHERE held_seat.wedding_id = ${outerColumn(registrySettings.weddingId)} AND held_seat.osn_profile_id = ${outerColumn(registrySettings.stripeConnectedByOsnProfileId)} AND held_seat.role = 'owner')`
            : undefined,
        ),
        before(registrySettings.createdAt),
        (where) =>
          db.update(registrySettings).set({ stripeConnectedByOsnProfileId: null }).where(where),
      ),
      step(
        registryClaims,
        anyOf(
          inProfiles(registryClaims.thankedBy, p),
          inProfiles(registryClaims.noteHiddenByOsnProfileId, p),
        ),
        before(registryClaims.createdAt),
        (where) =>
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
            .where(where),
      ),
      step(
        registryContributions,
        anyOf(
          inProfiles(registryContributions.thankedBy, p),
          inProfiles(registryContributions.noteHiddenByOsnProfileId, p),
        ),
        before(registryContributions.createdAt),
        (where) =>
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
            .where(where),
      ),
      step(
        rsvps,
        anyOf(
          inProfiles(rsvps.recordedByOsnProfileId, p),
          inProfiles(rsvps.dietaryAttestedByOsnProfileId, p),
          inProfiles(rsvps.hostAttestedByOsnProfileId, p),
        ),
        before(rsvps.createdAt),
        (where) =>
          db
            .update(rsvps)
            .set({
              recordedByOsnProfileId: clearedIn(rsvps.recordedByOsnProfileId, p, DELETED_PROFILE),
              dietaryAttestedByOsnProfileId: clearedIn(
                rsvps.dietaryAttestedByOsnProfileId,
                p,
                DELETED_PROFILE,
              ),
              hostAttestedByOsnProfileId: clearedIn(
                rsvps.hostAttestedByOsnProfileId,
                p,
                DELETED_PROFILE,
              ),
            })
            .where(where),
      ),
      step(
        rsvpChanges,
        inProfiles(rsvpChanges.actorOsnProfileId, p),
        before(rsvpChanges.createdAt),
        (where) => db.update(rsvpChanges).set({ actorOsnProfileId: "" }).where(where),
      ),
      step(
        unlockCodeRedemptions,
        inProfiles(unlockCodeRedemptions.redeemedByOsnProfileId, p),
        before(unlockCodeRedemptions.redeemedAt),
        (where) =>
          db.update(unlockCodeRedemptions).set({ redeemedByOsnProfileId: null }).where(where),
      ),
      step(
        weddingHosts,
        allOf(
          inProfiles(weddingHosts.addedByOsnProfileId, p),
          sql`NOT ${inProfiles(weddingHosts.osnProfileId, p)}`,
        ),
        before(weddingHosts.createdAt),
        (where) =>
          db.update(weddingHosts).set({ addedByOsnProfileId: DELETED_PROFILE }).where(where),
      ),
      step(
        vendorEnquiries,
        allOf(inProfiles(vendorEnquiries.createdBy, p), isNull(vendorEnquiries.zapChatId)),
        before(vendorEnquiries.createdAt),
        (where) => db.delete(vendorEnquiries).where(where),
      ),
      {
        ...step(
          vendorEnquiries,
          inProfiles(vendorEnquiries.createdBy, p),
          before(vendorEnquiries.createdAt),
          (where) => db.update(vendorEnquiries).set({ createdBy: DELETED_PROFILE }).where(where),
        ),
        countWhere: allOf(
          inProfiles(vendorEnquiries.createdBy, p),
          isNotNull(vendorEnquiries.zapChatId),
          before(vendorEnquiries.createdAt),
        ),
      },
      step(
        weddingUpgradePurchases,
        inProfiles(weddingUpgradePurchases.createdByOsnProfileId, p),
        before(weddingUpgradePurchases.createdAt),
        (where) =>
          db
            .update(weddingUpgradePurchases)
            .set({ createdByOsnProfileId: DELETED_PROFILE })
            .where(where),
      ),
    ],
  };
}

function eraseAccountRows(input: EraseInput, now: Temporal.Instant) {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const p = input.profileIds;
    const host = input.scope === "host";
    const keepsHeld = input.scope === "all_but_payout";
    const { notices, rest } = cleanUpSteps(db, input, null);
    const lowerSeatsGo = inArray(
      weddingHosts.id,
      db
        .select({ id: weddingHosts.id })
        .from(weddingHosts)
        .where(and(inProfiles(weddingHosts.osnProfileId, p), ne(weddingHosts.role, "owner")))
        .orderBy(asc(weddingHosts.id))
        .limit(MAX_LOWER_SEATS_PER_CALL),
    );

    const results = yield* Effect.tryPromise({
      try: () =>
        commitBatchResults(db, [
          notices.write,
          ...(input.aiExpected ? [queueLoanEndings(db, lowerSeatsGo, now.epochMilliseconds)] : []),
          db.delete(weddingHosts).where(lowerSeatsGo).returning({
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
                      purgeHeld(
                        outerColumn(weddings.id),
                        toEpochSeconds(now),
                        now.epochMilliseconds,
                      ),
                    ),
                  ),
              ]),
          ...(host
            ? [
                db
                  .delete(organiserSessions)
                  .where(and(inProfiles(organiserSessions.osnProfileId, p), noSeatOf(p))),
              ]
            : []),
          ...rest.map((step) => step.write),
          ...(input.supportExpected
            ? [queuePeopleForgets(db, p, noSeatToTakeOf(p, input.scope))]
            : []),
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
    const [taken, second] = results.slice(input.aiExpected ? 2 : 1);
    const lower = taken as ReadonlyArray<{ weddingId: string; osnProfileId: string }>;
    const [held] = host ? [] : (second as ReadonlyArray<{ held: number }>);
    const [left] = results[results.length - 1] as ReadonlyArray<{ owned: number; lower: number }>;
    const forget = input.supportExpected
      ? (results[results.length - 2] as ReadonlyArray<ForgottenPerson>)
      : [];
    return {
      forget,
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
    createdAt: Temporal.Instant;
  }>,
) => {
  const byWedding = new Map<string, { firstOwnerAt: number; seats: FirstReadSeat[] }>();
  for (const row of rows) {
    const entry = byWedding.get(row.weddingId) ?? { firstOwnerAt: Infinity, seats: [] };
    entry.seats.push({ id: row.id, profileId: row.profileId, role: row.role });
    if (row.role === "owner") {
      entry.firstOwnerAt = Math.min(entry.firstOwnerAt, row.createdAt.epochMilliseconds);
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
    readonly forget: ReadonlyArray<ForgottenPerson>;
  },
  AccountErasureError,
  DbService
> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const host = input.scope === "host";
    const keepsHeld = input.scope === "all_but_payout";
    const ownedPerCall = ownedWeddingsPerCall(input.aiExpected);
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
                    .limit(ownedPerCall + 1),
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

    const now = input.now ?? Temporal.Now.instant();
    const inTurn = owned.slice(0, ownedPerCall);
    const taking = host ? withinOwnerSeats(inTurn, input.supportExpected) : inTurn;
    const keepHeldSeat = host || keepsHeld;
    const outcomes = progress.owned;
    const payoutHeld: string[] = [];
    for (const { weddingId, seats } of taking) {
      progress.writing = { weddingId };
      const answered = input.answeredDeletes;
      const outcome = yield* eraseOwnedWedding(
        weddingId,
        seats,
        input.profileIds,
        now,
        keepHeldSeat,
        answered === undefined || answered === "all" || answered.has(weddingId),
        input.aiExpected,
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
      forget: [],
    });
    if (payoutHeld.length > 0 || owned.length > taking.length) return notFinished([]);

    progress.writing = "clean_up";
    const { ownerSeatsLeft, lowerSeatsLeft, lowerSeats, lowerSeatWeddings, heldWeddings, forget } =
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
      result: { status: "done", kept: keptItems(heldWeddings, input.marketingOrigin) } as const,
      owned: outcomes,
      lowerSeatWeddings,
      payoutHeld,
      forget,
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

/**
 * What each replay entry point sends to D1 when it writes, reads included: a
 * batch of N statements counts N. A replay charges these against its call's
 * statement budget before it runs an account, whether the call is a dry run
 * or not; a dry run sends one read in each instead, and an empty list of
 * weddings, seats or profiles sends nothing. A test pins each count by
 * counting the statements sent.
 */
export const REPLAY_ERASURE_COST = {
  deleteWeddings: 1,
  /**
   * The guarded seat delete, its notice rows, and the read of the seats the
   * guard kept. {@link removeSeatsCost} adds the queue's insert where the
   * Musubi AI Worker is expected.
   */
  removeSeats: 3,
  /** The live clean-up's writes, less its seat delete and a host's session delete. */
  cleanUp: { account: 19, all_but_payout: 19, host: 16 },
  endSessions: 1,
  clearDeleters: 1,
  /** The "signed in" mark, then the links. */
  removeGuestLinks: 2,
} as const;

/** What a replayed seat removal sends: `REPLAY_ERASURE_COST.removeSeats`, and one more where the Musubi AI Worker is expected. */
export const removeSeatsCost = (aiExpected: boolean): number =>
  REPLAY_ERASURE_COST.removeSeats + (aiExpected ? 1 : 0);

/** Which replay entry point a failed statement belongs to. */
export type ReplayErasureStage = keyof typeof REPLAY_ERASURE_COST;

/**
 * A replay entry point's statement failed. It names the stage alone: the
 * driver's text can quote the ids the statement was bound with.
 */
export class ReplayErasureError extends Data.TaggedError("ReplayErasureError")<{
  readonly stage: ReplayErasureStage;
}> {}

/**
 * One seat a record lists as removed, and the time, in Unix milliseconds, from
 * which a seat there is a new one the replay leaves.
 */
export interface ReplaySeat {
  readonly weddingId: string;
  readonly profileId: string;
  readonly beforeMs: number;
}

const replayQuery = <A>(
  stage: ReplayErasureStage,
  query: () => A | Promise<A>,
): Effect.Effect<A, ReplayErasureError> =>
  Effect.tryPromise({
    try: () => Promise.resolve(query()),
    catch: () => new ReplayErasureError({ stage }),
  });

const countOf = (table: SQLiteTable, where: SQL): SQL =>
  sql`(SELECT count(*) FROM ${table} WHERE ${where})`;

const countIn = <K extends string>(rows: ReadonlyArray<Record<K, number>>, key: K): number =>
  rows.reduce((sum, row) => sum + Number(row[key]), 0);

/** The whole second of Unix time that `beforeMs`, in milliseconds, rounds up to. */
export const secondsUpTo = (beforeMs: number): number => Math.ceil(beforeMs / 1_000);

/**
 * One replay stage's statements, not yet sent, and how its answer reads from
 * what they return, in order: for a caller that sends several stages in one
 * batch. A stage with nothing to do has no statements, and its answer is what
 * doing nothing answers.
 */
export interface ReplayStage<A> {
  readonly statements: ReadonlyArray<BatchItem<"sqlite">>;
  readonly answer: (results: ReadonlyArray<unknown>) => A;
}

const sendStage = <A>(
  stage: ReplayErasureStage,
  db: Db,
  built: ReplayStage<A>,
): Effect.Effect<A, ReplayErasureError> =>
  replayQuery(stage, () => commitBatchResults(db, [...built.statements])).pipe(
    Effect.map(built.answer),
  );

const NOTHING_CHANGED: ReplayStage<number> = { statements: [], answer: () => 0 };

const writeStage = (write: BatchItem<"sqlite">): ReplayStage<number> => ({
  statements: [write],
  answer: ([result]) => rowsChanged(result),
});

const countStage = (db: Db, table: SQLiteTable, where: SQL): ReplayStage<number> => ({
  statements: [db.select({ n: count() }).from(table).where(where)],
  answer: ([rows]) => countIn(rows as ReadonlyArray<{ n: number }>, "n"),
});

/** The weddings one record lists as deleted, with its time and its profiles. */
export interface ReplayDelete {
  readonly weddingIds: ReadonlyArray<string>;
  readonly profileIds: ReadonlyArray<string>;
  readonly atMs: number;
}

function listedDeletes(deletes: ReadonlyArray<ReplayDelete>) {
  const byWedding = new Map<string, { weddingId: string; at: number; profileIds: string[] }>();
  for (const { weddingIds, profileIds, atMs } of deletes) {
    for (const weddingId of weddingIds) {
      if (byWedding.has(weddingId)) continue;
      byWedding.set(weddingId, {
        weddingId,
        at: Math.floor(atMs / 1_000),
        profileIds: [...profileIds],
      });
    }
  }
  return byWedding;
}

const listedLive = (weddingIds: ReadonlyArray<string>): SQL =>
  allOf(inArray(weddings.id, jsonEachIn(weddingIds)), isNull(weddings.deletedAt));

/**
 * {@link replayDeleteWeddings}'s write, unsent: one statement, none when no
 * record lists a wedding. Answers the ids it changed.
 */
export function replayDeleteWeddingsStage(
  db: Db,
  deletes: ReadonlyArray<ReplayDelete>,
): ReplayStage<ReadonlyArray<string>> {
  const byWedding = listedDeletes(deletes);
  if (byWedding.size === 0) return { statements: [], answer: () => [] };
  const listed = JSON.stringify([...byWedding.values()]);
  const own = sql`json_extract(listed.value, '$.weddingId') = ${outerColumn(weddings.id)}`;
  return {
    statements: [
      db
        .update(weddings)
        .set({
          deletedAt: sql`(SELECT json_extract(listed.value, '$.at') FROM json_each(${listed}) listed WHERE ${own})`,
          deletedByOsnProfileId: sql`(SELECT ${weddingHosts.osnProfileId} FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(weddings.id)} AND ${weddingHosts.role} = 'owner' AND ${weddingHosts.osnProfileId} IN (SELECT profile.value FROM json_each(${listed}) listed, json_each(json_extract(listed.value, '$.profileIds')) profile WHERE ${own}) ORDER BY ${weddingHosts.createdAt}, ${weddingHosts.id} LIMIT 1)`,
        })
        .where(listedLive([...byWedding.keys()]))
        .returning({ id: weddings.id }),
    ],
    answer: ([rows]) => (rows as ReadonlyArray<{ id: string }>).map((row) => row.id),
  };
}

/**
 * Soft-deletes each listed wedding that is live, as the live erasure's
 * per-wedding batch does, for every record's weddings in one statement: a
 * wedding's `deleted_at` is the time of the first record in `deletes` that
 * lists it (kept in whole seconds, as the live write keeps it), and its
 * deleter the oldest owner seat on the restored rows among that record's
 * profiles, or none. It deletes whoever else the restored rows seat there:
 * the record says the live call deleted it. Answers the ids it changed; a dry
 * run answers the ids it would, and writes nothing. No statement when no
 * record lists a wedding.
 */
export function replayDeleteWeddings(input: {
  readonly deletes: ReadonlyArray<ReplayDelete>;
  readonly dryRun: boolean;
}): Effect.Effect<ReadonlyArray<string>, ReplayErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const ids = [...listedDeletes(input.deletes).keys()];
    const rows: ReadonlyArray<string> = !input.dryRun
      ? yield* sendStage("deleteWeddings", db, replayDeleteWeddingsStage(db, input.deletes))
      : ids.length === 0
        ? []
        : (yield* replayQuery("deleteWeddings", () =>
            db.select({ id: weddings.id }).from(weddings).where(listedLive(ids)).all(),
          )).map((row) => row.id);
    yield* Effect.annotateCurrentSpan({ weddings: rows.length });
    return rows;
  }).pipe(
    Effect.withSpan("cire.deletion_replay.delete_weddings", {
      attributes: { dry_run: input.dryRun },
    }),
  );
}

/** What a replayed seat removal did: seats taken, and the weddings the no-owner rule kept seats on. */
export interface ReplaySeatAnswer {
  readonly removed: number;
  readonly wouldLeaveNoOwner: ReadonlyArray<string>;
}

const seatAnswer = (
  removed: number,
  kept: ReadonlyArray<{ weddingId: string }>,
): ReplaySeatAnswer => ({
  removed,
  wouldLeaveNoOwner: [...new Set(kept.map((row) => row.weddingId))].toSorted(),
});

function seatPredicates(seats: ReadonlyArray<ReplaySeat>) {
  const listed = JSON.stringify(
    seats.map(({ weddingId, profileId, beforeMs }) => ({
      weddingId,
      profileId,
      before: secondsUpTo(beforeMs),
    })),
  );
  const listedPairs = sql`(SELECT json_extract(value, '$.weddingId'), json_extract(value, '$.profileId') FROM json_each(${listed}))`;
  const isListed = (wedding: SQL, profile: SQL) => sql`(${wedding}, ${profile}) IN ${listedPairs}`;
  const takenIds = sql`(SELECT seat.id FROM json_each(${listed}) listed CROSS JOIN ${weddingHosts} seat ON seat.wedding_id = json_extract(listed.value, '$.weddingId') AND seat.osn_profile_id = json_extract(listed.value, '$.profileId') WHERE seat.created_at < json_extract(listed.value, '$.before'))`;
  const seatListed = sql`${outerColumn(weddingHosts.id)} IN ${takenIds}`;
  const seatMayGo = sql`(${weddingHosts.role} <> 'owner' OR NOT EXISTS (SELECT 1 FROM ${weddings} seat_wedding WHERE seat_wedding.id = ${outerColumn(weddingHosts.weddingId)} AND seat_wedding.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM ${weddingHosts} other_owner WHERE other_owner.wedding_id = ${outerColumn(weddingHosts.weddingId)} AND other_owner.role = 'owner' AND other_owner.id NOT IN ${takenIds}))`;
  return { isListed, seatListed, seatMayGo };
}

/**
 * {@link replayRemoveSeats}'s writes, unsent: the guarded delete, the notice
 * rows of the listed seats now gone, and the read of the listed seats still
 * standing; none for no seats. A time in `queueEndingsAtMs` queues the end of
 * the loans of the seats that go, before the delete; null queues nothing.
 */
export function replayRemoveSeatsStage(
  db: Db,
  seats: ReadonlyArray<ReplaySeat>,
  queueEndingsAtMs: number | null,
): ReplayStage<ReplaySeatAnswer> {
  if (seats.length === 0) return { statements: [], answer: () => seatAnswer(0, []) };
  const { isListed, seatListed, seatMayGo } = seatPredicates(seats);
  const seatGoes = allOf(seatListed, seatMayGo);
  return {
    statements: [
      ...(queueEndingsAtMs === null ? [] : [queueLoanEndings(db, seatGoes, queueEndingsAtMs)]),
      db.delete(weddingHosts).where(seatGoes).returning({ weddingId: weddingHosts.weddingId }),
      db
        .delete(hostRsvpNotices)
        .where(
          allOf(
            isListed(
              outerColumn(hostRsvpNotices.weddingId),
              outerColumn(hostRsvpNotices.osnProfileId),
            ),
            sql`NOT EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(hostRsvpNotices.weddingId)} AND ${weddingHosts.osnProfileId} = ${outerColumn(hostRsvpNotices.osnProfileId)})`,
          ),
        ),
      db.select({ weddingId: weddingHosts.weddingId }).from(weddingHosts).where(seatListed),
    ],
    answer: (results) => {
      const [removed, , kept] = results.slice(-3);
      return seatAnswer(
        (removed as ReadonlyArray<unknown>).length,
        kept as ReadonlyArray<{ weddingId: string }>,
      );
    },
  };
}

/**
 * Takes each listed seat given before its own bound, with its notice row, and
 * no other seat: one whose `created_at` is before the second its `beforeMs`
 * rounds up to. A listed seat given since stays and is not named; it counts as
 * another owner. A listed owner seat stays when taking the
 * listed seats would leave a live wedding with no owner seat on the restored
 * rows: every owner seat there goes. The answer names each such wedding, for
 * the operator; seats below owner there still go. A seat already gone is
 * neither taken nor named.
 *
 * One batch ({@link replayRemoveSeatsStage}): the guarded delete, the notice
 * rows of the listed seats now gone, and a read of the listed seats still
 * standing, which after the guarded delete are the seats the guard kept. A
 * delete's `RETURNING` lists only the rows it deleted, so the read is what
 * tells a kept seat from one already gone. A dry run reads the listed seats
 * and the guard's answer for each, and writes nothing.
 */
export function replayRemoveSeats(input: {
  readonly seats: ReadonlyArray<ReplaySeat>;
  readonly dryRun: boolean;
  /** When, in Unix milliseconds, to queue the end of the seats' loans; null where the Musubi AI Worker is not expected. */
  readonly queueEndingsAtMs: number | null;
}): Effect.Effect<ReplaySeatAnswer, ReplayErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    if (!input.dryRun) {
      return yield* sendStage(
        "removeSeats",
        db,
        replayRemoveSeatsStage(db, input.seats, input.queueEndingsAtMs),
      );
    }
    if (input.seats.length === 0) return seatAnswer(0, []);
    const { seatListed, seatMayGo } = seatPredicates(input.seats);
    const rows = yield* replayQuery("removeSeats", () =>
      db
        .select({ weddingId: weddingHosts.weddingId, mayGo: sql<number>`${seatMayGo}` })
        .from(weddingHosts)
        .where(seatListed)
        .all(),
    );
    const kept = rows.filter((row) => Number(row.mayGo) !== 1);
    return seatAnswer(rows.length - kept.length, kept);
  }).pipe(
    Effect.tap(({ removed, wouldLeaveNoOwner }) =>
      Effect.annotateCurrentSpan({ removed, wouldLeaveNoOwner: wouldLeaveNoOwner.length }),
    ),
    Effect.withSpan("cire.deletion_replay.remove_seats", { attributes: { dry_run: input.dryRun } }),
  );
}

interface ReplayCleanUpInput {
  readonly accountId: string;
  readonly profileIds: ReadonlyArray<string>;
  readonly scope: "account" | "all_but_payout" | "host";
  readonly beforeMs: number;
  readonly wideBeforeMs: number;
  readonly untilMs: number;
}

const boundsOf = (input: ReplayCleanUpInput): CleanUpBounds => ({
  beforeS: secondsUpTo(input.beforeMs),
  wideBeforeS: secondsUpTo(input.wideBeforeMs),
  dayBeforeS: secondsUpTo(input.untilMs),
});

/**
 * {@link replayCleanUp}'s writes, unsent. Answers how many rows they changed,
 * a row two of them change counted twice.
 */
export function replayCleanUpStage(
  db: Db,
  input: ReplayCleanUpInput,
): ReplayStage<{ readonly changed: number }> {
  const { notices, rest } = cleanUpSteps(db, input, boundsOf(input));
  return {
    statements: [notices.write, ...rest.map((step) => step.write)],
    answer: (results) => ({
      changed: results.reduce<number>((sum, result) => sum + rowsChanged(result), 0),
    }),
  };
}

/**
 * The rest of the account's clean-up, as the live call's ran it
 * ({@link cleanUpSteps}), without the clean-up's own seat delete: the replay
 * takes the seats the records list. Nor does it end sessions or read what the
 * live call answered from; {@link replayEndSessions} ends sessions by the
 * records. The scopes are the live ones: `account` deletes the account's guest
 * account links, first clearing the "signed in" mark on the replies their
 * seats sent; `all_but_payout` does the same but keeps the record of who holds
 * a wedding's payout account where that holder still sits there as an owner;
 * `host` keeps the guest account links and vendor listing claims. A wedding's
 * deleter is cleared only once no seat of the profiles is left, as live
 * ({@link replayClearDeleters} clears it regardless).
 *
 * Each statement takes only rows written before a bound, the second it rounds
 * up to: `wideBeforeMs` for what `host` keeps (the guest links, their replies'
 * mark and the vendor listing claims), `beforeMs` for the rest. It tells a row
 * by `created_at`, a guest link by `linked_at` (and a reply's mark by the link
 * it came through), a redemption by `redeemed_at`, a notice row by
 * `updated_at` (each write of one sets it). The two budgets keep one row a
 * day, so theirs go by the restore's end (`untilMs`): each before that day. A
 * row written since its bound stays whole, though it names the account: an
 * account `cire_data_erased` leaves can link, be seated and write again. On an
 * older row, a value naming the account is cleared even when it was set since,
 * which no column dates.
 *
 * Answers how many rows its statements changed, a row two of them change
 * counted twice; a dry run answers how many they would change on the rows as
 * they stand, in one read, and writes nothing.
 */
export function replayCleanUp(
  input: ReplayCleanUpInput & { readonly dryRun: boolean },
): Effect.Effect<{ readonly changed: number }, ReplayErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    if (!input.dryRun) return yield* sendStage("cleanUp", db, replayCleanUpStage(db, input));
    const { notices, rest } = cleanUpSteps(db, input, boundsOf(input));
    const rows = yield* replayQuery("cleanUp", () =>
      db.all<{ changed: number }>(
        sql`SELECT ${sql.join(
          [notices, ...rest].map((step) => countOf(step.table, step.countWhere ?? step.where)),
          sql` + `,
        )} AS changed`,
      ),
    );
    return { changed: countIn(rows, "changed") };
  }).pipe(
    Effect.tap(({ changed }) => Effect.annotateCurrentSpan({ changed })),
    Effect.withSpan("cire.deletion_replay.clean_up", {
      attributes: { dry_run: input.dryRun, scope: input.scope },
    }),
  );
}

/**
 * What an `organiser_sessions` row is, by its id: `osr_` for one that marks
 * when a profile was last signed out everywhere, anything else for a session.
 */
export const sessionKind = sql`substr(${organiserSessions.id}, 1, 4)`;

const revokedBefore = (beforeMs: number): SQL =>
  sql`${organiserSessions.createdAt} < ${secondsUpTo(beforeMs)}`;

/** The revoke marks of `profileIds` made before the second `beforeMs` rounds up to. */
export const revokeMarksBefore = (profileIds: ReadonlyArray<string>, beforeMs: number): SQL =>
  allOf(
    inProfiles(organiserSessions.osnProfileId, profileIds),
    eq(sessionKind, "osr_"),
    revokedBefore(beforeMs),
  );

const sessionsOf = (profileIds: ReadonlyArray<string>, beforeMs: number): SQL =>
  sql`${inProfiles(organiserSessions.osnProfileId, profileIds)} AND ${anyOf(ne(sessionKind, "osr_"), revokedBefore(beforeMs))}`;

const deletersAmong = (profileIds: ReadonlyArray<string>, beforeMs: number): SQL =>
  allOf(
    inProfiles(weddings.deletedByOsnProfileId, profileIds),
    sql`${weddings.createdAt} < ${secondsUpTo(beforeMs)}`,
  );

/** {@link replayEndSessions}'s write, unsent; none for no profiles. */
export function replayEndSessionsStage(
  db: Db,
  profileIds: ReadonlyArray<string>,
  beforeMs: number,
): ReplayStage<number> {
  return profileIds.length === 0
    ? NOTHING_CHANGED
    : writeStage(db.delete(organiserSessions).where(sessionsOf(profileIds, beforeMs)));
}

/** {@link replayClearDeleters}'s write, unsent; none for no profiles. */
export function replayClearDeletersStage(
  db: Db,
  profileIds: ReadonlyArray<string>,
  beforeMs: number,
): ReplayStage<number> {
  return profileIds.length === 0
    ? NOTHING_CHANGED
    : writeStage(
        db
          .update(weddings)
          .set({ deletedByOsnProfileId: null })
          .where(deletersAmong(profileIds, beforeMs)),
      );
}

/**
 * The read of how many wedding deleters name one of `profileIds`: what
 * {@link replayClearDeleters} would clear. One statement; none for no profiles.
 */
export function replayDeletersNamingStage(
  db: Db,
  profileIds: ReadonlyArray<string>,
  beforeMs: number,
): ReplayStage<number> {
  return profileIds.length === 0
    ? NOTHING_CHANGED
    : countStage(db, weddings, deletersAmong(profileIds, beforeMs));
}

const byProfile = (
  stage: "endSessions" | "clearDeleters",
  build: (db: Db) => ReplayStage<number>,
): Effect.Effect<number, ReplayErasureError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const changed = yield* sendStage(stage, db, build(db));
    yield* Effect.annotateCurrentSpan({ changed });
    return changed;
  });

/**
 * Deletes the organiser sessions of `profileIds`, and the row that marks when
 * a profile's were last revoked (both key by profile) where that was before
 * the second `beforeMs` rounds up to: a later sign-out everywhere still
 * refuses the sessions it ended. Answers how many rows it deleted, or a dry
 * run how many it would. One statement.
 */
export function replayEndSessions(input: {
  readonly profileIds: ReadonlyArray<string>;
  readonly beforeMs: number;
  readonly dryRun: boolean;
}): Effect.Effect<number, ReplayErasureError, DbService> {
  return byProfile("endSessions", (db) =>
    !input.dryRun
      ? replayEndSessionsStage(db, input.profileIds, input.beforeMs)
      : input.profileIds.length === 0
        ? NOTHING_CHANGED
        : countStage(db, organiserSessions, sessionsOf(input.profileIds, input.beforeMs)),
  ).pipe(
    Effect.withSpan("cire.deletion_replay.end_sessions", { attributes: { dry_run: input.dryRun } }),
  );
}

/**
 * Clears every wedding deleter naming one of `profileIds`, without the live
 * clean-up's "no seat left" guard: a record that says the erasure finished
 * says the live call cleared them. It takes only weddings created before the
 * second `beforeMs` rounds up to: one created since keeps its deleter. Nothing
 * else on the row changes. Answers how many it cleared, or a dry run how many
 * it would. One statement.
 */
export function replayClearDeleters(input: {
  readonly profileIds: ReadonlyArray<string>;
  readonly beforeMs: number;
  readonly dryRun: boolean;
}): Effect.Effect<number, ReplayErasureError, DbService> {
  return byProfile("clearDeleters", (db) =>
    input.dryRun
      ? replayDeletersNamingStage(db, input.profileIds, input.beforeMs)
      : replayClearDeletersStage(db, input.profileIds, input.beforeMs),
  ).pipe(
    Effect.withSpan("cire.deletion_replay.clear_deleters", {
      attributes: { dry_run: input.dryRun },
    }),
  );
}

interface ReplayLinksInput {
  readonly accountId: string;
  readonly profileIds: ReadonlyArray<string>;
  readonly beforeMs: number;
}

const linksBefore = (input: ReplayLinksInput): SQL =>
  linksOf(input.accountId, input.profileIds, secondsUpTo(input.beforeMs));

/** What a replayed guest link removal did, counts only. */
export interface ReplayLinksAnswer {
  readonly removedLinks: number;
  readonly clearedReplies: number;
}

/** {@link replayRemoveGuestLinks}'s writes, unsent: the mark, then the links. */
export function replayRemoveGuestLinksStage(
  db: Db,
  input: ReplayLinksInput,
): ReplayStage<ReplayLinksAnswer> {
  const links = linksBefore(input);
  return {
    statements: [clearViaLinkFor(db, links), db.delete(guestAccountLinks).where(links)],
    answer: ([cleared, deleted]) => ({
      removedLinks: rowsChanged(deleted),
      clearedReplies: rowsChanged(cleared),
    }),
  };
}

/**
 * Clears the "signed in" mark on the replies the seats linked to the account
 * sent, then deletes the guest account links naming `accountId` or one of
 * `profileIds`, and nothing else: a link the restored rows hold for another
 * account stays, and so does one linked at or after the second `beforeMs`
 * rounds up to, with the mark on the replies sent through it. One batch, the
 * links last, as the live guest removal sends it
 * (`accountLinkService.removeForAccount`). Answers what it removed, or a dry
 * run what it would, in one read.
 */
export function replayRemoveGuestLinks(
  input: ReplayLinksInput & { readonly dryRun: boolean },
): Effect.Effect<ReplayLinksAnswer, ReplayErasureError, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    if (!input.dryRun) {
      return yield* sendStage("removeGuestLinks", db, replayRemoveGuestLinksStage(db, input));
    }
    const links = linksBefore(input);
    const rows = yield* replayQuery("removeGuestLinks", () =>
      db.all<{ removedLinks: number; clearedReplies: number }>(
        sql`SELECT ${countOf(guestAccountLinks, links)} AS removedLinks, ${countOf(rsvps, viaLinkRepliesWhere(db, links))} AS clearedReplies`,
      ),
    );
    return {
      removedLinks: countIn(rows, "removedLinks"),
      clearedReplies: countIn(rows, "clearedReplies"),
    };
  }).pipe(
    Effect.tap(({ removedLinks, clearedReplies }) =>
      Effect.annotateCurrentSpan({ removedLinks, clearedReplies }),
    ),
    Effect.withSpan("cire.deletion_replay.remove_guest_links", {
      attributes: { dry_run: input.dryRun },
    }),
  );
}
