import { emailConfirmations, emailSuppressions, type GuestMailKind, weddings } from "@cire/db";
import {
  EmailError,
  EmailService,
  type GuestContent,
  type GuestTemplate,
  type KeyedBatchResult,
  type SendEmailInput,
} from "@shared/email";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, type Duration, Effect, Exit, Option } from "effect";

import { bound, commitBatchResults, DbService } from "../db";
import type { Db } from "../db";
import {
  type GuestLinkKeys,
  type GuestLinkTarget,
  guestLinkUrl,
  mailboxTag,
  sealGuestLink,
} from "../lib/guest-comms-links";
import { metricGuestCommsAddresses } from "../metrics";
import {
  bindsSeat,
  hashGuestEmail,
  stopAccountMailStatements,
  unsubscribeAddressStatements,
} from "./email-suppression";
import {
  type AskedMailbox,
  claimAsksStatements,
  countAsksStatements,
  type GuestCommsResult,
  heldReason,
  insertLogStatement,
  type LogRow,
  logRow,
  type Outcome,
  releaseAsksStatements,
  type SendContext,
  settleStatements,
  type WrittenRow,
} from "./guest-comms-log";
import {
  type GuestCommsKind,
  type Plan,
  planGuestMail,
  type PlannedSkipReason,
} from "./guest-comms-plan";

export type { GuestCommsResult } from "./guest-comms-log";
export type { GuestCommsKind, GuestCommsSkipReason } from "./guest-comms-plan";

/** What a caller composes for one seat: a guest template and its own data. */
export type GuestMessage = {
  [T in GuestTemplate]: { readonly template: T; readonly data: GuestContent<T> };
}[GuestTemplate];

/** One send or preview: which wedding, which email, to whom, for which host. */
export interface GuestCommsRequest {
  readonly weddingId: string;
  readonly kind: GuestCommsKind;
  /** Family ids, or every household of the wedding. */
  readonly households: readonly string[] | "all";
  /**
   * The OSN profile id of the host the send is for, whom the day's confirmation
   * emails count against. A scheduled send names the host who scheduled it.
   */
  readonly hostOsnProfileId: string;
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

/**
 * What came of one email to one seat, as its comms log row says, except for
 * a seat mailed at its linked musubi account's address, or stopped from it
 * (kept or since cleared): that reads `linked_account` and no more, so nothing
 * a host sees turns on that address or shows the stop. And except for an ask
 * held back because other weddings have asked the mailbox enough that day: that
 * reads as the other emails of its batch ended, or as `sent` with none beside
 * it, so nothing here turns on another wedding.
 */
export interface GuestCommsAddressOutcome {
  readonly guestId: string;
  readonly kind: GuestMailKind;
  readonly result: GuestCommsResult | "linked_account";
  readonly reason: string | null;
}

export interface GuestCommsSendResult {
  readonly delivery: GuestCommsDelivery;
  /** In seat order: by household, then the household's own order. */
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
  /** Seats that would not get the email, by why. */
  readonly skipped: Readonly<Record<PlannedSkipReason, number>>;
  readonly noAddress: number;
  /** Seats mailed at their linked musubi account's address or stopped from it, whatever would happen. */
  readonly linkedAccount: number;
}

/** What a POST to an email's unsubscribe link did. `nothing`: there was nothing left to stop. */
export type UnsubscribeResult = "stopped" | "nothing";

/**
 * What a POST to an email's confirm link did. `stopped`: the address is
 * confirmed, and the seat is still opted out of mail there. `nothing`: the
 * wedding is gone.
 */
export type ConfirmResult = "confirmed" | "stopped" | "nothing";

/** The database refused a write. A send stops there: nothing later is mailed. */
export class GuestCommsWriteError extends Data.TaggedError("GuestCommsWriteError")<{
  readonly stage: "log" | "link";
  readonly cause: unknown;
}> {}

const RESEND_BATCH = 100;
const DEFAULT_TIMEOUT: Duration.Input = "10 seconds";

const deliveryOf = (
  email: EmailService["Service"],
  links: GuestCommsLinks | null,
): GuestCommsDelivery =>
  email.sendKeyedBatch === undefined
    ? { state: "off", missing: "transport" }
    : links === null
      ? { state: "off", missing: "links" }
      : { state: "on" };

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
  if (error.status === undefined || (error.status >= 400 && error.status < 500)) {
    return { kind: "refused", reason: "dispatch_failed" };
  }
  return { kind: "unknown", reason: "dispatch_failed" };
}

const outcomeAt = (answer: Answer, index: number): Outcome => {
  switch (answer.kind) {
    case "accepted":
      return answer.refused.has(index)
        ? { result: "failed", reason: "refused" }
        : { result: "sent", reason: null };
    case "refused":
      return { result: "failed", reason: answer.reason };
    case "rate_limited":
      return { result: "not_sent", reason: "rate_limited" };
    case "unknown":
      return { result: "unknown", reason: answer.reason };
  }
};

const stoppedBy = (answer: Answer): Outcome | null =>
  answer.kind === "rate_limited"
    ? { result: "not_sent", reason: "rate_limited" }
    : answer.kind === "unknown"
      ? { result: "not_sent", reason: "send_stopped" }
      : null;

type Deliverable = Exclude<Plan, { kind: "skip" }>;

const unconfirmedRow = (guestId: string, kind: GuestCommsKind): LogRow =>
  logRow({ guestId, kind, result: "skipped", reason: "unconfirmed", via: false });

const unsentRows = (
  plans: readonly Deliverable[],
  kind: GuestCommsKind,
  outcome: Outcome,
): LogRow[] =>
  plans.flatMap((p) => {
    const { guestId } = p.row;
    return p.kind === "mail"
      ? [logRow({ guestId, kind, ...outcome, via: p.via })]
      : [
          unconfirmedRow(guestId, kind),
          logRow({ guestId, kind: "address_confirmation", ...outcome, via: false }),
        ];
  });

interface Message {
  readonly input: SendEmailInput;
  readonly row: LogRow;
  readonly asks: AskedMailbox | null;
}

interface Writer {
  readonly request: GuestCommsRequest;
  readonly links: GuestCommsLinks;
  readonly keys: GuestLinkKeys;
  readonly weddingName: string;
}

async function writeMessage(writer: Writer, plan: Deliverable): Promise<Message> {
  const { request, links, keys, weddingName } = writer;
  const { weddingId } = request;
  const { row, via } = plan;
  const { guestId, familyId } = row;
  const to = plan.via ? row.accountEmail! : plan.address.email;
  const unsubscribe = await sealGuestLink(keys.unsubscribe, {
    weddingId,
    guestId,
    to: plan.via ? { account: row.osnAccountId! } : { address: plan.address.hash },
  });
  const frame = {
    weddingName,
    unsubscribeUrl: guestLinkUrl(links.apiOrigin, "unsubscribe", unsubscribe),
    privacyNoticeUrl: links.privacyNoticeUrl,
    hostAdded: !via && row.hostAdded === 1,
  };
  if (plan.kind === "confirm") {
    const { hash } = plan.address;
    const confirm = await sealGuestLink(keys.confirm, {
      weddingId,
      guestId,
      to: { address: hash },
    });
    const asks = { hash: plan.mailbox, tag: await mailboxTag(keys.mailbox, to) };
    return {
      input: {
        template: "guest-address-confirmation",
        to,
        data: { ...frame, confirmUrl: guestLinkUrl(links.apiOrigin, "confirm", confirm) },
      },
      row: logRow({
        guestId,
        kind: "address_confirmation",
        result: "unknown",
        reason: null,
        via,
        to: { emailHash: hash, asks },
      }),
      asks,
    };
  }
  const composed = request.compose({ guestId, familyId });
  return {
    input: { template: composed.template, to, data: { ...composed.data, ...frame } },
    row: logRow({
      guestId,
      kind: request.kind,
      result: "unknown",
      reason: null,
      via,
      to: plan.via
        ? {
            osnAccountId: row.osnAccountId!,
            accountEmail: to,
            accountEmailHash: await hashGuestEmail(weddingId, to),
          }
        : { emailHash: plan.address.hash },
    }),
    asks: null,
  };
}

const outcomeOf = (row: LogRow): GuestCommsAddressOutcome => {
  const { guestId, kind } = row;
  if (row.via) return { guestId, kind, result: "linked_account", reason: null };
  const { result, reason } = row.shownAs ?? row;
  return { guestId, kind, result, reason };
};

const heldRow = ({ row }: Message, shown: Outcome): LogRow => ({
  ...row,
  result: "skipped",
  reason: heldReason(shown),
  shownAs: shown,
});

const didNotGo = ({ result }: Outcome): boolean => result === "failed" || result === "not_sent";

const recordMetrics = (rows: readonly LogRow[]): void => {
  for (const group of Map.groupBy(rows, (r) => `${r.kind} ${r.result}`).values()) {
    const [first] = group;
    if (first) metricGuestCommsAddresses(first.kind, first.result, group.length);
  }
};

const countsOf = (rows: readonly LogRow[]): Record<string, number> =>
  Object.fromEntries(
    [...Map.groupBy(rows, (r) => (r.via ? "linked_account" : r.result))].map(([key, group]) => [
      key,
      group.length,
    ]),
  );

const write = (
  db: Db,
  statements: BatchItem<"sqlite">[],
  stage: GuestCommsWriteError["stage"],
): Effect.Effect<unknown[], GuestCommsWriteError> =>
  Effect.tryPromise({
    try: () => commitBatchResults(db, statements),
    catch: (cause) => new GuestCommsWriteError({ stage, cause }),
  });

const deliver = (
  send: SendContext,
  writer: Writer,
  sendKeyedBatch: NonNullable<EmailService["Service"]["sendKeyedBatch"]>,
  timeout: Duration.Input,
  plans: readonly Deliverable[],
  opening: readonly LogRow[],
): Effect.Effect<LogRow[], GuestCommsWriteError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const { kind } = writer.request;
    const sendId = crypto.randomUUID();
    const ended: LogRow[] = [...opening];
    let settling: BatchItem<"sqlite">[] = [];
    let resting: LogRow[] = [...opening];
    for (let n = 0; n * RESEND_BATCH < plans.length; n += 1) {
      const batch = plans.slice(n * RESEND_BATCH, (n + 1) * RESEND_BATCH);
      const later = plans.slice((n + 1) * RESEND_BATCH);
      const written = yield* Effect.tryPromise(() =>
        Promise.all(batch.map((p) => writeMessage(writer, p))),
      ).pipe(Effect.option);
      if (Option.isNone(written)) {
        const rows = [
          ...unsentRows(batch, kind, { result: "failed", reason: "render_failed" }),
          ...unsentRows(later, kind, { result: "not_sent", reason: "send_stopped" }),
        ];
        ended.push(...rows);
        resting.push(...rows);
        yield* Effect.logError("guest comms: a batch could not be built — send stopped").pipe(
          Effect.annotateLogs({ kind, batch: n, size: batch.length, left: later.length }),
        );
        break;
      }

      const messages = written.value;
      const claimId = `${sendId}/${n}`;
      const asking = messages.flatMap((m) =>
        m.asks === null ? [] : [unconfirmedRow(m.row.guestId, kind)],
      );
      const rows = messages.map((m) => m.row);
      const first = [...settling, ...claimAsksStatements(db, send, claimId, rows)];
      const answers = yield* write(
        db,
        [
          ...first,
          insertLogStatement(db, send, claimId, [...resting, ...asking, ...rows]),
          ...countAsksStatements(db, send, claimId, rows),
        ],
        "log",
      );
      settling = [];
      resting = [];
      ended.push(...asking);
      const kept = new Map((answers[first.length] as WrittenRow[]).map((r) => [r.id, r]));
      const going: Message[] = [];
      const held: Message[] = [];
      for (const m of messages) {
        const row = kept.get(m.row.id);
        if (row?.result === "unknown") going.push(m);
        else if (m.asks === null) {
          ended.push({ ...m.row, result: "skipped", reason: row?.reason ?? "changed" });
        } else if (row !== undefined) held.push(m);
      }
      if (going.length === 0) {
        const heldRows = held.map((m) => heldRow(m, { result: "sent", reason: null }));
        ended.push(...heldRows);
        settling = settleStatements(db, heldRows);
        continue;
      }

      const inputs = going.map((m) => m.input);
      const attempt = () =>
        Effect.exit(
          sendKeyedBatch(inputs, { idempotencyKey: `guest-comms/${claimId}` }).pipe(
            Effect.timeoutOption(timeout),
          ),
        ).pipe(Effect.map(readAnswer));
      let answer = yield* attempt();
      if (answer.kind === "unknown") {
        const again = yield* attempt();
        if (again.kind === "accepted") answer = again;
      }

      const ofBatch = outcomeAt(answer, -1);
      const settled = [
        ...going.map((m, i) => ({ ...m.row, ...outcomeAt(answer, i) })),
        ...held.map((m) => heldRow(m, ofBatch)),
      ];
      const asksOf = (some: readonly Message[]) =>
        some.flatMap((m) => (m.asks === null ? [] : [m.asks]));
      ended.push(...settled);
      settling = [
        ...settleStatements(db, settled),
        ...releaseAsksStatements(db, send, claimId, {
          made: asksOf(going.filter((_, i) => didNotGo(outcomeAt(answer, i)))),
          held: didNotGo(ofBatch) ? asksOf(held) : [],
        }),
      ];
      if (answer.kind === "refused") {
        yield* Effect.logWarning("guest comms: batch refused").pipe(
          Effect.annotateLogs({ kind, batch: n, reason: answer.reason, size: going.length }),
        );
      }
      const stop = stoppedBy(answer);
      if (stop !== null) {
        resting = unsentRows(later, kind, stop);
        ended.push(...resting);
        yield* Effect.logWarning("guest comms: send stopped").pipe(
          Effect.annotateLogs({ kind, batch: n, reason: answer.kind, left: later.length }),
        );
        break;
      }
    }
    yield* write(
      db,
      resting.length === 0
        ? settling
        : [...settling, insertLogStatement(db, send, sendId, resting)],
      "log",
    );
    return ended;
  });

export const guestCommsService = {
  /** What {@link guestCommsService.send} would do now. Reads only. */
  preview(
    request: GuestCommsRequest,
    options: GuestCommsOptions,
  ): Effect.Effect<GuestCommsPreview, never, DbService | EmailService> {
    return Effect.gen(function* () {
      const email = yield* EmailService;
      const { plans, noAddress } = yield* planGuestMail(
        request,
        options.now ?? new Date(),
        options.links?.keys ?? null,
        false,
      );
      const skipped = {
        suppressed: 0,
        host_preview: 0,
        withdrawn: 0,
        unconfirmed: 0,
        same_address: 0,
        repeat: 0,
      };
      let toSend = 0;
      let confirmationsToSend = 0;
      let linkedAccount = 0;
      for (const p of plans) {
        if (p.via) linkedAccount += 1;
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
   * after another, each with one database call before it: the call settles the
   * batch before, claims this batch's asks and writes this batch's rows as
   * `unknown`, and only a row written so is mailed ({@link insertLogStatement}).
   * So a send cut off anywhere leaves no email unlogged and asks nobody it did
   * not log, a second send within the repeat window mails nobody twice, and a
   * stop, a deletion or a changed address since the read keeps its seat from
   * being mailed. The first rate limit or unanswered batch stops the send.
   */
  send(
    request: GuestCommsRequest,
    options: GuestCommsOptions,
  ): Effect.Effect<GuestCommsSendResult, GuestCommsWriteError, DbService | EmailService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const email = yield* EmailService;
      const now = options.now ?? new Date();
      const { kind, weddingId, hostOsnProfileId } = request;
      const delivery = deliveryOf(email, options.links);
      const { plans, noAddress, weddingName } = yield* planGuestMail(
        request,
        now,
        options.links?.keys ?? null,
        delivery.state === "on",
      );
      const send: SendContext = { weddingId, hostOsnProfileId, now };
      const skips: LogRow[] = [];
      const pending: Deliverable[] = [];
      for (const p of plans) {
        if (p.kind === "skip") {
          const { guestId } = p.row;
          skips.push(logRow({ guestId, kind, result: "skipped", reason: p.reason, via: p.via }));
        } else pending.push(p);
      }

      const { links } = options;
      const { sendKeyedBatch } = email;
      let rows: LogRow[];
      if (links === null || sendKeyedBatch === undefined) {
        const off = { result: "not_sent", reason: "delivery_off" } as const;
        rows = [...skips, ...unsentRows(pending, kind, off)];
        if (rows.length > 0) {
          yield* write(db, [insertLogStatement(db, send, "", rows)], "log");
        }
      } else {
        const keys = yield* Effect.promise(() => links.keys());
        rows = yield* deliver(
          send,
          { request, links, keys, weddingName },
          sendKeyedBatch,
          options.timeout ?? DEFAULT_TIMEOUT,
          pending,
          skips,
        );
      }

      recordMetrics(rows);
      const counts = { kind, ...countsOf(rows) };
      yield* delivery.state === "off"
        ? Effect.logInfo("guest comms: delivery off — nothing sent").pipe(
            Effect.annotateLogs({ ...counts, missing: delivery.missing }),
          )
        : Effect.logInfo("guest comms send complete").pipe(Effect.annotateLogs(counts));
      const order = new Map(plans.map((p, i) => [p.row.guestId, i]));
      const outcomes = rows
        .toSorted((a, b) => order.get(a.guestId)! - order.get(b.guestId)!)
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
   * Stop the emails a link came in, and say whether they are stopped: for the
   * seat's own address, {@link unsubscribeAddressStatements}; for a linked
   * account's address, {@link stopAccountMailStatements}, which keeps no row
   * keyed by that address's hash for anyone to test a guess against. A stopped
   * link stops every email to its seat, at the seat's own address too.
   */
  unsubscribe(
    target: GuestLinkTarget,
    now: Date = new Date(),
  ): Effect.Effect<UnsubscribeResult, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, guestId, to } = target;
      const results = yield* write(
        db,
        to.account === undefined
          ? unsubscribeAddressStatements(db, { weddingId, guestId, emailHash: to.address }, now)
          : stopAccountMailStatements(db, { weddingId, guestId, osnAccountId: to.account }, now),
        "link",
      );
      return (results.at(-1) as unknown[]).length > 0 ? ("stopped" as const) : ("nothing" as const);
    }).pipe(Effect.withSpan("cire.guest_comms.unsubscribe"));
  },

  /**
   * Mark the address a confirmation link names as confirmed for its wedding,
   * at `now` even when it was before, so that a seat which must be confirmed
   * afresh takes it, and say whether the seat it was sent for is opted out of
   * mail there. A stop on the seat's account link is not
   * told: the hosts may read this address, and must not learn of one.
   */
  confirm(
    target: { readonly weddingId: string; readonly guestId: string; readonly emailHash: string },
    now: Date = new Date(),
  ): Effect.Effect<ConfirmResult, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, guestId, emailHash } = target;
      const suppressed = db
        .select({ one: sql`1` })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.weddingId, weddingId),
            eq(emailSuppressions.emailHash, emailHash),
            bindsSeat(sql`${guestId}`),
          ),
        );
      const results = yield* write(
        db,
        [
          db
            .insert(emailConfirmations)
            .select(
              db
                .select({
                  weddingId: sql`${weddings.id}`.as("wedding_id"),
                  emailHash: bound(emailHash, emailConfirmations.emailHash),
                  confirmedAt: bound(now, emailConfirmations.confirmedAt),
                })
                .from(weddings)
                .where(eq(weddings.id, weddingId)),
            )
            .onConflictDoUpdate({
              target: [emailConfirmations.weddingId, emailConfirmations.emailHash],
              set: { confirmedAt: sql`excluded.confirmed_at` },
            }),
          db
            .select({ stopped: sql<number>`exists ${suppressed}`.mapWith(Number) })
            .from(weddings)
            .where(eq(weddings.id, weddingId)),
        ],
        "link",
      );
      const [wedding] = results.at(-1) as { stopped: number }[];
      if (wedding === undefined) return "nothing" as const;
      return wedding.stopped === 1 ? ("stopped" as const) : ("confirmed" as const);
    }).pipe(Effect.withSpan("cire.guest_comms.confirm"));
  },
};
