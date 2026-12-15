import {
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guests,
  SEAT_ONLY_SUPPRESSIONS,
  weddings,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Effect } from "effect";

import { bound, type Db, DbService, dbQuery } from "../db";

const SEAT_ONLY: ReadonlySet<string> = new Set(SEAT_ONLY_SUPPRESSIONS);

const seatOnly = (reason: SQL): SQL => sql`${reason} in ${[...SEAT_ONLY_SUPPRESSIONS]}`;

const SEAT_ROW = [
  emailSuppressions.weddingId,
  emailSuppressions.emailHash,
  emailSuppressions.guestId,
];

/**
 * True for an `email_suppressions` row that suppresses its address for
 * `seat` (a guest id): any wedding-wide row, or a seat-only row
 * (`SEAT_ONLY_SUPPRESSIONS`) of `seat`'s. A seat-only row whose guest is gone
 * (`guest_id` NULL) binds nobody.
 */
export function bindsSeat(seat: SQL): SQL {
  return sql`(not ${seatOnly(sql`${emailSuppressions.reason}`)} or ${emailSuppressions.guestId} = ${seat})`;
}

const ENCODER = new TextEncoder();

/** The SHA-256 of `text`'s UTF-8 bytes, in lower-case hex. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The SHA-256, in lower-case hex, of `weddingId + ":" + address`, where
 * `address` is the stored (normalised) form. Keyed by the wedding so one
 * person's rows in two weddings do not share a value without a candidate
 * address to test. Not a secret: anyone holding a candidate address can test
 * it, so it is pseudonymous personal data — and a DSAR finds a guest's rows by
 * hashing their address the same way. Written to `guests.email_hash` with the
 * address, so reads never hash.
 */
export function hashGuestEmail(weddingId: string, address: string): Promise<string> {
  return sha256Hex(`${weddingId}:${address}`);
}

function suppressHeldStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Date },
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
          emailHash: sql`${guests.emailHash}`.as("email_hash"),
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
      setWhere: sql`${seatOnly(sql`${emailSuppressions.reason}`)} and not ${seatOnly(sql`excluded.reason`)}`,
    });
}

/**
 * Record that `guestId` withdrew the address its row holds now, in the batch
 * that clears it. An address the hosts added becomes the wedding's opt-out
 * (`reason = 'guest_removed'`): the guest's word against the hosts'
 * attestation. An address the guest gave themselves binds this seat alone
 * (`guest_removed_own`). Who added it is read from the row's source when
 * the batch runs, which stays `organiser_attested` when the attesting
 * organiser's id has gone.
 */
export function suppressCurrentStatement(
  db: Db,
  row: { weddingId: string; guestId: string; now: Date },
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`case when ${guests.emailSource} = ${"organiser_attested"} then ${"guest_removed"} else ${"guest_removed_own"} end`,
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
  row: { weddingId: string; guestId: string; replacementHash: string; now: Date },
): BatchItem<"sqlite"> {
  return suppressHeldStatement(
    db,
    row,
    sql`${"guest_corrected"}`,
    and(eq(guests.emailSource, "organiser_attested"), ne(guests.emailHash, row.replacementHash)),
  );
}

/**
 * From `now` on, take no earlier confirmation for the seats `seats` picks
 * (`guests.email_confirm_after`), whatever address each holds now or is given
 * later, so an address the seat had before does not get mail again by being put
 * back. Another seat with the same address keeps its confirmation. Says nothing
 * of why to anyone who reads the row.
 */
export function confirmAfreshStatement(db: Db, seats: SQL, now: Date): BatchItem<"sqlite"> {
  return db.update(guests).set({ emailConfirmAfter: now }).where(seats);
}

const withdrawnBy = (db: Db, weddingId: string, seats: SQL) =>
  db
    .select({ hash: emailSuppressions.emailHash })
    .from(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.weddingId, weddingId),
        seatOnly(sql`${emailSuppressions.reason}`),
        inArray(emailSuppressions.guestId, db.select({ id: guests.id }).from(guests).where(seats)),
      ),
    );

/**
 * Forget that addresses were confirmed for the wedding, in the batch that takes
 * them off their seats and ahead of that write. Two kinds are forgotten: the
 * address of each seat `leaving` picks that has an account link or a time it
 * must be confirmed from ({@link confirmAfreshStatement}), and each address a
 * seat `deleted` picks had withdrawn for itself alone. What held mail back
 * from them goes with the seat, so when one is given to a seat again, whoever
 * reads the mailbox confirms it first. Any other seat with the address
 * confirms it once more too.
 *
 * Asks whether there is a link, never whether it is stopped, so a host sees the
 * same either way. No opt-out is touched.
 */
export function forgetConfirmationsStatement(
  db: Db,
  weddingId: string,
  seats: { readonly leaving: SQL; readonly deleted?: SQL },
): BatchItem<"sqlite"> {
  const given = db
    .select({ hash: guests.emailHash })
    .from(guests)
    .where(
      and(
        seats.leaving,
        isNotNull(guests.emailHash),
        or(
          isNotNull(guests.emailConfirmAfter),
          exists(
            db
              .select({ one: sql`1` })
              .from(guestAccountLinks)
              .where(eq(guestAccountLinks.guestId, guests.id)),
          ),
        ),
      ),
    );
  const ofGiven = inArray(emailConfirmations.emailHash, given);
  return db
    .delete(emailConfirmations)
    .where(
      and(
        eq(emailConfirmations.weddingId, weddingId),
        seats.deleted === undefined
          ? ofGiven
          : or(
              ofGiven,
              inArray(emailConfirmations.emailHash, withdrawnBy(db, weddingId, seats.deleted)),
            ),
      ),
    );
}

/**
 * Forget every confirmation of the wedding whose address no seat has, in the
 * batch that deletes seats and after that write. A deleted guest may have had
 * an address before the one on their seat, which nothing ties to them once the
 * seat is gone, so when it is given to a seat again, whoever reads the mailbox
 * confirms it first. Seats of `readdressed` are about to give up the address
 * they hold, so they do not count as having it. Runs after
 * {@link forgetConfirmationsStatement}, which forgets what a deleted seat held
 * even where another seat has it too.
 */
export function forgetUnseatedConfirmationsStatement(
  db: Db,
  weddingId: string,
  readdressed: readonly string[],
): BatchItem<"sqlite"> {
  const held = db
    .select({ hash: guests.emailHash })
    .from(families)
    .innerJoin(guests, eq(guests.familyId, families.id))
    .where(
      and(
        eq(families.weddingId, weddingId),
        isNotNull(guests.emailHash),
        notInArray(guests.id, jsonEachIn(readdressed)),
      ),
    );
  return db
    .delete(emailConfirmations)
    .where(
      and(
        eq(emailConfirmations.weddingId, weddingId),
        notInArray(emailConfirmations.emailHash, held),
      ),
    );
}

/**
 * Carry each stopped account link that `links` picks over to its seat, in the
 * batch that deletes those links and ahead of the delete: the seat's own
 * address gets a seat-only `account_stopped` row, so the emails its holder
 * stopped do not start again there, and any other address has to be confirmed
 * afresh ({@link confirmAfreshStatement}). The address is the one on the seat,
 * never compared with the account's, and only that seat is bound, so a link
 * tells nothing about the account and stops nobody else. A seat with no address
 * gets no row, and one already suppressed keeps the row it has.
 */
export function carryAccountStopStatements(
  db: Db,
  links: SQL,
  now: Date,
): [BatchItem<"sqlite">, BatchItem<"sqlite">] {
  const stopped = and(links, isNotNull(guestAccountLinks.mailStoppedAt));
  const carried = db
    .insert(emailSuppressions)
    .select(
      db
        .select({
          id: sql`lower(hex(randomblob(16)))`.as("id"),
          weddingId: sql`${guestAccountLinks.weddingId}`.as("wedding_id"),
          emailHash: sql`${guests.emailHash}`.as("email_hash"),
          guestId: sql`${guests.id}`.as("guest_id"),
          reason: bound("account_stopped", emailSuppressions.reason),
          createdAt: sql`${guestAccountLinks.mailStoppedAt}`.as("created_at"),
        })
        .from(guestAccountLinks)
        .innerJoin(guests, eq(guests.id, guestAccountLinks.guestId))
        .where(and(stopped, isNotNull(guests.emailHash))),
    )
    .onConflictDoNothing({ target: SEAT_ROW });
  const seats = inArray(
    guests.id,
    db.select({ id: guestAccountLinks.guestId }).from(guestAccountLinks).where(stopped),
  );
  return [carried, confirmAfreshStatement(db, seats, now)];
}

/**
 * The stop an email to a linked account's address asks for, for one batch:
 * every link of that account in the wedding is stopped, the first stop's time
 * kept. When the seat the email was for has no link of that account any more,
 * it keeps the stop itself, as {@link carryAccountStopStatements} would have
 * left it, whatever other seats the account is still linked to.
 * The last statement answers one row when the emails are stopped, and none
 * when nothing was there to stop.
 */
export function stopAccountMailStatements(
  db: Db,
  target: { weddingId: string; guestId: string; osnAccountId: string },
  now: Date,
): [...BatchItem<"sqlite">[], BatchItem<"sqlite">] {
  const linksOfAccount = and(
    eq(guestAccountLinks.weddingId, target.weddingId),
    eq(guestAccountLinks.osnAccountId, target.osnAccountId),
  );
  const anyLink = db
    .select({ one: sql`1` })
    .from(guestAccountLinks)
    .where(linksOfAccount);
  const seatUnlinked = notExists(
    db
      .select({ one: sql`1` })
      .from(guestAccountLinks)
      .where(and(linksOfAccount, eq(guestAccountLinks.guestId, target.guestId))),
  );
  return [
    db
      .update(guestAccountLinks)
      .set({
        mailStoppedAt: sql`coalesce(${guestAccountLinks.mailStoppedAt}, ${sql.param(now, guestAccountLinks.mailStoppedAt)})`,
      })
      .where(linksOfAccount),
    suppressHeldStatement(
      db,
      { weddingId: target.weddingId, guestId: target.guestId, now },
      sql`${"account_stopped"}`,
      seatUnlinked,
    ),
    confirmAfreshStatement(db, sql`(${eq(guests.id, target.guestId)} and ${seatUnlinked})`, now),
    db
      .select({ stopped: sql<number>`1`.mapWith(Number) })
      .from(weddings)
      .where(
        and(
          eq(weddings.id, target.weddingId),
          sql`(exists ${anyLink} or exists ${db
            .select({ one: sql`1` })
            .from(emailSuppressions)
            .innerJoin(guests, eq(guests.emailHash, emailSuppressions.emailHash))
            .where(
              and(
                eq(emailSuppressions.weddingId, target.weddingId),
                eq(guests.id, target.guestId),
                bindsSeat(sql`${guests.id}`),
              ),
            )})`,
        ),
      ),
  ];
}

/**
 * The stop an email to a seat's own address asks for, for one batch: a
 * wedding-wide `unsubscribed` row for the address, under the seat while it
 * exists and under none once its guest is gone. A repeat moves the row's time
 * on, so the latest stop is the one a later account link is compared with. The
 * last statement answers one row when the address is stopped, and none when
 * the wedding is gone.
 */
export function unsubscribeAddressStatements(
  db: Db,
  target: { weddingId: string; guestId: string; emailHash: string },
  now: Date,
): [...BatchItem<"sqlite">[], BatchItem<"sqlite">] {
  const seat = db
    .select({ one: sql`1` })
    .from(guests)
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(and(eq(guests.id, target.guestId), eq(families.weddingId, target.weddingId)));
  const unsubscribed = and(
    eq(emailSuppressions.weddingId, target.weddingId),
    eq(emailSuppressions.emailHash, target.emailHash),
    eq(emailSuppressions.reason, "unsubscribed"),
  );
  const ofNoSeat = and(unsubscribed, isNull(emailSuppressions.guestId));
  const row = (guestId: SQL) => ({
    id: bound(crypto.randomUUID(), emailSuppressions.id),
    weddingId: sql`${weddings.id}`.as("wedding_id"),
    emailHash: bound(target.emailHash, emailSuppressions.emailHash),
    guestId: guestId.as("guest_id"),
    reason: bound("unsubscribed", emailSuppressions.reason),
    createdAt: bound(now, emailSuppressions.createdAt),
  });
  return [
    db
      .insert(emailSuppressions)
      .select(
        db
          .select(row(sql`${target.guestId}`))
          .from(weddings)
          .where(and(eq(weddings.id, target.weddingId), sql`exists ${seat}`)),
      )
      .onConflictDoUpdate({
        target: SEAT_ROW,
        set: { reason: sql`excluded.reason`, createdAt: sql`excluded.created_at` },
      }),
    db.update(emailSuppressions).set({ createdAt: now }).where(ofNoSeat),
    db.insert(emailSuppressions).select(
      db
        .select(row(sql`null`))
        .from(weddings)
        .where(
          and(
            eq(weddings.id, target.weddingId),
            notExists(seat),
            notExists(
              db
                .select({ one: sql`1` })
                .from(emailSuppressions)
                .where(ofNoSeat),
            ),
          ),
        ),
    ),
    db
      .select({ stopped: sql<number>`1`.mapWith(Number) })
      .from(emailSuppressions)
      .where(unsubscribed)
      .limit(1),
  ];
}

/**
 * Undo what stops mail to an address that `guestId` has just given again, in
 * the batch that stores it: the opt-out that seat holds for it, and one that
 * binds the wedding whose own guest has been deleted, since nobody else is left
 * to undo it. Another guest's opt-out stays theirs to undo.
 *
 * The first statement forgets that the address was confirmed, only where such
 * an ownerless opt-out is there, so every seat with the address waits for
 * whoever reads the mailbox to confirm it.
 */
export function undoStopStatements(
  db: Db,
  row: { weddingId: string; emailHash: string; guestId: string },
): [BatchItem<"sqlite">, BatchItem<"sqlite">] {
  const ofAddress = and(
    eq(emailSuppressions.weddingId, row.weddingId),
    eq(emailSuppressions.emailHash, row.emailHash),
  );
  const ownerless = and(
    isNull(emailSuppressions.guestId),
    sql`not ${seatOnly(sql`${emailSuppressions.reason}`)}`,
  );
  return [
    db.delete(emailConfirmations).where(
      and(
        eq(emailConfirmations.weddingId, row.weddingId),
        eq(emailConfirmations.emailHash, row.emailHash),
        exists(
          db
            .select({ one: sql`1` })
            .from(emailSuppressions)
            .where(and(ofAddress, ownerless)),
        ),
      ),
    ),
    db
      .delete(emailSuppressions)
      .where(and(ofAddress, or(eq(emailSuppressions.guestId, row.guestId), ownerless))),
  ];
}

/**
 * Whether `guestId` itself holds an opt-out for this address. One read of at
 * most one row.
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
            eq(emailSuppressions.weddingId, row.weddingId),
            eq(emailSuppressions.emailHash, row.emailHash),
            eq(emailSuppressions.guestId, row.guestId),
          ),
        )
        .limit(1)
        .all(),
    );
    return rows.length > 0;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}

/** The suppression list's answer for some addresses, seat by seat. */
interface Suppressions {
  /**
   * Whether the address hashed `hash` is suppressed for `guestId`'s seat: a
   * wedding-wide row for it, or that seat's own seat-only row.
   */
  readonly has: (hash: string, guestId: string) => boolean;
}

const NOTHING_SUPPRESSED: Suppressions = { has: () => false };

/**
 * The suppression list for `hashes`. One read, bounded by the hashes asked
 * about (they ride as one bound parameter) and the seats that withdrew each,
 * none for an empty list.
 */
export function suppressedAmong(
  weddingId: string,
  hashes: readonly string[],
): Effect.Effect<Suppressions, never, DbService> {
  return Effect.gen(function* () {
    if (hashes.length === 0) return NOTHING_SUPPRESSED;
    const db = yield* DbService;
    const rows = yield* dbQuery(() =>
      db
        .select({
          hash: emailSuppressions.emailHash,
          guestId: emailSuppressions.guestId,
          reason: emailSuppressions.reason,
        })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.weddingId, weddingId),
            inArray(emailSuppressions.emailHash, jsonEachIn([...new Set(hashes)])),
          ),
        )
        .all(),
    );
    const wedding = new Set<string>();
    const seats = new Map<string, Set<string | null>>();
    for (const r of rows) {
      if (!SEAT_ONLY.has(r.reason)) {
        wedding.add(r.hash);
      } else {
        seats.set(r.hash, (seats.get(r.hash) ?? new Set()).add(r.guestId));
      }
    }
    const answer: Suppressions = {
      has: (hash, guestId) => wedding.has(hash) || (seats.get(hash)?.has(guestId) ?? false),
    };
    return answer;
  }).pipe(Effect.withSpan("cire.suppression.read"));
}
