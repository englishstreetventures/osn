import {
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  type GuestMailKind,
  weddings,
} from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, inArray, not, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { commitBatchResults, DbService, outerColumn } from "../db";
import type { Db } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import {
  ADDRESS_STOP,
  hashGuestEmail,
  isLinkStop,
  isUnsubscribe,
  isMailboxStop,
  mailboxKey,
  outdatedHashesQuery,
  rehashed,
  type Rehashed,
  stoppedByItsAccount,
  stoppedMailbox,
  storedAddressStops,
} from "./email-suppression";

/** A kind of guest email a caller sends; the confirmation is the pipeline's own. */
export type GuestCommsKind = Exclude<GuestMailKind, "address_confirmation">;

/**
 * Why a seat was not mailed. `repeat`: the same kind of email went to the same
 * guest within {@link REPEAT_WINDOW_S}. `changed`: the seat is no longer as it
 * was when the send read it (deleted, withdrawn, linked, another address).
 * `mailbox_limit`: the address, or the sender and the address, has had its
 * emails for the day; the hosts are not told. `sender_limit`: the sender has.
 */
export type GuestCommsSkipReason =
  | "suppressed"
  | "host_preview"
  | "withdrawn"
  | "unconfirmed"
  | "same_address"
  | "repeat"
  | "changed"
  | "mailbox_limit"
  | "sender_limit";

/** Why a plan leaves a seat out; the others are only ever found as a row is written. */
export type PlannedSkipReason = Exclude<
  GuestCommsSkipReason,
  "changed" | "mailbox_limit" | "sender_limit"
>;

/**
 * How long, in seconds, one kind of email to one guest keeps a second send
 * from mailing them the same kind. Longer than any one send takes, so two
 * sends at once, or a retry of one that was cut off, mail nobody twice.
 */
export const REPEAT_WINDOW_S = 10 * 60;

/**
 * The `guest_comms_log` reason of a seat whose email was held, as an unsubscribed
 * address's is, only by the stop of a linked account's own address. The hosts are
 * told of it as of an address nobody stopped (`shownByAddress`); the log keeps why.
 */
export const HELD_UNSHOWN = "account_stopped";

const ask = alias(guestCommsLog, "ask");

const OUTDATED_HASH_LENGTH = 64;

const askDidNotGo = sql`exists (select 1 from ${guestCommsLog} as ${sql.identifier("ask")} where ${ask.guestId} = ${guestCommsLog.guestId} and ${ask.kind} = 'address_confirmation' and ${ask.createdAt} = ${guestCommsLog.createdAt} and ${ask.result} not in ('sent', 'unknown'))`;

const codeStands = sql`(${guestCommsLog.kind} <> 'invite_live' or ${guestCommsLog.createdAt} > coalesce((select ${families.codeChangedAt} from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} where ${guests.id} = ${guestCommsLog.guestId}), 0))`;

/**
 * True for a `guest_comms_log` row that keeps its guest from the same kind of
 * email: one mailed, one over its mailbox's limit, which the hosts read as
 * mailed, and one {@link HELD_UNSHOWN} unless the request to confirm
 * that went in its stead did not go, as a mail that did not go keeps nobody. An
 * `invite_live` row keeps nobody once the household's code is replaced: the email
 * held the old one.
 */
export const mailedRecently = (nowS: number): SQL =>
  and(
    codeStands,
    sql`(${inArray(guestCommsLog.result, ["unknown", "sent"])} or (${guestCommsLog.result} = 'skipped' and ${guestCommsLog.reason} = ${HELD_UNSHOWN} and not ${askDidNotGo}) or (${guestCommsLog.result} = 'skipped' and ${guestCommsLog.reason} = ${"mailbox_limit" satisfies GuestCommsSkipReason}))`,
    sql`${guestCommsLog.createdAt} > ${nowS - REPEAT_WINDOW_S}`,
  )!;

/**
 * True for a `guest_comms_log` row that says a host sent to its household while
 * the guest list showed a seat that could be reached, whatever came of the email.
 * The one read of the log a host may be told of: it admits every result, every
 * limit and every reason a host is not told, so it says what the host did and
 * nothing of what followed. It leaves out what the guest list shows, and a send
 * made while delivery was off.
 */
export const sendReached: SQL = sql`(coalesce(${guestCommsLog.reason}, '') not in ('delivery_off', 'host_preview', 'withdrawn') and (${guestCommsLog.viaAccount} = 1 or coalesce(${guestCommsLog.reason}, '') not in ('suppressed', 'unconfirmed')))`;

/** One seat of the households a send was given, as the plan reads it. */
export interface SeatRow {
  readonly guestId: string;
  readonly familyId: string;
  /** Its household's claim code. */
  readonly familyCode: string;
  readonly weddingName: string;
  readonly weddingSlug: string;
  readonly host: number;
  readonly withdrawn: number;
  readonly email: string | null;
  readonly emailHash: string | null;
  readonly hostAdded: number;
  /** The bits of {@link ADDRESS_STOP} its own address has. */
  readonly stops: number;
  readonly recent: number;
  readonly osnAccountId: string | null;
  readonly linkedAtS: number | null;
  readonly accountKept: number;
  readonly silentlyStopped: number;
  /**
   * Its link stands: made with the notice that the emails go to the account, and
   * not stopped by that account. A host may be told of this much, and not of
   * whether cire has the account's address just now.
   */
  readonly linked: number;
  readonly accountEmail: string | null;
}

const flag = (condition: SQL) => sql<number>`${condition}`.mapWith(Number);

const has = (row: SeatRow, bit: number): boolean => (row.stops & bit) !== 0;

/** The seats a send reaches: whole households, or the one whose guest gave its address at `savedAt`. */
export type PlanScope =
  | { readonly households: readonly string[] | "all" }
  | { readonly guestId: string; readonly savedAt: Temporal.Instant };

/** What {@link planGuestMail} plans. */
export type PlanRequest = { readonly weddingId: string; readonly kind: GuestCommsKind } & PlanScope;

const seatsQuery = (db: Db, request: PlanRequest, nowS: number, withAccountEmail: boolean) => {
  const scope: SQL[] = [eq(families.weddingId, request.weddingId), weddingIsLive];
  if ("guestId" in request) {
    scope.push(
      eq(guests.id, request.guestId),
      eq(guests.emailSource, "guest"),
      eq(guests.emailConsentAt, sql`${toEpochSeconds(request.savedAt)}`),
    );
  } else if (request.households !== "all") {
    scope.push(inArray(families.id, jsonEachIn([...request.households])));
  }
  // WARNING: a D1 batch keys a row by column name, so no two columns here may share one.
  return db
    .select({
      guestId: guests.id,
      familyId: guests.familyId,
      familyCode: families.publicId,
      weddingName: weddings.displayName,
      weddingSlug: weddings.slug,
      host: flag(sql`${families.kind} = 'host'`),
      withdrawn: flag(sql`${families.deactivatedAt} is not null`),
      email: guests.email,
      emailHash: guests.emailHash,
      hostAdded: flag(sql`${guests.emailSource} = 'organiser_attested'`),
      stops: flag(storedAddressStops),
      recent: flag(
        sql`exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${outerColumn(guests.id)} and ${guestCommsLog.kind} = ${request.kind} and ${mailedRecently(nowS)})`,
      ),
      osnAccountId: guestAccountLinks.osnAccountId,
      linkedAtS: sql<number | null>`${guestAccountLinks.linkedAt}`.as("linked_at_s"),
      accountKept: flag(sql`${guestAccountLinks.accountEmail} is not null`),
      silentlyStopped: flag(
        sql`${guestAccountLinks.mailStoppedAt} is not null and not ${stoppedByItsAccount}`,
      ),
      linked: flag(
        sql`${guestAccountLinks.emailNoticeVersion} is not null and (${guestAccountLinks.mailStoppedAt} is null or not ${stoppedByItsAccount})`,
      ),
      accountEmail: withAccountEmail ? guestAccountLinks.accountEmail : sql<null>`null`,
    })
    .from(guests)
    .innerJoin(families, eq(guests.familyId, families.id))
    .innerJoin(weddings, eq(families.weddingId, weddings.id))
    .leftJoin(guestAccountLinks, eq(guestAccountLinks.guestId, guests.id))
    .where(and(...scope))
    .orderBy(asc(families.id), asc(guests.sortOrder), asc(guests.id));
};

/** An address one seat can be mailed at: its own, or its linked account's. */
export interface SeatAddress {
  readonly email: string;
  readonly hash: string;
  /** The account it belongs to, or null for the seat's own. */
  readonly osnAccountId: string | null;
}

/**
 * What a send does with one seat. `via`: the seat is mailed at its linked
 * account's address, or was until a stop of that address from an email to
 * somebody else stopped its link, or its link stands and neither it nor the
 * account has an address now (both `skip`, `suppressed`). A host is told of it
 * only that.
 *
 * `mail`: the email goes to `to`, which is null for an account's address not read.
 *
 * `hold`: the address is unsubscribed, from this seat or from the wedding, and
 * gets nothing, or a request to confirm in the name of the seat `asks`, to which
 * somebody has given it since. Where `shown`, the hosts are told that the guest
 * has to confirm (`unconfirmed`), and not whether a request went. Where not, only
 * the stop of a linked account's own address holds it, or the seat is `via`, and
 * the hosts are told of it as of an address nobody stopped.
 */
export type Plan = { readonly row: SeatRow; readonly via: boolean } & (
  | { readonly kind: "skip"; readonly reason: PlannedSkipReason }
  | { readonly kind: "mail"; readonly to: SeatAddress | null }
  | {
      readonly kind: "hold";
      readonly to: SeatAddress;
      readonly asks: SeatRow | null;
      readonly shown: boolean;
    }
);

/** Every seat's plan, in seat order, and how many seats have nowhere to mail. */
export interface Planned {
  readonly plans: readonly Plan[];
  readonly noAddress: number;
  readonly weddingName: string;
  /** Seats whose stored hash is older than its form, with the hash the plan took for each. */
  readonly rehash: readonly Rehashed[];
}

type Stop = "none" | "opted_out" | "stopped" | "until_confirmed" | "silent";

/** One seat with the address a send would mail and what stops it. */
export interface PlacedSeat {
  readonly row: SeatRow;
  readonly via: boolean;
  readonly to: SeatAddress | null;
  readonly stop: Stop;
}

interface Unsubscribed {
  readonly hash: string;
  readonly seat: string | null;
  readonly mailbox: number;
  readonly at: number;
}

const accountStop = (
  { guestId, linkedAtS }: SeatRow,
  rows: readonly Unsubscribed[] | undefined,
): Stop => {
  const linkedAt = linkedAtS ?? 0;
  const binding = (rows ?? []).filter(
    (r) => r.mailbox === 1 || (r.seat === null ? r.at <= linkedAt : r.seat === guestId),
  );
  if (binding.length === 0) return "none";
  return binding.every((r) => r.at <= linkedAt) ? "until_confirmed" : "stopped";
};

async function placeSeat(
  weddingId: string,
  row: SeatRow,
  emailHash: string | null,
  unsubscribed: ReadonlyMap<string, readonly Unsubscribed[]>,
): Promise<PlacedSeat> {
  const silent =
    row.silentlyStopped === 1 || (row.linked === 1 && row.accountKept === 0 && row.email === null);
  const via = row.accountKept === 1 || silent;
  const placed = (to: SeatAddress | null, stop: Stop) => ({ row, via, to, stop });
  if (silent) return placed(null, "silent");
  if (via) {
    if (row.accountEmail === null) return placed(null, "none");
    const hash = await hashGuestEmail(weddingId, row.accountEmail);
    return placed(
      { email: row.accountEmail, hash, osnAccountId: row.osnAccountId },
      accountStop(row, unsubscribed.get(mailboxKey(hash))),
    );
  }
  if (row.email === null || emailHash === null) return placed(null, "none");
  const to = { email: row.email, hash: emailHash, osnAccountId: null };
  return placed(
    to,
    has(row, ADDRESS_STOP.optedOut)
      ? "opted_out"
      : has(row, ADDRESS_STOP.unsubscribedSinceGiven)
        ? "stopped"
        : has(row, ADDRESS_STOP.unsubscribed)
          ? "until_confirmed"
          : "none",
  );
}

const addressAt = ({ row, to }: PlacedSeat): string => `${row.familyId}\n${to?.hash}`;

function planSeats(
  seats: readonly PlacedSeat[],
  ownSave: boolean,
): Pick<Planned, "plans" | "noAddress"> {
  const mailed = new Set(seats.filter((s) => !s.via && s.stop === "none").map(addressAt));
  const alone = (s: PlacedSeat) => s.via || (s.stop !== "none" && mailed.has(addressAt(s)));
  const sharing = Map.groupBy(
    seats.filter((s) => !alone(s)),
    addressAt,
  );
  const household = new Set<string>();
  const asked = new Set<string>();
  const plans: Plan[] = [];
  let noAddress = 0;
  for (const seat of seats) {
    const { row, via, to, stop } = seat;
    const address = addressAt(seat);
    const shared = !alone(seat);
    const skip = (reason: PlannedSkipReason) => plans.push({ row, via, kind: "skip", reason });
    if (!via && to === null) noAddress += 1;
    else if (row.host === 1) skip("host_preview");
    else if (row.withdrawn === 1) skip("withdrawn");
    else if (stop === "opted_out" || stop === "silent") skip("suppressed");
    else if (shared && household.has(address)) skip("same_address");
    else {
      if (shared) household.add(address);
      const shown = !via && stop !== "none" && has(row, ADDRESS_STOP.unsubscribedShown);
      if (row.recent === 1 && !shown && (via || !ownSave)) skip("repeat");
      else if (to === null || stop === "none") plans.push({ row, via, kind: "mail", to });
      else {
        const ofAddress = shared ? sharing.get(address)! : [seat];
        const given = ofAddress.find((s) => s.stop === "until_confirmed");
        const mailbox = mailboxKey(to.hash);
        const asks = given === undefined || asked.has(mailbox) ? null : given.row;
        if (asks !== null) asked.add(mailbox);
        plans.push({ row, via, kind: "hold", to, asks, shown });
      }
    }
  }
  return { plans, noAddress };
}

/** What {@link readSeats} reads. */
export interface SeatsRead extends Pick<Planned, "rehash"> {
  readonly seats: readonly PlacedSeat[];
}

/**
 * Read the seats of `request`'s households, with the stops that hold each, and the
 * addresses unsubscribed from the wedding, in one D1 call. Writes nothing. A linked
 * account's address is read only where `withAccountEmail`.
 */
export function readSeats(
  request: PlanRequest,
  now: Temporal.Instant,
  withAccountEmail: boolean,
): Effect.Effect<SeatsRead, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const some = "households" in request && request.households !== "all";
    const [read, unsubscribes, older] = yield* Effect.promise(() =>
      commitBatchResults(db, [
        seatsQuery(db, request, toEpochSeconds(now), withAccountEmail),
        db
          .select({
            hash: sql<string>`${stoppedMailbox}`.as("hash"),
            seat: emailSuppressions.guestId,
            mailbox: flag(isMailboxStop),
            at: sql<number>`${emailSuppressions.createdAt}`.as("at"),
          })
          .from(emailSuppressions)
          .where(
            and(
              eq(emailSuppressions.weddingId, request.weddingId),
              isUnsubscribe,
              not(isLinkStop),
              withAccountEmail ? undefined : sql`false`,
            ),
          ),
        ...(some ? [outdatedHashesQuery(db, request.weddingId)] : []),
      ]),
    );
    const rows = read as readonly SeatRow[];
    // DEFER: renews hashes until englishstreetventures/osn#2897 lands.
    const outdated = some
      ? (older as Parameters<typeof rehashed>[1])
      : rows.flatMap(({ guestId, email, emailHash }) =>
          email !== null && emailHash?.length === OUTDATED_HASH_LENGTH
            ? [{ guestId, email, stored: emailHash }]
            : [],
        );
    const rehash = yield* Effect.promise(() => rehashed(request.weddingId, outdated));
    const hashNow = new Map(rehash.map((r) => [r.guestId, r.hash]));
    const unsubscribed = Map.groupBy(unsubscribes as readonly Unsubscribed[], (r) => r.hash);
    const placed = yield* Effect.promise(() =>
      Promise.all(
        rows.map((row) =>
          placeSeat(
            request.weddingId,
            row,
            hashNow.get(row.guestId) ?? row.emailHash,
            unsubscribed,
          ),
        ),
      ),
    );
    return { seats: placed, rehash };
  });
}

/**
 * Decide what a send at `now` does with each seat {@link readSeats} finds, a
 * linked account's address read only where the send could deliver. An address that
 * is unsubscribed gets one thing, a request to confirm, and only when it was given
 * to the seat, or the account linked, after that: giving it again is what asks for
 * the emails. Whether its mailbox may be asked yet is for the send's own claim to
 * say.
 *
 * For the one seat whose guest has just saved an address, that address is mailed
 * however lately it was: the guest asked for it. A linked account's is not.
 */
export function planGuestMail(
  request: PlanRequest,
  now: Temporal.Instant,
  withAccountEmail: boolean,
): Effect.Effect<Planned, never, DbService> {
  return Effect.map(readSeats(request, now, withAccountEmail), ({ seats, rehash }) => ({
    ...planSeats(seats, "guestId" in request),
    rehash,
    weddingName: seats[0]?.row.weddingName ?? "",
  }));
}
