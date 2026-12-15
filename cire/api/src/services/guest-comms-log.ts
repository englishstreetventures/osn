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
  ASKS_PER_HOST_PER_DAY,
  confirmsSeat,
  type GuestCommsSkipReason,
  mailedRecently,
} from "./guest-comms-plan";

/** What came of one email to one seat, as its log row says. */
export type GuestCommsResult = (typeof GUEST_MAIL_RESULTS)[number];

/** Where one email is about to go, as the send read it: checked again as its row is written. */
export type Destination =
  | { readonly emailHash: string; readonly mailbox?: string }
  | {
      readonly osnAccountId: string;
      readonly accountEmail: string;
      readonly accountEmailHash: string;
    };

/** One row of the guest comms log, before or after it is written. */
export interface LogRow {
  readonly id: string;
  readonly guestId: string;
  readonly kind: GuestMailKind;
  readonly result: GuestCommsResult;
  readonly reason: string | null;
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
        own?.mailbox ?? null,
        account?.osnAccountId ?? null,
        account?.accountEmail ?? null,
        account?.accountEmailHash ?? null,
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

/**
 * Write `rows`, and answer each row as it was written. An `unknown` row is the
 * claim on one email, decided and made by this one statement: it stays
 * `unknown` only while its seat is as the send read it, nothing has stopped
 * the address since, and no other send took the same guest and kind
 * ({@link mailedRecently}). Otherwise it is written `skipped`, with why. An
 * ask's row is written only where {@link claimAsksStatements} claimed the ask
 * for `claimId`. A row whose guest is gone is not written. Mail only the rows
 * answered as `unknown`.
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
      sql`with judged as materialized (select value, ${refusal(send.weddingId, epochSeconds(send.now))} as refusal from json_each(${payloadOf(rows)})) select ${FIELD.id}, ${send.weddingId}, ${FIELD.guestId}, ${FIELD.kind}, case when refusal is null then ${FIELD.result} else 'skipped' end, coalesce(refusal, ${FIELD.reason}), ${FIELD.via}, ${epochSeconds(send.now)} from judged where exists (select 1 from ${guests} where ${guests.id} = ${FIELD.guestId}) and (${FIELD.mailbox} is null or exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${emailConfirmationAsks.claimId} = ${claimId}))`,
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
 * Claim an ask for each of `rows` that names a mailbox, for `claimId`, and
 * count the claims against the host's day. An ask is claimed only while its
 * seat stands, the address is neither confirmed nor suppressed, the mailbox is
 * not {@link askBlocked} and the host has asks left. None for no mailbox.
 */
export function claimAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite">[] {
  const asks = rows.filter((r) => r.to !== undefined && "mailbox" in r.to);
  if (asks.length === 0) return [];
  const nowS = epochSeconds(send.now);
  const key = noticeBudgetKey.asks(send.hostOsnProfileId);
  const day = noticeBudgetDay(send.now);
  const payload = payloadOf(asks);
  return [
    db.delete(ownerNoticeBudget).where(lt(ownerNoticeBudget.day, day)),
    db
      .insert(emailConfirmationAsks)
      .select(
        sql`select ${send.weddingId}, ${FIELD.mailbox}, ${claimId}, ${nowS}, 1 from json_each(${payload}) where ${ownAddressStands} and not ${isConfirmed(send.weddingId)} and not ${ownAddressSuppressed(send.weddingId)} and not exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${askBlocked(nowS)}) limit max(${ASKS_PER_HOST_PER_DAY} - coalesce((select ${ownerNoticeBudget.sent} from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} = ${key} and ${ownerNoticeBudget.day} = ${day}), 0), 0)`,
      )
      .onConflictDoUpdate({
        target: [emailConfirmationAsks.weddingId, emailConfirmationAsks.mailboxHash],
        set: {
          claimId: sql`excluded.claim_id`,
          requestedAt: sql`excluded.requested_at`,
          requests: sql`${emailConfirmationAsks.requests} + 1`,
        },
      }),
    db
      .insert(ownerNoticeBudget)
      .select(
        sql`select ${key}, ${day}, count(*) from json_each(${payload}) where exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${emailConfirmationAsks.claimId} = ${claimId}) having count(*) > 0`,
      )
      .onConflictDoUpdate({
        target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
        set: { sent: sql`${ownerNoticeBudget.sent} + excluded.sent` },
      }),
  ];
}

/**
 * Give back `claimId`'s asks of `mailboxes`, whose emails did not go, to each
 * mailbox's count and to the host's day. An ask another send has made since
 * stays. None for no mailbox.
 */
export function releaseAsksStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  mailboxes: readonly string[],
): BatchItem<"sqlite">[] {
  if (mailboxes.length === 0) return [];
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
          inArray(emailConfirmationAsks.mailboxHash, jsonEachIn([...mailboxes])),
        ),
      ),
    db
      .update(ownerNoticeBudget)
      .set({ sent: sql`max(${ownerNoticeBudget.sent} - ${mailboxes.length}, 0)` })
      .where(
        and(
          eq(ownerNoticeBudget.key, noticeBudgetKey.asks(send.hostOsnProfileId)),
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
