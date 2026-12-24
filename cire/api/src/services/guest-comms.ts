import { emailSuppressions, guestAccountLinks, guests, weddings } from "@cire/db";
import {
  EmailError,
  EmailService,
  type GuestContent,
  type GuestMailTrouble,
  type GuestTemplate,
  type KeyedBatchResult,
  type SendEmailInput,
} from "@shared/email";
import { Temporal } from "@shared/temporal";
import { eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Cause, Data, type Duration, Effect, Exit, Option } from "effect";

import { commitBatchResults, DbService, dbQuery } from "../db";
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
  bindsAccount,
  bindsSeat,
  confirmAddressStatement,
  isRowOf,
  keptSpellings,
  keptSpellingsQuery,
  mailboxKey,
  rehashStatement,
  unsubscribeStatements,
} from "./email-suppression";
import {
  claimAsksStatements,
  countStatements,
  earlierAskQuery,
  type GuestCommsResult,
  heldInPlace,
  insertLogStatement,
  type LogRow,
  logRow,
  type Outcome,
  releaseStatements,
  type SendContext,
  type Sender,
  settleStatements,
  type WrittenRow,
} from "./guest-comms-log";
import {
  type GuestCommsKind,
  type GuestCommsSkipReason,
  HELD_UNSHOWN,
  type Plan,
  planGuestMail,
} from "./guest-comms-plan";
import { previewCounts, type PreviewCounts } from "./guest-comms-preview";
import { maybeGoneStatement, notGoneStatement } from "./guest-mail-waiting";
import { type PurgeStopOptions, restoreStopState } from "./purge-stop";

export type { GuestCommsResult } from "./guest-comms-log";
export type { GuestCommsKind, GuestCommsSkipReason } from "./guest-comms-plan";

/** What a caller composes for one seat: a guest template and its own data. */
export type GuestMessage = {
  [T in GuestTemplate]: { readonly template: T; readonly data: GuestContent<T> };
}[GuestTemplate];

interface GuestMailing {
  readonly weddingId: string;
  readonly kind: GuestCommsKind;
  readonly compose: (seat: {
    readonly guestId: string;
    readonly familyId: string;
    readonly familyCode: string;
    readonly weddingName: string;
    readonly weddingSlug: string;
  }) => GuestMessage;
}

/**
 * A host's send: which email, to which households, for which host. `compose` is
 * called once per address mailed, never for a skipped one, and `familyCode` is
 * the claim code of that seat's household, read with the address.
 */
export interface HostSend extends GuestMailing {
  /** Family ids, or every household of the wedding. */
  readonly households: readonly string[] | "all";
  /**
   * The OSN profile id of the host the send is for, whom the day's emails
   * count against. A scheduled send names the host who scheduled it.
   */
  readonly hostOsnProfileId: string;
}

/**
 * The email one guest's own save sends, to that seat alone and only while the
 * seat holds the address that save gave. No host sent it, so it counts against
 * the wedding and its creator.
 */
export interface SeatSend extends GuestMailing {
  readonly guestId: string;
  /** The seat's `email_consent_at` as the save wrote it. */
  readonly savedAt: Temporal.Instant;
  /** Names this email to Resend, which sends one email for one name. */
  readonly sendId: string;
  /**
   * An earlier try under `sendId` may have gone (`guest_mail_waiting.unsure_since`,
   * set in the batch that counted that try). An email to the seat's own address
   * then counts on no limit again and goes under the same name. A request to
   * confirm in its place, and one to a linked account, whose address may have
   * changed since, is another email, and does neither.
   */
  readonly again: boolean;
}

/** One send: a host's to households, or a guest's own save to its seat. */
export type GuestCommsRequest = HostSend | SeatSend;

/** What the links in a guest email need. */
export interface GuestCommsLinks {
  /** cire-api's own origin (`CIRE_API_ORIGIN`): the links answer there. */
  readonly apiOrigin: string;
  readonly keys: () => Promise<GuestLinkKeys>;
  /** The guest privacy notice on the guest site (`<WEB_ORIGIN entry 1>/privacy`). */
  readonly privacyNoticeUrl: string;
}

/** {@link GuestCommsLinks} from a deployment's settings; `null` where one is missing. */
export const guestCommsLinksFrom = ({
  linkKeys,
  apiOrigin,
  webOrigin,
}: {
  readonly linkKeys: GuestCommsLinks["keys"] | null;
  readonly apiOrigin: string | undefined;
  /** The guest site's origin, where the privacy notice is. */
  readonly webOrigin: string;
}): GuestCommsLinks | null =>
  linkKeys === null || !apiOrigin
    ? null
    : {
        apiOrigin: apiOrigin.replace(/\/+$/, ""),
        keys: linkKeys,
        privacyNoticeUrl: `${webOrigin.replace(/\/+$/, "")}/privacy`,
      };

export interface GuestCommsOptions {
  /** `null` when `CIRE_GUEST_LINK_SECRET` or an origin is missing: delivery is off. */
  readonly links: GuestCommsLinks | null;
  readonly now?: Temporal.Instant;
  /** How long one keyed batch may take before its outcome counts as unknown. */
  readonly timeout?: Duration.Input;
}

/** What a send needs beyond a preview: where the restore's stop is read. */
export interface GuestCommsSendOptions extends GuestCommsOptions {
  /**
   * The deletion-record bucket, whose `sweep/stop` holds every send while a
   * restore of the database waits for its replay (`services/purge-stop.ts`),
   * and whether the tier is deployed, where no bucket bound holds them too.
   */
  readonly restoreStop: Pick<PurgeStopOptions, "bucket" | "deployed">;
}

/** Whether a send can deliver, and if not, what is missing. */
export type GuestCommsDelivery =
  | { readonly state: "on" }
  | { readonly state: "off"; readonly missing: "transport" | "links" };

/**
 * What a host is told came of one email to one seat: what its comms log row
 * says, with three exceptions, so that nothing a host sees turns on a linked
 * musubi account's address.
 *
 * - A seat planned at its linked account reads `linked_account` and no more,
 *   whatever holds the account's address, and so does one whose link a stop of
 *   that address stopped from an email to somebody else.
 * - An email that only the stop of a linked account's own address, made while
 *   the send ran, held back reads as any other of its batch does: `sent`, or the
 *   batch's own result where the batch did not go.
 * - So does one the day's limit for its address held back (`mailbox_limit`): the
 *   count is of every wedding's emails and of linked accounts'.
 *
 * An unsubscribed address, whoever stopped it and from which email, reads
 * `unconfirmed`, whether or not a request to confirm went to it: the log alone
 * keeps what came of those. One held only by the stop of a linked account's own
 * address reads as an address nobody stopped would: what came of the request to
 * confirm that went to it, or of its batch where none did, and `repeat` within the
 * window. The hosts can type any address, so no answer about one may say
 * that it is a linked account's.
 */
export interface GuestCommsAddressOutcome {
  readonly guestId: string;
  readonly kind: GuestCommsKind;
  readonly result: GuestCommsResult | "linked_account";
  readonly reason: string | null;
}

export interface GuestCommsSendResult {
  readonly delivery: GuestCommsDelivery;
  /** In seat order: by household, then the household's own order. */
  readonly outcomes: readonly GuestCommsAddressOutcome[];
  /** Seats with no address and no kept account address: not logged. */
  readonly noAddress: number;
  /** What the log holds of the send, reasons no host may be told of included. */
  readonly logged: readonly LoggedEmail[];
  /** Why the provider took no more emails, where the operator has to know. */
  readonly trouble: GuestMailTrouble | null;
}

/** One email as the log holds it. */
export type LoggedEmail = Pick<LogRow, "guestId" | "kind" | "result" | "reason" | "via">;

/** What a host is told of a send before it, with no write and no email. */
export interface GuestCommsPreview extends PreviewCounts {
  readonly delivery: GuestCommsDelivery;
}

/** What a POST to an email's unsubscribe link did. `nothing`: the wedding is gone. */
export type UnsubscribeResult = "stopped" | "nothing";

/**
 * What {@link guestCommsService.unsubscribe} did: its result, and how many rows
 * it wrote, cleared or stopped, a time moved on aside. A repeat that found the
 * mailbox stopped already changes none.
 */
export interface Unsubscribed {
  readonly result: UnsubscribeResult;
  readonly changed: number;
}

/**
 * What a POST to an email's confirm link did. `stopped`: the address was
 * unsubscribed again after that email, or its guest has removed it, so it still
 * gets nothing. `nothing`: the wedding is gone.
 */
export type ConfirmResult = "confirmed" | "stopped" | "nothing";

/**
 * `sweep/stop` stands, or cannot be read: the database may have been restored
 * and its unsubscribes not yet replayed, so a send writes and mails nothing.
 */
export class GuestCommsPaused extends Data.TaggedError("GuestCommsPaused")<{}> {}

/** The database refused a write. A send stops there: nothing later is mailed. */
export class GuestCommsWriteError extends Data.TaggedError("GuestCommsWriteError")<{
  readonly stage: "log" | "link";
  readonly cause: unknown;
}> {}

const RESEND_BATCH = 100;
const DEFAULT_TIMEOUT: Duration.Input = "10 seconds";

/** Whether a send through `email` with `links` could deliver. */
export const guestCommsDelivery = (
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
  | { readonly kind: "rate_limited"; readonly trouble: GuestMailTrouble | null }
  | {
      readonly kind: "unknown";
      readonly reason: "timeout" | "api_unreachable" | "dispatch_failed";
    };

const ALREADY_SENT = "invalid_idempotent_request";

const limitTrouble = (providerError: string | undefined): GuestMailTrouble | null => {
  if (providerError === "rate_limit_exceeded") return null;
  return providerError === "monthly_quota_exceeded" ? "monthly_quota" : "daily_quota";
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
  if (error.reason === "rate_limited" || error.status === 429) {
    return { kind: "rate_limited", trouble: limitTrouble(error.providerError) };
  }
  if (error.providerError === ALREADY_SENT) return { kind: "accepted", refused: new Set() };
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

const troubleOf = (answer: Answer): GuestMailTrouble | null => {
  switch (answer.kind) {
    case "accepted":
      return null;
    case "refused":
      return "refused";
    case "rate_limited":
      return answer.trouble;
    case "unknown":
      return "no_answer";
  }
};

const stoppedBy = (answer: Answer): Outcome | null =>
  answer.kind === "rate_limited"
    ? { result: "not_sent", reason: "rate_limited" }
    : answer.kind === "unknown"
      ? { result: "not_sent", reason: "send_stopped" }
      : null;

type Skip = Extract<Plan, { kind: "skip" }>;
type Quiet = Skip & { readonly via: true };
type Deliverable = Exclude<Plan, Skip> | Quiet;

const isQuiet = (plan: Skip): plan is Quiet =>
  plan.via && (plan.reason === "suppressed" || plan.reason === "repeat");

const ofLinkedSeat = ({ row, via }: Plan, kind: GuestCommsKind): boolean =>
  via || (row.linked === 1 && kind !== "address_saved");

const skippedRow = (plan: Skip, kind: GuestCommsKind, place?: number): LogRow =>
  logRow({
    guestId: plan.row.guestId,
    kind,
    result: "skipped",
    reason: plan.reason,
    via: ofLinkedSeat(plan, kind),
    place,
  });

const heldRow = (
  plan: Extract<Plan, { kind: "hold" }>,
  kind: GuestCommsKind,
  place?: number,
): LogRow =>
  logRow({
    place,
    guestId: plan.row.guestId,
    kind,
    result: "skipped",
    reason: plan.shown || plan.via ? "unconfirmed" : HELD_UNSHOWN,
    via: plan.shown ? ofLinkedSeat(plan, kind) : plan.via,
  });

const DELIVERY_OFF = "delivery_off";

const unsentRows = (
  plans: readonly Deliverable[],
  kind: GuestCommsKind,
  outcome: Outcome,
): LogRow[] =>
  plans.flatMap((p) => {
    const unsent = (guestId: string, of: LogRow["kind"]) =>
      logRow({ guestId, kind: of, ...outcome, via: p.via });
    if (p.kind === "skip") {
      return [outcome.reason === DELIVERY_OFF ? unsent(p.row.guestId, kind) : skippedRow(p, kind)];
    }
    const ask =
      p.kind === "hold" && p.asks !== null ? [unsent(p.asks.guestId, "address_confirmation")] : [];
    return p.kind === "hold" && p.shown
      ? [heldRow(p, kind), ...ask]
      : [unsent(p.row.guestId, kind), ...ask];
  });

const placesOf = (batch: readonly Deliverable[]): ReadonlyMap<Deliverable, number> => {
  const shown = (p: Deliverable) => p.kind === "hold" && p.shown;
  const asked = batch.filter((p) => p.kind === "hold" && p.shown && p.asks !== null);
  const others = batch.filter((p) => !shown(p));
  return new Map([...asked, ...others].map((p, i) => [p, i + 1]));
};

const isSameEmail = (request: GuestCommsRequest, plan: Deliverable | undefined): boolean =>
  "again" in request && request.again && plan?.kind === "mail" && !plan.via;

interface Message {
  readonly row: LogRow;
  readonly input?: SendEmailInput;
}

interface Writer {
  readonly request: GuestCommsRequest;
  readonly links: GuestCommsLinks;
  readonly keys: GuestLinkKeys;
  readonly weddingName: string;
  readonly now: Temporal.Instant;
}

async function writeMessages(
  { request, links, keys, weddingName, now }: Writer,
  plan: Deliverable,
  place: number | undefined,
): Promise<readonly Message[]> {
  const { weddingId, kind } = request;
  if (plan.kind === "skip") return [{ row: skippedRow(plan, kind, place) }];
  const { via } = plan;
  const { email: to, hash: emailHash, osnAccountId } = plan.to!;
  const { guestId: seatId } = plan.row;
  const claim = { guestId: seatId, kind, result: "unknown", reason: null, via, place } as const;
  const shown = plan.kind === "hold" && plan.shown;
  const held: Message[] =
    plan.kind === "mail" ? [] : [{ row: heldRow(plan, kind, shown ? undefined : place) }];
  const seat = plan.kind === "mail" ? plan.row : plan.asks;
  if (seat === null) return held;
  const { guestId, familyId, familyCode, hostAdded, weddingSlug } = seat;
  const tag = isSameEmail(request, plan) ? undefined : await mailboxTag(keys.mailbox, to);
  const account = osnAccountId === null ? undefined : { osnAccountId, email: to };
  const link: GuestLinkTarget = { weddingId, guestId, emailHash, osnAccountId, sentAt: now };
  const frame = {
    weddingName,
    unsubscribeUrl: guestLinkUrl(
      links.apiOrigin,
      "unsubscribe",
      await sealGuestLink(keys.unsubscribe, link),
    ),
    privacyNoticeUrl: links.privacyNoticeUrl,
    hostAdded: osnAccountId === null && hostAdded === 1,
  };
  if (plan.kind === "mail") {
    const composed = request.compose({
      guestId,
      familyId,
      familyCode,
      weddingName,
      weddingSlug,
    });
    const holds = kind === "invite_live" ? familyCode : undefined;
    return [
      {
        row: logRow({ ...claim, to: { emailHash, account, tag, familyCode: holds } }),
        input: {
          template: composed.template,
          to,
          data: { ...composed.data, ...frame },
        } as SendEmailInput,
      },
    ];
  }
  const confirm = await sealGuestLink(keys.confirm, link);
  return [
    ...held,
    {
      row: logRow({
        ...claim,
        guestId,
        kind: "address_confirmation",
        rides: shown || place === undefined ? undefined : true,
        to: { emailHash, account, tag, asks: mailboxKey(emailHash) },
      }),
      input: {
        template: "guest-address-confirmation",
        to,
        data: { ...frame, confirmUrl: guestLinkUrl(links.apiOrigin, "confirm", confirm) },
      },
    },
  ];
}

const MAILBOX_LIMIT = "mailbox_limit" satisfies GuestCommsSkipReason;
const SENT: Outcome = { result: "sent", reason: null };

const isHidden = ({ reason, via }: LogRow): boolean =>
  !via && (reason === MAILBOX_LIMIT || reason === HELD_UNSHOWN);

interface Delivered {
  readonly rows: LogRow[];
  readonly told: ReadonlyMap<string, Outcome>;
  readonly trouble: GuestMailTrouble | null;
}

const toldToHosts = (
  kind: GuestCommsKind,
  plans: readonly Plan[],
  { rows, told }: Pick<Delivered, "rows" | "told">,
): GuestCommsAddressOutcome[] => {
  const ended = new Map(rows.flatMap((r) => (r.kind === kind ? [[r.guestId, r] as const] : [])));
  return plans.map((p) => {
    const seat = { guestId: p.row.guestId, kind };
    if (p.via) return { ...seat, result: "linked_account", reason: null };
    if (p.kind === "skip") return { ...seat, result: "skipped", reason: p.reason };
    const row = ended.get(p.row.guestId)!;
    const { result, reason } = isHidden(row) ? (told.get(p.row.guestId) ?? SENT) : row;
    return { ...seat, result, reason };
  });
};

const didNotGo = ({ result }: Outcome): boolean => result === "failed" || result === "not_sent";

const recordMetrics = (rows: readonly LogRow[]): void => {
  for (const group of Map.groupBy(rows, (r) => `${r.kind} ${r.result}`).values()) {
    const [first] = group;
    if (first) metricGuestCommsAddresses(first.kind, first.result, group.length);
  }
};

const countsOf = (rows: readonly LogRow[]): Record<string, number> =>
  Object.fromEntries(
    [
      ...Map.groupBy(
        rows.filter((r) => !r.via || r.kind !== "address_confirmation"),
        (r) => (r.via ? "linked_account" : r.result),
      ),
    ].map(([key, group]) => [key, group.length]),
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
  before: readonly BatchItem<"sqlite">[],
  restoreStopped: Effect.Effect<boolean>,
): Effect.Effect<Delivered, GuestCommsWriteError, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const { request } = writer;
    const { kind } = request;
    const named = "sendId" in request && (!request.again || isSameEmail(request, plans[0]));
    const sendId = named ? request.sendId : crypto.randomUUID();
    const firstTry = "sendId" in request && !request.again ? request : null;
    const ownMail = (r: LogRow) => r.kind === kind && r.to?.tag !== undefined;
    let trouble: GuestMailTrouble | null = null;
    const ended: LogRow[] = [...opening];
    const told = new Map<string, Outcome>();
    let settling: BatchItem<"sqlite">[] = [...before];
    let resting: LogRow[] = [...opening];
    for (let n = 0; n * RESEND_BATCH < plans.length; n += 1) {
      const batch = plans.slice(n * RESEND_BATCH, (n + 1) * RESEND_BATCH);
      const later = plans.slice((n + 1) * RESEND_BATCH);
      if (n > 0 && (yield* restoreStopped)) {
        const rows = unsentRows([...batch, ...later], kind, {
          result: "not_sent",
          reason: "send_stopped",
        });
        ended.push(...rows);
        resting.push(...rows);
        yield* Effect.logWarning("guest comms paused by the restore stop").pipe(
          Effect.annotateLogs({ kind, batch: n, left: batch.length + later.length }),
        );
        break;
      }
      const places = send.sender.kind === "host" ? placesOf(batch) : undefined;
      const written = yield* Effect.tryPromise(() =>
        Promise.all(batch.map((p) => writeMessages(writer, p, places?.get(p)))),
      ).pipe(Effect.option);
      if (Option.isNone(written)) {
        const rows = [
          ...unsentRows(batch, kind, { result: "failed", reason: "render_failed" }),
          ...unsentRows(later, kind, { result: "not_sent", reason: "send_stopped" }),
        ];
        ended.push(...rows);
        resting.push(...rows);
        trouble = "refused";
        yield* Effect.logError("guest comms: a batch could not be built — send stopped").pipe(
          Effect.annotateLogs({ kind, batch: n, size: batch.length, left: later.length }),
        );
        break;
      }

      const messages = written.value.flat();
      const claimId = `${sendId}/${n}`;
      const rows = messages.map((m) => m.row);
      const ask = rows.find((r) => r.to?.asks !== undefined)?.to?.asks;
      const earlier =
        send.sender.kind === "own_save" && ask !== undefined
          ? [earlierAskQuery(db, send.weddingId, ask)]
          : [];
      const waited = firstTry === null ? undefined : rows.find(ownMail);
      const earlierAt = settling.length;
      const first = [...settling, ...earlier, ...claimAsksStatements(db, send, claimId, rows)];
      const answers = yield* write(
        db,
        [
          ...first,
          insertLogStatement(db, send, claimId, [...resting, ...rows]),
          ...countStatements(db, send, rows),
          ...(firstTry === null || waited === undefined
            ? []
            : [maybeGoneStatement(db, firstTry, waited.id, send.now)]),
        ],
        "log",
      );
      settling = [];
      resting = [];
      const [asked] =
        earlier.length > 0
          ? (answers[earlierAt] as readonly { requestedAt: Temporal.Instant | null }[])
          : [];
      const kept = new Map((answers[first.length] as WrittenRow[]).map((r) => [r.id, r]));
      const going: Message[] = [];
      const held: LogRow[] = [];
      for (const m of messages) {
        const row = kept.get(m.row.id);
        if (row?.result === "unknown") going.push(m);
        else if (m.row.to?.asks === undefined) {
          held.push({ ...m.row, result: "skipped", reason: row?.reason ?? "changed" });
        }
      }
      if (going.length === 0) {
        ended.push(...held);
        continue;
      }

      const inputs = going.map((m) => m.input!);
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

      const outcomes = going.map((_, i) => outcomeAt(answer, i));
      const settled = going.map((m, i) => Object.assign({}, m.row, outcomes[i]));
      const unsent = settled.filter(didNotGo);
      const ofBatch = outcomeAt(answer, -1);
      const askOf = new Map(
        settled.flatMap((r) => (r.to?.asks === undefined ? [] : [[r.place, r] as const])),
      );
      const seats = held.map((row): LogRow => {
        if (!isHidden(row)) return row;
        const itsAsk = askOf.get(row.place);
        const { result, reason } = itsAsk ?? ofBatch;
        told.set(row.guestId, { result, reason });
        return itsAsk === undefined && didNotGo(ofBatch) ? { ...row, result, reason } : row;
      });
      const givenBack = held.filter(
        (r) => kept.has(r.id) && heldInPlace(r) && didNotGo(askOf.get(r.place) ?? ofBatch),
      );
      ended.push(...seats, ...settled);
      settling = [
        ...settleStatements(db, [...settled, ...seats.filter((r, i) => r !== held[i])]),
        ...releaseStatements(db, send, claimId, unsent, asked?.requestedAt ?? null, givenBack),
        ...(firstTry !== null && unsent.some(ownMail)
          ? [notGoneStatement(db, firstTry, send.now)]
          : []),
      ];
      trouble = troubleOf(answer) ?? trouble;
      if (answer.kind === "refused") {
        yield* Effect.logWarning("guest comms: batch refused").pipe(
          Effect.annotateLogs({ kind, batch: n, reason: answer.reason, size: inputs.length }),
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
    return { rows: ended, told, trouble };
  });

export const guestCommsService = {
  /**
   * What a host may be told of a send to `request`'s households now
   * (`services/guest-comms-preview.ts`). Reads only, and no linked account's address.
   */
  preview(
    request: Pick<HostSend, "weddingId" | "kind" | "households">,
    options: Pick<GuestCommsOptions, "links" | "now">,
  ): Effect.Effect<GuestCommsPreview, never, DbService | EmailService> {
    return Effect.gen(function* () {
      const delivery = guestCommsDelivery(yield* EmailService, options.links);
      const counts = yield* previewCounts(request, options.now ?? Temporal.Now.instant());
      return { delivery, ...counts };
    }).pipe(Effect.withSpan("cire.guest_comms.preview"));
  },

  /**
   * Send one kind of email to the request's households, through Resend's
   * keyed batch, and log what came of every address. An unsubscribed address
   * is asked to confirm in place of the email, and no other is. Batches of up to 100 go one
   * after another, each with one database call before it: the call settles the
   * batch before, claims this batch's asks, counts what is about to go against
   * the day's limits and writes this batch's rows as
   * `unknown`, and only a row written so is mailed ({@link insertLogStatement}).
   * So a send cut off anywhere leaves no email unlogged and asks nobody it did
   * not log, a second send within the repeat window mails nobody twice, and a
   * stop, a deletion or a changed address since the read keeps its seat from
   * being mailed. The first rate limit or unanswered batch stops the send.
   * An email over a limit is logged `skipped` (`mailbox_limit`, `sender_limit`),
   * and one that did not go gives its counts back.
   *
   * Nothing is read, written or mailed while the restore's stop stands or
   * cannot be read ({@link GuestCommsPaused}): until the replay has run, the
   * database may hold an address someone unsubscribed. The stop is read again
   * before each batch after the first; found then, the send stops there, as at
   * a rate limit, and that batch and the rest are logged `not_sent`.
   */
  send(
    request: GuestCommsRequest,
    options: GuestCommsSendOptions,
  ): Effect.Effect<
    GuestCommsSendResult,
    GuestCommsWriteError | GuestCommsPaused,
    DbService | EmailService
  > {
    return Effect.gen(function* () {
      const now = options.now ?? Temporal.Now.instant();
      const restoreStopped = restoreStopState({
        ...options.restoreStop,
        nowMs: now.epochMilliseconds,
      }).pipe(Effect.map((stop) => stop.stopped));
      if (yield* restoreStopped) {
        yield* Effect.logWarning("guest comms paused by the restore stop").pipe(
          Effect.annotateLogs({ kind: request.kind }),
        );
        return yield* Effect.fail(new GuestCommsPaused());
      }
      const db = yield* DbService;
      const email = yield* EmailService;
      const { kind, weddingId } = request;
      const delivery = guestCommsDelivery(email, options.links);
      const { plans, noAddress, weddingName, rehash } = yield* planGuestMail(
        request,
        now,
        delivery.state === "on",
      );
      const renew = rehash.length > 0 ? [rehashStatement(db, rehash)] : [];
      const sender: Sender =
        "guestId" in request
          ? { kind: "own_save" }
          : { kind: "host", osnProfileId: request.hostOsnProfileId };
      const send: SendContext = { weddingId, sender, now };
      const skips: LogRow[] = [];
      const pending: Deliverable[] = [];
      for (const p of plans) {
        if (p.kind !== "skip" || (sender.kind === "host" && isQuiet(p))) pending.push(p);
        else skips.push(skippedRow(p, kind));
      }

      const { links } = options;
      const { sendKeyedBatch } = email;
      let delivered: Delivered;
      if (links === null || sendKeyedBatch === undefined) {
        const rows = [
          ...skips,
          ...unsentRows(pending, kind, { result: "not_sent", reason: DELIVERY_OFF }),
        ];
        const logged = rows.length > 0 ? [insertLogStatement(db, send, "", rows)] : [];
        yield* write(db, [...renew, ...logged], "log");
        delivered = { rows, told: new Map(), trouble: null };
      } else {
        const keys = yield* Effect.promise(() => links.keys());
        delivered = yield* deliver(
          send,
          { request, links, keys, weddingName, now },
          sendKeyedBatch,
          options.timeout ?? DEFAULT_TIMEOUT,
          pending,
          skips,
          renew,
          restoreStopped,
        );
      }

      const { rows, trouble } = delivered;
      recordMetrics(rows);
      const counts = { kind, ...countsOf(rows) };
      yield* delivery.state === "off"
        ? Effect.logInfo("guest comms: delivery off — nothing sent").pipe(
            Effect.annotateLogs({ ...counts, missing: delivery.missing }),
          )
        : Effect.logInfo("guest comms send complete").pipe(Effect.annotateLogs(counts));
      const logged = rows.map(({ guestId, kind: of, result, reason, via }) => ({
        guestId,
        kind: of,
        result,
        reason,
        via,
      }));
      return {
        delivery,
        outcomes: toldToHosts(kind, plans, delivered),
        noAddress,
        logged,
        trouble,
      };
    }).pipe(
      Effect.tapErrorTag("GuestCommsWriteError", (error) =>
        Effect.logError("guest comms: a write failed — send stopped").pipe(
          Effect.annotateLogs({ kind: request.kind, stage: error.stage }),
        ),
      ),
      Effect.withSpan("cire.guest_comms.send"),
    );
  },

  /**
   * Stop the wedding's emails to the mailbox a link was sent to and keep its
   * hash, whatever has become of the seat since ({@link unsubscribeStatements}).
   * A link of any account that keeps an address of it, as the batch finds it, goes
   * with it, and the hosts are not told of that link.
   *
   * From an email to a seat's address, the mailbox comes off every seat. From an
   * email to a linked account's address, it comes off none: the account stops,
   * every link it has in the wedding and every email to the seats they name, and
   * the hosts are told so of those seats alone. Only the mailbox the link was sent
   * to leaves the wedding: the account may have another address since, and
   * whoever reads the old mailbox holds the link. A seat the account is no longer
   * linked to is left as it is: its address may be somebody else's by now.
   */
  unsubscribe(
    target: GuestLinkTarget,
    at: Temporal.Instant = Temporal.Now.instant(),
  ): Effect.Effect<Unsubscribed, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, emailHash, osnAccountId } = target;
      const mailbox = mailboxKey(emailHash);
      const rows = yield* dbQuery(() => keptSpellingsQuery(db, weddingId).all());
      const spellings = yield* Effect.promise(() => keptSpellings(rows, weddingId, mailbox));
      const batch = unsubscribeStatements(
        db,
        { weddingId, mailboxes: [mailbox], spellings, osnAccountId },
        at,
      );
      const { stands, changed } = batch.answer(yield* write(db, batch.statements, "link"));
      return { result: stands ? ("stopped" as const) : ("nothing" as const), changed };
    }).pipe(Effect.withSpan("cire.guest_comms.unsubscribe"));
  },

  /**
   * Lift the unsubscribe of the address a confirmation link was sent to
   * ({@link confirmAddressStatement}), and say whether it gets the wedding's
   * emails now. Where its guest has removed it, or it was unsubscribed again
   * since the link was sent, it does not. A link used twice answers the same.
   */
  confirm(target: GuestLinkTarget): Effect.Effect<ConfirmResult, GuestCommsWriteError, DbService> {
    return Effect.gen(function* () {
      const db = yield* DbService;
      const { weddingId, guestId, emailHash, osnAccountId, sentAt } = target;
      const stops = osnAccountId === null ? bindsSeat() : bindsAccount;
      const stopped = sql<number>`exists (select 1 from ${emailSuppressions} left join ${guests} on ${guests.id} = ${guestId} left join ${guestAccountLinks} on ${guestAccountLinks.guestId} = ${guests.id} where ${isRowOf(weddingId, sql`${emailHash}`)} and (${stops} or (${guests.id} is null and ${emailSuppressions.guestId} is null)))`;
      const results = yield* write(
        db,
        [
          confirmAddressStatement(db, { weddingId, emailHash, guestId }, sentAt),
          db
            .select({ id: weddings.id, stopped: stopped.mapWith(Number).as("stopped") })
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
