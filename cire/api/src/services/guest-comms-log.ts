import {
  emailConfirmationAsks,
  emailConfirmations,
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
import { and, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { epochSeconds } from "../db/live-wedding";
import { noticeBudgetDay, noticeBudgetKey } from "../lib/notice-budget";
import { bindsSeat } from "./email-suppression";
import {
  askBlocked,
  ASKS_PER_HOST_AND_MAILBOX_PER_DAY,
  ASKS_PER_HOST_PER_DAY,
  ASKS_PER_MAILBOX_PER_DAY,
  confirmsSeat,
  type GuestCommsSkipReason,
  mailedRecently,
} from "./guest-comms-plan";

/** What came of one email to one seat, as its log row says. */
export type GuestCommsResult = (typeof GUEST_MAIL_RESULTS)[number];

/** The mailbox an ask goes to, as the wedding's count and the day's counts name it. */
export interface AskedMailbox {
  /** `hashGuestEmail` of the mailbox, for `email_confirmation_asks`. */
  readonly hash: string;
  /** `mailboxTag` of it, for the `owner_notice_budget` keys. */
  readonly tag: string;
}

/** Where one email is about to go, as the send read it: checked again as its row is written. */
export type Destination =
  | { readonly emailHash: string; readonly asks?: AskedMailbox }
  | {
      readonly osnAccountId: string;
      readonly accountEmail: string;
      readonly accountEmailHash: string;
    };

/** How one email ended: what its log row says, or what a host is shown of it. */
export interface Outcome {
  readonly result: GuestCommsResult;
  readonly reason: string | null;
}

/**
 * The log's reason for an ask held back because its mailbox has had
 * {@link ASKS_PER_MAILBOX_PER_DAY} asks that day: `mailbox_full`, then what a
 * host is shown in its place, as `mailbox_full/sent` or
 * `mailbox_full/failed/dispatch_failed`. `shown` is how the other emails of
 * its batch ended, so the ask reads like one that was made with them.
 */
export const heldReason = (shown: Outcome): string =>
  ["mailbox_full", shown.result, ...(shown.reason === null ? [] : [shown.reason])].join("/");

/** One row of the guest comms log, before or after it is written. */
export interface LogRow extends Outcome {
  readonly id: string;
  readonly guestId: string;
  readonly kind: GuestMailKind;
  readonly via: boolean;
  readonly to?: Destination;
  /** What a host is shown in place of the row's own result ({@link heldReason}). */
  readonly shownAs?: Outcome;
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
  readonly now: Date;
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
  accountEmailHash: sql`json_extract(value, '$[10]')`,
  mailboxTag: sql`json_extract(value, '$[11]')`,
} as const;

const payloadOf = (rows: readonly LogRow[]): string =>
  JSON.stringify(
    rows.map((r) => {
      const own = r.to !== undefined && "emailHash" in r.to ? r.to : null;
      const account = r.to !== undefined && "accountEmail" in r.to ? r.to : null;
      return [
        r.id,
        r.guestId,
        r.kind,
        r.result,
        r.reason,
        r.via ? 1 : 0,
        own?.emailHash ?? null,
        own?.asks?.hash ?? null,
        account?.osnAccountId ?? null,
        account?.accountEmail ?? null,
        account?.accountEmailHash ?? null,
        own?.asks?.tag ?? null,
      ];
    }),
  );

const seatStands = (channel: SQL): SQL =>
  sql`exists (select 1 from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} inner join ${weddings} on ${weddings.id} = ${families.weddingId} where ${guests.id} = ${FIELD.guestId} and ${families.deactivatedAt} is null and ${weddings.deletedAt} is null and ${channel})`;

const ownAddressStands = seatStands(
  sql`${guests.emailHash} = ${FIELD.emailHash} and not exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and (${guestAccountLinks.accountEmail} is not null or ${guestAccountLinks.mailStoppedAt} is not null))`,
);

const accountStands = seatStands(
  sql`exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and ${guestAccountLinks.osnAccountId} = ${FIELD.osnAccountId} and ${guestAccountLinks.accountEmail} = ${FIELD.accountEmail} and ${guestAccountLinks.mailStoppedAt} is null)`,
);

const isConfirmed = (weddingId: string): SQL =>
  sql`exists (select 1 from ${emailConfirmations} inner join ${guests} on ${guests.id} = ${FIELD.guestId} where ${emailConfirmations.weddingId} = ${weddingId} and ${emailConfirmations.emailHash} = ${FIELD.emailHash} and ${confirmsSeat})`;

const ownAddressSuppressed = (weddingId: string): SQL =>
  sql`exists (select 1 from ${emailSuppressions} where ${emailSuppressions.weddingId} = ${weddingId} and ${emailSuppressions.emailHash} = ${FIELD.emailHash} and ${bindsSeat(FIELD.guestId)})`;

const accountUnsubscribed = (weddingId: string): SQL =>
  sql`exists (select 1 from ${emailSuppressions} inner join ${guestAccountLinks} on ${guestAccountLinks.guestId} = ${FIELD.guestId} where ${emailSuppressions.weddingId} = ${weddingId} and ${emailSuppressions.emailHash} = ${FIELD.accountEmailHash} and ${emailSuppressions.reason} = 'unsubscribed' and ${emailSuppressions.createdAt} >= ${guestAccountLinks.linkedAt})`;

const DROPPED = {
  changed: "changed",
  suppressed: "suppressed",
  repeat: "repeat",
} as const satisfies Partial<Record<GuestCommsSkipReason, GuestCommsSkipReason>>;

const refusal = (weddingId: string, nowS: number): SQL =>
  sql`case when ${FIELD.result} <> 'unknown' or ${FIELD.kind} = 'address_confirmation' then null when ${FIELD.osnAccountId} is null and not (${ownAddressStands} and ${isConfirmed(weddingId)}) then ${DROPPED.changed} when ${FIELD.osnAccountId} is not null and not ${accountStands} then ${DROPPED.changed} when ${FIELD.osnAccountId} is null and ${ownAddressSuppressed(weddingId)} then ${DROPPED.suppressed} when ${FIELD.osnAccountId} is not null and ${accountUnsubscribed(weddingId)} then ${DROPPED.suppressed} when exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${FIELD.guestId} and ${guestCommsLog.kind} = ${FIELD.kind} and ${mailedRecently(nowS)}) then ${DROPPED.repeat} end`;

const claimedAsk = (send: SendContext, claimId: string): SQL =>
  sql`${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${emailConfirmationAsks.claimId} = ${claimId}`;

const spentToday = (send: SendContext, budgetKey: SQL): SQL =>
  sql`coalesce((select ${ownerNoticeBudget.sent} from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} = ${budgetKey} and ${ownerNoticeBudget.day} = ${noticeBudgetDay(send.now)}), 0)`;

const mailboxKey = sql`${noticeBudgetKey.asksTo("")} || ${FIELD.mailboxTag}`;
const pairKey = (send: SendContext): SQL =>
  sql`${noticeBudgetKey.asksBy(send.hostOsnProfileId, "")} || ${FIELD.mailboxTag}`;

const mailboxFull = (send: SendContext): SQL =>
  sql`${spentToday(send, mailboxKey)} >= ${ASKS_PER_MAILBOX_PER_DAY}`;

const asksOf = (rows: readonly LogRow[]): LogRow[] =>
  rows.filter((r) => r.to !== undefined && "asks" in r.to);

/**
 * Write `rows`, and answer each row as it was written. An `unknown` row is the
 * claim on one email, decided and made by this one statement: it stays
 * `unknown` only while its seat is as the send read it, nothing has stopped
 * the address since, and no other send took the same guest and kind
 * ({@link mailedRecently}). Otherwise it is written `skipped`, with why. An
 * ask's row is written only where {@link claimAsksStatements} claimed the ask
 * for `claimId`, and as `skipped` ({@link heldReason}) when the mailbox has had
 * {@link ASKS_PER_MAILBOX_PER_DAY} that day: run this before
 * {@link countAsksStatements} adds this batch's to that count. A row whose guest
 * is gone is not written. Mail only the rows answered as `unknown`.
 */
export function insertLogStatement(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite"> {
  const held = heldReason({ result: "unknown", reason: null });
  // WARNING: an insert builder, never db.run(sql), which bun:sqlite runs at once, outside the batch.
  return db
    .insert(guestCommsLog)
    .select(
      sql`with judged as materialized (select value, case when ${FIELD.mailbox} is not null and ${mailboxFull(send)} then ${held} else ${refusal(send.weddingId, epochSeconds(send.now))} end as refusal from json_each(${payloadOf(rows)})) select ${FIELD.id}, ${send.weddingId}, ${FIELD.guestId}, ${FIELD.kind}, case when refusal is null then ${FIELD.result} else 'skipped' end, coalesce(refusal, ${FIELD.reason}), ${FIELD.via}, ${epochSeconds(send.now)} from judged where exists (select 1 from ${guests} where ${guests.id} = ${FIELD.guestId}) and (${FIELD.mailbox} is null or exists (select 1 from ${emailConfirmationAsks} where ${claimedAsk(send, claimId)}))`,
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
 * while its seat stands, the address is neither confirmed nor suppressed, the
 * mailbox is not {@link askBlocked}, and the host has asks left that day, for
 * anyone and for this mailbox ({@link ASKS_PER_HOST_AND_MAILBOX_PER_DAY}). None
 * for no mailbox.
 *
 * A mailbox that has had {@link ASKS_PER_MAILBOX_PER_DAY} that day from every
 * wedding together is claimed all the same, so its ask counts for the wedding
 * and the host like any other. {@link insertLogStatement} then holds it back.
 */
export function claimAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite">[] {
  const asks = asksOf(rows);
  if (asks.length === 0) return [];
  const nowS = epochSeconds(send.now);
  const hostKey = noticeBudgetKey.asks(send.hostOsnProfileId);
  return [
    db
      .insert(emailConfirmationAsks)
      .select(
        sql`select ${send.weddingId}, ${FIELD.mailbox}, ${claimId}, ${nowS}, 1 from json_each(${payloadOf(asks)}) where ${ownAddressStands} and not ${isConfirmed(send.weddingId)} and not ${ownAddressSuppressed(send.weddingId)} and not exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${askBlocked(nowS)}) and ${spentToday(send, pairKey(send))} < ${ASKS_PER_HOST_AND_MAILBOX_PER_DAY} limit max(${ASKS_PER_HOST_PER_DAY} - ${spentToday(send, sql`${hostKey}`)}, 0)`,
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
 * host, the host and the mailbox, and, unless it is held back, the mailbox. A
 * past day's counts go first. Run it after {@link insertLogStatement}, which
 * reads the mailbox's count as it was. None for no mailbox.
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
        sql`with asked as materialized (select ${pairKey(send)} as pair, ${mailboxKey} as mailbox, ${mailboxFull(send)} as held from json_each(${payloadOf(asks)}) cross join ${emailConfirmationAsks} on ${claimedAsk(send, claimId)}) select ${hostKey}, ${day}, count(*) from asked having count(*) > 0 union all select pair, ${day}, 1 from asked union all select mailbox, ${day}, 1 from asked where not held`,
      )
      .onConflictDoUpdate({
        target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
        set: { sent: sql`${ownerNoticeBudget.sent} + excluded.sent` },
      }),
  ];
}

/**
 * Give back asks of `claimId` whose batch or email did not go: those `made`
 * and those `held` back to each mailbox's count for the wedding and to the
 * host's counts for the day, and those `made` to each mailbox's count for the
 * day, which a held one never joined. An ask another send has made since
 * stays. None for no mailbox.
 */
export function releaseAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  {
    made,
    held,
  }: { readonly made: readonly AskedMailbox[]; readonly held: readonly AskedMailbox[] },
): BatchItem<"sqlite">[] {
  const claimed = [...made, ...held];
  if (claimed.length === 0) return [];
  const { hostOsnProfileId } = send;
  const hostKey = noticeBudgetKey.asks(hostOsnProfileId);
  const budgetKeys = [
    hostKey,
    ...claimed.map((m) => noticeBudgetKey.asksBy(hostOsnProfileId, m.tag)),
    ...made.map((m) => noticeBudgetKey.asksTo(m.tag)),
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
          inArray(emailConfirmationAsks.mailboxHash, jsonEachIn(claimed.map((m) => m.hash))),
        ),
      ),
    db
      .update(ownerNoticeBudget)
      .set({
        sent: sql`max(${ownerNoticeBudget.sent} - case when ${ownerNoticeBudget.key} = ${hostKey} then ${claimed.length} else 1 end, 0)`,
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
 * Start the count of asks over for the mailbox of an address the guest has just
 * saved as their own; the last ask's time stays, so the next one still waits
 * out the 7 days. For `guestEmailService.setOwn`'s batch.
 */
export function resetAsksStatement(
  db: Db,
  row: { weddingId: string; mailboxHash: string },
): BatchItem<"sqlite"> {
  return db
    .update(emailConfirmationAsks)
    .set({ requests: 0 })
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, row.weddingId),
        eq(emailConfirmationAsks.mailboxHash, row.mailboxHash),
      ),
    );
}
