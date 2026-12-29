import { emailSuppressions, families, guestAccountLinks, guests, weddings } from "@cire/db";
import { guestMailbox } from "@cire/guest-email";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  not,
  notExists,
  or,
  type SQL,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Effect } from "effect";

import { bound, type Db, DbService, dbQuery, outerColumn } from "../db";

type Reason = typeof emailSuppressions.$inferSelect.reason;

const REMOVED_OWN = "guest_removed_own" satisfies Reason;
const UNSUBSCRIBED = "unsubscribed" satisfies Reason;
const ACCOUNT_STOPPED = "account_stopped" satisfies Reason;

const SEAT_STOP = sql.raw("'seat:'");

const isSeatStop = sql`substr(${emailSuppressions.emailHash}, 1, 5) = ${SEAT_STOP}`;

const isSeatOnly = sql`(${emailSuppressions.reason} = ${REMOVED_OWN} or ${isSeatStop})`;

/** True for an `email_suppressions` row that only a confirmation from its mailbox lifts. */
export const isUnsubscribe: SQL = inArray(emailSuppressions.reason, [
  UNSUBSCRIBED,
  ACCOUNT_STOPPED,
]);

const isWeddingUnsubscribe: SQL = eq(emailSuppressions.reason, UNSUBSCRIBED);

/**
 * True for an {@link isUnsubscribe} row made from an email to the mailbox it stops,
 * as a seat's own address or a linked account's: it binds the wedding.
 */
export const isMailboxStop: SQL = sql`(${isUnsubscribe} and not ${isSeatOnly})`;

/**
 * True for an `email_suppressions` row that an answer to the hosts about an address
 * may turn on: every one but the stop of a linked account's own address. The hosts
 * never see that address and can type any on a seat, so such an answer would say
 * whose account has it. They are told of the stop on the seat it came from.
 */
export const shownByAddress: SQL = sql`not (${emailSuppressions.reason} = ${ACCOUNT_STOPPED} and not ${isSeatStop})`;

const SEAT_ROW = [
  emailSuppressions.weddingId,
  emailSuppressions.emailHash,
  emailSuppressions.guestId,
];

/**
 * True for an `email_suppressions` row that suppresses its address for the
 * `guests` row beside it, which `column` refers to:
 *
 * - a row about one seat's own address, removed by the guest who typed it
 *   (`guest_removed_own`) or stopped with their linked account's emails
 *   ({@link seatStopKey}), binds the seat it names: nobody who reads that mailbox
 *   made it;
 * - one of those that names nobody binds a seat given the address since: by the
 *   hosts, or, for a stop, by anyone. Its guest was deleted, and may have been
 *   added again ({@link leaveSeatsStatement}), or the hosts had given the address.
 *   A seat that had the address before is not bound;
 * - any other row binds the wedding, whenever the address was given.
 */
export function bindsSeat(column: (c: AnySQLiteColumn) => SQL = (c) => sql`${c}`): SQL {
  return sql`(not ${isSeatOnly} or ${emailSuppressions.guestId} = ${column(guests.id)} or (${emailSuppressions.guestId} is null and (${isUnsubscribe} or ${column(guests.emailSource)} = 'organiser_attested') and ${column(guests.emailConsentAt)} >= ${emailSuppressions.createdAt}))`;
}

/** True for an `email_suppressions` row that keeps mail from the `guests` row an outer query reads, whatever its mailbox confirms. */
export const optsOutSeat: SQL = sql`(not ${isUnsubscribe} and ${bindsSeat(outerColumn)})`;

/** True for an `email_suppressions` row that keeps mail from the `guests` row an outer query reads until its mailbox confirms. */
export const unsubscribesSeat: SQL = sql`(${isUnsubscribe} and ${bindsSeat(outerColumn)})`;

/**
 * True for an `email_suppressions` row newer than the address of the `guests` row
 * an outer query reads: nobody has given the address since, so nobody has asked for its
 * emails and its mailbox is not asked to confirm.
 */
export const stoppedSinceGiven: SQL = sql`${emailSuppressions.createdAt} > coalesce(${outerColumn(guests.emailConsentAt)}, 0)`;

/**
 * True for an `email_suppressions` row that keeps mail from the address of the
 * linked account of the `guests` row beside it, the two joined. As
 * {@link bindsSeat}, with the link's time for the time the address was given. No
 * removal does: that is about the seat's own address.
 */
export const bindsAccount: SQL = sql`(${isUnsubscribe} and (${isMailboxStop} or ${emailSuppressions.guestId} = ${guests.id} or (${emailSuppressions.guestId} is null and ${guestAccountLinks.linkedAt} >= ${emailSuppressions.createdAt})))`;

const HASH_LENGTH = 64;

/** What the suppression list keys a removal by: the address as it is spelled, from its {@link hashGuestEmail}. */
export const addressKey = (hash: string): string => hash.slice(0, HASH_LENGTH);

/**
 * What the suppression list keys an unsubscribe by, and `email_confirmation_asks`
 * an ask: the address's mailbox, from its {@link hashGuestEmail}. Someone who
 * reads that mailbox made it. Never equal to an {@link addressKey}, so a seat's
 * removal and an unsubscribe are two rows.
 */
export const mailboxKey = (hash: string): string => hash.slice(-HASH_LENGTH);

/**
 * What the suppression list keys a stop of a seat's own address by, made from an
 * email to the account linked to that seat: its {@link mailboxKey}, marked,
 * since nobody who reads that mailbox asked for it.
 */
export const seatStopKey = (hash: string): string => `seat:${mailboxKey(hash)}`;

const LINK_MARK = sql.raw("'link:'");

/**
 * What the suppression list keys the row by that says an account's own email
 * stopped one of its links: the link's id, marked. No address is in it, so no
 * read of an address finds it, and no confirmation lifts it.
 */
export const linkStopKey = (linkId: string): string => `link:${linkId}`;

/** True for a row keyed by {@link linkStopKey}: about a link, never an address. */
export const isLinkStop: SQL = sql`substr(${emailSuppressions.emailHash}, 1, 5) = ${LINK_MARK}`;

/**
 * True where the `guest_account_links` row in scope was stopped from an email to
 * its own account ({@link linkStopKey}). Every other stopped link was stopped by
 * a stop of the address it kept, sent to somebody else, and the hosts are not
 * told of it.
 */
export const stoppedByItsAccount: SQL = sql`exists (select 1 from ${emailSuppressions} where ${emailSuppressions.weddingId} = ${guestAccountLinks.weddingId} and ${emailSuppressions.emailHash} = ${LINK_MARK} || ${guestAccountLinks.id})`;

/** Whether the `guests` row an outer query reads has a link its own account stopped. */
export const accountStoppedSeat: SQL = sql`exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${outerColumn(guests.id)} and ${guestAccountLinks.mailStoppedAt} is not null and ${stoppedByItsAccount})`;

const addressKeyOf = (hash: SQLWrapper): SQL =>
  sql`substr(${hash}, 1, ${sql.raw(`${HASH_LENGTH}`)})`;
const mailboxKeyOf = (hash: SQLWrapper): SQL => sql`substr(${hash}, ${sql.raw(`-${HASH_LENGTH}`)})`;
const seatStopKeyOf = (hash: SQLWrapper): SQL => sql`${SEAT_STOP} || ${mailboxKeyOf(hash)}`;

/** The {@link mailboxKey} of the mailbox an {@link isUnsubscribe} row stops. */
export const stoppedMailbox: SQL = mailboxKeyOf(emailSuppressions.emailHash);

const rowAddressKey = addressKeyOf(emailSuppressions.emailHash);

// WARNING: keep this a range on email_hash; a substr() comparison cannot use the index, and a lookup per seat then reads every row of the wedding.
const keyedByAddress = (key: SQLWrapper): SQL =>
  sql`(${emailSuppressions.emailHash} >= ${key} and ${emailSuppressions.emailHash} < ${key} || 'g')`;

const listedKey = sql`case when ${isSeatStop} then substr(${emailSuppressions.emailHash}, 6) else ${rowAddressKey} end`;

/**
 * True for an `email_suppressions` row of wedding `weddingId` of the address
 * `hash` stands for: a removal of that spelling, or an unsubscribe of any
 * spelling of its mailbox. A removal is matched by its {@link addressKey}, so one
 * whose hash is a whole `hashGuestEmail` matches too. Each half names the wedding,
 * so SQLite reads both through the index on `(wedding_id, email_hash)`.
 */
export const isRowOf = (weddingId: SQLWrapper | string, hash: SQLWrapper): SQL => {
  const ofWedding = sql`${emailSuppressions.weddingId} = ${weddingId}`;
  return sql`((${ofWedding} and ${keyedByAddress(addressKeyOf(hash))}) or (${ofWedding} and ${emailSuppressions.emailHash} in (${mailboxKeyOf(hash)}, ${seatStopKeyOf(hash)})))`;
};

/**
 * Whether the address of a `guests` row, in a query that joins it to
 * `families`, is on its wedding's suppression list in a row `why` picks.
 */
export const storedAddressListed = (why: SQL): SQL =>
  sql`exists (select 1 from ${emailSuppressions} where ${isRowOf(outerColumn(families.weddingId), outerColumn(guests.emailHash))} and ${why})`;

/** The bits {@link storedAddressStops} answers. */
export const ADDRESS_STOP = {
  /** A row {@link optsOutSeat}. */
  optedOut: 1,
  /** A row {@link unsubscribesSeat}. */
  unsubscribed: 2,
  /** One of those that is {@link shownByAddress}. */
  unsubscribedShown: 4,
  /** One of those {@link stoppedSinceGiven}. */
  unsubscribedSinceGiven: 8,
} as const;

/**
 * How the address of a `guests` row, in a query that joins it to `families`, is
 * on its wedding's suppression list, as the bits of {@link ADDRESS_STOP}: one
 * read of its rows where {@link storedAddressListed} would make one for each.
 */
export const storedAddressStops: SQL = (() => {
  const bit = (why: SQL, value: number) => sql`max(${why}) * ${sql.raw(String(value))}`;
  const bits = sql.join(
    [
      bit(optsOutSeat, ADDRESS_STOP.optedOut),
      bit(unsubscribesSeat, ADDRESS_STOP.unsubscribed),
      bit(sql`${unsubscribesSeat} and ${shownByAddress}`, ADDRESS_STOP.unsubscribedShown),
      bit(sql`${unsubscribesSeat} and ${stoppedSinceGiven}`, ADDRESS_STOP.unsubscribedSinceGiven),
    ],
    sql` + `,
  );
  return sql`coalesce((select ${bits} from ${emailSuppressions} where ${isRowOf(outerColumn(families.weddingId), outerColumn(guests.emailHash))}), 0)`;
})();

const addressUnsubscribedAway: SQL = sql`exists (select 1 from ${emailSuppressions} where ${emailSuppressions.guestId} = ${outerColumn(guests.id)} and ${isWeddingUnsubscribe})`;

/**
 * `ofAddress` for a `guests` row with an address, and otherwise whether an
 * unsubscribe took it away: one names a seat only until its guest gives another
 * address or removes one ({@link leaveUnsubscribesStatement}).
 */
export const unsubscribedSeat = (ofAddress: SQL): SQL =>
  sql`case when ${outerColumn(guests.emailHash)} is null then ${addressUnsubscribedAway} else ${ofAddress} end`;

const ENCODER = new TextEncoder();

/** The SHA-256 of `text`'s UTF-8 bytes, in lower-case hex. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The {@link mailboxKey} half of {@link hashGuestEmail}: the SHA-256 of
 * `weddingId + ":mailbox;" + guestMailbox(address)`, in lower-case hex. No valid
 * address holds a `;`, so no address's own key can equal it.
 */
export const mailboxHash = (weddingId: string, address: string): Promise<string> =>
  sha256Hex(`${weddingId}:mailbox;${guestMailbox(address)}`);

/**
 * What stands for `address`, in its stored (normalised) form, in a wedding: the
 * SHA-256 of `weddingId + ":" + address` ({@link addressKey}), then its
 * {@link mailboxHash} ({@link mailboxKey}), each in lower-case hex. Keyed by the
 * wedding so one
 * person's rows in two weddings do not share a value without a candidate
 * address to test. Not a secret: anyone holding a candidate address can test
 * it, so it is pseudonymous personal data — and a DSAR finds a guest's rows by
 * hashing their address the same way. Written to `guests.email_hash` with the
 * address, so reads never hash.
 */
export async function hashGuestEmail(weddingId: string, address: string): Promise<string> {
  const keys = await Promise.all([
    sha256Hex(`${weddingId}:${address}`),
    mailboxHash(weddingId, address),
  ]);
  return keys.join("");
}

/** A seat whose `guests.email_hash` was written before hashes named the mailbox, and its hash now. */
export interface Rehashed {
  readonly guestId: string;
  readonly stored: string;
  readonly hash: string;
}

/** The wedding's seats whose stored hash lacks its {@link mailboxKey}, for {@link rehashed}. */
export const outdatedHashesQuery = (db: Db, weddingId: string) =>
  db
    .select({
      guestId: guests.id,
      email: sql<string>`${guests.email}`.as("email"),
      stored: sql<string>`${guests.emailHash}`.as("stored"),
    })
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(
      and(
        eq(families.weddingId, weddingId),
        isNotNull(guests.email),
        sql`length(${guests.emailHash}) = ${HASH_LENGTH}`,
      ),
    );

/** {@link outdatedHashesQuery}'s rows, hashed again. */
export const rehashed = (
  weddingId: string,
  rows: Awaited<ReturnType<typeof outdatedHashesQuery>>,
): Promise<readonly Rehashed[]> =>
  Promise.all(
    rows.map(async ({ guestId, email, stored }) => ({
      guestId,
      stored,
      hash: await hashGuestEmail(weddingId, email),
    })),
  );

/** Store what {@link rehashed} answers, on each seat that still holds the older hash. */
export function rehashStatement(db: Db, seats: readonly Rehashed[]): BatchItem<"sqlite"> {
  const rows = JSON.stringify(seats.map((s) => [s.guestId, s.stored, s.hash]));
  return db
    .update(guests)
    .set({
      emailHash: sql`(select json_extract(value, '$[2]') from json_each(${rows}) where json_extract(value, '$[0]') = ${guests.id})`,
    })
    .where(
      sql`(${guests.id}, ${guests.emailHash}) in (select json_extract(value, '$[0]'), json_extract(value, '$[1]') from json_each(${rows}))`,
    );
}

function suppressHeldStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Temporal.Instant },
  reason: SQL,
  only?: SQL,
): BatchItem<"sqlite"> {
  return db
    .insert(emailSuppressions)
    .select(
      db
        .select({
          id: bound(crypto.randomUUID(), emailSuppressions.id),
          weddingId: bound(row.weddingId, emailSuppressions.weddingId),
          emailHash: addressKeyOf(guests.emailHash).as("email_hash"),
          guestId: sql`${guests.id}`.as("guest_id"),
          reason: reason.as("reason"),
          createdAt: bound(row.now, emailSuppressions.createdAt),
        })
        .from(guests)
        .where(and(eq(guests.id, row.guestId), isNotNull(guests.emailHash), only)),
    )
    .onConflictDoUpdate({
      target: SEAT_ROW,
      set: { reason: sql`excluded.reason`, createdAt: sql`excluded.created_at` },
      setWhere: eq(emailSuppressions.reason, REMOVED_OWN),
    });
}

/**
 * Take `guestId` off every unsubscribe that took an address away from it, but
 * that of the mailbox `keeping` is the hash of, when given, in the batch in which
 * its guest removes or replaces their address. The unsubscribe stays, under no
 * seat, as it does once its guest is deleted, so it is not taken for why that seat
 * has no address. `only`, when given, narrows it to a seat that matches it.
 */
export function leaveUnsubscribesStatement(
  db: Db,
  row: { weddingId: string; guestId: string; keeping?: string },
  only?: SQL,
): BatchItem<"sqlite"> {
  return db
    .update(emailSuppressions)
    .set({ guestId: null })
    .where(
      and(
        eq(emailSuppressions.weddingId, row.weddingId),
        eq(emailSuppressions.guestId, row.guestId),
        isWeddingUnsubscribe,
        row.keeping === undefined
          ? undefined
          : ne(emailSuppressions.emailHash, mailboxKey(row.keeping)),
        only === undefined
          ? undefined
          : inArray(
              emailSuppressions.guestId,
              db.select({ id: guests.id }).from(guests).where(only),
            ),
      ),
    );
}

/**
 * Move the time of each row that binds one of these seats alone to `now`, in the
 * batch that deletes their guests, ahead of the delete. From then on the row
 * names nobody and binds a seat given the address since ({@link bindsSeat}): since
 * the delete, so a guest who was given it in between keeps their emails.
 */
export function leaveSeatsStatement(
  db: Db,
  seats: { weddingId: string; guestIds: readonly string[] },
  now: Temporal.Instant,
): BatchItem<"sqlite"> {
  return db
    .update(emailSuppressions)
    .set({ createdAt: now })
    .where(
      and(
        eq(emailSuppressions.weddingId, seats.weddingId),
        inArray(emailSuppressions.guestId, jsonEachIn([...seats.guestIds])),
        isSeatOnly,
      ),
    );
}

/**
 * Record that `guestId` withdrew the address its row holds now, in the batch
 * that clears it. An address the hosts added becomes the wedding's opt-out
 * (`reason = 'guest_removed'`): the guest's word against the hosts'
 * attestation. An address the guest gave themselves binds this seat alone
 * (`guest_removed_own`). Who added it is read from the row's source when
 * the batch runs, which stays `organiser_attested` when the attesting
 * organiser's id has gone.
 *
 * `only`, when given, narrows it to a row that also matches it, as the clearing
 * statement's own guard does.
 */
export function suppressCurrentStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Temporal.Instant },
  only?: SQL,
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`case when ${guests.emailSource} = ${"organiser_attested"} then ${"guest_removed"} else ${"guest_removed_own"} end`,
    only,
  );
}

/**
 * Record that `guestId` corrected away the address its row holds now, in the
 * batch that replaces it, when the hosts added that address and it is not the
 * one replacing it (`reason = 'guest_corrected'`): the guest has said it is
 * wrong, so a later sheet or revert that puts it back is warned about or
 * skipped like a removal. A guest replacing their own address records nothing.
 */
export function suppressReplacedStatement(
  db: Db,
  row: { weddingId: string; guestId: string; replacementHash: string; now: Temporal.Instant },
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`${"guest_corrected"}`,
    and(
      eq(guests.emailSource, "organiser_attested"),
      ne(addressKeyOf(guests.emailHash), addressKey(row.replacementHash)),
    ),
  );
}

/** The columns of `guests` that hold an address and its record, all empty. */
export const NO_ADDRESS = {
  email: null,
  emailHash: null,
  emailSource: null,
  emailConsentAt: null,
  emailConsentVersion: null,
  emailAttestedByOsnProfileId: null,
} as const;

/** Every address a link of the wedding keeps, one row for each spelling. */
export const keptSpellingsQuery = (db: Db, weddingId: string) =>
  db
    .selectDistinct({
      accountEmail: sql<string>`${guestAccountLinks.accountEmail}`.as("account_email"),
    })
    .from(guestAccountLinks)
    .where(
      and(eq(guestAccountLinks.weddingId, weddingId), isNotNull(guestAccountLinks.accountEmail)),
    );

/** The spellings among {@link keptSpellingsQuery}'s rows of the mailbox `mailbox` is the {@link mailboxKey} of. */
export const keptSpellings = async (
  rows: ReadonlyArray<{ readonly accountEmail: string }>,
  weddingId: string,
  mailbox: string,
): Promise<string[]> => {
  const kept = await Promise.all(
    rows.map(async ({ accountEmail }) =>
      (await mailboxHash(weddingId, accountEmail)) === mailbox ? [accountEmail] : [],
    ),
  );
  return kept.flat();
};

/** What one unsubscribe takes from a wedding. */
interface Unsubscribe {
  readonly weddingId: string;
  /** The {@link mailboxKey} of each address it takes off the wedding. */
  readonly mailboxes: readonly string[];
  /** Each spelling of `mailboxes` that a link of the wedding kept when read. A link that keeps one of them when the batch runs stops. */
  readonly spellings: readonly string[];
  /** The account it stops, when it came from an email to one. */
  readonly osnAccountId: string | null;
}

/**
 * True for a `guests` row whose address a replay after a restore takes as one
 * the record it applies found: any but one the guest gave themselves at or
 * after `keepFrom`, the second after the record, which is the guest's own
 * later choice. An address the hosts gave is taken whenever they gave it: no
 * column dates it.
 */
export const restoredAddress = (keepFrom: Temporal.Instant): SQL =>
  or(
    isNull(guests.emailSource),
    ne(guests.emailSource, "guest"),
    isNull(guests.emailConsentAt),
    lt(guests.emailConsentAt, keepFrom),
  )!;

/** What one {@link unsubscribeStatements} batch did, read from its answers. */
export interface UnsubscribeAnswer {
  /** Whether the wedding stands: false when it is gone, and nothing was written. */
  readonly stands: boolean;
  /** Rows written, addresses cleared and links stopped: every change but a time moved on. */
  readonly changed: number;
  /** Rows any of its writes changed, a time moved on included. */
  readonly written: number;
}

/** {@link unsubscribeStatements}' batch, and how to read its answers. */
export interface UnsubscribeBatch {
  readonly statements: BatchItem<"sqlite">[];
  readonly answer: (results: readonly unknown[]) => UnsubscribeAnswer;
}

/**
 * Unsubscribe mailboxes from a wedding's emails, in one batch, keeping each
 * hash in a row that nothing but a confirmation from it lifts
 * ({@link confirmAddressStatement}). A link that keeps one of `spellings` loses
 * it and takes no other (`mail_stopped_at`).
 *
 * From an email to an address on the guest list: each mailbox is taken off every
 * seat that has it, however spelled there, and the seat is named on an
 * `unsubscribed` row of its own. A mailbox no seat had, and that has no row the
 * hosts are told of, gets one under no seat. Nothing names the seats of the links
 * it stops.
 *
 * From an email to an account: no seat loses an address, and no row the hosts are
 * told of names one but the account's own. The mailbox gets an `account_stopped`
 * row under no seat where it has no row, which holds every seat's mail to it and
 * tells the hosts nothing. Every link of the account in the wedding stops, with a
 * row of its own ({@link linkStopKey}). Its seats keep any address of their own,
 * stopped for that seat alone ({@link seatStopKey}), and, for one the hosts gave,
 * for each seat given it later: a row of its own under no seat, at each stop since
 * it was given, so the time an earlier one binds from stands.
 *
 * A repeat moves the time on, so a confirmation link sent before it lifts
 * nothing; no time moves back, so a replay at an earlier `now` leaves a later
 * one. Each row is written once and its time moved by a statement of its own,
 * so {@link UnsubscribeAnswer.changed} counts only what a repeat does not do.
 *
 * `replay`, for a replay of the unsubscribe after a restore, leaves what was
 * done at or after `keepFrom`, the second after the unsubscribe: a seat's
 * address its guest gave then ({@link restoredAddress}), and a link made then,
 * which only its guest can have made.
 */
export function unsubscribeStatements(
  db: Db,
  { weddingId, mailboxes, spellings, osnAccountId }: Unsubscribe,
  now: Temporal.Instant,
  replay?: { readonly keepFrom: Temporal.Instant },
): UnsubscribeBatch {
  const ofWedding = inArray(
    guests.familyId,
    db.select({ id: families.id }).from(families).where(eq(families.weddingId, weddingId)),
  );
  const held = and(
    inArray(mailboxKeyOf(guests.emailHash), jsonEachIn([...mailboxes])),
    ofWedding,
    replay === undefined ? undefined : restoredAddress(replay.keepFrom),
  );
  const linksOfWedding = and(
    eq(guestAccountLinks.weddingId, weddingId),
    replay === undefined ? undefined : lt(guestAccountLinks.linkedAt, replay.keepFrom),
  );
  const keptSpelling = and(
    linksOfWedding,
    inArray(guestAccountLinks.accountEmail, jsonEachIn([...spellings])),
  );
  const noRow = (hash: SQL, why?: SQL) =>
    notExists(
      db
        .select({ one: sql`1` })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.weddingId, weddingId),
            eq(emailSuppressions.emailHash, hash),
            why,
          ),
        ),
    );
  const row = (emailHash: SQL, guestId: SQL, reason: Reason) => ({
    id: sql`lower(hex(randomblob(16)))`.as("id"),
    weddingId: bound(weddingId, emailSuppressions.weddingId),
    emailHash: emailHash.as("email_hash"),
    guestId: guestId.as("guest_id"),
    reason: bound(reason, emailSuppressions.reason),
    createdAt: bound(now, emailSuppressions.createdAt),
  });
  const ofGuests = (emailHash: SQL, guestId: SQL, reason: Reason, seats: SQL | undefined) =>
    db.insert(emailSuppressions).select(
      db
        .select(row(emailHash, guestId, reason))
        .from(guests)
        .where(seats),
    );
  const thisWedding = db
    .select({ id: weddings.id })
    .from(weddings)
    .where(eq(weddings.id, weddingId));
  const earlier = lt(emailSuppressions.createdAt, now);
  const moveTimes = db
    .update(emailSuppressions)
    .set({ createdAt: now })
    .where(
      and(
        eq(emailSuppressions.weddingId, weddingId),
        inArray(emailSuppressions.emailHash, jsonEachIn([...mailboxes])),
        earlier,
      ),
    );
  const moveSeatRows = (pairs: SQLWrapper) =>
    db
      .update(emailSuppressions)
      .set({ createdAt: now })
      .where(
        and(
          eq(emailSuppressions.weddingId, weddingId),
          sql`(${emailSuppressions.emailHash}, ${emailSuppressions.guestId}) in ${pairs}`,
          earlier,
        ),
      );
  const noSeatRow = (reason: Reason, why?: SQL) =>
    db.insert(emailSuppressions).select(
      db
        .select(row(sql`value`, sql`null`, reason))
        .from(sql`json_each(${JSON.stringify(mailboxes)})`)
        .where(and(sql`exists ${thisWedding}`, noRow(sql`value`, why))),
    );
  const stop = (links: SQL | undefined) =>
    db.update(guestAccountLinks).set({ accountEmail: null, mailStoppedAt: now }).where(links);
  const batch = (
    statements: BatchItem<"sqlite">[],
    substantive: readonly number[],
  ): UnsubscribeBatch => ({
    statements: [...statements, thisWedding],
    answer: (results) => ({
      stands: (results.at(-1) as unknown[]).length > 0,
      changed: substantive.reduce((sum, i) => sum + rowsChanged(results[i]), 0),
      written: results.slice(0, -1).reduce<number>((sum, r) => sum + rowsChanged(r), 0),
    }),
  });
  if (osnAccountId === null) {
    // WARNING: the order counts: the rows that name seats are read off the addresses the clear takes.
    return batch(
      [
        moveTimes,
        ofGuests(
          mailboxKeyOf(guests.emailHash),
          sql`${guests.id}`,
          UNSUBSCRIBED,
          held,
        ).onConflictDoNothing({ target: SEAT_ROW }),
        noSeatRow(UNSUBSCRIBED, shownByAddress),
        db
          .update(guests)
          .set({ ...NO_ADDRESS, updatedAt: now })
          .where(held),
        stop(keptSpelling),
      ],
      [1, 2, 3, 4],
    );
  }
  const ofAccount = and(linksOfWedding, eq(guestAccountLinks.osnAccountId, osnAccountId));
  const keepsAnother = and(
    isNotNull(guests.emailHash),
    inArray(
      guests.id,
      db.select({ id: guestAccountLinks.guestId }).from(guestAccountLinks).where(ofAccount),
    ),
  );
  const linkRow = sql`${LINK_MARK} || ${guestAccountLinks.id}`;
  const stopped = or(keptSpelling, ofAccount);
  // WARNING: the order counts: each time moves after its row is written, and after the no-seat stop, which reads the time of the seat's own row.
  return batch(
    [
      moveTimes,
      noSeatRow(ACCOUNT_STOPPED),
      ofGuests(
        seatStopKeyOf(guests.emailHash),
        sql`null`,
        ACCOUNT_STOPPED,
        and(
          keepsAnother,
          eq(guests.emailSource, "organiser_attested"),
          noRow(
            seatStopKeyOf(outerColumn(guests.emailHash)),
            sql`${emailSuppressions.guestId} = ${outerColumn(guests.id)} and ${emailSuppressions.createdAt} >= ${outerColumn(guests.emailConsentAt)}`,
          ),
        ),
      ),
      ofGuests(
        seatStopKeyOf(guests.emailHash),
        sql`${guests.id}`,
        ACCOUNT_STOPPED,
        keepsAnother,
      ).onConflictDoNothing({ target: SEAT_ROW }),
      moveSeatRows(
        db
          .select({ hash: seatStopKeyOf(guests.emailHash).as("hash"), id: guests.id })
          .from(guests)
          .where(keepsAnother),
      ),
      db
        .insert(emailSuppressions)
        .select(
          db
            .select(row(linkRow, sql`${guestAccountLinks.guestId}`, ACCOUNT_STOPPED))
            .from(guestAccountLinks)
            .where(ofAccount),
        )
        .onConflictDoNothing({ target: SEAT_ROW }),
      moveSeatRows(
        db
          .select({ hash: linkRow.as("hash"), id: guestAccountLinks.guestId })
          .from(guestAccountLinks)
          .where(ofAccount),
      ),
      stop(
        and(
          stopped,
          or(isNull(guestAccountLinks.mailStoppedAt), isNotNull(guestAccountLinks.accountEmail)),
        ),
      ),
      db
        .update(guestAccountLinks)
        .set({ mailStoppedAt: now })
        .where(
          and(
            stopped,
            isNull(guestAccountLinks.accountEmail),
            lt(guestAccountLinks.mailStoppedAt, now),
          ),
        ),
    ],
    [1, 2, 3, 5, 7],
  );
}

/**
 * Lift the stops of the mailbox a confirmation link was sent to, in the name of
 * `guestId`, asked for at `askedAt`: every unsubscribe it has, whichever seat it
 * names. A stop of one seat's own address ({@link seatStopKey}) only when it is
 * `guestId`'s or names no seat: another seat's stop came from its account, and
 * stays until that seat is asked. Not one made since, or in that same second,
 * which the link knew nothing of.
 */
export function confirmAddressStatement(
  db: Db,
  { weddingId, emailHash, guestId }: { weddingId: string; emailHash: string; guestId: string },
  askedAt: Temporal.Instant,
): BatchItem<"sqlite"> {
  return db
    .delete(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.weddingId, weddingId),
        inArray(emailSuppressions.emailHash, [mailboxKey(emailHash), seatStopKey(emailHash)]),
        isUnsubscribe,
        or(
          not(isSeatStop),
          isNull(emailSuppressions.guestId),
          eq(emailSuppressions.guestId, guestId),
        ),
        lt(emailSuppressions.createdAt, askedAt),
      ),
    );
}

/** Whether the seat `guestId` holds the address `emailHash` when the statement runs. */
export const seatHolds = ({
  guestId,
  emailHash,
}: {
  readonly guestId: string;
  readonly emailHash: string;
}): SQL =>
  sql`exists (select 1 from ${guests} where ${outerColumn(guests.id)} = ${guestId} and ${outerColumn(guests.emailHash)} = ${emailHash})`;

/**
 * Undo the opt-outs of an address that `guestId` has just given again, in the
 * batch that stores it: the one that seat made, and one that binds the wedding
 * whose own guest has been deleted, since nobody else is left to undo it.
 * Another guest's opt-out stays theirs to undo, and an unsubscribe stays until
 * the mailbox confirms ({@link confirmAddressStatement}). Nothing is undone
 * unless the seat holds the address by then ({@link seatHolds}).
 */
export function undoOptOutStatement(
  db: Db,
  row: { weddingId: string; emailHash: string; guestId: string },
): BatchItem<"sqlite"> {
  return db
    .delete(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.weddingId, row.weddingId),
        keyedByAddress(sql`${addressKey(row.emailHash)}`),
        not(isUnsubscribe),
        or(
          eq(emailSuppressions.guestId, row.guestId),
          and(isNull(emailSuppressions.guestId), not(isSeatOnly)),
        ),
        seatHolds(row),
      ),
    );
}

/**
 * Whether `guestId` removed this address, or lost it to an unsubscribe. One read of at most one
 * row.
 */
export function holdsOwnOptOut(row: {
  weddingId: string;
  emailHash: string;
  guestId: string;
}): Effect.Effect<boolean, never, DbService> {
  return Effect.gen(function* () {
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({ one: sql<number>`1`.mapWith(Number) })
        .from(emailSuppressions)
        .where(
          and(
            isRowOf(row.weddingId, sql`${row.emailHash}`),
            eq(emailSuppressions.guestId, row.guestId),
          ),
        )
        .limit(1)
        .all(),
    );
    return rows.length > 0;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}

/**
 * Why mail to an address is held back, as the hosts are told it: the one that
 * decides when there are two, since an `opted_out` address is not even asked to
 * confirm. `unsubscribed`: the next send asks its mailbox to confirm.
 */
export type Suppression = "unsubscribed" | "opted_out";

/** The suppression list's answer for some addresses, seat by seat. */
interface Suppressions {
  /**
   * What holds back mail to the address hashed `hash` once the hosts give it
   * to `guestId`'s seat, or null: {@link bindsSeat}'s rows for it that are
   * {@link shownByAddress}.
   */
  readonly of: (hash: string, guestId: string) => Suppression | null;
}

const NOTHING_SUPPRESSED: Suppressions = { of: () => null };

const LISTED = sql.identifier("listed");

/**
 * The suppression list for `hashes`. One read, bounded by the hashes asked
 * about (they ride as one bound parameter) and the seats that have a row for each,
 * none for an empty list: a range on the index for each key, so a removal whose
 * row holds a whole `hashGuestEmail` is found too. A row that names one of the
 * guests `leaving`, whom the caller is about to delete, answers for every seat, as
 * it does once it names nobody.
 */
export function suppressedAmong(
  weddingId: string,
  hashes: readonly string[],
  leaving: ReadonlySet<string> = new Set(),
): Effect.Effect<Suppressions, never, DbService> {
  return Effect.gen(function* () {
    if (hashes.length === 0) return NOTHING_SUPPRESSED;
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          hash: sql<string>`${listedKey}`.as("hash"),
          seat: sql<string | null>`case when ${isSeatOnly} then ${emailSuppressions.guestId} end`,
          why: sql<Suppression>`case when ${isUnsubscribe} then 'unsubscribed' else 'opted_out' end`,
        })
        .from(
          sql`json_each(${JSON.stringify([...new Set(hashes.flatMap((h) => [addressKey(h), mailboxKey(h), seatStopKey(h)]))])}) as ${LISTED} cross join ${emailSuppressions}`,
        )
        .where(
          and(
            eq(emailSuppressions.weddingId, weddingId),
            keyedByAddress(sql`${LISTED}.value`),
            shownByAddress,
          ),
        )
        .all(),
    );
    const list = new Set(
      rows.map(
        (r) => `${r.why}\n${r.hash}\n${r.seat === null || leaving.has(r.seat) ? "" : r.seat}`,
      ),
    );
    const listed = (why: Suppression, key: string, guestId: string) =>
      list.has(`${why}\n${key}\n`) || list.has(`${why}\n${key}\n${guestId}`);
    const answer: Suppressions = {
      of: (hash, guestId) => {
        if (listed("opted_out", addressKey(hash), guestId)) return "opted_out";
        return listed("unsubscribed", mailboxKey(hash), guestId) ? "unsubscribed" : null;
      },
    };
    return answer;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}
