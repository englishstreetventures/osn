import { directoryVendors, vendorEnquiries, vendors, weddingHosts, weddings } from "@cire/db";
import { epochSecondsToInstant, toEpochSeconds } from "@cire/db/instant";
import { detailRows, type EnquiryDetails } from "@cire/dietary/enquiry-details";
import { jsonEachIn } from "@shared/db-utils";
import type { EmailError, EmailTemplateData, SendEmailInput } from "@shared/email";
import type { EnquiryNewEmailOnlyData, EnquiryNewThreadData } from "@shared/email/templates";
import { Temporal } from "@shared/temporal";
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { type SQLiteColumn, unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect, Fiber, type Types } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery, outerColumn } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import {
  encodeEnquiryCursor,
  type EnquiryCursor,
  type EnquiryPageRequest,
} from "../lib/enquiry-page";
import { formatMinor } from "../lib/money";
import { metricEnquiryDisclosureRefused, metricEnquiryRouting } from "../metrics";
import { decideCapability } from "../middleware/wedding-role";
import type { EnquiryDetailsBody } from "../schemas/enquiry-details";
import { askVendorPro, type BillingClient } from "./billing";
import { budgetService, type VendorLine } from "./budget";
import {
  directoryVendorColumns,
  type DirectoryVendorRow,
  ListingGone,
  type ListingReach,
} from "./directory";
import { sha256Hex } from "./email-suppression";
import {
  type AreaNamesPlace,
  choseSomething,
  countDetails,
  detailColumns,
  type EventDetailsChanged,
  NamesConsentOutdated,
  namesUnderOtherWords,
  resolveDetails,
  storedDetails,
  type WrittenDetailColumns,
} from "./enquiry-details";
import {
  enquiryRefusal,
  type EnquiryRefused,
  lastEmailAt,
  lateEmailRecord,
  mayDeliver,
  mayEmailAfter,
  openingStatements,
  type RecordedEmail,
  refuseEnquiry,
  releaseRefused,
  weddingEmailAt,
} from "./enquiry-limit";
import { normaliseHostRole } from "./hosts";
import {
  type OsnOrganiserEmailLookup,
  type OsnProfileDisplayResolver,
  shownHandle,
  shownName,
} from "./osn-bridge";
import { type VendorNotInWedding, vendorsService } from "./vendors";
import {
  type ChatMessagePage,
  MAX_MESSAGE_LENGTH,
  type SentMessage,
  type ZapChatClient,
  ZapCallFailed,
  ZapChatRejected,
  type ZapMessageSide,
} from "./zap-bridge";

class EnquiryNotFound extends Data.TaggedError("EnquiryNotFound") {}
/**
 * Nobody can say yet whether an email enquiry becomes a conversation: billing
 * or osn-api did not answer, or another writer holds the enquiry. Nothing is
 * written, and a later try may move it. 503 `move_undecided`.
 */
export class MoveUndecided extends Data.TaggedError("MoveUndecided") {}
/** A reply or quote on an enquiry with no chat yet. 409 `awaiting_vendor`. */
export class EnquiryAwaitingVendor extends Data.TaggedError("EnquiryAwaitingVendor") {}
/**
 * Vendor chat is not configured, Zap refused or did not answer a read, a join
 * or a message, or a quote's price could not be stored twice running. 503
 * `vendor_chat_unavailable`.
 */
export class ZapUnavailable extends Data.TaggedError("ZapUnavailable") {}
/** Zap no longer has the enquiry's chat, so nothing more can be sent in it. 409 `conversation_ended`. */
export class ConversationEnded extends Data.TaggedError("ConversationEnded") {}
/** The quote's amount is in a currency the wedding no longer uses; `currency` is the one it does. 409 `quote_currency_changed`. */
export class QuoteCurrencyChanged extends Data.TaggedError("QuoteCurrencyChanged")<{
  readonly currency: string;
}> {}
/** The enquiry holds a price that is neither this quote's nor the one its sender saw; `quotedMinor` is that price. 409 `quote_changed`. */
export class QuoteChanged extends Data.TaggedError("QuoteChanged")<{
  readonly quotedMinor: number;
}> {}

type SendError = EnquiryNotFound | EnquiryAwaitingVendor | ZapUnavailable | ConversationEnded;

/** An email enquiry to a listing with no address: nobody could receive it. 409 `vendor_cannot_receive`. */
export class EnquiryNoReplyAddress extends Data.TaggedError("EnquiryNoReplyAddress") {}
/** The couple's address could not be had (osn-api did not answer, or no lookup is wired). 503 `couple_email_unavailable`. */
export class CoupleEmailUnavailable extends Data.TaggedError("CoupleEmailUnavailable") {}
/** The couple's account holds no address, so a vendor could not reply. 409 `couple_email_missing`. */
export class CoupleEmailMissing extends Data.TaggedError("CoupleEmailMissing") {}
/**
 * An email enquiry, which carries the couple's address, from a composer that
 * did not say so. 409 `replies_by_email`: the composer shows the notice and
 * the couple sends again.
 */
export class EmailNotDisclosed extends Data.TaggedError("EmailNotDisclosed") {}

/** Details for a vendor the couple already wrote to, who keeps the enquiry as it was sent. 409 `already_enquired`. */
export class AlreadyEnquired extends Data.TaggedError("AlreadyEnquired") {}

type OpenError =
  | EnquiryNotFound
  | AlreadyEnquired
  | EnquiryRefused
  | EnquiryNoReplyAddress
  | CoupleEmailUnavailable
  | CoupleEmailMissing
  | EmailNotDisclosed;

/** The `vendor_enquiries` row as Drizzle returns it (times are `Temporal.Instant`). */
export interface EnquiryRow extends WrittenDetailColumns {
  id: string;
  weddingId: string;
  directoryVendorId: string;
  vendorId: string;
  zapChatId: string | null;
  pendingBody: string | null;
  /** Hand-off staging only; never a sign that a thread exists. */
  handoffChatId: string | null;
  /** `thread`: a conversation in Cire, or one waiting for its vendor. `email`: sent as an email. */
  routing: EnquiryRouting;
  /**
   * An email enquiry whose email is still owed: when the claim on it runs out.
   * One nobody answered for also waits until 24 hours after it went. Null once
   * sent, and on a thread.
   */
  emailDueAt: Temporal.Instant | null;
  /** Whether its email carries the couple's address and reply-to: only one routed to email as the couple sent it. */
  emailCarriesAddress: boolean;
  /** When the transport first accepted its email. Written once. */
  emailedAt: Temporal.Instant | null;
  /** Sends of its email tried. */
  emailAttempts: number;
  /** When the sweep stopped trying an email it could not send. */
  emailFailedAt: Temporal.Instant | null;
  /** A hand-off to Zap in flight until this time. */
  handoffUntil: Temporal.Instant | null;
  /** When the mail service took an email about it to a listing nobody owned. Null when it took none. Never `emailedAt`, which says the vendor needs no other. */
  unclaimedEmailedAt: Temporal.Instant | null;
  status: "open" | "quoted" | "closed";
  createdBy: string;
  quotedMinor: number | null;
  lastMessageAt: Temporal.Instant;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

/** A stored enquiry, when its listing was last emailed, and whether its sender may still read it. */
export interface StoredEnquiry extends EnquiryRow {
  /** The last email about this wedding, which `reach` goes by. Null when none is recorded, or the mail service refused the last. */
  weddingEmailAt: Temporal.Instant | null;
  /** The last email that the limits on emails count, which a move goes by. Null as above. */
  emailAt: Temporal.Instant | null;
  /** Whether `createdBy` has a seat on the wedding that may read enquiries, which a helper's may not. No chat opens in the name of someone who has none. */
  senderSeated: boolean;
}

/**
 * What a move did. `moved`: the enquiry is a conversation, now or already.
 * `by_email`: it stays an email, since its vendor does not subscribe, or since
 * no answer could make it a conversation: it is closed, or its listing has been
 * deleted. `sender_left`: it stays an email, since the person who sent it has
 * no seat on the wedding, or a helper's, which reads no enquiry, or osn-api
 * names no profile for them.
 */
export type MoveOutcome = "moved" | "by_email" | "sender_left";

/** How an enquiry reaches its vendor. */
export type EnquiryRouting = "thread" | "email";

export interface EnquiryDto {
  id: string;
  weddingId: string;
  directoryVendorId: string;
  vendorId: string;
  zapChatId: string | null;
  routing: EnquiryRouting;
  /**
   * Whether its email carries the couple's address and reply-to: the
   * address of `createdBy`, never of the member reading it. False on an
   * enquiry that has only ever been a thread; a re-open that made an email
   * enquiry a thread keeps it.
   */
  emailCarriesAddress: boolean;
  /**
   * Whether the transport has accepted its email. False on an enquiry that
   * has only ever been a thread; a re-open that made an email enquiry a
   * thread keeps it.
   */
  emailed: boolean;
  /** Whether the sweep gave its email up, so the vendor never got it. */
  emailFailed: boolean;
  status: "open" | "quoted" | "closed";
  createdBy: string;
  quotedMinor: number | null;
  lastMessageAt: number;
  createdAt: number;
  updatedAt: number;
  /** What the couple chose to send with it, as it was then. Absent when they sent nothing more than words, as is each detail they left out. */
  details?: EnquiryDetails;
}

/**
 * What became of the couple's message to a listing since deleted.
 * `conversation`: a chat holds it, and with `conversation_and_email` the vendor
 * was emailed it with the couple's address too. `email_with_address` and
 * `email`: the vendor was emailed it, with that address or without.
 * `email_unsure`: an email was tried, and nobody can say it arrived.
 * `nothing`: it never left Cire.
 */
export type ClosedAfter =
  | "conversation"
  | "conversation_and_email"
  | "email_with_address"
  | "email"
  | "email_unsure"
  | "nothing";

/** An enquiry as the couple is shown it. */
export interface CoupleEnquiryDto extends EnquiryDto {
  /** What became of a closed enquiry's message. Null on any other. */
  closedAfter: ClosedAfter | null;
  /**
   * Whether the couple's message went by email to a listing nobody owns, so
   * they can write again once the vendor joins: an open thread with no chat,
   * whose listing has no owner, and an email the mail service took.
   */
  emailedUnclaimed: boolean;
  /**
   * Whether no conversation can open for it, since whoever sent it has no seat
   * on the wedding that may read enquiries: an open enquiry with no chat,
   * waiting for one or sent by email.
   */
  senderLeft: boolean;
}

/** The enquiry a send wrote, or the one the wedding had already sent this vendor. */
export interface OpenedEnquiry extends CoupleEnquiryDto {
  /** False when the enquiry was already there, so this send's message went nowhere. */
  readonly created: boolean;
}

export interface EnquiryListItem extends CoupleEnquiryDto {
  vendorName: string;
  category: string;
}

/** An enquiry as its vendor is shown it: without the profile id of who sent it, or its chat's id. */
export type VendorEnquiryDto = Omit<EnquiryDto, "createdBy" | "zapChatId">;

/** One row of a vendor's inbox: the couple's enquiry, plus the wedding's display name and currency. */
export interface VendorInboxItem extends VendorEnquiryDto {
  vendorName: string;
  category: string;
  weddingName: string;
  /** What `quotedMinor` is in, and what a new quote must be. */
  currency: string;
  /** Whether the enquiry has a chat, so anyone at the vendor may reply and quote. */
  canReply: boolean;
  /**
   * Whether the daily run will email the vendor about it once it has opened
   * the chat: an open thread with no chat yet, to a listing with an address,
   * that no email has gone about. False while the vendor gate is enforced: the
   * run may then send the enquiry as an email the vendor cannot answer in Cire.
   */
  willEmail: boolean;
}

/** One page of an inbox. `nextCursor` continues after its last row; `null` on the last page. */
export interface EnquiryPage<T> {
  enquiries: T[];
  nextCursor: string | null;
}

/** Whose side of an enquiry someone writes from. */
export type EnquirySide = "couple" | "vendor";

/** One message of an enquiry, as one reader is shown it. */
export interface MessageDto {
  id: string;
  side: EnquirySide;
  /** Whether the reader wrote it, from either side. */
  mine: boolean;
  /**
   * Who wrote it, on the vendor's side only. Null on every message of the
   * couple's, on one whose side Zap did not give, on a vendor's own, where the
   * name could not be had, and in the answer to a reply.
   */
  senderName: string | null;
  body: string;
  createdAt: number;
}

/** A couple's reply once sent. `enquiry`: its row as the reply left it. */
export interface SentReply {
  message: MessageDto;
  enquiry: CoupleEnquiryDto;
}

/** An enquiry's messages. `ended`: Zap no longer has the chat, so there are none to show and none can be sent. */
export interface EnquiryThread {
  messages: MessageDto[];
  ended: boolean;
}

/** An enquiry's messages as its vendor is given them, and the price a quote sent from there would replace. */
export interface VendorEnquiryThread extends EnquiryThread {
  /** The enquiry's price as it was before Zap was asked for the messages. Null while it has none. */
  quotedMinor: number | null;
}

type EnquiryDtoSource = Omit<
  EnquiryRow,
  | "pendingBody"
  | "handoffChatId"
  | "emailDueAt"
  | "emailAttempts"
  | "handoffUntil"
  | "unclaimedEmailedAt"
  | "sharedNamesConsentVersion"
>;

const toDto = (r: EnquiryDtoSource): EnquiryDto => {
  const dto: EnquiryDto = {
    id: r.id,
    weddingId: r.weddingId,
    directoryVendorId: r.directoryVendorId,
    vendorId: r.vendorId,
    zapChatId: r.zapChatId,
    routing: r.routing,
    emailCarriesAddress: r.emailCarriesAddress,
    emailed: r.emailedAt !== null,
    emailFailed: r.emailFailedAt !== null,
    status: r.status,
    createdBy: r.createdBy,
    quotedMinor: r.quotedMinor,
    lastMessageAt: r.lastMessageAt.epochMilliseconds,
    createdAt: r.createdAt.epochMilliseconds,
    updatedAt: r.updatedAt.epochMilliseconds,
  };
  const details = storedDetails(r);
  if (details) dto.details = details;
  return dto;
};

const toVendorDto = (r: EnquiryDtoSource): VendorEnquiryDto => {
  const { createdBy: _createdBy, zapChatId: _zapChatId, ...dto } = toDto(r);
  return dto;
};

type ListingOwner = Pick<DirectoryVendorRow, "ownerOrgId">;

const closedAfter = (row: EnquiryRow): ClosedAfter | null => {
  if (row.status !== "closed") return null;
  const addressSent = row.emailedAt !== null && row.emailCarriesAddress;
  if (row.zapChatId !== null) return addressSent ? "conversation_and_email" : "conversation";
  if (addressSent) return "email_with_address";
  if (row.emailedAt !== null || row.unclaimedEmailedAt !== null) return "email";
  return row.emailAttempts > 0 ? "email_unsure" : "nothing";
};

const forCouple = (
  row: EnquiryRow & Pick<StoredEnquiry, "senderSeated">,
  listing: ListingOwner,
): CoupleEnquiryDto =>
  Object.assign(toDto(row), {
    closedAfter: closedAfter(row),
    senderLeft: !row.senderSeated && row.status === "open" && row.zapChatId === null,
    emailedUnclaimed:
      listing.ownerOrgId === null &&
      row.unclaimedEmailedAt !== null &&
      row.routing === "thread" &&
      row.status === "open" &&
      row.zapChatId === null,
  });

const newEnquiry = (row: EnquiryRow, listing: ListingOwner): OpenedEnquiry =>
  Object.assign(forCouple({ ...row, senderSeated: true }, listing), { created: true });
const foundEnquiry = (row: StoredEnquiry, listing: ListingOwner): OpenedEnquiry =>
  Object.assign(forCouple(row, listing), { created: false });

interface EnquiryServiceDeps {
  /** Zap c2b chat client, or null when the feature is disabled (missing config). */
  readonly zap: ZapChatClient | null;
  /**
   * Pre-wrapped email sender — error channel is `never` so a broken transport
   * cannot fail an enquiry. The route builds this from `EmailService` and
   * answers an `EmailError` as {@link emailOutcomeOf} reads it (logging a
   * warning).
   */
  readonly sendEmail: SendEmail;
  /** The vendor portal's origin, which the vendor's emails link to. */
  readonly vendorPortalOrigin: string;
  /** The host portal's origin, which the couple's emails link to. */
  readonly organiserOrigin: string;
  /** Names for the vendor's messages. Absent: every message goes without one. */
  readonly resolveDisplays?: OsnProfileDisplayResolver | undefined;
  /**
   * Says whether an enquiry's sender still has a profile, before someone else's
   * send opens its chat in their name. Uncached, so that it knows of a deletion
   * at once. Absent: no one else's send opens it.
   */
  readonly resolveSenders?: OsnProfileDisplayResolver | undefined;
  /** The vendor gate. Absent: not enforced, and billing is never asked. */
  readonly gate?: EnquiryGate;
  /** The couple's address, for an email enquiry's Reply. Absent: an email enquiry is refused, 503. */
  readonly organiserEmail?: OsnOrganiserEmailLookup | undefined;
}

/** The gate's answer for a listing: its organisation holds `vendor_pro`, does not, billing could not say, or it was not asked. */
export type VendorGateAnswer = "subscribed" | "free" | "unavailable" | "ungated";

/** Billing, and whether the gate is enforced (`VENDOR_BILLING_ENFORCED`). */
export interface EnquiryGate {
  /** Null when no billing binding is bound: every answer is `unavailable`. */
  readonly billing: BillingClient | null;
  readonly enforced: boolean;
}

/**
 * The gate's answer for a listing that `ownerOrgId` owns. Not enforced, or no
 * owner: `ungated`, and billing is not asked. `askAgain` asks once more when
 * the first answer is `unavailable`. Never fails and logs nothing.
 */
export const vendorGate = (
  gate: EnquiryGate | undefined,
  ownerOrgId: string | null,
  askAgain: boolean,
): Effect.Effect<VendorGateAnswer> => {
  if (!gate?.enforced || ownerOrgId === null) return Effect.succeed("ungated");
  if (gate.billing === null) return Effect.succeed("unavailable");
  const asked = askAgain
    ? askVendorPro(gate.billing, ownerOrgId)
    : gate.billing.holdsVendorPro(ownerOrgId);
  return asked.pipe(
    Effect.map((answer): VendorGateAnswer =>
      answer === "yes" ? "subscribed" : answer === "no" ? "free" : "unavailable",
    ),
  );
};

/**
 * Whether the gate's answer routes a new enquiry by email: only when billing
 * says the listing's organisation does not hold `vendor_pro`. `open` and the
 * daily sweep route by it, and the composer's notice that the vendor will
 * get the couple's address shows exactly when it holds.
 */
export const routesByEmail = (answer: VendorGateAnswer): boolean => answer === "free";

const COUPLE_EMAIL_TIMEOUT_MS = 3_000;

const SEND_EMAIL_TIMEOUT_MS = 5_000;

/**
 * What became of an email. `taken`: the mail service accepted it. `refused`: it
 * turned the email away, so the vendor has none and may be sent another at any
 * time. `unknown`: nobody can say, so it counts as one that arrived.
 */
export type EmailOutcome = "taken" | "refused" | "unknown";

/** What a failed send says of its email: refused when it was never rendered, or the mail service answered no. */
export const emailOutcomeOf = (error: EmailError): EmailOutcome => {
  switch (error.reason) {
    case "render_failed":
    case "rate_limited":
      return "refused";
    case "dispatch_failed":
      return error.status !== undefined && error.status < 500 ? "refused" : "unknown";
    case "api_unreachable":
      return "unknown";
  }
};

type SendEmail = (msg: SendEmailInput) => Effect.Effect<EmailOutcome>;

/**
 * `send` with the time one email may take. Past 5 seconds it stops waiting,
 * writes a warning with the email's `template` and answers `late`.
 */
export const withinEmailTime = <A>(
  send: Effect.Effect<A>,
  template: SendEmailInput["template"],
  late: A,
): Effect.Effect<A> =>
  send.pipe(
    Effect.timeoutOrElse({
      duration: SEND_EMAIL_TIMEOUT_MS,
      orElse: () =>
        Effect.logWarning("[enquiries] an email was not sent in time").pipe(
          Effect.annotateLogs({ template }),
          Effect.as(late),
        ),
    }),
  );

/** `sendEmail` with each email held to {@link withinEmailTime}: what became of one that runs out of time is `unknown`. */
export const timedSender =
  (sendEmail: SendEmail): SendEmail =>
  (msg) =>
    withinEmailTime(
      Effect.suspend(() => sendEmail(msg)),
      msg.template,
      "unknown" as const,
    );

/**
 * Which of `profileIds` osn-api names a profile for: the people a chat may be
 * opened in the name of. A handle it reserves for a deleted account is no
 * profile. `null` when nobody can say: no lookup is wired, or osn-api did not
 * answer. Never fails.
 */
export const havingAProfile = (
  resolve: OsnProfileDisplayResolver | undefined,
  profileIds: readonly string[],
): Effect.Effect<ReadonlySet<string> | null> =>
  resolve === undefined
    ? Effect.succeed(null)
    : Effect.tryPromise(async () => {
        let answered = true;
        const displays = await resolve([...profileIds], {
          unanswered: () => {
            answered = false;
          },
        });
        return answered
          ? new Set(
              [...displays].flatMap(([id, display]) => (shownHandle(display) === null ? [] : [id])),
            )
          : null;
      }).pipe(Effect.catch(() => Effect.succeed(null)));

/**
 * The couple's addresses by profile id, from osn-api; `null` when no lookup is
 * wired or osn-api did not answer in time. Never fails.
 */
export const coupleEmails = (
  lookup: OsnOrganiserEmailLookup | undefined,
  profileIds: readonly string[],
): Effect.Effect<ReadonlyMap<string, string> | null> =>
  lookup === undefined
    ? Effect.succeed(null)
    : Effect.tryPromise(() => lookup(profileIds)).pipe(
        Effect.map((answer): ReadonlyMap<string, string> | null =>
          answer.answered ? answer.emails : null,
        ),
        Effect.timeoutOrElse({
          duration: COUPLE_EMAIL_TIMEOUT_MS,
          orElse: () => Effect.succeed(null),
        }),
        Effect.catch(() => Effect.succeed(null)),
      );

/**
 * An enquiry sent as an email: the whole message, and with `coupleEmail` the
 * couple's address, with Reply going to them. Without it the email names no
 * address and asks the vendor to subscribe to reply in Cire.
 */
export interface EmailOnlyEnquiry {
  readonly to: string;
  readonly vendorName: string;
  readonly weddingName: string;
  readonly message: string;
  readonly details: EnquiryDetails | undefined;
  readonly coupleEmail: string | null;
}

export const emailOnlyEnquiry = (enquiry: EmailOnlyEnquiry): SendEmailInput => {
  const data: Types.Mutable<EnquiryNewEmailOnlyData> = {
    emailOnly: true,
    vendorName: enquiry.vendorName,
    weddingName: enquiry.weddingName,
    message: enquiry.message,
  };
  if (enquiry.details) data.details = detailRows(enquiry.details);
  return enquiry.coupleEmail === null
    ? { template: "enquiry-new", to: enquiry.to, data }
    : {
        template: "enquiry-new",
        to: enquiry.to,
        replyTo: enquiry.coupleEmail,
        data: { ...data, coupleEmail: enquiry.coupleEmail },
      };
};

interface ThreadEnquiry {
  readonly to: string;
  readonly vendorName: string;
  readonly weddingName: string;
  readonly message: string;
  readonly details: EnquiryDetails | undefined;
  readonly enquiriesUrl: string;
}

/** The email that tells a vendor an enquiry waits for them in Cire. With `claimUrl`, to a listing nobody owns yet. */
export const threadEnquiry = (enquiry: ThreadEnquiry, claimUrl?: string): SendEmailInput => {
  const data: Types.Mutable<EnquiryNewThreadData> = {
    vendorName: enquiry.vendorName,
    weddingName: enquiry.weddingName,
    message: enquiry.message,
    threadUrl: enquiry.enquiriesUrl,
    unclaimed: claimUrl !== undefined,
  };
  if (claimUrl !== undefined) data.claimUrl = claimUrl;
  if (enquiry.details) data.details = detailRows(enquiry.details);
  return { template: "enquiry-new", to: enquiry.to, data };
};

const logUntakenEmail =
  (email: string, enquiryId: string) =>
  (outcome: EmailOutcome): Effect.Effect<void> =>
    outcome === "taken"
      ? Effect.void
      : Effect.logError(
          outcome === "refused"
            ? `[enquiries] ${email} was refused`
            : `[enquiries] nobody answered for ${email}`,
        ).pipe(Effect.annotateLogs({ enquiryId }));

/**
 * Emails a vendor, once, about an enquiry whose chat has opened, and answers
 * what became of the email. When the mail service did not take it, one error
 * line names the enquiry, which is in the vendor's inbox either way.
 */
export const emailOpenedChat = (
  sendEmail: VendorMail["sendEmail"],
  enquiryId: string,
  enquiry: ThreadEnquiry,
): Effect.Effect<EmailOutcome> =>
  sendEmail(threadEnquiry(enquiry)).pipe(
    Effect.tap(logUntakenEmail("the email about an opened chat", enquiryId)),
  );

const emailUnownedListing = (
  sendEmail: VendorMail["sendEmail"],
  enquiryId: string,
  enquiry: ThreadEnquiry,
  claimLink: OpenEnquiryInput["claimLink"],
): Effect.Effect<EmailOutcome, never, DbService> =>
  claimLink.pipe(
    Effect.flatMap((claimUrl) => sendEmail(threadEnquiry(enquiry, claimUrl))),
    Effect.tap(logUntakenEmail("the email about an enquiry to a listing nobody owns", enquiryId)),
    Effect.catchDefect((cause) =>
      Effect.logError(
        "[enquiries] the email about an enquiry to a listing nobody owns could not be sent",
      ).pipe(
        Effect.annotateLogs({
          enquiryId,
          reason: cause instanceof Error ? cause.name : "unknown",
        }),
        Effect.as("unknown" as const),
      ),
    ),
  );

const recordUnclaimedEmail = (
  enquiryId: string,
): Effect.Effect<Temporal.Instant | null, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    yield* dbQuery(() =>
      db
        .update(vendorEnquiries)
        .set({ unclaimedEmailedAt: now })
        .where(eq(vendorEnquiries.id, enquiryId))
        .run(),
    );
    return now;
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.logError(
        "[enquiries] that a listing nobody owns was emailed could not be stored",
      ).pipe(Effect.annotateLogs({ enquiryId, reason: String(cause) }), Effect.as(null)),
    ),
  );

const uncountRefusedEmail = (enquiryId: string): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    yield* dbQuery(() =>
      db
        .update(vendorEnquiries)
        .set({ emailAttempts: 0 })
        .where(and(eq(vendorEnquiries.id, enquiryId), eq(vendorEnquiries.routing, "thread")))
        .run(),
    );
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.logError(
        "[enquiries] that an email to a listing nobody owns was refused could not be stored",
      ).pipe(Effect.annotateLogs({ enquiryId, reason: String(cause) })),
    ),
  );

/** What the daily hand-off needs to tell a vendor about an enquiry it delivered. */
export interface VendorMail {
  /** Never fails; answers what became of the email. */
  readonly sendEmail: SendEmail;
  /** The vendor portal's enquiries ({@link vendorEnquiriesUrl}). */
  readonly enquiriesUrl: string;
}

/** What the daily hand-off needs to send a non-subscriber's buffered enquiry as an email. */
export interface EmailOnlyDelivery {
  readonly lookup: OsnOrganiserEmailLookup;
  /** A real transport; it never fails, and answers what became of the email. */
  readonly sendEmail: SendEmail;
}

/**
 * How long a writer's claim on an owed email holds: a send in flight is not
 * tried again before it runs out. The first sweep after that tries again an
 * email the mail service refused. One nobody answered for waits for the first
 * sweep that begins 24 hours or more after it went.
 */
export const EMAIL_CLAIM_MS = 15 * 60 * 1000;

const claimEnd = (now: Temporal.Instant, ms: number): Temporal.Instant =>
  epochSecondsToInstant(Math.ceil((now.epochMilliseconds + ms) / 1000));

/** The end of an email claim taken at `now`. */
export const emailClaimUntil = (now: Temporal.Instant): Temporal.Instant =>
  claimEnd(now, EMAIL_CLAIM_MS);

/**
 * Sends of one email tried before the sweep gives it up: the open's, and four
 * by the sweep, each when {@link EMAIL_CLAIM_MS} says. An email not taken after
 * them is not going to be; trying it for ever would only take a slot from one
 * that would.
 */
export const EMAIL_ATTEMPTS = 5;

/**
 * How long a writer's claim on a hand-off to Zap holds (`handoff_until`): no
 * other writer provisions a chat for the enquiry before it runs out, and one
 * whose writer died is handed off by the first sweep after.
 */
export const HANDOFF_CLAIM_MS = 15 * 60 * 1000;

/** The end of a hand-off claim taken at `now`. */
export const handoffClaimUntil = (now: Temporal.Instant): Temporal.Instant =>
  claimEnd(now, HANDOFF_CLAIM_MS);

/**
 * Whether the `vendor_enquiries` row around it still wants to be told that the
 * mail service took the email sent under the claim ending at `claimUntil`: the
 * claim stands, or the listing was deleted while the email was out, which
 * closes the enquiry and clears its claim.
 */
export const takesAcceptedEmail = (claimUntil: Temporal.Instant): SQL | undefined =>
  or(
    eq(vendorEnquiries.emailDueAt, claimUntil),
    and(eq(vendorEnquiries.status, "closed"), isNull(vendorEnquiries.emailedAt)),
  );

type HandoffEnquiry = Pick<
  EnquiryRow,
  "id" | "createdBy" | "pendingBody" | "handoffChatId" | "handoffUntil"
> & {
  /** The new chat's title. */
  readonly weddingName: string;
  /** Whether the caller will email the vendor once the chat is stored: storing it then records that email. */
  readonly willEmail: boolean;
  /**
   * Whether to read, just before a chat is made and before the message goes
   * into it, that the claim in `handoffUntil` still stands, and to stop when it
   * does not. The daily run's, which claims many enquiries at once.
   */
  readonly checksClaim?: boolean;
};

/** The chat a buffered enquiry was handed to. */
export interface HandedOffEnquiry {
  readonly chatId: string;
  /** The enquiry's status as the chat was stored: `closed` when its listing was deleted meanwhile. */
  readonly status: EnquiryRow["status"];
  /** When the email the caller now sends was recorded, or null when it sends none. */
  readonly emailAt: Temporal.Instant | null;
}

interface OpenEnquiryInput {
  weddingId: string;
  weddingName: string;
  directoryVendorId: string;
  category: string;
  message: string;
  details?: EnquiryDetails | undefined;
  nameConsentVersion?: string | undefined;
  createdBy: string;
  listing: DirectoryVendorRow | null;
  stored?: StoredEnquiry | null;
  claimLink: Effect.Effect<string, never, DbService>;
  repliesByEmailShown: boolean;
}

interface ReplyEnquiryInput {
  enquiry: EnquiryRow;
  side: EnquirySide;
  senderProfileId: string;
  senderName: string;
  recipientEmail: string | null;
  recipientName: string;
  message: string;
  key?: string | undefined;
}

export interface QuoteEnquiryInput {
  enquiry: EnquiryRow;
  senderProfileId: string;
  amountMinor: number;
  /** The price the sender was shown, or null when they were shown none. The quote replaces that price, its own, or none. */
  seenMinor: number | null;
  note?: string;
  coupleEmail: string | null;
  /** Names the vendor in the couple's email, so only an input with a `coupleEmail` needs it. */
  vendorName?: string;
  /** The currency `amountMinor` was read in. The quote is stored only while the wedding still uses it. */
  currency: string;
  /**
   * Names the quote's message, so that a send tried again stores it once.
   * Another amount, note or price seen under it is another message.
   */
  key?: string | undefined;
}

/** A quote as it was stored, and its message as the thread shows it. */
export interface SentQuote {
  readonly enquiry: VendorEnquiryDto;
  readonly message: MessageDto;
}

interface AddToBudgetInput {
  enquiry: EnquiryRow;
}

const ENQUIRY_READER_ROLES = weddingHosts.role.enumValues.filter(
  (stored) => decideCapability(normaliseHostRole(stored), "member").allowed,
);

// oxlint-disable-next-line house/no-unbounded-in-array -- at most the column's five declared values
const seatReadsEnquiries = inArray(weddingHosts.role, ENQUIRY_READER_ROLES);

/**
 * Whether the sender of the `vendor_enquiries` row around it has a seat on its
 * wedding that may read enquiries: an owner's, an editor's or a viewer's, never
 * a helper's. A read that joins `weddings` last passes that table's own `id`,
 * so that SQLite looks for the seat only for a row the other tables keep.
 */
export const senderSeatedOn = (weddingId: SQLiteColumn): SQL<boolean> =>
  sql`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(weddingId)} AND ${weddingHosts.osnProfileId} = ${outerColumn(vendorEnquiries.createdBy)} AND ${seatReadsEnquiries})`.mapWith(
    Boolean,
  );

/** {@link senderSeatedOn} by the enquiry's own column. */
export const senderSeated = senderSeatedOn(vendorEnquiries.weddingId);

const storedColumns = {
  ...getTableColumns(vendorEnquiries),
  weddingEmailAt,
  emailAt: lastEmailAt,
  senderSeated,
};

type Reopened = {
  readonly row: StoredEnquiry;
  readonly outcome: MoveOutcome | "undecided";
};

const settleEmail = (
  outcome: EmailOutcome,
  email: RecordedEmail,
): Effect.Effect<void, never, DbService> =>
  outcome === "refused" ? releaseRefused([email]) : Effect.void;

const newestFirst = [desc(vendorEnquiries.lastMessageAt), desc(vendorEnquiries.id)] as const;

const afterCursor = (after: EnquiryCursor | null): SQL | undefined =>
  after === null
    ? undefined
    : sql`(${vendorEnquiries.lastMessageAt}, ${vendorEnquiries.id}) < (${after.lastMessageAt}, ${after.id})`;

const byNewestFirst = (
  a: { lastMessageAt: Temporal.Instant; id: string },
  b: { lastMessageAt: Temporal.Instant; id: string },
): number =>
  b.lastMessageAt.epochMilliseconds - a.lastMessageAt.epochMilliseconds ||
  (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

function toPage<R, T>(
  rows: readonly R[],
  limit: number,
  keyOf: (row: R) => { lastMessageAt: Temporal.Instant; id: string },
  toItem: (row: R) => T,
): EnquiryPage<T> {
  const kept = rows.slice(0, limit);
  const last = kept.at(-1);
  return {
    enquiries: kept.map(toItem),
    nextCursor: rows.length > limit && last ? encodeEnquiryCursor(keyOf(last)) : null,
  };
}

/** The couple inbox's one read: a wedding's enquiries, a page and one more, newest first. */
export const weddingEnquiriesQuery = (db: Db, weddingId: string, page: EnquiryPageRequest) =>
  db
    .select({
      enquiry: vendorEnquiries,
      senderSeated,
      vendorName: vendors.name,
      category: vendors.category,
      ownerOrgId: directoryVendors.ownerOrgId,
    })
    .from(vendorEnquiries)
    .innerJoin(vendors, eq(vendorEnquiries.vendorId, vendors.id))
    .leftJoin(directoryVendors, eq(vendorEnquiries.directoryVendorId, directoryVendors.id))
    .where(and(eq(vendorEnquiries.weddingId, weddingId), afterCursor(page.after)))
    .orderBy(...newestFirst)
    .limit(page.limit + 1);

const MAX_LISTING_ARMS_PER_QUERY = 5;

/**
 * The most listings one vendor-inbox page reads: 20 statements of five arms,
 * plus the lookup, inside the Free plan's 50 D1 queries per invocation
 * (wiki/shared/free-tier-limits.md). osn-api answers at most 100 organisations
 * a profile and an organisation owns at most one listing, so a real caller
 * never reaches it; past it the inbox reads the first 100 and logs a warning.
 */
export const MAX_INBOX_LISTINGS = 100;

/**
 * One arm of a vendor-inbox statement: a listing by id, or the listing an
 * organisation owns, found by a probe of `directory_vendors_owner_uniq` inside
 * the same statement (an organisation that owns none gives an empty arm).
 */
export type VendorInboxArm = { readonly listingId: string } | { readonly ownerOrgId: string };

const vendorInboxColumns = {
  id: vendorEnquiries.id,
  weddingId: vendorEnquiries.weddingId,
  directoryVendorId: vendorEnquiries.directoryVendorId,
  vendorId: vendorEnquiries.vendorId,
  zapChatId: vendorEnquiries.zapChatId,
  routing: vendorEnquiries.routing,
  emailCarriesAddress: vendorEnquiries.emailCarriesAddress,
  emailedAt: vendorEnquiries.emailedAt,
  emailFailedAt: vendorEnquiries.emailFailedAt,
  status: vendorEnquiries.status,
  createdBy: vendorEnquiries.createdBy,
  quotedMinor: vendorEnquiries.quotedMinor,
  sharedEvents: vendorEnquiries.sharedEvents,
  sharedArea: vendorEnquiries.sharedArea,
  sharedGuestCount: vendorEnquiries.sharedGuestCount,
  lastMessageAt: vendorEnquiries.lastMessageAt,
  createdAt: vendorEnquiries.createdAt,
  updatedAt: vendorEnquiries.updatedAt,
  vendorName: vendors.name,
  category: vendors.category,
  weddingName: weddings.displayName,
  currency: weddings.currency,
  listingEmail: directoryVendors.email,
  senderSeated: senderSeated.as("sender_seated"),
};

/**
 * One vendor-inbox statement over up to {@link MAX_LISTING_ARMS_PER_QUERY}
 * arms: each arm one listing's enquiries after the cursor, a page and one more,
 * newest first, joined to the listing, the couple's CRM row and a live wedding.
 *
 * One arm per listing, because an `IN` over several listings makes SQLite sort
 * every matching row before the LIMIT; a listing on its own is read in index
 * order and stops at its LIMIT. Each arm is a subquery because SQLite gives a
 * non-final compound arm no ORDER BY or LIMIT of its own.
 */
export function listingEnquiriesQuery(
  db: Db,
  arms: readonly [VendorInboxArm, ...VendorInboxArm[]],
  page: EnquiryPageRequest,
) {
  const selects = arms.map((armOf, index) => {
    const listingId =
      "listingId" in armOf
        ? armOf.listingId
        : db
            .select({ id: directoryVendors.id })
            .from(directoryVendors)
            .where(eq(directoryVendors.ownerOrgId, armOf.ownerOrgId));
    const arm = db
      .select(vendorInboxColumns)
      .from(vendorEnquiries)
      .innerJoin(directoryVendors, eq(vendorEnquiries.directoryVendorId, directoryVendors.id))
      .innerJoin(vendors, eq(vendorEnquiries.vendorId, vendors.id))
      .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
      .where(
        and(
          eq(vendorEnquiries.directoryVendorId, listingId),
          weddingIsLive,
          afterCursor(page.after),
        ),
      )
      .orderBy(...newestFirst)
      .limit(page.limit + 1)
      .as(`listing_${index}`);
    return db.select().from(arm);
  });
  const [first, second, ...rest] = selects;
  return second === undefined ? first! : unionAll(first!, second, ...rest);
}

const portal = (origin: string): string => origin.replace(/\/+$/, "");

/** Where a vendor reads their enquiries. */
export const vendorEnquiriesUrl = (vendorPortalOrigin: string): string =>
  `${portal(vendorPortalOrigin)}/#/enquiries`;

const coupleEnquiriesUrl = (organiserOrigin: string, weddingId: string): string =>
  `${portal(organiserOrigin)}/#/w/${encodeURIComponent(weddingId)}/vendors/enquiries`;

const ZAP_SIDE = { couple: "consumer", vendor: "business" } as const satisfies Record<
  EnquirySide,
  ZapMessageSide
>;

const chatIsGone = (cause: unknown): boolean =>
  cause instanceof ZapChatRejected && (cause.status === 404 || cause.status === 410);

const notAMember = (cause: unknown): boolean =>
  cause instanceof ZapChatRejected && cause.status === 403;

const askZap = <A>(call: () => Promise<A>): Effect.Effect<A, { readonly cause: unknown }> =>
  Effect.tryPromise({ try: call, catch: (cause) => ({ cause }) });

const logZapFailure = (message: string, enquiryId: string, cause: unknown): Effect.Effect<void> =>
  Effect.logError(message).pipe(
    Effect.annotateLogs({
      enquiryId,
      status: cause instanceof ZapCallFailed ? cause.status : "none",
      reason: String(cause),
    }),
  );

const logUndelivered = (enquiryId: string, cause: unknown): Effect.Effect<void> =>
  logZapFailure(
    "[enquiries] an enquiry could not be handed to its vendor; it waits for the daily run",
    enquiryId,
    cause,
  );

const logEnded = (enquiryId: string): Effect.Effect<void> =>
  Effect.logInfo("[enquiries] Zap no longer has this enquiry's chat").pipe(
    Effect.annotateLogs({ enquiryId }),
  );

const refusedByZap =
  (what: "join" | "message", enquiryId: string) =>
  ({
    cause,
  }: {
    readonly cause: unknown;
  }): Effect.Effect<never, ConversationEnded | ZapUnavailable> =>
    chatIsGone(cause)
      ? logEnded(enquiryId).pipe(Effect.andThen(Effect.fail(new ConversationEnded())))
      : logZapFailure(`[enquiries] Zap did not take a ${what}`, enquiryId, cause).pipe(
          Effect.andThen(Effect.fail(new ZapUnavailable())),
        );

const sentMessage = (sent: SentMessage, side: EnquirySide, words: string): MessageDto => ({
  id: sent.messageId,
  side,
  mine: true,
  senderName: null,
  body: sent.body ?? words,
  createdAt: sent.createdAt,
});

const NAMES_TIMEOUT_MS = 2_000;

const namesOf = (
  resolve: OsnProfileDisplayResolver | undefined,
  profileIds: readonly string[],
): Effect.Effect<ReadonlyMap<string, string | null>> =>
  resolve === undefined || profileIds.length === 0
    ? Effect.succeed(new Map())
    : Effect.tryPromise((signal) => resolve([...profileIds], { signal })).pipe(
        Effect.map(
          (displays): ReadonlyMap<string, string | null> =>
            new Map([...displays].map(([id, display]) => [id, shownName(display)])),
        ),
        Effect.catch(() => Effect.succeed(new Map<string, string | null>())),
        Effect.timeoutOrElse({
          duration: NAMES_TIMEOUT_MS,
          orElse: () =>
            Effect.logWarning("[enquiries] names did not arrive in time; answering without").pipe(
              Effect.as(new Map<string, string | null>()),
            ),
        }),
      );

const END_MISSING = "\n\n[This message was too long to send whole. The end is missing.]";

/**
 * A stored message as one Zap message: itself, or, past `MAX_MESSAGE_LENGTH`,
 * its start and a line saying that the end is missing. A surrogate pair at the
 * cut is left out whole.
 */
export const asZapMessage = (stored: string): string => {
  if (stored.length <= MAX_MESSAGE_LENGTH) return stored;
  const cut = MAX_MESSAGE_LENGTH - END_MISSING.length;
  const splitsPair = (stored.codePointAt(cut - 1) ?? 0) > 0xffff;
  return `${stored.slice(0, splitsPair ? cut - 1 : cut)}${END_MISSING}`;
};

/**
 * Hand one buffered enquiry (open, no chat, `pendingBody` set) to the vendor
 * whose organisation owns its listing: a chat with the couple's sender alone,
 * titled with the wedding's name, which anyone at the vendor joins with their
 * first message. Answers the chat the message is in and when the vendor's
 * email was recorded, or null when the enquiry was not handed over; any failure
 * is logged, never fails, so one bad enquiry cannot stop the others.
 *
 *  1. Chat. A chat an earlier attempt provisioned (`handoffChatId`) is reused;
 *     otherwise one is provisioned.
 *  2. Send the buffered body as one message ({@link asZapMessage}) under the
 *     enquiry's id as its key, unless the reused chat already holds a message.
 *     Nothing reaches that chat but this send (every reply path refuses while
 *     `zap_chat_id` is null), so a message there means an earlier attempt sent
 *     it and failed to record it.
 *  3. Record delivery: `zap_chat_id` set, `pending_body` and `handoff_chat_id`
 *     cleared, in one UPDATE that matches only while the enquiry is an open or
 *     closed thread with `zap_chat_id IS NULL`, so a second runner cannot
 *     overwrite the first's chat, and an email enquiry never gets a chat. With
 *     `willEmail`, the email about it is recorded in the same batch, for that
 *     UPDATE's row alone, so no email goes about a chat that was not stored. An
 *     enquiry closed meanwhile, its listing deleted, keeps its chat and stays
 *     closed: no email about it is recorded, and `emailAt` is null.
 *
 * A failure after provisioning writes the new chat to `handoff_chat_id` in the
 * same UPDATE that bumps `updated_at` (which moves the enquiry to the back of
 * the sweep's queue), so the retry reuses it rather than provisioning another.
 * Any other failure keeps it too, including a transient one on a reused chat
 * or a failed record after a delivered send, whose retry then skips the send.
 * Only `ZapChatRejected` (zap lost or refuses that chat) clears it, so such a
 * chat costs one more chat rather than blocking the enquiry for good.
 * The success path stays one trip to D1. `zap_chat_id` alone tells readers a
 * thread exists, and it is set only once the body is delivered, so an open
 * enquiry never shows a chat while its first message waits.
 *
 * Only the writer that holds the enquiry's hand-off claim (`handoff_until`)
 * calls this, so no two writers provision a chat for one enquiry: a new
 * enquiry to a listing an organisation owns, stored with the claim held; a
 * re-open whose flip to a thread took the claim; and the daily sweep
 * (`claimReviewService.sweep`) after its claim, for such listings too. Both
 * the record and the failure path release it. The failure path writes only
 * while the claim is still the one the caller passes in `handoffUntil`: a slow
 * attempt can outlive its claim, and the row is then another writer's.
 *
 * With `checksClaim`, nothing goes to Zap for an enquiry the couple deleted, or
 * another writer claimed, since the caller's claim: one read before the chat is
 * made and one before the message. A chat made by then is left empty.
 */
export function flushBufferedEnquiry(
  zap: ZapChatClient,
  enq: HandoffEnquiry,
): Effect.Effect<HandedOffEnquiry | null, never, DbService> {
  return Effect.suspend(() => flushOnce(zap, enq));
}

const handoffStands = ({
  id,
  handoffUntil,
}: Pick<HandoffEnquiry, "id" | "handoffUntil">): Effect.Effect<boolean, never, DbService> =>
  Effect.gen(function* () {
    if (handoffUntil === null) return false;
    const db = yield* DbService;
    const held = yield* dbQuery(() =>
      db
        .select({ id: vendorEnquiries.id })
        .from(vendorEnquiries)
        .where(
          and(
            eq(vendorEnquiries.id, id),
            eq(vendorEnquiries.handoffUntil, handoffUntil),
            eq(vendorEnquiries.status, "open"),
            isNull(vendorEnquiries.zapChatId),
          ),
        )
        .all(),
    );
    if (held.length > 0) return true;
    yield* Effect.logInfo(
      "[enquiries] an enquiry was deleted or claimed by another writer during its hand-off; nothing more is sent",
    );
    return false;
  });

function flushOnce(
  zap: ZapChatClient,
  enq: HandoffEnquiry,
): Effect.Effect<HandedOffEnquiry | null, never, DbService> {
  let chatId: string | null = enq.handoffChatId;
  return Effect.gen(function* () {
    if (enq.pendingBody === null) return null;
    const body = asZapMessage(enq.pendingBody);
    const db = yield* DbService;
    const maySend = enq.checksClaim ? handoffStands(enq) : Effect.succeed(true);

    let alreadySent = false;
    if (chatId === null) {
      if (!(yield* maySend)) return null;
      const provisioned = yield* Effect.promise(() =>
        zap.provisionC2bChat({
          memberProfileIds: [enq.createdBy],
          createdByProfileId: enq.createdBy,
          title: enq.weddingName,
        }),
      );
      chatId = provisioned.chatId;
    } else {
      const reused = chatId;
      const { messages } = yield* Effect.promise(() => zap.listC2bMessages(reused, { limit: 1 }));
      alreadySent = messages.length > 0;
    }

    const deliverTo = chatId;
    if (!alreadySent) {
      if (!(yield* maySend)) return null;
      yield* Effect.promise(() =>
        zap.sendC2bMessage(deliverTo, {
          senderProfileId: enq.createdBy,
          body,
          side: "consumer",
          key: enq.id,
        }),
      );
    }
    const now = Temporal.Now.instant();
    const store = db
      .update(vendorEnquiries)
      .set({
        zapChatId: deliverTo,
        handoffChatId: null,
        pendingBody: null,
        handoffUntil: null,
        lastMessageAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(vendorEnquiries.id, enq.id),
          inArray(vendorEnquiries.status, ["open", "closed"]),
          eq(vendorEnquiries.routing, "thread"),
          isNull(vendorEnquiries.zapChatId),
        ),
      )
      .returning({ status: vendorEnquiries.status });
    const storedHere = sql`${eq(vendorEnquiries.id, enq.id)} AND ${eq(vendorEnquiries.status, "open")} AND ${eq(vendorEnquiries.zapChatId, deliverTo)} AND ${eq(vendorEnquiries.lastMessageAt, now)}`;
    const [result] = yield* dbQuery(() =>
      commitBatchResults(
        db,
        enq.willEmail ? [store, lateEmailRecord(db, storedHere, now)] : [store],
      ),
    );
    const [stored] = result as readonly Pick<EnquiryRow, "status">[];
    if (!stored) return null;
    return {
      chatId: deliverTo,
      status: stored.status,
      emailAt: enq.willEmail && stored.status === "open" ? now : null,
    };
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.gen(function* () {
        yield* logUndelivered(enq.id, cause);
        const db = yield* DbService;
        const kept = cause instanceof ZapChatRejected ? null : chatId;
        yield* dbQuery(() =>
          db
            .update(vendorEnquiries)
            .set({
              updatedAt: Temporal.Now.instant(),
              handoffChatId: kept,
              handoffUntil: null,
            })
            .where(
              and(
                eq(vendorEnquiries.id, enq.id),
                isNull(vendorEnquiries.zapChatId),
                enq.handoffUntil
                  ? eq(vendorEnquiries.handoffUntil, enq.handoffUntil)
                  : isNull(vendorEnquiries.handoffUntil),
              ),
            )
            .run(),
        ).pipe(Effect.catchDefect(() => Effect.void));
        return null;
      }),
    ),
    Effect.withSpan("cire.enquiries.flushBuffered"),
  );
}

export function createEnquiryService(deps: EnquiryServiceDeps) {
  const gateFor = (listing: {
    readonly ownerOrgId: string | null;
  }): Effect.Effect<VendorGateAnswer> => vendorGate(deps.gate, listing.ownerOrgId, true);

  const ensureVendorRow = (
    weddingId: string,
    directoryVendorId: string,
    listing: { name: string; email: string | null; phone: string | null },
    category: string,
  ): Effect.Effect<string, never, DbService> =>
    vendorsService
      .create({
        weddingId,
        name: listing.name,
        category,
        status: "researching",
        contactName: null,
        email: listing.email,
        phone: listing.phone,
        notes: null,
        quotedMinor: null,
        directoryVendorId,
      })
      .pipe(
        Effect.map((v) => v.id),
        Effect.catchDefect(() =>
          Effect.gen(function* () {
            const db = yield* DbService;
            const [existing] = yield* dbQuery(() =>
              db
                .select({ id: vendors.id })
                .from(vendors)
                .where(
                  and(
                    eq(vendors.weddingId, weddingId),
                    eq(vendors.directoryVendorId, directoryVendorId),
                  ),
                )
                .all(),
            );
            if (!existing) {
              return yield* Effect.die(
                new Error("vendors.create failed and no existing row to fall back to"),
              );
            }
            return (existing as { id: string }).id;
          }),
        ),
      );

  const sendEmail = timedSender(deps.sendEmail);

  const storedEnquiry = (
    weddingId: string,
    directoryVendorId: string,
  ): Effect.Effect<StoredEnquiry | undefined, never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select(storedColumns)
          .from(vendorEnquiries)
          .where(
            and(
              eq(vendorEnquiries.weddingId, weddingId),
              eq(vendorEnquiries.directoryVendorId, directoryVendorId),
            ),
          )
          .all(),
      );
      return row;
    });

  const settled = (row: StoredEnquiry): MoveOutcome | null => {
    if (row.routing === "thread") return "moved";
    if (row.status !== "open" || row.zapChatId !== null || row.pendingBody === null) {
      return "by_email";
    }
    return row.senderSeated ? null : "sender_left";
  };

  const isHeld = (
    row: EnquiryRow,
    lastEmail: Temporal.Instant | null,
    ownerOrgId: string | null,
    now: Temporal.Instant,
  ): boolean =>
    (row.emailedAt === null && !mayEmailAfter(lastEmail, now)) ||
    (row.emailDueAt !== null && row.emailDueAt.epochMilliseconds > now.epochMilliseconds) ||
    (ownerOrgId !== null && !deps.zap);

  const couldMove = (row: StoredEnquiry, listing: Pick<ListingReach, "ownerOrgId">): boolean =>
    settled(row) === null &&
    !isHeld(row, row.weddingEmailAt, listing.ownerOrgId, Temporal.Now.instant());

  const takesThreads = (gate: VendorGateAnswer): boolean =>
    !routesByEmail(gate) && gate !== "unavailable";

  const mayOpenFor = (
    row: EnquiryRow,
    askedBy: string,
  ): Effect.Effect<"yes" | "sender_left" | "undecided"> =>
    Effect.gen(function* () {
      if (row.createdBy === askedBy) return "yes";
      const present = yield* havingAProfile(deps.resolveSenders, [row.createdBy]);
      if (present) return present.has(row.createdBy) ? "yes" : "sender_left";
      yield* Effect.logWarning(
        "[enquiries] an email enquiry stays one: osn-api did not say whether its sender has a profile",
      ).pipe(Effect.annotateLogs({ enquiryId: row.id }));
      return "undecided";
    });

  const reopen = (
    row: StoredEnquiry,
    listing: DirectoryVendorRow,
    { weddingName, createdBy: askedBy }: Pick<OpenEnquiryInput, "weddingName" | "createdBy">,
  ): Effect.Effect<Reopened, EnquiryNotFound, DbService> =>
    Effect.gen(function* (): Effect.fn.Return<Reopened, EnquiryNotFound, DbService> {
      const already = settled(row);
      if (already !== null) return { row, outcome: already };
      const now = Temporal.Now.instant();
      if (isHeld(row, row.emailAt, listing.ownerOrgId, now)) return { row, outcome: "undecided" };
      const gate = yield* gateFor(listing);
      if (!takesThreads(gate)) {
        return { row, outcome: routesByEmail(gate) ? "by_email" : "undecided" };
      }
      const opens = yield* mayOpenFor(row, askedBy);
      if (opens !== "yes") return { row, outcome: opens };

      const db = yield* DbService;
      const zap = listing.ownerOrgId === null ? null : deps.zap;
      const handoffUntil = zap ? handoffClaimUntil(now) : null;
      const [flipped] = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({
            routing: "thread",
            emailDueAt: null,
            handoffUntil,
            updatedAt: now,
          })
          .where(
            and(
              eq(vendorEnquiries.id, row.id),
              eq(vendorEnquiries.routing, "email"),
              eq(vendorEnquiries.status, "open"),
              isNull(vendorEnquiries.zapChatId),
              isNotNull(vendorEnquiries.pendingBody),
              mayDeliver(now),
              or(isNull(vendorEnquiries.emailDueAt), lte(vendorEnquiries.emailDueAt, now)),
              senderSeated,
            ),
          )
          .returning({ emailedAt: vendorEnquiries.emailedAt })
          .all(),
      );
      if (flipped) {
        yield* Effect.sync(() => metricEnquiryRouting(zap ? "thread" : "buffered", "reopen"));
        const to = flipped.emailedAt === null ? listing.email : null;
        const opened = zap
          ? yield* flushBufferedEnquiry(zap, {
              ...row,
              handoffUntil,
              weddingName,
              willEmail: Boolean(to),
            })
          : null;
        if (opened?.emailAt && to && row.pendingBody !== null) {
          const outcome = yield* emailOpenedChat(sendEmail, row.id, {
            to,
            vendorName: listing.name,
            weddingName,
            message: asZapMessage(row.pendingBody),
            details: storedDetails(row),
            enquiriesUrl: vendorEnquiriesUrl(deps.vendorPortalOrigin),
          });
          yield* settleEmail(outcome, { enquiryId: row.id, emailAt: opened.emailAt });
        }
      }
      const [current] = yield* dbQuery(() =>
        db.select(storedColumns).from(vendorEnquiries).where(eq(vendorEnquiries.id, row.id)).all(),
      );
      if (!current) return yield* Effect.fail(new EnquiryNotFound());
      return { row: current, outcome: settled(current) ?? "undecided" };
    }).pipe(Effect.withSpan("cire.enquiries.reopen"));

  const refuseAsEnquired = Effect.annotateCurrentSpan("refused", "already_enquired").pipe(
    Effect.andThen(Effect.fail(new AlreadyEnquired())),
  );

  const answerStored = (
    stored: StoredEnquiry,
    listing: DirectoryVendorRow,
    input: OpenEnquiryInput,
  ): Effect.Effect<OpenedEnquiry, AlreadyEnquired | EnquiryNotFound, DbService> =>
    input.details
      ? refuseAsEnquired
      : reopen(stored, listing, input).pipe(Effect.map(({ row }) => foundEnquiry(row, listing)));

  const unlessStored = <E>(
    listing: DirectoryVendorRow,
    input: OpenEnquiryInput,
    refuse: Effect.Effect<never, E>,
  ): Effect.Effect<OpenedEnquiry, E | AlreadyEnquired | EnquiryNotFound, DbService> =>
    Effect.gen(function* () {
      const stored = yield* storedEnquiry(input.weddingId, input.directoryVendorId);
      return yield* stored ? answerStored(stored, listing, input) : refuse;
    });

  const insertUnlessStored = (
    row: EnquiryRow,
    listing: DirectoryVendorRow,
    input: OpenEnquiryInput,
    emails: boolean,
  ): Effect.Effect<
    OpenedEnquiry | null,
    AlreadyEnquired | EnquiryNotFound | EnquiryRefused,
    DbService
  > =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const [, written] = yield* dbQuery(() =>
        commitBatchResults(db, [...openingStatements(db, row, emails)]),
      );
      if ((written as readonly { id: string }[]).length > 0) return null;
      const refused = yield* enquiryRefusal(row, row.createdAt);
      const refusal = Effect.gen(function* () {
        if (refused) return yield* refuseEnquiry(refused);
        const [there] = yield* dbQuery(() =>
          db
            .select({ id: directoryVendors.id })
            .from(directoryVendors)
            .where(eq(directoryVendors.id, row.directoryVendorId))
            .all(),
        );
        return yield* there
          ? Effect.die(new Error("vendor_enquiries: an enquiry nothing refuses was not stored"))
          : Effect.fail(new EnquiryNotFound());
      });
      return yield* unlessStored(listing, input, refusal);
    });

  const asStoredNow = (
    enquiryId: string,
    listing: ListingOwner,
  ): Effect.Effect<OpenedEnquiry, EnquiryNotFound, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const [current] = yield* dbQuery(() =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, enquiryId)).all(),
      );
      if (!current) return yield* Effect.fail(new EnquiryNotFound());
      return newEnquiry(current, listing);
    });

  const openByEmail = (
    input: OpenEnquiryInput,
    listing: DirectoryVendorRow,
  ): Effect.Effect<OpenedEnquiry, OpenError, DbService> =>
    Effect.gen(function* () {
      const to = listing.email;
      if (!to) {
        return yield* unlessStored(listing, input, Effect.fail(new EnquiryNoReplyAddress()));
      }
      if (!input.repliesByEmailShown) {
        return yield* unlessStored(
          listing,
          input,
          Effect.sync(metricEnquiryDisclosureRefused).pipe(
            Effect.andThen(Effect.annotateCurrentSpan("refused", "replies_by_email")),
            Effect.andThen(Effect.fail(new EmailNotDisclosed())),
          ),
        );
      }
      const addresses = yield* coupleEmails(deps.organiserEmail, [input.createdBy]);
      if (addresses === null) return yield* Effect.fail(new CoupleEmailUnavailable());
      const coupleEmail = addresses.get(input.createdBy);
      if (!coupleEmail) {
        return yield* unlessStored(listing, input, Effect.fail(new CoupleEmailMissing()));
      }

      const db = yield* DbService;
      const vendorId = yield* ensureVendorRow(
        input.weddingId,
        input.directoryVendorId,
        listing,
        input.category,
      );
      const now = Temporal.Now.instant();
      const claimUntil = emailClaimUntil(now);
      const row: EnquiryRow = {
        id: `enq_${crypto.randomUUID()}`,
        weddingId: input.weddingId,
        directoryVendorId: input.directoryVendorId,
        vendorId,
        zapChatId: null,
        pendingBody: input.message,
        handoffChatId: null,
        routing: "email",
        emailDueAt: claimUntil,
        emailCarriesAddress: true,
        emailedAt: null,
        emailAttempts: 1,
        emailFailedAt: null,
        handoffUntil: null,
        unclaimedEmailedAt: null,
        status: "open",
        createdBy: input.createdBy,
        quotedMinor: null,
        ...detailColumns(input.details, input.nameConsentVersion),
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const stored = yield* insertUnlessStored(row, listing, input, true);
      if (stored) return stored;
      yield* Effect.sync(() => metricEnquiryRouting("email", "open"));
      yield* countDetails(input.details);
      const outcome = yield* sendEmail(
        emailOnlyEnquiry({
          to,
          vendorName: listing.name,
          weddingName: input.weddingName,
          message: input.message,
          details: input.details,
          coupleEmail,
        }),
      );
      yield* settleEmail(outcome, { enquiryId: row.id, emailAt: now });
      if (outcome !== "taken") return yield* asStoredNow(row.id, listing);
      const [cleared] = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({
            emailDueAt: null,
            emailedAt: sql`COALESCE(${vendorEnquiries.emailedAt}, ${toEpochSeconds(now)})`,
          })
          .where(and(eq(vendorEnquiries.id, row.id), takesAcceptedEmail(claimUntil)))
          .returning({ emailedAt: vendorEnquiries.emailedAt, status: vendorEnquiries.status })
          .all(),
      );
      if (cleared) return newEnquiry({ ...row, ...cleared }, listing);
      return yield* asStoredNow(row.id, listing);
    });

  const linkFor = (reader: EnquirySide, weddingId: string): string =>
    reader === "vendor"
      ? vendorEnquiriesUrl(deps.vendorPortalOrigin)
      : coupleEnquiriesUrl(deps.organiserOrigin, weddingId);

  const askForMessages = (
    enquiry: EnquiryRow,
  ): Effect.Effect<ChatMessagePage | null, { readonly cause: unknown }> => {
    const { zap } = deps;
    const chatId = enquiry.zapChatId;
    return zap && chatId
      ? askZap(() => zap.listC2bMessages(chatId, { limit: 50 }))
      : Effect.succeed(null);
  };

  const sendReply = (
    input: ReplyEnquiryInput,
  ): Effect.Effect<{ message: MessageDto; row: EnquiryRow }, SendError | ListingGone, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const { enquiry } = input;
      if (enquiry.status === "closed") return yield* Effect.fail(new ListingGone());
      if (!enquiry.zapChatId) return yield* Effect.fail(new EnquiryAwaitingVendor());
      if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
      const zap = deps.zap;
      const chatId = enquiry.zapChatId;

      yield* Effect.annotateCurrentSpan("joined", false);
      const send = askZap(() =>
        zap.sendC2bMessage(chatId, {
          senderProfileId: input.senderProfileId,
          body: input.message,
          side: ZAP_SIDE[input.side],
          key: input.key,
        }),
      );
      const join = askZap(() => zap.addC2bMember(chatId, input.senderProfileId)).pipe(
        Effect.catch(refusedByZap("join", enquiry.id)),
        Effect.andThen(Effect.annotateCurrentSpan("joined", true)),
      );
      const refusedSend = refusedByZap("message", enquiry.id);
      const sent = yield* send.pipe(
        Effect.catch((failure) =>
          notAMember(failure.cause)
            ? join.pipe(Effect.andThen(send.pipe(Effect.catch(refusedSend))))
            : refusedSend(failure),
        ),
      );

      const now = Temporal.Now.instant();
      const [row] = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({ lastMessageAt: now, updatedAt: now })
          .where(eq(vendorEnquiries.id, enquiry.id))
          .returning()
          .all(),
      );
      if (!row) return yield* Effect.fail(new EnquiryNotFound());

      if (input.recipientEmail) {
        yield* sendEmail({
          template: "enquiry-reply",
          to: input.recipientEmail,
          data: {
            recipientName: input.recipientName,
            senderName: input.senderName,
            message: input.message,
            threadUrl: linkFor(input.side === "vendor" ? "couple" : "vendor", enquiry.weddingId),
          },
        });
      }

      return {
        message: sentMessage(sent, input.side, input.message),
        row: row as EnquiryRow,
      };
    }).pipe(Effect.withSpan("cire.enquiries.reply"));

  const threadOf = (
    enquiry: EnquiryRow,
    reader: EnquirySide,
    readerProfileId: string,
    asked: ReturnType<typeof askForMessages>,
  ): Effect.Effect<EnquiryThread, ZapUnavailable> =>
    Effect.gen(function* () {
      if (enquiry.zapChatId) {
        const page = yield* asked.pipe(
          Effect.catch(({ cause }) =>
            chatIsGone(cause)
              ? logEnded(enquiry.id).pipe(Effect.as("ended" as const))
              : logZapFailure(
                  "[enquiries] Zap did not give an enquiry's messages",
                  enquiry.id,
                  cause,
                ).pipe(Effect.as(null)),
          ),
        );
        if (page === null) return yield* Effect.fail(new ZapUnavailable());
        if (page === "ended") return { messages: [], ended: true };
        const names = yield* namesOf(deps.resolveDisplays, [
          ...new Set(
            page.messages
              .filter((m) => m.side === "business")
              .map((m) => m.senderProfileId)
              .filter((id) => reader === "couple" || id !== readerProfileId),
          ),
        ]);
        const messages = page.messages.map((m): MessageDto => {
          const fromCouple =
            m.side === null ? m.senderProfileId === enquiry.createdBy : m.side === "consumer";
          return {
            id: m.id,
            side: fromCouple ? "couple" : "vendor",
            mine: m.senderProfileId === readerProfileId,
            senderName: m.side === "business" ? (names.get(m.senderProfileId) ?? null) : null,
            body: m.body,
            createdAt: m.createdAt,
          };
        });
        return { messages, ended: false };
      }
      if (enquiry.pendingBody === null) return { messages: [], ended: false };
      const pending: MessageDto = {
        id: "pending",
        side: "couple",
        mine: enquiry.createdBy === readerProfileId,
        senderName: null,
        body: enquiry.pendingBody,
        createdAt: enquiry.createdAt.epochMilliseconds,
      };
      return { messages: [pending], ended: false };
    });

  return {
    gateFor,

    storedEnquiry,

    couldMove,

    secondSend(
      row: StoredEnquiry,
      listing: Pick<ListingReach, "ownerOrgId">,
      gate: VendorGateAnswer,
    ): "stands" | "can_move" | "sender_left" {
      if (settled(row) === "sender_left") return "sender_left";
      return couldMove(row, listing) && takesThreads(gate) ? "can_move" : "stands";
    },

    checkDetails(input: {
      readonly weddingId: string;
      readonly listing: DirectoryVendorRow | null;
      readonly stored: EnquiryRow | undefined;
      readonly chosen: EnquiryDetailsBody | undefined;
      readonly nameConsentVersion: string | undefined;
    }): Effect.Effect<
      EnquiryDetails | undefined,
      AlreadyEnquired | AreaNamesPlace | EventDetailsChanged | NamesConsentOutdated,
      DbService
    > {
      const { weddingId, listing, stored, chosen, nameConsentVersion } = input;
      return Effect.gen(function* () {
        if (!listing || !chosen || !choseSomething(chosen)) return undefined;
        if (stored) return yield* refuseAsEnquired;
        if (listing.listed !== "live") return undefined;
        if (namesUnderOtherWords(chosen, nameConsentVersion)) {
          yield* Effect.annotateCurrentSpan("refused", "event_names_consent_outdated");
          yield* Effect.logWarning("[enquiries] event names consent version refused");
          return yield* Effect.fail(new NamesConsentOutdated());
        }
        return yield* resolveDetails(weddingId, chosen);
      }).pipe(Effect.withSpan("cire.enquiries.checkDetails"));
    },

    open(input: OpenEnquiryInput): Effect.Effect<OpenedEnquiry, OpenError, DbService> {
      return Effect.gen(function* () {
        const listing = input.listing;
        if (!listing) return yield* Effect.fail(new EnquiryNotFound());

        const existing =
          input.stored === undefined
            ? yield* storedEnquiry(input.weddingId, input.directoryVendorId)
            : input.stored;
        if (existing) return yield* answerStored(existing, listing, input);

        if (listing.listed !== "live") return yield* Effect.fail(new EnquiryNotFound());

        const gate = yield* gateFor(listing);
        yield* Effect.annotateCurrentSpan("gate", gate);
        if (routesByEmail(gate)) return yield* openByEmail(input, listing);
        if (gate === "unavailable") {
          yield* Effect.logError(
            "cire.enquiries: billing could not answer; routed as for a subscriber",
          );
        }

        const vendorId = yield* ensureVendorRow(
          input.weddingId,
          input.directoryVendorId,
          listing,
          input.category,
        );

        const owned = listing.ownerOrgId !== null;
        const zap = owned ? deps.zap : null;
        const unownedTo = owned ? null : listing.email || listing.leadForwardEmail;
        const now = Temporal.Now.instant();
        const row: EnquiryRow = {
          id: `enq_${crypto.randomUUID()}`,
          weddingId: input.weddingId,
          directoryVendorId: input.directoryVendorId,
          vendorId,
          zapChatId: null,
          pendingBody: input.message,
          handoffChatId: null,
          routing: "thread",
          emailDueAt: null,
          emailCarriesAddress: false,
          emailedAt: null,
          emailAttempts: unownedTo ? 1 : 0,
          emailFailedAt: null,
          handoffUntil: zap ? handoffClaimUntil(now) : null,
          unclaimedEmailedAt: null,
          status: "open",
          createdBy: input.createdBy,
          quotedMinor: null,
          ...detailColumns(input.details, input.nameConsentVersion),
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        };
        const stored = yield* insertUnlessStored(row, listing, input, Boolean(unownedTo));
        if (stored) return stored;
        if (owned && !zap) yield* logUndelivered(row.id, "vendor chat not configured");
        const handedOff = zap
          ? yield* flushBufferedEnquiry(zap, {
              ...row,
              weddingName: input.weddingName,
              willEmail: Boolean(listing.email),
            })
          : null;
        yield* Effect.sync(() =>
          metricEnquiryRouting(
            handedOff === null ? "buffered" : gate === "unavailable" ? "fallback" : "thread",
            "open",
          ),
        );

        yield* countDetails(input.details);

        const notice = {
          vendorName: listing.name,
          weddingName: input.weddingName,
          message: input.message,
          details: input.details,
          enquiriesUrl: vendorEnquiriesUrl(deps.vendorPortalOrigin),
        };
        if (owned) {
          if (handedOff === null) return yield* asStoredNow(row.id, listing);
          if (handedOff.emailAt && listing.email) {
            const outcome = yield* emailOpenedChat(sendEmail, row.id, {
              ...notice,
              to: listing.email,
            });
            yield* settleEmail(outcome, { enquiryId: row.id, emailAt: handedOff.emailAt });
          }
          return newEnquiry(
            { ...row, zapChatId: handedOff.chatId, status: handedOff.status },
            listing,
          );
        }
        if (!unownedTo) return newEnquiry(row, listing);
        const outcome = yield* emailUnownedListing(
          sendEmail,
          row.id,
          { ...notice, to: unownedTo },
          input.claimLink,
        );
        yield* settleEmail(outcome, { enquiryId: row.id, emailAt: now });
        if (outcome === "refused") yield* uncountRefusedEmail(row.id);
        if (outcome !== "taken") return newEnquiry(row, listing);
        const unclaimedEmailedAt = yield* recordUnclaimedEmail(row.id);
        return newEnquiry({ ...row, unclaimedEmailedAt }, listing);
      }).pipe(Effect.withSpan("cire.enquiries.open"));
    },

    move(input: {
      readonly weddingId: string;
      readonly enquiryId: string;
      readonly askedBy: string;
    }): Effect.Effect<
      { readonly enquiry: CoupleEnquiryDto; readonly outcome: MoveOutcome },
      EnquiryNotFound | MoveUndecided,
      DbService
    > {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const [found] = yield* dbQuery(() =>
          db
            .select({
              enquiry: storedColumns,
              listing: directoryVendorColumns,
              weddingName: weddings.displayName,
            })
            .from(vendorEnquiries)
            .innerJoin(weddings, eq(weddings.id, vendorEnquiries.weddingId))
            .leftJoin(directoryVendors, eq(directoryVendors.id, vendorEnquiries.directoryVendorId))
            .where(
              and(
                eq(vendorEnquiries.id, input.enquiryId),
                eq(vendorEnquiries.weddingId, input.weddingId),
              ),
            )
            .all(),
        );
        if (!found) return yield* Effect.fail(new EnquiryNotFound());
        const { enquiry, listing, weddingName } = found;
        const { row, outcome } = listing
          ? yield* reopen(enquiry, listing, { weddingName, createdBy: input.askedBy })
          : ({
              row: enquiry,
              outcome: enquiry.routing === "thread" ? "moved" : "by_email",
            } as const);
        yield* Effect.annotateCurrentSpan("outcome", outcome);
        if (outcome === "undecided") return yield* Effect.fail(new MoveUndecided());
        return { enquiry: forCouple(row, listing ?? { ownerOrgId: null }), outcome };
      }).pipe(Effect.withSpan("cire.enquiries.move"));
    },

    remove(weddingId: string, enquiryId: string): Effect.Effect<void, EnquiryNotFound, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const gone = yield* dbQuery(() =>
          db
            .delete(vendorEnquiries)
            .where(and(eq(vendorEnquiries.id, enquiryId), eq(vendorEnquiries.weddingId, weddingId)))
            .returning({ id: vendorEnquiries.id })
            .all(),
        );
        if (gone.length === 0) return yield* Effect.fail(new EnquiryNotFound());
      }).pipe(Effect.withSpan("cire.enquiries.remove"));
    },

    list(
      weddingId: string,
      page: EnquiryPageRequest,
    ): Effect.Effect<EnquiryPage<EnquiryListItem>, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const rows = yield* dbQuery(() => weddingEnquiriesQuery(db, weddingId, page).all());
        return toPage(
          rows,
          page.limit,
          (r) => r.enquiry,
          (r): EnquiryListItem =>
            Object.assign(forCouple({ ...r.enquiry, senderSeated: r.senderSeated }, r), {
              vendorName: r.vendorName,
              category: r.category,
            }),
        );
      }).pipe(Effect.withSpan("cire.enquiries.list"));
    },

    vendorInbox(
      orgIds: readonly string[],
      page: EnquiryPageRequest,
    ): Effect.Effect<EnquiryPage<VendorInboxItem>, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const orgs = [...new Set(orgIds)].toSorted();
        const [firstOrg, ...otherOrgs] = orgs;
        if (firstOrg === undefined) return { enquiries: [], nextCursor: null };
        let batches: Array<[VendorInboxArm, ...VendorInboxArm[]]>;
        if (orgs.length <= MAX_LISTING_ARMS_PER_QUERY) {
          batches = [
            [{ ownerOrgId: firstOrg }, ...otherOrgs.map((ownerOrgId) => ({ ownerOrgId }))],
          ];
        } else {
          const listings = yield* dbQuery(() =>
            db
              .select({ id: directoryVendors.id })
              .from(directoryVendors)
              .where(inArray(directoryVendors.ownerOrgId, jsonEachIn(orgs)))
              .all(),
          );
          if (listings.length > MAX_INBOX_LISTINGS) {
            yield* Effect.logWarning("[enquiries] vendor inbox read the first listings only", {
              organisations: orgs.length,
              listingsRead: MAX_INBOX_LISTINGS,
            });
          }
          const listingIds = listings
            .map((l) => l.id)
            .toSorted()
            .slice(0, MAX_INBOX_LISTINGS);
          batches = [];
          for (let i = 0; i < listingIds.length; i += MAX_LISTING_ARMS_PER_QUERY) {
            const [head, ...tail] = listingIds.slice(i, i + MAX_LISTING_ARMS_PER_QUERY);
            batches.push([{ listingId: head! }, ...tail.map((listingId) => ({ listingId }))]);
          }
        }
        const read = yield* Effect.all(
          batches.map((batch) => dbQuery(() => listingEnquiriesQuery(db, batch, page).all())),
          { concurrency: MAX_LISTING_ARMS_PER_QUERY },
        );
        const rows = read
          .flat()
          .toSorted(byNewestFirst)
          .slice(0, page.limit + 1);
        return toPage(
          rows,
          page.limit,
          (r) => r,
          (r): VendorInboxItem =>
            Object.assign(toVendorDto(r), {
              vendorName: r.vendorName,
              category: r.category,
              weddingName: r.weddingName,
              currency: r.currency,
              canReply: r.zapChatId !== null,
              willEmail:
                !deps.gate?.enforced &&
                r.routing === "thread" &&
                r.status === "open" &&
                r.zapChatId === null &&
                r.emailedAt === null &&
                r.senderSeated &&
                Boolean(r.listingEmail),
            }),
        );
      }).pipe(Effect.withSpan("cire.enquiries.vendor_inbox"));
    },

    getMessages(
      enquiry: EnquiryRow,
      readerProfileId: string,
    ): Effect.Effect<EnquiryThread, ZapUnavailable> {
      return threadOf(enquiry, "couple", readerProfileId, askForMessages(enquiry)).pipe(
        Effect.withSpan("cire.enquiries.getMessages"),
      );
    },

    getMessagesForVendor(
      enquiry: EnquiryRow,
      readerProfileId: string,
      isMember: Effect.Effect<boolean>,
    ): Effect.Effect<VendorEnquiryThread, EnquiryNotFound | ZapUnavailable> {
      return Effect.gen(function* () {
        const asked = yield* Effect.forkChild(askForMessages(enquiry));
        if (!(yield* isMember)) return yield* Effect.fail(new EnquiryNotFound());
        const thread = yield* threadOf(enquiry, "vendor", readerProfileId, Fiber.join(asked));
        return { ...thread, quotedMinor: enquiry.quotedMinor };
      }).pipe(Effect.withSpan("cire.enquiries.getMessages"));
    },

    reply(input: ReplyEnquiryInput): Effect.Effect<MessageDto, SendError | ListingGone, DbService> {
      return sendReply(input).pipe(Effect.map(({ message }) => message));
    },

    replyFromCouple(
      input: Omit<ReplyEnquiryInput, "side">,
    ): Effect.Effect<SentReply, SendError | ListingGone, DbService> {
      return sendReply({ ...input, side: "couple" }).pipe(
        Effect.map(({ message, row }) => ({
          message,
          enquiry: Object.assign(toDto(row), {
            closedAfter: closedAfter(row),
            senderLeft: false,
            emailedUnclaimed: false,
          }),
        })),
      );
    },

    quote(
      input: QuoteEnquiryInput,
    ): Effect.Effect<SentQuote, SendError | QuoteChanged | QuoteCurrencyChanged, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const { enquiry } = input;
        if (!enquiry.zapChatId) return yield* Effect.fail(new EnquiryAwaitingVendor());
        if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
        const zap = deps.zap;
        const chatId = enquiry.zapChatId;

        yield* askZap(() => zap.addC2bMember(chatId, input.senderProfileId)).pipe(
          Effect.catch(refusedByZap("join", enquiry.id)),
        );

        const now = Temporal.Now.instant();
        const canBeQuoted = and(
          eq(vendorEnquiries.id, enquiry.id),
          ne(vendorEnquiries.status, "closed"),
          weddingIsLive,
        );
        const asItWasSeen = exists(
          db
            .select({ id: vendorEnquiries.id })
            .from(vendorEnquiries)
            .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
            .where(
              and(
                canBeQuoted,
                eq(weddings.currency, input.currency),
                or(
                  isNull(vendorEnquiries.quotedMinor),
                  inArray(vendorEnquiries.quotedMinor, [
                    input.amountMinor,
                    input.seenMinor ?? input.amountMinor,
                  ]),
                ),
              ),
            ),
        );
        const store = dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(vendorEnquiries)
              .set({
                quotedMinor: input.amountMinor,
                status: "quoted",
                lastMessageAt: now,
                updatedAt: now,
              })
              .where(and(eq(vendorEnquiries.id, enquiry.id), asItWasSeen))
              .returning({
                vendorQuotedMinor: sql<
                  number | null
                >`(SELECT v.quoted_minor FROM vendors v WHERE v.id = ${enquiry.vendorId})`,
              }),
            db
              .update(vendors)
              .set({ quotedMinor: input.amountMinor, updatedAt: now })
              .where(and(eq(vendors.id, enquiry.vendorId), asItWasSeen)),
          ]),
        ).pipe(
          Effect.map(
            ([written]) => (written as { readonly vendorQuotedMinor: number | null }[])[0],
          ),
        );
        const whyNotStored = Effect.gen(function* () {
          const [current] = yield* dbQuery(() =>
            db
              .select({ currency: weddings.currency, quotedMinor: vendorEnquiries.quotedMinor })
              .from(vendorEnquiries)
              .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
              .where(canBeQuoted)
              .all(),
          );
          if (!current) return yield* Effect.fail(new EnquiryNotFound());
          if (current.currency !== input.currency) {
            return yield* Effect.fail(new QuoteCurrencyChanged({ currency: current.currency }));
          }
          if (current.quotedMinor !== null) {
            return yield* Effect.fail(new QuoteChanged({ quotedMinor: current.quotedMinor }));
          }
        });
        const before = (yield* store) ?? (yield* whyNotStored.pipe(Effect.andThen(store)));
        if (!before) {
          yield* Effect.logWarning(
            "[enquiries] a quote's price could not be stored twice running",
          ).pipe(Effect.annotateLogs({ enquiryId: enquiry.id }));
          return yield* Effect.fail(new ZapUnavailable());
        }
        const atThisPrice = and(
          eq(vendorEnquiries.id, enquiry.id),
          eq(vendorEnquiries.quotedMinor, input.amountMinor),
        );
        const takeBack = dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(vendorEnquiries)
              .set({
                quotedMinor: enquiry.quotedMinor,
                status: enquiry.status,
                lastMessageAt: enquiry.lastMessageAt,
                updatedAt: enquiry.updatedAt,
              })
              .where(
                and(
                  atThisPrice,
                  ne(vendorEnquiries.status, "closed"),
                  eq(vendorEnquiries.updatedAt, now),
                ),
              ),
            db
              .update(vendorEnquiries)
              .set({ quotedMinor: enquiry.quotedMinor })
              .where(and(atThisPrice, eq(vendorEnquiries.status, "closed"))),
            db
              .update(vendors)
              .set({ quotedMinor: before.vendorQuotedMinor })
              .where(
                and(
                  eq(vendors.id, enquiry.vendorId),
                  eq(vendors.quotedMinor, input.amountMinor),
                  eq(vendors.updatedAt, now),
                ),
              ),
          ]),
        );

        const amountFormatted = formatMinor(input.amountMinor, input.currency);
        const quoteBody = input.note
          ? `Quote: ${amountFormatted}\n${input.note}`
          : `Quote: ${amountFormatted}`;
        const key =
          input.key &&
          (yield* Effect.promise(() =>
            sha256Hex(`${input.key}\n${input.seenMinor}\n${quoteBody}`),
          ));
        const sent = yield* askZap(() =>
          zap.sendC2bMessage(chatId, {
            senderProfileId: input.senderProfileId,
            body: quoteBody,
            side: ZAP_SIDE.vendor,
            key,
          }),
        ).pipe(
          Effect.catch(refusedByZap("message", enquiry.id)),
          Effect.tapErrorTag("ConversationEnded", () => takeBack),
        );

        if (input.coupleEmail && input.vendorName) {
          const data: Types.Mutable<EmailTemplateData<"enquiry-quote">> = {
            vendorName: input.vendorName,
            amountFormatted,
            threadUrl: linkFor("couple", enquiry.weddingId),
          };
          if (input.note) data.note = input.note;
          yield* sendEmail({ template: "enquiry-quote", to: input.coupleEmail, data });
        }

        const updated: EnquiryRow = {
          ...enquiry,
          quotedMinor: input.amountMinor,
          status: "quoted",
          lastMessageAt: now,
          updatedAt: now,
        };
        return { enquiry: toVendorDto(updated), message: sentMessage(sent, "vendor", quoteBody) };
      }).pipe(Effect.withSpan("cire.enquiries.quote"));
    },

    addToBudget({
      enquiry,
    }: AddToBudgetInput): Effect.Effect<VendorLine, VendorNotInWedding, DbService> {
      return budgetService
        .addVendorLine({
          weddingId: enquiry.weddingId,
          vendorId: enquiry.vendorId,
          quotedMinor: enquiry.quotedMinor,
        })
        .pipe(Effect.withSpan("cire.enquiries.addToBudget"));
    },
  };
}
