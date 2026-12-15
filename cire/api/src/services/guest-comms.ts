import {
  emailConfirmations,
  emailSuppressions,
  families,
  guestAccountLinks,
  guestCommsLog,
  guests,
  type GuestMailKind,
  weddings,
} from "@cire/db";
import { jsonEachIn } from "@shared/db-utils";
import {
  EmailError,
  EmailService,
  type GuestContent,
  type GuestTemplate,
  type KeyedBatchResult,
  type SendEmailInput,
} from "@shared/email";
import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, type Duration, Effect, Exit, Option } from "effect";

import { bound, commitBatch, DbService, dbQuery, outerColumn } from "../db";
import type { Db } from "../db";
import { epochSeconds, weddingIsLive } from "../db/live-wedding";
import {
  type GuestLinkKeys,
  type GuestLinkTarget,
  guestLinkUrl,
  sealGuestLink,
} from "../lib/guest-comms-links";
import { metricGuestCommsAddresses } from "../metrics";
import { bindsSeat } from "./email-suppression";

/** A kind of guest email a caller sends; the confirmation is the pipeline's own. */
export type GuestCommsKind = Exclude<GuestMailKind, "address_confirmation">;

/** What a caller composes for one seat: a guest template and its own data. */
export type GuestMessage = {
  [T in GuestTemplate]: { readonly template: T; readonly data: GuestContent<T> };
}[GuestTemplate];

/** One send or preview: which wedding, which email, to whom. */
export interface GuestCommsRequest {
  readonly weddingId: string;
  readonly kind: GuestCommsKind;
  /** Family ids, or every household of the wedding. */
  readonly households: readonly string[] | "all";
  /** The email for one seat. Called once per address mailed, never for a skipped one. */
  readonly compose: (seat: { readonly guestId: string; readonly familyId: string }) => GuestMessage;
}

/** What the links in a guest email need. */
export interface GuestCommsLinks {
  /** cire-api's own origin (`CIRE_API_ORIGIN`): the links answer there. */
  readonly apiOrigin: string;
  readonly keys: () => Promise<GuestLinkKeys>;
  /** The guest privacy notice on the guest site (`<WEB_ORIGIN entry 1>/privacy`). */
  readonly privacyNoticeUrl: string;
}

export interface GuestCommsOptions {
  /** `null` when `CIRE_GUEST_LINK_SECRET` or an origin is missing: delivery is off. */
  readonly links: GuestCommsLinks | null;
  readonly now?: Date;
  /** How long one keyed batch may take before its outcome counts as unknown. */
  readonly timeout?: Duration.Input;
}

/** Whether a send can deliver, and if not, what is missing. */
export type GuestCommsDelivery =
  | { readonly state: "on" }
  | { readonly state: "off"; readonly missing: "transport" | "links" };

export type GuestCommsResult = "sent" | "failed" | "unknown" | "not_sent" | "skipped";

export type GuestCommsSkipReason =
  | "suppressed"
  | "host_preview"
  | "withdrawn"
  | "unconfirmed"
  | "same_address";

/**
 * What came of one email to one seat, as its comms log row says, except for
 * a seat mailed at its linked musubi account's address, or stopped from it
 * (kept or since cleared): that reads `linked_account` and no more, so nothing
 * a host sees turns on that address or shows the stop.
 */
export interface GuestCommsAddressOutcome {
  readonly guestId: string;
  readonly kind: GuestMailKind;
  readonly result: GuestCommsResult | "linked_account";
  readonly reason: string | null;
}

export interface GuestCommsSendResult {
  readonly delivery: GuestCommsDelivery;
  readonly outcomes: readonly GuestCommsAddressOutcome[];
  /** Seats with no address, no kept account address and no stop on their link: not logged. */
  readonly noAddress: number;
}

/** What a send would do now, with no write and no email. */
export interface GuestCommsPreview {
  readonly delivery: GuestCommsDelivery;
  /** Addresses that would get the email itself. */
  readonly toSend: number;
  /** Addresses that would be asked to confirm in its place. */
  readonly confirmationsToSend: number;
  readonly skipped: Readonly<Record<GuestCommsSkipReason, number>>;
  readonly noAddress: number;
  /** Seats mailed at their linked musubi account's address or stopped from it, whatever would happen. */
  readonly linkedAccount: number;
}

/** A send stopped because the database refused a write; nothing later was sent. */
export class GuestCommsWriteError extends Data.TaggedError("GuestCommsWriteError")<{
  readonly stage: "claim" | "log" | "link";
  readonly cause: unknown;
}> {}

const RESEND_BATCH = 100;
const MAX_CONFIRMATION_REQUESTS = 3;
const CONFIRMATION_SPACING_S = 7 * 24 * 60 * 60;
const DEFAULT_TIMEOUT: Duration.Input = "10 seconds";

interface SeatRow {
  readonly guestId: string;
  readonly familyId: string;
  readonly weddingName: string;
  readonly host: number;
  readonly withdrawn: number;
  readonly emailHash: string | null;
  readonly email: string | null;
  readonly hostAdded: number;
  readonly suppressed: number;
  readonly confirmed: number;
  readonly requests: number | null;
  readonly requestedAt: number | null;
  readonly linkId: string | null;
  readonly accountKept: number;
  readonly accountEmail: string | null;
  readonly mailStopped: number;
}

const readSeats = (request: GuestCommsRequest, withAddresses: boolean) =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const scope: SQL[] = [eq(families.weddingId, request.weddingId), weddingIsLive];
    if (request.households !== "all") {
      scope.push(inArray(families.id, jsonEachIn([...request.households])));
    }
    return yield* dbQuery((): SeatRow[] | Promise<SeatRow[]> =>
      db
        .select({
          guestId: guests.id,
          familyId: families.id,
          weddingName: weddings.displayName,
          host: sql<number>`${families.kind} = 'host'`.mapWith(Number),
          withdrawn: sql<number>`${families.deactivatedAt} is not null`.mapWith(Number),
          emailHash: guests.emailHash,
          email: withAddresses ? guests.email : sql<null>`null`,
          hostAdded: sql<number>`${guests.emailSource} = 'organiser_attested'`.mapWith(Number),
          suppressed:
            sql<number>`exists (select 1 from ${emailSuppressions} where ${emailSuppressions.weddingId} = ${outerColumn(families.weddingId)} and ${emailSuppressions.emailHash} = ${outerColumn(guests.emailHash)} and ${bindsSeat(outerColumn(guests.id))})`.mapWith(
              Number,
            ),
          confirmed: sql<number>`${emailConfirmations.confirmedAt} is not null`.mapWith(Number),
          requests: emailConfirmations.requests,
          requestedAt: sql<number | null>`${emailConfirmations.requestedAt}`,
          linkId: guestAccountLinks.id,
          accountKept:
            sql<number>`${guestAccountLinks.accountEmail} is not null and ${guestAccountLinks.emailNoticeVersion} is not null`.mapWith(
              Number,
            ),
          accountEmail: withAddresses ? guestAccountLinks.accountEmail : sql<null>`null`,
          mailStopped: sql<number>`${guestAccountLinks.mailStoppedAt} is not null`.mapWith(Number),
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
        .orderBy(asc(families.id), asc(guests.sortOrder), asc(guests.id))
        .all(),
    );
  });

type Plan =
  | {
      readonly kind: "skip";
      readonly row: SeatRow;
      readonly via: boolean;
      readonly reason: GuestCommsSkipReason;
    }
  | { readonly kind: "mail"; readonly row: SeatRow; readonly via: boolean }
  | { readonly kind: "confirm"; readonly row: SeatRow; readonly hash: string };

interface Planned {
  readonly plans: readonly Plan[];
  readonly noAddress: number;
}

const isClaimable = (row: SeatRow, nowS: number): boolean =>
  row.confirmed === 0 &&
  (row.requests ?? 0) < MAX_CONFIRMATION_REQUESTS &&
  (row.requestedAt === null || row.requestedAt <= nowS - CONFIRMATION_SPACING_S);

function plan(rows: readonly SeatRow[], nowS: number): Planned {
  const plans: Plan[] = [];
  const household = new Set<string>();
  const asked = new Set<string>();
  let noAddress = 0;
  for (const row of rows) {
    const via = row.accountKept === 1 || row.mailStopped === 1;
    if (!via && row.emailHash === null) {
      noAddress += 1;
      continue;
    }
    if (row.host === 1) {
      plans.push({ kind: "skip", row, via, reason: "host_preview" });
    } else if (row.withdrawn === 1) {
      plans.push({ kind: "skip", row, via, reason: "withdrawn" });
    } else if (via) {
      plans.push(
        row.mailStopped === 1
          ? { kind: "skip", row, via, reason: "suppressed" }
          : { kind: "mail", row, via },
      );
    } else {
      const hash = row.emailHash!;
      const key = `${row.familyId}\n${hash}`;
      if (row.suppressed === 1) {
        plans.push({ kind: "skip", row, via, reason: "suppressed" });
      } else if (household.has(key)) {
        plans.push({ kind: "skip", row, via, reason: "same_address" });
      } else {
        household.add(key);
        if (row.confirmed === 1) {
          plans.push({ kind: "mail", row, via });
        } else if (!asked.has(hash) && isClaimable(row, nowS)) {
          asked.add(hash);
          plans.push({ kind: "confirm", row, hash });
        } else {
          plans.push({ kind: "skip", row, via, reason: "unconfirmed" });
        }
      }
    }
  }
  return { plans, noAddress };
}

const deliveryOf = (
  email: EmailService["Service"],
  links: GuestCommsLinks | null,
): GuestCommsDelivery =>
  email.sendKeyedBatch === undefined
    ? { state: "off", missing: "transport" }
    : links === null
      ? { state: "off", missing: "links" }
      : { state: "on" };

interface LogRow {
  readonly id: string;
  readonly guestId: string;
  readonly kind: GuestMailKind;
  result: GuestCommsResult;
  reason: string | null;
  readonly via: boolean;
}

const logRow = (
  guestId: string,
  kind: GuestMailKind,
  result: GuestCommsResult,
  reason: string | null,
  via: boolean,
): LogRow => ({ id: `gcl_${crypto.randomUUID()}`, guestId, kind, result, reason, via });

// WARNING: an insert builder, never db.run(sql), which bun:sqlite runs at once, outside the batch.
function insertLogStatement(
  db: Db,
  weddingId: string,
  rows: readonly LogRow[],
  createdAtS: number,
): BatchItem<"sqlite"> {
  const payload = JSON.stringify(
    rows.map((r) => [r.id, r.guestId, r.kind, r.result, r.reason, r.via ? 1 : 0]),
  );
  return db
    .insert(guestCommsLog)
    .select(
      sql`SELECT json_extract(value, '$[0]'), ${weddingId}, json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), ${createdAtS} FROM json_each(${payload}) WHERE exists (select 1 from ${guests} where ${guests.id} = json_extract(value, '$[1]'))`,
    );
}

function settleStatements(db: Db, rows: readonly LogRow[]): BatchItem<"sqlite">[] {
  const groups = new Map<
    string,
    { result: GuestCommsResult; reason: string | null; ids: string[] }
  >();
  for (const r of rows) {
    const key = `${r.result}\n${r.reason ?? ""}`;
    const group = groups.get(key) ?? { result: r.result, reason: r.reason, ids: [] };
    group.ids.push(r.id);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    db
      .update(guestCommsLog)
      .set({ result: g.result, reason: g.reason })
      .where(inArray(guestCommsLog.id, jsonEachIn(g.ids))),
  );
}

function releaseStatement(
  db: Db,
  weddingId: string,
  hashes: readonly string[],
  claimedAt: Date,
): BatchItem<"sqlite"> {
  return db
    .update(emailConfirmations)
    .set({ requestedAt: null, requests: sql`max(${emailConfirmations.requests} - 1, 0)` })
    .where(
      and(
        eq(emailConfirmations.weddingId, weddingId),
        eq(emailConfirmations.requestedAt, claimedAt),
        isNull(emailConfirmations.confirmedAt),
        inArray(emailConfirmations.emailHash, jsonEachIn([...hashes])),
      ),
    );
}

/**
 * Clear the asks counted against an address the guest has just saved as their
 * own, so they can be asked again; `requested_at` stays, so the next ask still
 * waits out the 7 days. For `guestEmailService.setOwn`'s batch.
 */
export function resetConfirmationRequestsStatement(
  db: Db,
  row: { weddingId: string; emailHash: string },
): BatchItem<"sqlite"> {
  return db
    .update(emailConfirmations)
    .set({ requests: 0 })
    .where(
      and(
        eq(emailConfirmations.weddingId, row.weddingId),
        eq(emailConfirmations.emailHash, row.emailHash),
        isNull(emailConfirmations.confirmedAt),
      ),
    );
}

type Answer =
  | { readonly kind: "accepted"; readonly refused: ReadonlySet<number> }
  | { readonly kind: "refused"; readonly reason: "render_failed" | "dispatch_failed" }
  | { readonly kind: "rate_limited" }
  | {
      readonly kind: "unknown";
      readonly reason: "timeout" | "api_unreachable" | "dispatch_failed";
    };

function readAnswer(exit: Exit.Exit<Option.Option<KeyedBatchResult>, EmailError>): Answer {
  if (Exit.isSuccess(exit)) {
    return Option.isSome(exit.value)
      ? { kind: "accepted", refused: new Set(exit.value.value.refusedIndexes) }
      : { kind: "unknown", reason: "timeout" };
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isNone(failure)) return { kind: "unknown", reason: "dispatch_failed" };
  const error = failure.value;
  if (error.reason === "rate_limited" || error.status === 429) return { kind: "rate_limited" };
  if (error.reason === "render_failed") return { kind: "refused", reason: "render_failed" };
  if (error.reason === "api_unreachable") return { kind: "unknown", reason: "api_unreachable" };
  if (error.status === 409) return { kind: "unknown", reason: "dispatch_failed" };
  if (error.status !== undefined && error.status >= 400 && error.status < 500) {
    return { kind: "refused", reason: "dispatch_failed" };
  }
  if (error.status === undefined) return { kind: "refused", reason: "dispatch_failed" };
  return { kind: "unknown", reason: "dispatch_failed" };
}

interface Message {
  readonly input: SendEmailInput;
  readonly row: LogRow;
  readonly claimed: string | null;
}

const outcomeOf = (row: LogRow): GuestCommsAddressOutcome =>
  row.via
    ? { guestId: row.guestId, kind: row.kind, result: "linked_account", reason: null }
    : { guestId: row.guestId, kind: row.kind, result: row.result, reason: row.reason };

function recordMetrics(rows: readonly LogRow[]): void {
  const counts = new Map<string, number>();
  for (const r of rows)
    counts.set(`${r.kind}\n${r.result}`, (counts.get(`${r.kind}\n${r.result}`) ?? 0) + 1);
  for (const [key, count] of counts) {
    const [kind, result] = key.split("\n") as [GuestMailKind, GuestCommsResult];
    metricGuestCommsAddresses(kind, result, count);
  }
}

const countsOf = (rows: readonly LogRow[]) => {
  const out: Record<string, number> = {};
  for (const r of rows) {
    const key = r.via ? "linked_account" : r.result;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
};

const write = (
  db: Db,
  statements: BatchItem<"sqlite">[],
  stage: GuestCommsWriteError["stage"],
): Effect.Effect<void, GuestCommsWriteError> =>
  Effect.tryPromise({
    try: () => commitBatch(db, statements),
    catch: (cause) => new GuestCommsWriteError({ stage, cause }),
  });

const claim = (db: Db, weddingId: string, hashes: readonly string[], nowS: number) =>
  hashes.length === 0
    ? Effect.succeed(new Set<string>())
    : Effect.tryPromise({
        try: () =>
          Promise.resolve(
            db.all<{ email_hash: string }>(
              sql`insert into ${emailConfirmations} (wedding_id, email_hash, requested_at, requests, confirmed_at) select ${weddingId}, value, ${nowS}, 1, null from json_each(${JSON.stringify(hashes)}) where true on conflict (wedding_id, email_hash) do update set requested_at = excluded.requested_at, requests = ${emailConfirmations}.requests + 1 where ${emailConfirmations}.confirmed_at is null and ${emailConfirmations}.requests < ${MAX_CONFIRMATION_REQUESTS} and (${emailConfirmations}.requested_at is null or ${emailConfirmations}.requested_at <= ${nowS - CONFIRMATION_SPACING_S}) returning email_hash`,
            ),
          ),
        catch: (cause) => new GuestCommsWriteError({ stage: "claim", cause }),
      }).pipe(Effect.map((rows) => new Set(rows.map((r) => r.email_hash))));

function unsubscribeSeatStatement(
  db: Db,
  target: { weddingId: string; guestId: string; emailHash: string },
  now: Date,
): BatchItem<"sqlite"> {
  return db
    .insert(emailSuppressions)
    .select(
      db
        .select({
          id: bound(crypto.randomUUID(), emailSuppressions.id),
          weddingId: bound(target.weddingId, emailSuppressions.weddingId),
          emailHash: bound(target.emailHash, emailSuppressions.emailHash),
          guestId: sql`${guests.id}`.as("guest_id"),
          reason: bound("unsubscribed", emailSuppressions.reason),
          createdAt: bound(now, emailSuppressions.createdAt),
        })
        .from(guests)
        .innerJoin(families, eq(guests.familyId, families.id))
        .where(and(eq(guests.id, target.guestId), eq(families.weddingId, target.weddingId))),
    )
    .onConflictDoUpdate({
      target: [emailSuppressions.weddingId, emailSuppressions.emailHash, emailSuppressions.guestId],
      set: { reason: sql`excluded.reason`, createdAt: sql`excluded.created_at` },
      setWhere: sql`${emailSuppressions.reason} = 'guest_removed_own'`,
    });
}

function unsubscribeGoneSeatStatement(
  db: Db,
  target: { weddingId: string; guestId: string; emailHash: string },
  now: Date,
): BatchItem<"sqlite"> {
  return db.insert(emailSuppressions).select(
    db
      .select({
        id: bound(crypto.randomUUID(), emailSuppressions.id),
        weddingId: sql`${weddings.id}`.as("wedding_id"),
        emailHash: bound(target.emailHash, emailSuppressions.emailHash),
        guestId: sql`null`.as("guest_id"),
        reason: bound("unsubscribed", emailSuppressions.reason),
        createdAt: bound(now, emailSuppressions.createdAt),
      })
      .from(weddings)
      .where(
        and(
          eq(weddings.id, target.weddingId),
          sql`not exists (select 1 from ${guests} inner join ${families} on ${families.id} = ${guests.familyId} where ${guests.id} = ${target.guestId} and ${families.weddingId} = ${target.weddingId})`,
          sql`not exists (select 1 from ${emailSuppressions} where ${emailSuppressions.weddingId} = ${target.weddingId} and ${emailSuppressions.emailHash} = ${target.emailHash} and ${emailSuppressions.reason} <> 'guest_removed_own')`,
        ),
      ),
  );
}

export const guestCommsService = {
  /** What {@link guestCommsService.send} would do now. Reads only. */
  preview(
    request: GuestCommsRequest,
    options: GuestCommsOptions,
  ): Effect.Effect<GuestCommsPreview, never, DbService | EmailService> {
    return Effect.gen(function* () {
      const email = yield* EmailService;
      const now = options.now ?? new Date();
      const rows = yield* readSeats(request, false);
      const { plans, noAddress } = plan(rows, epochSeconds(now));
      const skipped = {
        suppressed: 0,
        host_preview: 0,
        withdrawn: 0,
        unconfirmed: 0,
        same_address: 0,
      } satisfies Record<GuestCommsSkipReason, number>;
      let toSend = 0;
      let confirmationsToSend = 0;
      let linkedAccount = 0;
      for (const p of plans) {
        if (p.kind !== "confirm" && p.via) linkedAccount += 1;
        else if (p.kind === "skip") skipped[p.reason] += 1;
        else if (p.kind === "mail") toSend += 1;
        else {
          confirmationsToSend += 1;
          skipped.unconfirmed += 1;
        }
      }
      return {
        delivery: deliveryOf(email, options.links),
        toSend,
        confirmationsToSend,
        skipped,
        noAddress,
        linkedAccount,
      };
    }).pipe(Effect.withSpan("cire.guest_comms.preview"));
  },

  /**
   * Send one kind of email to the request's households, through Resend's
   * keyed batch, and log what came of every address. An unconfirmed address
   * is asked to confirm in place of the email. Batches of up to 100 go one
   * after another; the first rate limit or unanswered batch stops the send.
   * Every row is written before its batch goes, as `unknown`, and settled
   * after, so a send cut off anywhere leaves no address unlogged.
   */
  send(
    request: GuestCommsRequest,
    options: GuestCommsOptions,
  ): Effect.Effect<GuestCommsSendResult, GuestCommsWriteError, DbService | EmailService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const email = yield* EmailService;
      const now = options.now ?? new Date();
      const nowS = epochSeconds(now);
      const claimedAt = new Date(nowS * 1000);
      const delivery = deliveryOf(email, options.links);
      const rows = yield* readSeats(request, delivery.state === "on");
      const { plans, noAddress } = plan(rows, nowS);
      const weddingName = rows[0]?.weddingName ?? "";

      const skips: LogRow[] = [];
      const pending: Exclude<Plan, { kind: "skip" }>[] = [];
      for (const p of plans) {
        if (p.kind === "skip")
          skips.push(logRow(p.row.guestId, request.kind, "skipped", p.reason, p.via));
        else pending.push(p);
      }

      if (delivery.state === "off" || options.links === null || !email.sendKeyedBatch) {
        const rowsOff = [...skips];
        for (const p of pending) {
          if (p.kind === "mail") {
            rowsOff.push(logRow(p.row.guestId, request.kind, "not_sent", "delivery_off", p.via));
          } else {
            rowsOff.push(logRow(p.row.guestId, request.kind, "skipped", "unconfirmed", false));
            rowsOff.push(
              logRow(p.row.guestId, "address_confirmation", "not_sent", "delivery_off", false),
            );
          }
        }
        if (rowsOff.length > 0) {
          yield* write(db, [insertLogStatement(db, request.weddingId, rowsOff, nowS)], "log");
        }
        recordMetrics(rowsOff);
        yield* Effect.logInfo("guest comms: delivery off — nothing sent").pipe(
          Effect.annotateLogs({
            kind: request.kind,
            missing: delivery.state === "off" ? delivery.missing : "transport",
            ...countsOf(rowsOff),
          }),
        );
        return { delivery, outcomes: rowsOff.map(outcomeOf), noAddress };
      }

      const links = options.links;
      const sendKeyedBatch = email.sendKeyedBatch;
      const claimed = yield* claim(
        db,
        request.weddingId,
        pending.flatMap((p) => (p.kind === "confirm" ? [p.hash] : [])),
        nowS,
      );
      const keys = yield* Effect.promise(() => links.keys());
      const seal = (key: CryptoKey, target: GuestLinkTarget) =>
        Effect.promise(() => sealGuestLink(key, target));

      const messages: Message[] = [];
      for (const p of pending) {
        const { row } = p;
        if (p.kind === "confirm" && !claimed.has(p.hash)) {
          skips.push(logRow(row.guestId, request.kind, "skipped", "unconfirmed", false));
          continue;
        }
        const viaAccount = p.kind === "mail" && p.via;
        const to = viaAccount ? row.accountEmail : row.email;
        if (to === null) continue;
        const unsubscribe = yield* seal(keys.unsubscribe, {
          weddingId: request.weddingId,
          guestId: row.guestId,
          to: viaAccount ? { link: row.linkId! } : { address: row.emailHash! },
        });
        const frame = {
          weddingName,
          unsubscribeUrl: guestLinkUrl(links.apiOrigin, "unsubscribe", unsubscribe),
          privacyNoticeUrl: links.privacyNoticeUrl,
          hostAdded: !viaAccount && row.hostAdded === 1,
        };
        if (p.kind === "mail") {
          const composed = request.compose({ guestId: row.guestId, familyId: row.familyId });
          messages.push({
            input: { template: composed.template, to, data: { ...composed.data, ...frame } },
            row: logRow(row.guestId, request.kind, "unknown", null, viaAccount),
            claimed: null,
          });
        } else {
          skips.push(logRow(row.guestId, request.kind, "skipped", "unconfirmed", false));
          const confirm = yield* seal(keys.confirm, {
            weddingId: request.weddingId,
            guestId: row.guestId,
            to: { address: p.hash },
          });
          messages.push({
            input: {
              template: "guest-address-confirmation",
              to,
              data: { ...frame, confirmUrl: guestLinkUrl(links.apiOrigin, "confirm", confirm) },
            },
            row: logRow(row.guestId, "address_confirmation", "unknown", null, false),
            claimed: p.hash,
          });
        }
      }

      const chunks: Message[][] = [];
      for (let i = 0; i < messages.length; i += RESEND_BATCH) {
        chunks.push(messages.slice(i, i + RESEND_BATCH));
      }
      const firstRows = [...skips, ...(chunks[0] ?? []).map((m) => m.row)];
      if (firstRows.length > 0) {
        yield* write(db, [insertLogStatement(db, request.weddingId, firstRows, nowS)], "log");
      }

      const sendId = crypto.randomUUID();
      const timeout = options.timeout ?? DEFAULT_TIMEOUT;
      for (const [n, chunk] of chunks.entries()) {
        const inputs = chunk.map((m) => m.input);
        const idempotencyKey = `guest-comms/${sendId}/${n}`;
        const attempt = () =>
          Effect.exit(
            sendKeyedBatch(inputs, { idempotencyKey }).pipe(Effect.timeoutOption(timeout)),
          );
        let answer = readAnswer(yield* attempt());
        if (answer.kind === "unknown") answer = readAnswer(yield* attempt());

        const release: string[] = [];
        const settle = (
          m: Message,
          result: GuestCommsResult,
          reason: string | null,
          give: boolean,
        ) => {
          m.row.result = result;
          m.row.reason = reason;
          if (give && m.claimed !== null) release.push(m.claimed);
        };
        let stop: { result: GuestCommsResult; reason: string } | null = null;
        if (answer.kind === "accepted") {
          const refused = answer.refused;
          chunk.forEach((m, i) =>
            refused.has(i) ? settle(m, "failed", "refused", true) : settle(m, "sent", null, false),
          );
        } else if (answer.kind === "refused") {
          for (const m of chunk) settle(m, "failed", answer.reason, true);
          yield* Effect.logWarning("guest comms: batch refused").pipe(
            Effect.annotateLogs({ kind: request.kind, reason: answer.reason, size: chunk.length }),
          );
        } else if (answer.kind === "rate_limited") {
          for (const m of chunk) settle(m, "not_sent", "rate_limited", true);
          stop = { result: "not_sent", reason: "rate_limited" };
        } else {
          for (const m of chunk) settle(m, "unknown", answer.reason, false);
          stop = { result: "not_sent", reason: "send_stopped" };
        }

        const statements = settleStatements(
          db,
          chunk.map((m) => m.row),
        );
        const rest = stop ? chunks.slice(n + 1).flat() : (chunks[n + 1] ?? []);
        for (const m of rest) {
          if (stop) settle(m, stop.result, stop.reason, true);
        }
        if (release.length > 0) {
          statements.push(releaseStatement(db, request.weddingId, release, claimedAt));
        }
        if (rest.length > 0) {
          statements.push(
            insertLogStatement(
              db,
              request.weddingId,
              rest.map((m) => m.row),
              nowS,
            ),
          );
        }
        yield* write(db, statements, "log");
        if (stop) {
          yield* Effect.logWarning("guest comms: send stopped").pipe(
            Effect.annotateLogs({
              kind: request.kind,
              reason: answer.kind,
              batch: n,
              left: rest.length,
            }),
          );
          break;
        }
      }

      const all = [...skips, ...messages.map((m) => m.row)];
      recordMetrics(all);
      yield* Effect.logInfo("guest comms send complete").pipe(
        Effect.annotateLogs({ kind: request.kind, batches: chunks.length, ...countsOf(all) }),
      );
      const order = new Map(rows.map((r, i) => [r.guestId, i]));
      const outcomes = all
        .toSorted((a, b) => (order.get(a.guestId) ?? 0) - (order.get(b.guestId) ?? 0))
        .map(outcomeOf);
      return { delivery, outcomes, noAddress };
    }).pipe(
      Effect.tapError((error) =>
        Effect.logError("guest comms: a write failed — send stopped").pipe(
          Effect.annotateLogs({ kind: request.kind, stage: error.stage }),
        ),
      ),
      Effect.withSpan("cire.guest_comms.send"),
    );
  },

  /**
   * Stop the email a link came in: for the seat's own address, a suppression
   * row (see {@link unsubscribeSeatStatement}); for a linked account's
   * address, `mail_stopped_at` on that link alone, so no row keyed by that
   * address's hash exists for anyone to test a guess against. A stopped link
   * stops every email to its seat, at the seat's own address too, until the
   * link goes. Writes nothing for a wedding that is gone.
   */
  unsubscribe(
    target: GuestLinkTarget,
    now: Date = new Date(),
  ): Effect.Effect<void, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      if (target.to.link !== undefined) {
        yield* write(
          db,
          [
            db
              .update(guestAccountLinks)
              .set({
                mailStoppedAt: sql`coalesce(${guestAccountLinks.mailStoppedAt}, ${epochSeconds(now)})`,
              })
              .where(
                and(
                  eq(guestAccountLinks.id, target.to.link),
                  eq(guestAccountLinks.guestId, target.guestId),
                  eq(guestAccountLinks.weddingId, target.weddingId),
                ),
              ),
          ],
          "link",
        );
        return;
      }
      const seat = {
        weddingId: target.weddingId,
        guestId: target.guestId,
        emailHash: target.to.address,
      };
      yield* write(
        db,
        [unsubscribeSeatStatement(db, seat, now), unsubscribeGoneSeatStatement(db, seat, now)],
        "link",
      );
    }).pipe(Effect.withSpan("cire.guest_comms.unsubscribe"));
  },

  /**
   * Mark the address a confirmation link names as confirmed for its wedding.
   * The first confirmation's time stays. Writes nothing for a wedding that is
   * gone.
   */
  confirm(
    target: { readonly weddingId: string; readonly emailHash: string },
    now: Date = new Date(),
  ): Effect.Effect<void, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      yield* write(
        db,
        [
          db
            .insert(emailConfirmations)
            .select(
              db
                .select({
                  weddingId: sql`${weddings.id}`.as("wedding_id"),
                  emailHash: bound(target.emailHash, emailConfirmations.emailHash),
                  requestedAt: sql`null`.as("requested_at"),
                  requests: bound(0, emailConfirmations.requests),
                  confirmedAt: bound(now, emailConfirmations.confirmedAt),
                })
                .from(weddings)
                .where(eq(weddings.id, target.weddingId)),
            )
            .onConflictDoUpdate({
              target: [emailConfirmations.weddingId, emailConfirmations.emailHash],
              set: {
                confirmedAt: sql`coalesce(${emailConfirmations.confirmedAt}, excluded.confirmed_at)`,
              },
            }),
        ],
        "link",
      );
    }).pipe(Effect.withSpan("cire.guest_comms.confirm"));
  },
};
