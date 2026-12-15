import {
  emailConfirmationAsks,
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  type GuestMailKind,
  ownerNoticeBudget,
  weddings,
} from "@cire/db";
import { guestMailbox } from "@cire/guest-email";
import { jsonEachIn } from "@shared/db-utils";
import { and, asc, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

import { commitBatchResults, DbService, outerColumn } from "../db";
import type { Db } from "../db";
import { epochSeconds, weddingIsLive } from "../db/live-wedding";
import { type GuestLinkKeys, mailboxTag } from "../lib/guest-comms-links";
import { asksByHost, noticeBudgetDay, noticeBudgetKey } from "../lib/notice-budget";
import { bindsSeat, hashGuestEmail } from "./email-suppression";

/** A kind of guest email a caller sends; the confirmation is the pipeline's own. */
export type GuestCommsKind = Exclude<GuestMailKind, "address_confirmation">;

/**
 * Why a seat was not mailed. `repeat`: the same kind of email went to the same
 * guest within {@link REPEAT_WINDOW_S}. `changed`: the seat is no longer as it
 * was when the send read it (deleted, withdrawn, linked, another address).
 */
export type GuestCommsSkipReason =
  | "suppressed"
  | "host_preview"
  | "withdrawn"
  | "unconfirmed"
  | "same_address"
  | "repeat"
  | "changed";

/** Why a plan leaves a seat out; `changed` is only ever found as a row is written. */
export type PlannedSkipReason = Exclude<GuestCommsSkipReason, "changed">;

/**
 * How long, in seconds, one kind of email to one guest keeps a second send
 * from mailing them the same kind. Longer than any one send takes, so two
 * sends at once, or a retry of one that was cut off, mail nobody twice.
 */
export const REPEAT_WINDOW_S = 10 * 60;

const MAX_ASKS_PER_MAILBOX = 3;
const ASK_SPACING_S = 7 * 24 * 60 * 60;

/** Confirmation emails one host may cause in a UTC day, over all their weddings. */
export const ASKS_PER_HOST_PER_DAY = 1000;

/** Confirmation emails one mailbox gets in a UTC day, over every wedding. */
export const ASKS_PER_MAILBOX_PER_DAY = 5;

/**
 * Asks one host may make of one mailbox in a UTC day, over all their weddings,
 * so that no host uses up {@link ASKS_PER_MAILBOX_PER_DAY} alone.
 */
export const ASKS_PER_HOST_AND_MAILBOX_PER_DAY = 2;

/** True for an `email_confirmation_asks` row whose mailbox may not be asked again yet. */
export const askBlocked = (nowS: number): SQL =>
  or(
    gte(emailConfirmationAsks.requests, MAX_ASKS_PER_MAILBOX),
    sql`${emailConfirmationAsks.requestedAt} > ${nowS - ASK_SPACING_S}`,
  )!;

/** True for a `guest_comms_log` row that keeps its guest from the same kind of email. */
export const mailedRecently = (nowS: number): SQL =>
  and(
    inArray(guestCommsLog.result, ["unknown", "sent"]),
    sql`${guestCommsLog.createdAt} > ${nowS - REPEAT_WINDOW_S}`,
  )!;

/**
 * True for an `email_confirmations` row that counts for the `guests` row beside
 * it: one made later than the time the seat has to be confirmed from, if any.
 */
export const confirmsSeat: SQL = sql`${emailConfirmations.confirmedAt} > coalesce(${guests.emailConfirmAfter}, 0)`;

/** One seat of the households a send was given, as the plan reads it. */
export interface SeatRow {
  readonly guestId: string;
  readonly familyId: string;
  readonly weddingName: string;
  readonly host: number;
  readonly withdrawn: number;
  readonly email: string | null;
  readonly emailHash: string | null;
  readonly hostAdded: number;
  readonly suppressed: number;
  readonly confirmed: number;
  readonly recent: number;
  readonly osnAccountId: string | null;
  readonly accountKept: number;
  readonly accountEmail: string | null;
  readonly mailStopped: number;
}

const flag = (condition: SQL) => sql<number>`${condition}`.mapWith(Number);

const seatsQuery = (
  db: Db,
  request: { weddingId: string; kind: GuestCommsKind; households: readonly string[] | "all" },
  nowS: number,
  withAccountEmail: boolean,
) => {
  const scope: SQL[] = [eq(families.weddingId, request.weddingId), weddingIsLive];
  if (request.households !== "all") {
    scope.push(inArray(families.id, jsonEachIn([...request.households])));
  }
  // WARNING: a D1 batch keys a row by column name, so no two columns here may share one.
  return db
    .select({
      guestId: guests.id,
      familyId: guests.familyId,
      weddingName: weddings.displayName,
      host: flag(sql`${families.kind} = 'host'`),
      withdrawn: flag(sql`${families.deactivatedAt} is not null`),
      email: guests.email,
      emailHash: guests.emailHash,
      hostAdded: flag(sql`${guests.emailSource} = 'organiser_attested'`),
      suppressed: flag(
        sql`exists (select 1 from ${emailSuppressions} where ${emailSuppressions.weddingId} = ${outerColumn(families.weddingId)} and ${emailSuppressions.emailHash} = ${outerColumn(guests.emailHash)} and ${bindsSeat(outerColumn(guests.id))})`,
      ),
      confirmed: flag(sql`coalesce(${confirmsSeat}, 0)`),
      recent: flag(
        sql`exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${outerColumn(guests.id)} and ${guestCommsLog.kind} = ${request.kind} and ${mailedRecently(nowS)})`,
      ),
      osnAccountId: guestAccountLinks.osnAccountId,
      accountKept: flag(sql`${guestAccountLinks.accountEmail} is not null`),
      accountEmail: withAccountEmail ? guestAccountLinks.accountEmail : sql<null>`null`,
      mailStopped: flag(sql`${guestAccountLinks.mailStoppedAt} is not null`),
    })
    .from(guests)
    .innerJoin(families, eq(guests.familyId, families.id))
    .innerJoin(weddings, eq(families.weddingId, weddings.id))
    .leftJoin(
      emailConfirmations,
      and(
        eq(emailConfirmations.weddingId, families.weddingId),
        eq(emailConfirmations.emailHash, guests.emailHash),
      ),
    )
    .leftJoin(guestAccountLinks, eq(guestAccountLinks.guestId, guests.id))
    .where(and(...scope))
    .orderBy(asc(families.id), asc(guests.sortOrder), asc(guests.id));
};

/** What a send does with one seat. `via`: the seat is mailed at its linked account. */
export type Plan =
  | {
      readonly kind: "skip";
      readonly row: SeatRow;
      readonly via: boolean;
      readonly reason: PlannedSkipReason;
    }
  | {
      readonly kind: "mail";
      readonly row: SeatRow;
      readonly via: false;
      readonly address: { readonly email: string; readonly hash: string };
    }
  | { readonly kind: "mail"; readonly row: SeatRow; readonly via: true }
  | {
      readonly kind: "confirm";
      readonly row: SeatRow;
      readonly via: false;
      readonly address: { readonly email: string; readonly hash: string };
      readonly mailbox: string;
    };

/** Every seat's plan, in seat order, and the seats with nowhere to mail. */
export interface Planned {
  readonly plans: readonly Plan[];
  readonly noAddress: number;
  readonly weddingName: string;
}

const mailedByAccount = (row: SeatRow): boolean => row.accountKept === 1 || row.mailStopped === 1;

const mailsOwnAddress = (row: SeatRow): boolean => !mailedByAccount(row) && row.suppressed !== 1;

const householdAddress = (row: SeatRow): string => `${row.familyId}\n${row.emailHash}`;

function planSeats(
  rows: readonly SeatRow[],
  mailboxes: ReadonlyMap<string, string>,
  blocked: ReadonlySet<string>,
  usedUp: ReadonlySet<string>,
  asksLeft: number,
): Omit<Planned, "weddingName"> {
  const plans: Plan[] = [];
  const household = new Set<string>();
  const reached = new Set(
    rows.filter((row) => row.confirmed === 1 && mailsOwnAddress(row)).map(householdAddress),
  );
  const asked = new Set<string>();
  let noAddress = 0;
  for (const row of rows) {
    const via = mailedByAccount(row);
    const address =
      row.email === null || row.emailHash === null
        ? null
        : { email: row.email, hash: row.emailHash };
    const skip = (reason: PlannedSkipReason) => plans.push({ kind: "skip", row, via, reason });
    if (!via && address === null) noAddress += 1;
    else if (row.host === 1) skip("host_preview");
    else if (row.withdrawn === 1) skip("withdrawn");
    else if (via || address === null) {
      if (row.mailStopped === 1) skip("suppressed");
      else if (row.recent === 1) skip("repeat");
      else plans.push({ kind: "mail", row, via: true });
    } else if (row.suppressed === 1) skip("suppressed");
    else if (
      household.has(householdAddress(row)) ||
      (row.confirmed !== 1 && reached.has(householdAddress(row)))
    ) {
      skip("same_address");
    } else {
      household.add(householdAddress(row));
      const mailbox = mailboxes.get(row.guestId) ?? address.hash;
      if (row.confirmed === 1) {
        if (row.recent === 1) skip("repeat");
        else plans.push({ kind: "mail", row, via, address });
      } else if (
        asked.size < asksLeft &&
        !asked.has(mailbox) &&
        !blocked.has(mailbox) &&
        !usedUp.has(row.guestId)
      ) {
        asked.add(mailbox);
        plans.push({ kind: "confirm", row, via, address, mailbox });
      } else skip("unconfirmed");
    }
  }
  return { plans, noAddress };
}

async function mailboxHashes(
  weddingId: string,
  rows: readonly SeatRow[],
): Promise<ReadonlyMap<string, string>> {
  const respelt = rows.flatMap((row) => {
    if (row.email === null || row.confirmed === 1) return [];
    const mailbox = guestMailbox(row.email);
    return mailbox === row.email ? [] : [{ guestId: row.guestId, mailbox }];
  });
  return new Map(
    await Promise.all(
      respelt.map(async (r) => [r.guestId, await hashGuestEmail(weddingId, r.mailbox)] as const),
    ),
  );
}

async function seatsUsedUp(
  rows: readonly SeatRow[],
  hostOsnProfileId: string,
  budgetKeys: ReadonlySet<string>,
  keys: (() => Promise<GuestLinkKeys>) | null,
): Promise<ReadonlySet<string>> {
  if (keys === null || budgetKeys.size === 0) return new Set();
  const { mailbox } = await keys();
  const seats = await Promise.all(
    rows.map(async ({ guestId, email, confirmed }) =>
      email !== null &&
      confirmed !== 1 &&
      budgetKeys.has(noticeBudgetKey.asksBy(hostOsnProfileId, await mailboxTag(mailbox, email)))
        ? [guestId]
        : [],
    ),
  );
  return new Set(seats.flat());
}

/**
 * Read the seats of `request`'s households, the mailboxes the wedding may not
 * ask again yet, what is left of the host's asks for the day and the mailboxes
 * they have asked as often as they may, in one D1 call, and decide what a send
 * at `now` does with each seat. Writes nothing. A linked account's address is
 * read only for a send that can deliver.
 *
 * A mailbox's day over every wedding ({@link ASKS_PER_MAILBOX_PER_DAY}) is left
 * out: the plan is what a host's preview counts, and nothing a host sees may
 * turn on another wedding's asks.
 */
export function planGuestMail(
  request: {
    readonly weddingId: string;
    readonly kind: GuestCommsKind;
    readonly households: readonly string[] | "all";
    readonly hostOsnProfileId: string;
  },
  now: Date,
  keys: (() => Promise<GuestLinkKeys>) | null,
  withAccountEmail: boolean,
): Effect.Effect<Planned, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const nowS = epochSeconds(now);
    const day = noticeBudgetDay(now);
    const { hostOsnProfileId } = request;
    const [seats, blocked, spent, pairs] = yield* Effect.promise(() =>
      commitBatchResults(db, [
        seatsQuery(db, request, nowS, withAccountEmail),
        db
          .select({ mailbox: emailConfirmationAsks.mailboxHash })
          .from(emailConfirmationAsks)
          .where(and(eq(emailConfirmationAsks.weddingId, request.weddingId), askBlocked(nowS))),
        db
          .select({ sent: ownerNoticeBudget.sent })
          .from(ownerNoticeBudget)
          .where(
            and(
              eq(ownerNoticeBudget.key, noticeBudgetKey.asks(hostOsnProfileId)),
              eq(ownerNoticeBudget.day, day),
            ),
          ),
        db
          .select({ key: ownerNoticeBudget.key })
          .from(ownerNoticeBudget)
          .where(
            and(
              asksByHost(sql`${hostOsnProfileId}`),
              // WARNING: the `+` keeps SQLite off the index on `day`, which reads every mailbox asked today.
              sql`+${ownerNoticeBudget.day} = ${day}`,
              gte(ownerNoticeBudget.sent, ASKS_PER_HOST_AND_MAILBOX_PER_DAY),
            ),
          ),
      ]),
    );
    const rows = seats as readonly SeatRow[];
    const mailboxes = yield* Effect.promise(() => mailboxHashes(request.weddingId, rows));
    const usedUp = yield* Effect.promise(() =>
      seatsUsedUp(
        rows,
        hostOsnProfileId,
        new Set((pairs as readonly { key: string }[]).map((r) => r.key)),
        keys,
      ),
    );
    const planned = planSeats(
      rows,
      mailboxes,
      new Set((blocked as readonly { mailbox: string }[]).map((r) => r.mailbox)),
      usedUp,
      ASKS_PER_HOST_PER_DAY - ((spent as readonly { sent: number }[])[0]?.sent ?? 0),
    );
    return { ...planned, weddingName: rows[0]?.weddingName ?? "" };
  });
}
