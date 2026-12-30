import {
  emailConfirmationAsks,
  emailSuppressions,
  families,
  type GUEST_MAIL_RESULTS,
  guestAccountLinks,
  guestCommsLog,
  guests,
  type GuestMailKind,
  ownerNoticeBudget,
  weddings,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import { toEpochSeconds } from "@shared/db-utils/instant";
import type { Temporal } from "@shared/temporal";
import { and, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { noticeBudgetDay, noticeBudgetKey } from "../lib/notice-budget";
import {
  bindsAccount,
  bindsSeat,
  isRowOf,
  isUnsubscribe,
  mailboxKey,
  shownByAddress,
} from "./email-suppression";
import { type GuestCommsSkipReason, HELD_UNSHOWN, mailedRecently } from "./guest-comms-plan";

const MAX_ASKS_PER_MAILBOX = 3;
const ASK_SPACING_S = 7 * 24 * 60 * 60;

/** Confirmation emails one host profile may cause in a UTC day, over all its weddings. */
export const ASKS_PER_HOST_PER_DAY = 1000;

/** Confirmation emails one mailbox gets in a UTC day, over every wedding. */
export const ASKS_PER_MAILBOX_PER_DAY = 5;

/**
 * Asks one host profile may make of one mailbox in a UTC day, over all its
 * weddings. Counted by OSN profile, not by account.
 */
export const ASKS_PER_HOST_AND_MAILBOX_PER_DAY = 2;

const askBlocked = (nowS: number): SQL =>
  or(
    gte(emailConfirmationAsks.requests, MAX_ASKS_PER_MAILBOX),
    sql`${emailConfirmationAsks.requestedAt} > ${nowS - ASK_SPACING_S}`,
  )!;

/** What came of one email to one seat, as its log row says. */
export type GuestCommsResult = (typeof GUEST_MAIL_RESULTS)[number];

/** The mailbox an ask goes to, as the wedding's count and the day's counts name it. */
export interface AskedMailbox {
  /** The address's `mailboxKey`, for `email_confirmation_asks`. */
  readonly hash: string;
  /** `mailboxTag` of it, for the `owner_notice_budget` keys. */
  readonly tag: string;
}

/** Where one email is about to go, as the send read it: checked again as its row is written. */
export interface Destination {
  /** `hashGuestEmail` of the address. */
  readonly emailHash: string;
  /** The linked account whose address it is; none for the seat's own. */
  readonly account?: { readonly osnAccountId: string; readonly email: string };
  /** The mailbox, for an email that asks it to confirm. */
  readonly asks?: AskedMailbox;
}

/** How one email ended, as its log row says. */
export interface Outcome {
  readonly result: GuestCommsResult;
  readonly reason: string | null;
}

/** One row of the guest comms log, before or after it is written. */
export interface LogRow extends Outcome {
  readonly id: string;
  readonly guestId: string;
  readonly kind: GuestMailKind;
  readonly via: boolean;
  readonly to?: Destination;
}

/** A row under a new id. `to` is what an `unknown` row, one about to be mailed, is checked against. */
export const logRow = (row: Omit<LogRow, "id">): LogRow => ({
  ...row,
  id: `gcl_${crypto.randomUUID()}`,
});

/** The send a statement belongs to. `claimId` names one batch of it. */
export interface SendContext {
  readonly weddingId: string;
  readonly hostOsnProfileId: string;
  readonly now: Temporal.Instant;
}

const FIELD = {
  id: sql`json_extract(value, '$[0]')`,
  guestId: sql`json_extract(value, '$[1]')`,
  kind: sql`json_extract(value, '$[2]')`,
  result: sql`json_extract(value, '$[3]')`,
  reason: sql`json_extract(value, '$[4]')`,
  via: sql`json_extract(value, '$[5]')`,
  emailHash: sql`json_extract(value, '$[6]')`,
  mailbox: sql`json_extract(value, '$[7]')`,
  osnAccountId: sql`json_extract(value, '$[8]')`,
  accountEmail: sql`json_extract(value, '$[9]')`,
  mailboxTag: sql`json_extract(value, '$[10]')`,
} as const;

const payloadOf = (rows: readonly LogRow[]): string =>
  JSON.stringify(
    rows.map(({ to, ...r }) => [
      r.id,
      r.guestId,
      r.kind,
      r.result,
      r.reason,
      r.via ? 1 : 0,
      to?.emailHash ?? null,
      to?.asks?.hash ?? null,
      to?.account?.osnAccountId ?? null,
      to?.account?.email ?? null,
      to?.asks?.tag ?? null,
    ]),
  );

const seatStands = (channel: SQL): SQL =>
  sql`exists (select 1 from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} inner join ${weddings} on ${weddings.id} = ${families.weddingId} where ${guests.id} = ${FIELD.guestId} and ${families.deactivatedAt} is null and ${weddings.deletedAt} is null and ${channel})`;

const destinationStands = sql`case when ${FIELD.osnAccountId} is null then ${seatStands(
  sql`${guests.emailHash} = ${FIELD.emailHash} and not exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and ${guestAccountLinks.accountEmail} is not null)`,
)} else ${seatStands(
  sql`exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and ${guestAccountLinks.osnAccountId} = ${FIELD.osnAccountId} and ${guestAccountLinks.accountEmail} = ${FIELD.accountEmail} and ${guestAccountLinks.mailStoppedAt} is null)`,
)} end`;

const listed = (weddingId: string, why: SQL): SQL =>
  sql`exists (select 1 from ${emailSuppressions} left join ${guests} on ${guests.id} = ${FIELD.guestId} left join ${guestAccountLinks} on ${guestAccountLinks.guestId} = ${FIELD.guestId} where ${isRowOf(weddingId, FIELD.emailHash)} and ${why})`;

const stops = sql`case when ${FIELD.osnAccountId} is null then ${bindsSeat()} else ${bindsAccount} end`;

const addressStopped = (weddingId: string): SQL => listed(weddingId, stops);

const mayAsk = (weddingId: string, nowS: number): SQL =>
  sql`(${listed(weddingId, stops)} and not ${listed(
    weddingId,
    sql`(${stops} and (not ${isUnsubscribe} or ${emailSuppressions.createdAt} >= ${nowS}))`,
  )})`;

const DROPPED = {
  changed: "changed",
  suppressed: "suppressed",
  repeat: "repeat",
} as const satisfies Partial<Record<GuestCommsSkipReason, GuestCommsSkipReason>>;

const stoppedAs = (weddingId: string): SQL =>
  sql`case when ${listed(weddingId, sql`${stops} and ${shownByAddress}`)} then ${DROPPED.suppressed} else ${HELD_UNSHOWN} end`;

const refusal = (weddingId: string, nowS: number): SQL =>
  sql`case when ${FIELD.result} <> 'unknown' or ${FIELD.mailbox} is not null then null when not ${destinationStands} then ${DROPPED.changed} when ${addressStopped(weddingId)} then ${stoppedAs(weddingId)} when exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${FIELD.guestId} and ${guestCommsLog.kind} = ${FIELD.kind} and ${mailedRecently(nowS)}) then ${DROPPED.repeat} end`;

const claimedAsk = (send: SendContext, claimId: string): SQL =>
  sql`${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${emailConfirmationAsks.claimId} = ${claimId}`;

const spentToday = (send: SendContext, budgetKey: SQL): SQL =>
  sql`coalesce((select ${ownerNoticeBudget.sent} from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} = ${budgetKey} and ${ownerNoticeBudget.day} = ${noticeBudgetDay(send.now)}), 0)`;

const mailboxBudgetKey = sql`${noticeBudgetKey.asksTo("")} || ${FIELD.mailboxTag}`;
const pairKey = (send: SendContext): SQL =>
  sql`${noticeBudgetKey.asksBy(send.hostOsnProfileId, "")} || ${FIELD.mailboxTag}`;

const asksOf = (rows: readonly LogRow[]): LogRow[] => rows.filter((r) => r.to?.asks !== undefined);

/**
 * Write `rows`, and answer each row as it was written. An `unknown` row is the
 * claim on one email, decided and made by this one statement: it stays
 * `unknown` only while its seat is as the send read it, nothing has stopped
 * the address since, and no other send took the same guest and kind
 * ({@link mailedRecently}). Otherwise it is written `skipped`, with why: a stop
 * the hosts are not told of ({@link shownByAddress}) is `account_stopped`. An ask's row is written only where
 * {@link claimAsksStatements} claimed the ask for `claimId`. A row whose guest
 * is gone is not written. Mail only the rows answered as `unknown`.
 */
export function insertLogStatement(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite"> {
  // WARNING: an insert builder, never db.run(sql), which bun:sqlite runs at once, outside the batch.
  return db
    .insert(guestCommsLog)
    .select(
      sql`with judged as materialized (select value, ${refusal(send.weddingId, toEpochSeconds(send.now))} as refusal from json_each(${payloadOf(rows)})) select ${FIELD.id}, ${send.weddingId}, ${FIELD.guestId}, ${FIELD.kind}, case when refusal is null then ${FIELD.result} else 'skipped' end, coalesce(refusal, ${FIELD.reason}), ${FIELD.via}, ${toEpochSeconds(send.now)} from judged where exists (select 1 from ${guests} where ${guests.id} = ${FIELD.guestId}) and (${FIELD.mailbox} is null or exists (select 1 from ${emailConfirmationAsks} where ${claimedAsk(send, claimId)}))`,
    )
    .returning({
      id: guestCommsLog.id,
      result: guestCommsLog.result,
      reason: guestCommsLog.reason,
    });
}

/** A row as {@link insertLogStatement} answers it. */
export type WrittenRow = Pick<LogRow, "id" | "result" | "reason">;

/**
 * Claim an ask for each of `rows` that names a mailbox, for `claimId`: only
 * while its seat stands, the address is unsubscribed and nothing else stops it,
 * the wedding has asked the mailbox fewer than 3 times and not in the last 7 days,
 * the mailbox has had fewer than {@link ASKS_PER_MAILBOX_PER_DAY} that day from
 * every wedding together, and the host's profile has asks left that day, for
 * anyone and for this mailbox ({@link ASKS_PER_HOST_AND_MAILBOX_PER_DAY}). None
 * for no mailbox.
 *
 * An unsubscribe no older than the send, which its confirmation link could not
 * lift, claims none.
 */
export function claimAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite">[] {
  const asks = asksOf(rows);
  if (asks.length === 0) return [];
  const nowS = toEpochSeconds(send.now);
  const hostKey = noticeBudgetKey.asks(send.hostOsnProfileId);
  return [
    db
      .insert(emailConfirmationAsks)
      .select(
        sql`select ${send.weddingId}, ${FIELD.mailbox}, ${claimId}, ${nowS}, 1 from json_each(${payloadOf(asks)}) where ${destinationStands} and ${mayAsk(send.weddingId, nowS)} and not exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${askBlocked(nowS)}) and ${spentToday(send, mailboxBudgetKey)} < ${ASKS_PER_MAILBOX_PER_DAY} and ${spentToday(send, pairKey(send))} < ${ASKS_PER_HOST_AND_MAILBOX_PER_DAY} limit max(${ASKS_PER_HOST_PER_DAY} - ${spentToday(send, sql`${hostKey}`)}, 0)`,
      )
      .onConflictDoUpdate({
        target: [emailConfirmationAsks.weddingId, emailConfirmationAsks.mailboxHash],
        set: {
          claimId: sql`excluded.claim_id`,
          requestedAt: sql`excluded.requested_at`,
          requests: sql`${emailConfirmationAsks.requests} + 1`,
        },
      }),
  ];
}

/**
 * Count the asks of `rows` that `claimId` holds for the day: each against the
 * host's profile, the profile and the mailbox, and the mailbox. A past day's
 * counts go first. None for no mailbox.
 */
export function countAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite">[] {
  const asks = asksOf(rows);
  if (asks.length === 0) return [];
  const day = noticeBudgetDay(send.now);
  const hostKey = noticeBudgetKey.asks(send.hostOsnProfileId);
  return [
    db.delete(ownerNoticeBudget).where(lt(ownerNoticeBudget.day, day)),
    // WARNING: `cross join` keeps SQLite from reading every ask of the wedding for each of these.
    db
      .insert(ownerNoticeBudget)
      .select(
        sql`with asked as materialized (select ${pairKey(send)} as pair, ${mailboxBudgetKey} as mailbox from json_each(${payloadOf(asks)}) cross join ${emailConfirmationAsks} on ${claimedAsk(send, claimId)}) select ${hostKey}, ${day}, count(*) from asked having count(*) > 0 union all select pair, ${day}, 1 from asked union all select mailbox, ${day}, 1 from asked where true`,
      )
      .onConflictDoUpdate({
        target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
        set: { sent: sql`${ownerNoticeBudget.sent} + excluded.sent` },
      }),
  ];
}

/**
 * Give back the asks `claimId` made of `mailboxes`, whose batch or email did not
 * go: to each mailbox's count for the wedding, and to the host profile's and the
 * mailbox's counts for the day. An ask another send has made since stays. None
 * for no mailbox.
 */
export function releaseAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  mailboxes: readonly AskedMailbox[],
): BatchItem<"sqlite">[] {
  if (mailboxes.length === 0) return [];
  const { hostOsnProfileId } = send;
  const hostKey = noticeBudgetKey.asks(hostOsnProfileId);
  const budgetKeys = [
    hostKey,
    ...mailboxes.flatMap((m) => [
      noticeBudgetKey.asksBy(hostOsnProfileId, m.tag),
      noticeBudgetKey.asksTo(m.tag),
    ]),
  ];
  return [
    db
      .update(emailConfirmationAsks)
      .set({
        claimId: null,
        requestedAt: null,
        requests: sql`max(${emailConfirmationAsks.requests} - 1, 0)`,
      })
      .where(
        and(
          eq(emailConfirmationAsks.weddingId, send.weddingId),
          eq(emailConfirmationAsks.claimId, claimId),
          inArray(emailConfirmationAsks.mailboxHash, jsonEachIn(mailboxes.map((m) => m.hash))),
        ),
      ),
    db
      .update(ownerNoticeBudget)
      .set({
        sent: sql`max(${ownerNoticeBudget.sent} - case when ${ownerNoticeBudget.key} = ${hostKey} then ${mailboxes.length} else 1 end, 0)`,
      })
      .where(
        and(
          inArray(ownerNoticeBudget.key, jsonEachIn(budgetKeys)),
          eq(ownerNoticeBudget.day, noticeBudgetDay(send.now)),
        ),
      ),
  ];
}

/** Record what came of rows already written, one statement for each outcome among them. */
export function settleStatements(db: Db, rows: readonly LogRow[]): BatchItem<"sqlite">[] {
  const groups = Map.groupBy(rows, (r) => JSON.stringify([r.result, r.reason]));
  return [...groups.values()].flatMap((group) => {
    const [first] = group;
    return first === undefined
      ? []
      : [
          db
            .update(guestCommsLog)
            .set({ result: first.result, reason: first.reason })
            .where(inArray(guestCommsLog.id, jsonEachIn(group.map((r) => r.id)))),
        ];
  });
}

/**
 * Start the count of asks over for the mailbox of an address a guest has just
 * asked for, by saving it or by linking the account it belongs to. The last
 * ask's time stays, so the next one still waits out the 7 days. For the batch
 * that stores either; `when` limits it to a row that batch wrote.
 */
export function resetAsksStatement(
  db: Db,
  row: { weddingId: string; emailHash: string },
  when?: SQL,
): BatchItem<"sqlite"> {
  return db
    .update(emailConfirmationAsks)
    .set({ requests: 0 })
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, row.weddingId),
        eq(emailConfirmationAsks.mailboxHash, mailboxKey(row.emailHash)),
        when,
      ),
    );
}
