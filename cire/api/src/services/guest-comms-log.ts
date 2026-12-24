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
  weddingHosts,
  weddings,
} from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn } from "@shared/db-utils";
import type { Temporal } from "@shared/temporal";
import { and, eq, gte, inArray, or, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import type { Db } from "../db";
import { dropPastCountsStatement, noticeBudgetDay, noticeBudgetKey } from "../lib/notice-budget";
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
const OWN_SAVE_ASK_SPACING_S = 24 * 60 * 60;

/**
 * Guest emails one sender mails in a UTC day, requests to confirm included: a
 * host's OSN profile over all its weddings; or, for guests' own saves, the
 * wedding, and the OSN profile that created it over all the weddings it created
 * and still owns, counted apart from what the profile sends as a host.
 */
export const GUEST_MAIL_PER_SENDER_PER_DAY = 1000;

/** Guest emails one mailbox gets in a UTC day, over every wedding. */
export const GUEST_MAIL_PER_MAILBOX_PER_DAY = 5;

/** How many of those guests' own saves send, requests to confirm included: hosts' sends have the rest. */
export const OWN_SAVE_MAIL_PER_MAILBOX_PER_DAY = 3;

/**
 * Guest emails one sender mails one mailbox in a UTC day. A host is counted by
 * OSN profile, not by account. A request to confirm that a guest's own save
 * makes is outside this one: it has its own spacing.
 */
export const GUEST_MAIL_PER_SENDER_AND_MAILBOX_PER_DAY = 2;

/** What came of one email to one seat, as its log row says. */
export type GuestCommsResult = (typeof GUEST_MAIL_RESULTS)[number];

/** Where one email is about to go, as the send read it: checked again as its row is written. */
export interface Destination {
  /** `hashGuestEmail` of the address. */
  readonly emailHash: string;
  /** The linked account whose address it is; none for the seat's own. */
  readonly account?: { readonly osnAccountId: string; readonly email: string };
  /** The address's `mailboxTag`, for the day's counts; none for a repeat of an email already counted. */
  readonly tag?: string;
  /** The address's `mailboxKey`, for an email that asks it to confirm. */
  readonly asks?: string;
  /** The claim code the email holds, for one that is of no use once it is replaced. */
  readonly familyCode?: string;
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
  /**
   * Which place in the host's day a host's row takes, from 1 in its batch: one its
   * email is held from as well, where the host is not told so.
   */
  readonly place?: number;
  /** An ask whose seat's own row takes the place, and which goes only with it. */
  readonly rides?: true;
}

/** A row under a new id. `to` is what an `unknown` row, one about to be mailed, is checked against. */
export const logRow = (row: Omit<LogRow, "id">): LogRow => ({
  ...row,
  id: `gcl_${crypto.randomUUID()}`,
});

/** Whom a send's emails count against: a host's OSN profile, or the wedding and its creator for a guest's own save. */
export type Sender =
  | { readonly kind: "host"; readonly osnProfileId: string }
  | { readonly kind: "own_save" };

/** The send a statement belongs to. */
export interface SendContext {
  readonly weddingId: string;
  readonly sender: Sender;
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
  tag: sql`json_extract(value, '$[10]')`,
  place: sql`json_extract(value, '$[11]')`,
  rides: sql`json_extract(value, '$[12]')`,
  familyCode: sql`json_extract(value, '$[13]')`,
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
      to?.asks ?? null,
      to?.account?.osnAccountId ?? null,
      to?.account?.email ?? null,
      to?.tag ?? null,
      r.place ?? null,
      r.rides ? 1 : 0,
      to?.familyCode ?? null,
    ]),
  );

const seatStands = (channel: SQL): SQL =>
  sql`exists (select 1 from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} inner join ${weddings} on ${weddings.id} = ${families.weddingId} where ${guests.id} = ${FIELD.guestId} and ${families.deactivatedAt} is null and ${weddings.deletedAt} is null and ${channel})`;

const destinationStands = sql`case when ${FIELD.osnAccountId} is null then ${seatStands(
  sql`${guests.emailHash} = ${FIELD.emailHash} and not exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and ${guestAccountLinks.accountEmail} is not null)`,
)} else ${seatStands(
  sql`exists (select 1 from ${guestAccountLinks} where ${guestAccountLinks.guestId} = ${guests.id} and ${guestAccountLinks.osnAccountId} = ${FIELD.osnAccountId} and ${guestAccountLinks.accountEmail} = ${FIELD.accountEmail} and ${guestAccountLinks.mailStoppedAt} is null)`,
)} end`;

const codeStands = sql`(${FIELD.familyCode} is null or ${seatStands(sql`${families.publicId} = ${FIELD.familyCode}`)})`;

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
  repeat: "repeat",
  mailbox_limit: "mailbox_limit",
  sender_limit: "sender_limit",
} as const satisfies Partial<Record<GuestCommsSkipReason, GuestCommsSkipReason>>;

const stoppedAs = (weddingId: string): SQL =>
  sql`case when ${listed(weddingId, sql`${stops} and ${shownByAddress}`)} then ${DROPPED.changed} else ${HELD_UNSHOWN} end`;

const mayRepeat = ({ sender }: SendContext): SQL =>
  sender.kind === "own_save" ? sql`${FIELD.osnAccountId} is null` : sql`false`;

const refusal = (send: SendContext, nowS: number): SQL =>
  sql`case when ${FIELD.result} <> 'unknown' or ${FIELD.mailbox} is not null then null when not ${destinationStands} or not ${codeStands} then ${DROPPED.changed} when ${addressStopped(send.weddingId)} then ${stoppedAs(send.weddingId)} when not ${mayRepeat(send)} and exists (select 1 from ${guestCommsLog} where ${guestCommsLog.guestId} = ${FIELD.guestId} and ${guestCommsLog.kind} = ${FIELD.kind} and ${mailedRecently(nowS)}) then ${DROPPED.repeat} end`;

const claimedAsk = (send: SendContext, claimId: string): SQL =>
  sql`${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${emailConfirmationAsks.claimId} = ${claimId}`;

const spentToday = (send: SendContext, budgetKey: SQL): SQL =>
  sql`coalesce((select ${ownerNoticeBudget.sent} from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} = ${budgetKey} and ${ownerNoticeBudget.day} = ${noticeBudgetDay(send.now)}), 0)`;

const senderKey = ({ sender, weddingId }: SendContext): string =>
  sender.kind === "host"
    ? noticeBudgetKey.guestMail(sender.osnProfileId)
    : noticeBudgetKey.guestMailWedding(weddingId);

const pairKey = ({ sender, weddingId }: SendContext, tag: string): string =>
  sender.kind === "host"
    ? noticeBudgetKey.guestMailBy(sender.osnProfileId, tag)
    : noticeBudgetKey.guestMailWeddingTo(weddingId, tag);

const creatorKeys = ({ weddingId }: SendContext): SQL =>
  sql`(select ${noticeBudgetKey.guestMailSaves("")} || ${weddingHosts.osnProfileId} as key from ${weddingHosts} where ${weddingHosts.weddingId} = ${weddingId} and ${weddingHosts.role} = 'owner' and ${weddingHosts.addedByOsnProfileId} = ${weddingHosts.osnProfileId})`;

const mailboxLeft = (send: SendContext): SQL => {
  const left = sql`${GUEST_MAIL_PER_MAILBOX_PER_DAY} - ${spentToday(send, sql`${noticeBudgetKey.guestMailTo("")} || ${FIELD.tag}`)}`;
  return send.sender.kind === "host"
    ? left
    : sql`min(${left}, ${OWN_SAVE_MAIL_PER_MAILBOX_PER_DAY} - ${spentToday(send, sql`${noticeBudgetKey.guestMailSavesTo("")} || ${FIELD.tag}`)})`;
};
const pairLeft = (send: SendContext): SQL =>
  sql`${GUEST_MAIL_PER_SENDER_AND_MAILBOX_PER_DAY} - ${spentToday(send, sql`${pairKey(send, "")} || ${FIELD.tag}`)}`;
const senderLeft = (send: SendContext): SQL => {
  const left = sql`${GUEST_MAIL_PER_SENDER_PER_DAY} - ${spentToday(send, sql`${senderKey(send)}`)}`;
  return send.sender.kind === "host"
    ? left
    : sql`min(${left}, ${GUEST_MAIL_PER_SENDER_PER_DAY} - coalesce((select max(${ownerNoticeBudget.sent}) from ${ownerNoticeBudget} where ${ownerNoticeBudget.key} in ${creatorKeys(send)} and ${ownerNoticeBudget.day} = ${noticeBudgetDay(send.now)}), 0))`;
};

const asksOf = (rows: readonly LogRow[]): LogRow[] => rows.filter((r) => r.to?.asks !== undefined);
const mailedOf = (rows: readonly LogRow[]): LogRow[] => rows.filter((r) => r.to?.tag !== undefined);
const placedOf = (rows: readonly LogRow[]): LogRow[] =>
  rows.filter((r) => r.place !== undefined && !r.rides);

const HIDDEN_REASONS: ReadonlySet<LogRow["reason"]> = new Set([
  DROPPED.mailbox_limit,
  HELD_UNSHOWN,
]);
const literal = (reason: string): SQL => sql.raw(`'${reason}'`);

const takesPlace = (row: { place: SQL; rides: SQL; via: SQL; result: SQL; reason: SQL }): SQL =>
  sql`(${row.place} is not null and ${row.rides} = 0 and (${row.result} = 'unknown' or ${row.reason} in (${literal(DROPPED.mailbox_limit)}, ${literal(HELD_UNSHOWN)}) or (${row.via} = 1 and ${row.reason} is not ${literal(DROPPED.sender_limit)})))`;

/**
 * Whether `row`, as {@link insertLogStatement} wrote it, holds a place in its host's
 * day with no email of its own going. The host is not told so.
 */
export const heldInPlace = ({ place, result, reason, via }: Omit<LogRow, "id">): boolean =>
  place !== undefined &&
  result === "skipped" &&
  (HIDDEN_REASONS.has(reason) || (via && reason !== DROPPED.sender_limit));

const askBlocked = ({ sender, now }: SendContext): SQL => {
  const spacing =
    sender.kind === "own_save"
      ? sql`case when ${FIELD.osnAccountId} is null then ${OWN_SAVE_ASK_SPACING_S} else ${ASK_SPACING_S} end`
      : sql`${ASK_SPACING_S}`;
  return or(
    gte(emailConfirmationAsks.requests, MAX_ASKS_PER_MAILBOX),
    sql`${emailConfirmationAsks.requestedAt} > ${toEpochSeconds(now)} - ${spacing}`,
  )!;
};

/**
 * Write `rows`, and answer each row as it was written. An `unknown` row is the
 * claim on one email, decided and made by this one statement: it stays
 * `unknown` only while its seat, and the code its email holds, are as the send
 * read them, nothing has stopped the address since, and no other send took the
 * same guest and kind ({@link mailedRecently}). Otherwise it is written `skipped`, with why: a stop
 * the hosts are not told of ({@link shownByAddress}) is `account_stopped`. Of the
 * rows left that carry a mailbox's tag, those past what the mailbox, or the sender
 * and the mailbox, have left of the day are written `skipped` too, requests to
 * confirm keeping their place first, and so are those past what the sender has.
 *
 * A host's rows take the places left of the host's day in the order of
 * {@link LogRow.place}, one held for a reason the host is not told as one that goes,
 * and `sender_limit` comes before any such reason: so neither a row's answer nor the
 * next one's says that it was held.
 *
 * An ask's row is written only where {@link claimAsksStatements} claimed the ask for
 * `claimId`. A row whose guest is gone is not written. Mail only the rows answered
 * as `unknown`.
 */
export function insertLogStatement(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
): BatchItem<"sqlite"> {
  const nowS = toEpochSeconds(send.now);
  const judged = sql`select key as at, value, ${refusal(send, nowS)} as refusal from json_each(${payloadOf(rows)}) where exists (select 1 from ${guests} where ${guests.id} = ${FIELD.guestId}) and (${FIELD.mailbox} is null or exists (select 1 from ${emailConfirmationAsks} where ${claimedAsk(send, claimId)}))`;
  const going = sql`(refusal is null and ${FIELD.result} = 'unknown' and ${FIELD.tag} is not null)`;
  const askFirst = sql`${FIELD.mailbox} is null, at`;
  const placed = sql`select at, value, refusal, ${going} as going, row_number() over (partition by ${going}, ${FIELD.tag} order by ${askFirst}) as place from judged`;
  const held = sql`select at, value, going, coalesce(refusal, case when going and ${FIELD.mailbox} is null and place > min(${mailboxLeft(send)}, ${pairLeft(send)}) then ${DROPPED.mailbox_limit} end) as refusal from placed`;
  const host = send.sender.kind === "host";
  const takes = host
    ? takesPlace({
        ...FIELD,
        result: sql`case when refusal is null then ${FIELD.result} end`,
        reason: sql`coalesce(refusal, ${FIELD.reason})`,
      })
    : sql`(going and refusal is null)`;
  const ranked = sql`select value, refusal, ${takes} as takes, row_number() over (partition by ${takes} order by ${host ? FIELD.place : askFirst}) as place from held`;
  const ended = sql`select value, case when takes and ${FIELD.mailbox} is null and place > ${senderLeft(send)} then ${DROPPED.sender_limit} else refusal end as refusal from ranked`;
  // WARNING: an insert builder, never db.run(sql), which bun:sqlite runs at once, outside the batch.
  return db
    .insert(guestCommsLog)
    .select(
      sql`with judged as materialized (${judged}), placed as materialized (${placed}), held as materialized (${held}), ranked as materialized (${ranked}), ended as materialized (${ended}) select ${FIELD.id}, ${send.weddingId}, ${FIELD.guestId}, ${FIELD.kind}, case when refusal is null then ${FIELD.result} else 'skipped' end, coalesce(refusal, ${FIELD.reason}), ${FIELD.via}, ${nowS} from ended`,
    )
    .returning({
      id: guestCommsLog.id,
      result: guestCommsLog.result,
      reason: guestCommsLog.reason,
    });
}

/** A row as {@link insertLogStatement} answers it. */
export type WrittenRow = Pick<LogRow, "id" | "result" | "reason">;

/** When the wedding last asked the mailbox `hash`, for {@link releaseStatements} to put back. */
export const earlierAskQuery = (db: Db, weddingId: string, hash: string) =>
  db
    .select({ requestedAt: emailConfirmationAsks.requestedAt })
    .from(emailConfirmationAsks)
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, weddingId),
        eq(emailConfirmationAsks.mailboxHash, hash),
      ),
    );

/**
 * Claim an ask for each of `rows` that names a mailbox, for `claimId`: only
 * while its seat stands, the address is unsubscribed and nothing else stops it,
 * the wedding has asked the mailbox fewer than 3 times and not in the last 7 days,
 * or 24 hours for the address a guest has just saved,
 * the mailbox has had fewer than {@link GUEST_MAIL_PER_MAILBOX_PER_DAY} emails that
 * day from every wedding together, {@link OWN_SAVE_MAIL_PER_MAILBOX_PER_DAY} of
 * them from guests' own saves where this is one, and the sender has emails left
 * that day, for anyone and, where it is a host, for this mailbox
 * ({@link GUEST_MAIL_PER_SENDER_AND_MAILBOX_PER_DAY}). The asks of `rows` that share
 * a mailbox's tag count towards both of its limits together, in the order of
 * {@link LogRow.place}. None for no mailbox.
 *
 * An unsubscribe no older than the send, which its confirmation link could not
 * lift, claims none. A host's seat claims one only within the places left of the
 * host's day, as {@link insertLogStatement} gives them out.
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
  const host = send.sender.kind === "host";
  const left = senderLeft(send);
  const ofMailbox = host ? sql`min(${mailboxLeft(send)}, ${pairLeft(send)})` : mailboxLeft(send);
  const within = host ? sql`${FIELD.place} <= ${left}` : sql`true`;
  const most = host ? sql`` : sql` limit max(${left}, 0)`;
  const open = sql`select value, row_number() over (partition by ${FIELD.tag} order by ${FIELD.place}, key) as turn from json_each(${payloadOf(asks)}) where ${destinationStands} and ${mayAsk(send.weddingId, nowS)} and not exists (select 1 from ${emailConfirmationAsks} where ${emailConfirmationAsks.weddingId} = ${send.weddingId} and ${emailConfirmationAsks.mailboxHash} = ${FIELD.mailbox} and ${askBlocked(send)})`;
  return [
    db
      .insert(emailConfirmationAsks)
      .select(
        sql`select ${send.weddingId}, ${FIELD.mailbox}, ${claimId}, ${nowS}, 1 from (${open}) where turn <= ${ofMailbox} and ${within}${most}`,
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
 * Count the emails of `rows` that {@link insertLogStatement} wrote as about to
 * go, for the day: each against the sender, the sender and the mailbox, and the
 * mailbox. A host is counted by the places its rows take, those {@link heldInPlace}
 * included. A guest's own save counts on the wedding's creator and on the mailbox's
 * own-save emails too, and its ask on no sender and mailbox. A past day's counts
 * go first ({@link dropPastCountsStatement}). None where no row carries a mailbox's
 * tag or a place.
 */
export function countStatements(
  db: Db,
  send: SendContext,
  rows: readonly LogRow[],
): BatchItem<"sqlite">[] {
  const counted = rows.filter((r) => r.to?.tag !== undefined || r.place !== undefined);
  if (counted.length === 0) return [];
  const day = noticeBudgetDay(send.now);
  const host = send.sender.kind === "host";
  const places = host
    ? sql`select count(*) as n from logged where ${takesPlace({ place: sql`place`, rides: sql`rides`, via: sql`via`, result: sql`result`, reason: sql`reason` })}`
    : sql`select count(*) as n from going`;
  const paired = host ? sql`true` : sql`not ask`;
  const ofSaves = host
    ? sql``
    : sql`select creator.key, ${day}, (select count(*) from going) from ${creatorKeys(send)} creator where exists (select 1 from going) union all select ${noticeBudgetKey.guestMailSavesTo("")} || tag, ${day}, count(*) from going group by tag union all `;
  return [
    dropPastCountsStatement(db, send.now),
    // WARNING: `cross join` keeps SQLite from reading the whole log for each of these.
    db
      .insert(ownerNoticeBudget)
      .select(
        sql`with logged as materialized (select ${FIELD.tag} as tag, ${FIELD.mailbox} is not null as ask, ${FIELD.place} as place, ${FIELD.rides} as rides, ${FIELD.via} as via, ${guestCommsLog.result} as result, ${guestCommsLog.reason} as reason from json_each(${payloadOf(counted)}) cross join ${guestCommsLog} on ${guestCommsLog.id} = ${FIELD.id}), going as materialized (select tag, ask from logged where result = 'unknown') select ${senderKey(send)}, ${day}, n from (${places}) where n > 0 union all select ${pairKey(send, "")} || tag, ${day}, count(*) from going where ${paired} group by tag union all ${ofSaves}select ${noticeBudgetKey.guestMailTo("")} || tag, ${day}, count(*) from going where true group by tag`,
      )
      .onConflictDoUpdate({
        target: [ownerNoticeBudget.key, ownerNoticeBudget.day],
        set: { sent: sql`${ownerNoticeBudget.sent} + excluded.sent` },
      }),
  ];
}

/**
 * Give back what {@link countStatements} counted for `rows`, which did not go,
 * and the asks `claimId` made among them: each such mailbox's count for the
 * wedding, and `earlierAsk` as the time it was last asked. An ask another send
 * has made since stays. `held` are rows {@link insertLogStatement} wrote and
 * {@link heldInPlace}, whose places alone go back with them. None where no row was
 * counted.
 */
export function releaseStatements(
  db: Db,
  send: SendContext,
  claimId: string,
  rows: readonly LogRow[],
  earlierAsk: Temporal.Instant | null,
  held: readonly LogRow[] = [],
): BatchItem<"sqlite">[] {
  const counted = mailedOf(rows);
  if (counted.length + held.length === 0) return [];
  const asks = asksOf(counted).map((r) => r.to!.asks!);
  const host = send.sender.kind === "host";
  const day = noticeBudgetDay(send.now);
  const places = host ? placedOf(counted).length + held.length : counted.length;
  const counts = new Map([[senderKey(send), places]]);
  for (const { to } of counted) {
    const keys = [
      noticeBudgetKey.guestMailTo(to!.tag!),
      ...(host || to!.asks === undefined ? [pairKey(send, to!.tag!)] : []),
      ...(host ? [] : [noticeBudgetKey.guestMailSavesTo(to!.tag!)]),
    ];
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const given = sql`json_each(${JSON.stringify(Object.fromEntries(counts))}) given`;
  return [
    ...(asks.length === 0
      ? []
      : [
          db
            .update(emailConfirmationAsks)
            .set({
              claimId: null,
              requestedAt: earlierAsk,
              requests: sql`max(${emailConfirmationAsks.requests} - 1, 0)`,
            })
            .where(
              and(
                eq(emailConfirmationAsks.weddingId, send.weddingId),
                eq(emailConfirmationAsks.claimId, claimId),
                inArray(emailConfirmationAsks.mailboxHash, jsonEachIn(asks)),
              ),
            ),
        ]),
    db
      .update(ownerNoticeBudget)
      .set({
        sent: sql`max(${ownerNoticeBudget.sent} - (select given.value from ${given} where given.key = ${ownerNoticeBudget.key}), 0)`,
      })
      .where(
        and(
          inArray(ownerNoticeBudget.key, sql`(select given.key from ${given})`),
          eq(ownerNoticeBudget.day, day),
        ),
      ),
    ...(host
      ? []
      : [
          db
            .update(ownerNoticeBudget)
            .set({ sent: sql`max(${ownerNoticeBudget.sent} - ${counted.length}, 0)` })
            .where(
              and(
                inArray(ownerNoticeBudget.key, creatorKeys(send)),
                eq(ownerNoticeBudget.day, day),
              ),
            ),
        ]),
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
 * ask's time stays, so the next one still waits out its spacing. For the batch
 * that stores either.
 */
export function resetAsksStatement(
  db: Db,
  row: { weddingId: string; emailHash: string },
): BatchItem<"sqlite"> {
  return db
    .update(emailConfirmationAsks)
    .set({ requests: 0 })
    .where(
      and(
        eq(emailConfirmationAsks.weddingId, row.weddingId),
        eq(emailConfirmationAsks.mailboxHash, mailboxKey(row.emailHash)),
      ),
    );
}
