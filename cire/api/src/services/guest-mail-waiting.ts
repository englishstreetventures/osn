import {
  families,
  guestAccountLinks,
  guestCommsLog,
  guestMailWaiting,
  guests,
  type GuestMailKind,
  ownerNoticeBudget,
} from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { Temporal } from "@shared/temporal";
import { and, asc, eq, lte, not, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { noticeBudgetDay, noticeBudgetKey } from "../lib/notice-budget";

const KIND = "address_saved" satisfies GuestMailKind;

/** Tries of one drain run. Sign-in codes share the provider's day, so a backlog goes slowly. */
export const WAITING_TRIES_PER_RUN = 2;

const LIFE = { hours: 72 };
const SAME_KEY_LIFE = { hours: 23 };
const LAST_SAME_KEY_TRY = { hours: 21 };

/** Own saves of one household that send an email in a UTC day, whatever came of the emails. */
export const HOUSEHOLD_SAVES_PER_DAY = 10;

/** Own saves of one address in one household that send an email in a UTC day. */
export const HOUSEHOLD_SAVES_PER_ADDRESS_PER_DAY = 2;

const waitingFor = (guestId: string): SQL =>
  and(eq(guestMailWaiting.guestId, guestId), eq(guestMailWaiting.kind, KIND))!;

/** The email that waits under `sendId`, if it still does. */
export interface WaitingEmail {
  readonly guestId: string;
  readonly sendId: string;
}

const waitingAs = ({ guestId, sendId }: WaitingEmail): SQL =>
  and(waitingFor(guestId), eq(guestMailWaiting.sendId, sendId))!;

const unsureTryAt = (account: SQL): SQL =>
  sql`exists (select 1 from ${guestCommsLog} left join ${guestAccountLinks} on ${guestAccountLinks.guestId} = ${guestCommsLog.guestId} and ${guestAccountLinks.accountEmail} is not null where ${guestCommsLog.guestId} = ${guestMailWaiting.guestId} and ${guestCommsLog.kind} = ${guestMailWaiting.kind} and ${guestCommsLog.createdAt} = ${guestMailWaiting.unsureSince} and ${guestCommsLog.result} = 'unknown' and ${account})`;

const unsureAtItsAccount = unsureTryAt(
  sql`${guestCommsLog.viaAccount} = 1 and ${guestAccountLinks.linkedAt} < ${guestCommsLog.createdAt}`,
);

const unsureAtOwnAddress = unsureTryAt(
  sql`${guestCommsLog.viaAccount} = 0 and ${guestAccountLinks.id} is null`,
);

/**
 * Drop the email that waits for the seat, unless its guest saved that very
 * address, or it went to the seat's linked account and nobody answered: that one
 * goes to the account whatever address was typed. For the batch that stores
 * `address`, before it does.
 */
export const dropOtherAddressStatement = (
  db: Db,
  guestId: string,
  address: string,
): BatchItem<"sqlite"> =>
  db
    .delete(guestMailWaiting)
    .where(
      and(
        waitingFor(guestId),
        sql`not exists (select 1 from ${guests} where ${guests.id} = ${guestId} and ${guests.email} = ${address} and ${guests.emailConsentAt} = ${guestMailWaiting.savedAt})`,
        not(unsureAtItsAccount),
      ),
    );

/** Keep the email that waits for the seat valid for the address its guest saves again at `savedAt`. */
export const keepWaitingStatement = (
  db: Db,
  guestId: string,
  savedAt: Temporal.Instant,
): BatchItem<"sqlite"> => db.update(guestMailWaiting).set({ savedAt }).where(waitingFor(guestId));

/** Drop the email that waits for the seat. */
export const dropWaitingStatement = (db: Db, guestId: string): BatchItem<"sqlite"> =>
  db.delete(guestMailWaiting).where(waitingFor(guestId));

/** One guest's save of an address, as the household's day counts it. */
export interface CountedSave {
  readonly guestId: string;
  readonly familyId: string;
  /** The address's `mailboxTag`. */
  readonly tag: string;
  readonly now: Temporal.Instant;
}

/** Count `save` for its household's day. A past day's counts go with the next email that is counted. */
export const countSaveStatement = (
  db: Db,
  { familyId, tag, now }: CountedSave,
): BatchItem<"sqlite"> => {
  const day = noticeBudgetDay(now);
  return db
    .insert(ownerNoticeBudget)
    .values([
      { key: noticeBudgetKey.guestSaves(familyId), day, sent: 1 },
      { key: noticeBudgetKey.guestSavesOf(familyId, tag), day, sent: 1 },
    ])
    .onConflictDoUpdate({
      target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
      set: { sent: sql`${ownerNoticeBudget.sent} + 1` },
    });
};

const savesWithin = (key: string, day: string, most: number): SQL =>
  sql`exists (select 1 from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} = ${key} and ${ownerNoticeBudget.day} = ${day} and ${ownerNoticeBudget.sent} <= ${most})`;

/**
 * Make the email `save` sends, named `sendId`, in place of any that waits for
 * the seat: only where the household has saved at most
 * {@link HOUSEHOLD_SAVES_PER_DAY} addresses that day, and this one at most
 * {@link HOUSEHOLD_SAVES_PER_ADDRESS_PER_DAY} times or `asksToConfirm`, whose
 * email has a spacing of its own. Answers a row where it did. An email that
 * went to the seat's linked account and nobody answered stays, for its retry. Run
 * it after {@link countSaveStatement}. It is written before anything is sent, so a
 * Worker cut off then leaves the email to the hourly run.
 */
export const awaitMailStatement = (
  db: Db,
  { guestId, familyId, tag, now }: CountedSave,
  sendId: string,
  asksToConfirm: SQL,
) => {
  const day = noticeBudgetDay(now);
  const nowS = toEpochSeconds(now);
  const nextS = toEpochSeconds(now.add({ hours: 1 }));
  return db
    .insert(guestMailWaiting)
    .select(
      sql`select ${guests.id}, ${KIND}, ${nowS}, ${sendId}, 0, ${nextS}, ${nowS}, null from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} where ${guests.id} = ${guestId} and ${savesWithin(noticeBudgetKey.guestSaves(familyId), day, HOUSEHOLD_SAVES_PER_DAY)} and (${savesWithin(noticeBudgetKey.guestSavesOf(familyId, tag), day, HOUSEHOLD_SAVES_PER_ADDRESS_PER_DAY)} or ${asksToConfirm})`,
    )
    .onConflictDoUpdate({
      target: [guestMailWaiting.guestId, guestMailWaiting.kind],
      set: {
        savedAt: sql`excluded.saved_at`,
        sendId: sql`excluded.send_id`,
        attempts: 0,
        nextAt: sql`excluded.next_at`,
        createdAt: sql`excluded.created_at`,
        unsureSince: sql`excluded.unsure_since`,
      },
      setWhere: not(unsureAtItsAccount),
    })
    .returning({ guestId: guestMailWaiting.guestId });
};

/** Drop every email 72 hours old, and every one 23 hours after a try whose outcome is not known: Resend forgets a key after 24. */
export const dropExpiredStatement = (db: Db, now: Temporal.Instant) =>
  db
    .delete(guestMailWaiting)
    .where(
      or(
        lte(guestMailWaiting.createdAt, now.subtract(LIFE)),
        lte(guestMailWaiting.unsureSince, now.subtract(SAME_KEY_LIFE)),
      ),
    )
    .returning({ guestId: guestMailWaiting.guestId });

const markedTryIs = (result: "sent" | "unknown"): SQL =>
  sql`exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${guestMailWaiting.guestId} and ${guestCommsLog.kind} = ${guestMailWaiting.kind} and ${guestCommsLog.createdAt} = ${guestMailWaiting.unsureSince} and ${guestCommsLog.result} = ${result})`;

/**
 * Drop every email due at `now` whose marked try the log says went: its Worker
 * stopped before it dropped the row itself. A second save that makes a new email
 * clears the mark, so that email stays. While a try of the marked second still
 * has no outcome, the one that went may be an earlier email of the seat's, so
 * the row stays too. Run it before {@link dueQuery}, which would send the email
 * again.
 */
export const dropWentStatement = (db: Db, now: Temporal.Instant) =>
  db
    .delete(guestMailWaiting)
    .where(
      and(
        eq(guestMailWaiting.kind, KIND),
        lte(guestMailWaiting.nextAt, now),
        markedTryIs("sent"),
        not(markedTryIs("unknown")),
      ),
    )
    .returning({ guestId: guestMailWaiting.guestId });

/**
 * The emails due at `now`, one run's worth: the weddings in turn, the one with
 * the fewest due first, and each wedding's longest due first. So a wedding with
 * many waiting holds up no other's.
 */
export const dueQuery = (db: Db, now: Temporal.Instant) => {
  const wedding = sql`partition by ${families.weddingId}`;
  const due = db
    .select({
      guestId: guestMailWaiting.guestId,
      weddingId: families.weddingId,
      savedAt: guestMailWaiting.savedAt,
      sendId: guestMailWaiting.sendId,
      attempts: guestMailWaiting.attempts,
      nextAt: guestMailWaiting.nextAt,
      unsureSince: guestMailWaiting.unsureSince,
      createdAt: guestMailWaiting.createdAt,
      turn: sql<number>`row_number() over (${wedding} order by ${guestMailWaiting.nextAt}, ${guestMailWaiting.createdAt})`.as(
        "turn",
      ),
      ofWedding: sql<number>`count(*) over (${wedding})`.as("of_wedding"),
    })
    .from(guestMailWaiting)
    .innerJoin(guests, eq(guests.id, guestMailWaiting.guestId))
    .innerJoin(families, eq(families.id, guests.familyId))
    .where(and(eq(guestMailWaiting.kind, KIND), lte(guestMailWaiting.nextAt, now)))
    .as("due");
  return db
    .select({
      guestId: due.guestId,
      weddingId: due.weddingId,
      savedAt: due.savedAt,
      sendId: due.sendId,
      attempts: due.attempts,
      nextAt: due.nextAt,
      unsureSince: due.unsureSince,
    })
    .from(due)
    .orderBy(asc(due.turn), asc(due.ofWedding), asc(due.nextAt), asc(due.createdAt))
    .limit(WAITING_TRIES_PER_RUN);
};

/** One row {@link dueQuery} answered. */
export type DueEmail = Awaited<ReturnType<typeof dueQuery>>[number];

/**
 * Take `due` for a try at `now`, unless another run has, or the guest has saved
 * again. The next try is due 2, 4, 8, 16 and 32 hours after this one. Where an
 * earlier try may have gone to the seat's own address, and this one would too, it
 * keeps its send's id and `unsureSince`: a save of another address drops the email.
 * Any other is a new email, `sendId`, which counts. So is each to a linked account,
 * whose address may have changed since, and no record here says that it has not.
 */
export const takeStatement = (db: Db, due: DueEmail, sendId: string, now: Temporal.Instant) =>
  db
    .update(guestMailWaiting)
    .set({
      attempts: due.attempts + 1,
      nextAt: now.add({ hours: 2 ** (due.attempts + 1) }),
      sendId: sql`case when ${unsureAtOwnAddress} then ${guestMailWaiting.sendId} else ${sendId} end`,
      unsureSince: sql`case when ${unsureAtOwnAddress} then ${guestMailWaiting.unsureSince} end`,
    })
    .where(
      and(
        waitingAs(due),
        eq(guestMailWaiting.attempts, due.attempts),
        eq(guestMailWaiting.nextAt, due.nextAt),
      ),
    )
    .returning({
      savedAt: guestMailWaiting.savedAt,
      sendId: guestMailWaiting.sendId,
      unsureSince: guestMailWaiting.unsureSince,
    });

/**
 * Mark that a try at `email` may have gone, if the log row `logId` says that it is
 * about to. For the batch that counts the email, so that one marked is one counted.
 * The next try comes 21 hours on at the latest: two hourly runs then lie before the
 * row is dropped at 23, and one hour of the day sends no guest email.
 */
export const maybeGoneStatement = (
  db: Db,
  email: WaitingEmail,
  logId: string,
  now: Temporal.Instant,
) =>
  db
    .update(guestMailWaiting)
    .set({
      unsureSince: now,
      nextAt: sql`min(${guestMailWaiting.nextAt}, ${toEpochSeconds(now.add(LAST_SAME_KEY_TRY))})`,
    })
    .where(
      and(
        waitingAs(email),
        sql`exists (select 1 from ${guestCommsLog} where ${guestCommsLog.id} = ${logId} and ${guestCommsLog.result} = 'unknown')`,
      ),
    );

/**
 * Mark that no try at `email` went, the one at `now` included, and set its next
 * try as if none had been unsure. For the batch that gives its counts back, so that
 * the next one counts.
 */
export const notGoneStatement = (db: Db, email: WaitingEmail, now: Temporal.Instant) =>
  db
    .update(guestMailWaiting)
    .set({
      unsureSince: null,
      nextAt: sql`${toEpochSeconds(now)} + 3600 * (1 << ${guestMailWaiting.attempts})`,
    })
    .where(waitingAs(email));

/**
 * Drop `email`: it went, or never will. Where the try found no seat that saved at
 * `savedAt`, name that time: a later save may have kept the email since, and it
 * then stays.
 */
export const settleWaitingStatement = (db: Db, email: WaitingEmail, savedAt?: Temporal.Instant) =>
  db
    .delete(guestMailWaiting)
    .where(
      and(
        waitingAs(email),
        savedAt === undefined ? undefined : eq(guestMailWaiting.savedAt, savedAt),
      ),
    );

/** Whether `email` still waits: a row where it does. */
export const waitsQuery = (db: Db, email: WaitingEmail) =>
  db.select({ guestId: guestMailWaiting.guestId }).from(guestMailWaiting).where(waitingAs(email));

/**
 * Leave `email` until midnight UTC, the provider's quota, the sender's limit or
 * the limit of a linked account's mailbox for the day being spent. The try that
 * found it so is not among the `attempts` made.
 */
export const waitForNextDayStatement = (
  db: Db,
  email: WaitingEmail,
  attempts: number,
  now: Temporal.Instant,
) => {
  const tomorrow = noticeBudgetDay(now.add({ hours: 24 }));
  return db
    .update(guestMailWaiting)
    .set({ attempts, nextAt: Temporal.Instant.from(`${tomorrow}T00:00:00Z`) })
    .where(waitingAs(email));
};

/** Drop every email that waits. For the sign-out of the live replay after a database restore: one sent since the backup would go again. */
export const dropAllWaitingStatement = (db: Db): BatchItem<"sqlite"> =>
  db.delete(guestMailWaiting).where(eq(guestMailWaiting.kind, KIND));
