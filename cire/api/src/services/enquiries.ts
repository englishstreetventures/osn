import { directoryVendors, vendorEnquiries, vendors, weddings } from "@cire/db";
import { epochSecondsToInstant, toEpochSeconds } from "@cire/db/instant";
import { detailRows, type EnquiryDetails } from "@cire/dietary/enquiry-details";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { EmailTemplateData, SendEmailInput } from "@shared/email";
import type { EnquiryNewEmailOnlyData, EnquiryNewThreadData } from "@shared/email/templates";
import { Temporal } from "@shared/temporal";
import { and, desc, eq, exists, inArray, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect, type Types } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import {
  encodeEnquiryCursor,
  type EnquiryCursor,
  type EnquiryPageRequest,
} from "../lib/enquiry-page";
import { formatMinor } from "../lib/money";
import { metricEnquiryDisclosureRefused, metricEnquiryRouting } from "../metrics";
import type { EnquiryDetailsBody } from "../schemas/enquiry-details";
import { askVendorPro, type BillingClient } from "./billing";
import { budgetService, type VendorLine } from "./budget";
import type { DirectoryVendorRow, ListingReach } from "./directory";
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
import type { OsnOrganiserEmailLookup } from "./osn-bridge";
import { type VendorNotInWedding, vendorsService } from "./vendors";
import { type ZapChatClient, ZapChatRejected } from "./zap-bridge";

class EnquiryNotFound extends Data.TaggedError("EnquiryNotFound") {}
/** Reply/quote attempted before the vendor claimed + the chat was provisioned. 409 `awaiting_vendor`. */
export class EnquiryAwaitingVendor extends Data.TaggedError("EnquiryAwaitingVendor") {}
/** `deps.zap` is null — the vendor-chat feature is disabled (missing/corrupt config). 503-class. */
export class ZapUnavailable extends Data.TaggedError("ZapUnavailable") {}
/** The quote's amount is in a currency the wedding no longer uses; `currency` is the one it does. 409 `quote_currency_changed`. */
export class QuoteCurrencyChanged extends Data.TaggedError("QuoteCurrencyChanged")<{
  readonly currency: string;
}> {}

type EnquiryError = EnquiryNotFound | EnquiryAwaitingVendor | ZapUnavailable;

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
  | EnquiryError
  | AlreadyEnquired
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
  /** An email enquiry whose email is still owed: when it may next be tried. Null once sent, and on a thread. */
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
  status: "open" | "quoted" | "closed";
  createdBy: string;
  quotedMinor: number | null;
  lastMessageAt: Temporal.Instant;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
}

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

/** The enquiry a send wrote, or the one the wedding had already sent this vendor. */
export interface OpenedEnquiry extends EnquiryDto {
  /** False when the enquiry was already there, so this send's message went nowhere. */
  readonly created: boolean;
}

export interface EnquiryListItem extends EnquiryDto {
  vendorName: string;
  category: string;
}

/** One row of a vendor's inbox: the couple's enquiry, plus the wedding's display name and currency. */
export interface VendorInboxItem extends EnquiryListItem {
  weddingName: string;
  /** What `quotedMinor` is in, and what a new quote must be. */
  currency: string;
  /** Who claimed the listing. For the route to tell the caller whether they may reply; never sent. */
  claimedByProfileId: string | null;
}

/** One page of an inbox. `nextCursor` continues after its last row; `null` on the last page. */
export interface EnquiryPage<T> {
  enquiries: T[];
  nextCursor: string | null;
}

export interface MessageDto {
  id: string;
  senderProfileId: string;
  body: string;
  createdAt: number;
}

type EnquiryDtoSource = Omit<
  EnquiryRow,
  | "pendingBody"
  | "handoffChatId"
  | "emailDueAt"
  | "emailAttempts"
  | "handoffUntil"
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

const newEnquiry = (row: EnquiryRow): OpenedEnquiry => Object.assign(toDto(row), { created: true });
const foundEnquiry = (enquiry: EnquiryDto): OpenedEnquiry =>
  Object.assign(enquiry, { created: false });

interface EnquiryServiceDeps {
  /** Zap c2b chat client, or null when the feature is disabled (missing config). */
  readonly zap: ZapChatClient | null;
  /**
   * Pre-wrapped email sender — error channel is `never` so a broken transport
   * cannot fail an enquiry. The route builds this from `EmailService` and
   * swallows `EmailError` (logging a warning). Answers `true` only when the
   * transport accepted the email.
   */
  readonly sendEmail: (msg: SendEmailInput) => Effect.Effect<boolean, never, never>;
  /** Base URL for thread deep-links in emails (host-agnostic; supplied by env). */
  readonly threadBaseUrl: string;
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

const COUPLE_EMAIL_TIMEOUT = "3 seconds";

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
          duration: COUPLE_EMAIL_TIMEOUT,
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

/** What the daily hand-off needs to send a non-subscriber's buffered enquiry as an email. */
export interface EmailOnlyDelivery {
  readonly lookup: OsnOrganiserEmailLookup;
  /** A real transport; it never fails, and answers `true` only when the transport accepted the email. */
  readonly sendEmail: (msg: SendEmailInput) => Effect.Effect<boolean, never, never>;
}

/**
 * How long a writer's claim on an owed email holds: a send in flight is not
 * tried again before it runs out, and a failed one is tried by the first
 * sweep after it.
 */
export const EMAIL_CLAIM_MS = 15 * 60 * 1000;

const claimEnd = (now: Temporal.Instant, ms: number): Temporal.Instant =>
  epochSecondsToInstant(Math.ceil((now.epochMilliseconds + ms) / 1000));

/** The end of an email claim taken at `now`. */
export const emailClaimUntil = (now: Temporal.Instant): Temporal.Instant =>
  claimEnd(now, EMAIL_CLAIM_MS);

/**
 * Sends of one email tried before the sweep gives it up: the open's, and four
 * daily retries. An email still refused after them is not going to be
 * accepted; trying it every day would only take a slot from one that would.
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

type HandoffEnquiry = Pick<
  EnquiryRow,
  "id" | "createdBy" | "pendingBody" | "handoffChatId" | "handoffUntil"
>;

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
  claimUrl: string;
  repliesByEmailShown: boolean;
}

interface ReplyEnquiryInput {
  enquiry: EnquiryRow;
  senderProfileId: string;
  senderName: string;
  recipientEmail: string | null;
  recipientName: string;
  message: string;
}

export interface QuoteEnquiryInput {
  enquiry: EnquiryRow;
  senderProfileId: string;
  amountMinor: number;
  note?: string;
  coupleEmail: string | null;
  /** Names the vendor in the couple's email, so only an input with a `coupleEmail` needs it. */
  vendorName?: string;
  /** The currency `amountMinor` was read in. The quote is stored only while the wedding still uses it. */
  currency: string;
}

interface AddToBudgetInput {
  enquiry: EnquiryRow;
}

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
      vendorName: vendors.name,
      category: vendors.category,
    })
    .from(vendorEnquiries)
    .innerJoin(vendors, eq(vendorEnquiries.vendorId, vendors.id))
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
  claimedByProfileId: directoryVendors.claimedByProfileId,
};

/**
 * One vendor-inbox statement over up to {@link MAX_LISTING_ARMS_PER_QUERY}
 * arms: each arm one listing's enquiries after the cursor, a page and one more,
 * newest first, joined to the couple's CRM row and a live wedding.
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
      .innerJoin(vendors, eq(vendorEnquiries.vendorId, vendors.id))
      .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
      .innerJoin(directoryVendors, eq(vendorEnquiries.directoryVendorId, directoryVendors.id))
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

const threadUrl = (base: string, enquiryId: string): string =>
  `${base.replace(/\/+$/, "")}/${enquiryId}`;

/**
 * Hand one buffered enquiry (open, no chat, `pendingBody` set) to the vendor
 * who now owns its listing. Answers whether the enquiry was handed over; any
 * failure is logged and answers false, never fails, so one bad enquiry cannot
 * stop the others.
 *
 *  1. Chat. A chat an earlier attempt provisioned (`handoffChatId`) is reused;
 *     otherwise one is provisioned.
 *  2. Send the buffered body, unless the reused chat already holds a message.
 *     Nothing reaches that chat but this send (every reply path refuses while
 *     `zap_chat_id` is null), so a message there means an earlier attempt sent
 *     it and failed to record it.
 *  3. Record delivery: `zap_chat_id` set, `pending_body` and `handoff_chat_id`
 *     cleared, in one UPDATE that matches only while the enquiry is an open
 *     thread with `zap_chat_id IS NULL`, so a second runner cannot overwrite
 *     the first's chat, a thread the couple closed meanwhile is not marked
 *     delivered, and an email enquiry never gets a chat.
 *
 * A failure after provisioning writes the new chat to `handoff_chat_id` in the
 * same UPDATE that bumps `updated_at` (which moves the enquiry to the back of
 * the sweep's queue), so the retry reuses it rather than provisioning another.
 * Any other failure keeps it too, including a transient one on a reused chat
 * or a failed record after a delivered send, whose retry then skips the send.
 * Only `ZapChatRejected` (zap lost or refuses that chat) clears it, so such a
 * chat costs one more chat rather than blocking the enquiry for good.
 * The success path stays one D1 write. `zap_chat_id` alone tells readers a
 * thread exists, and it is set only once the body is delivered, so an open
 * enquiry never shows a chat while its first message waits.
 *
 * Only the writer that holds the enquiry's hand-off claim (`handoff_until`)
 * calls this, so no two writers provision a chat for one enquiry: the daily
 * sweep (`claimReviewService.sweep`) after its claim, for listings an operator
 * has confirmed, and a re-open whose flip to a thread took the claim. Both the
 * record and the failure path release it. The failure path writes only while
 * the claim is still the one the caller passes in `handoffUntil`: a slow
 * attempt can outlive its claim, and the row is then another writer's.
 */
export function flushBufferedEnquiry(
  zap: ZapChatClient,
  enq: HandoffEnquiry,
  vendorProfileId: string,
): Effect.Effect<boolean, never, DbService> {
  return Effect.suspend(() => flushOnce(zap, enq, vendorProfileId));
}

function flushOnce(
  zap: ZapChatClient,
  enq: HandoffEnquiry,
  vendorProfileId: string,
): Effect.Effect<boolean, never, DbService> {
  let chatId: string | null = enq.handoffChatId;
  return Effect.gen(function* () {
    if (enq.pendingBody === null) return false;
    const body = enq.pendingBody;
    const db = yield* DbService;

    let alreadySent = false;
    if (chatId === null) {
      const provisioned = yield* Effect.promise(() =>
        zap.provisionC2bChat({
          memberProfileIds: [enq.createdBy, vendorProfileId],
          createdByProfileId: enq.createdBy,
          title: undefined,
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
      yield* Effect.promise(() =>
        zap.sendC2bMessage(deliverTo, { senderProfileId: enq.createdBy, body }),
      );
    }
    const now = Temporal.Now.instant();
    const result = yield* dbQuery(() =>
      db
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
            eq(vendorEnquiries.status, "open"),
            eq(vendorEnquiries.routing, "thread"),
            isNull(vendorEnquiries.zapChatId),
          ),
        )
        .run(),
    );
    return rowsChanged(result) === 1;
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.gen(function* () {
        yield* Effect.logError("[enquiries] buffered enquiry hand-off failed").pipe(
          Effect.annotateLogs({ enquiryId: enq.id, reason: String(cause) }),
        );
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
        return false;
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

  const storedEnquiry = (
    weddingId: string,
    directoryVendorId: string,
  ): Effect.Effect<EnquiryRow | undefined, never, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const [row] = yield* dbQuery(() =>
        db
          .select()
          .from(vendorEnquiries)
          .where(
            and(
              eq(vendorEnquiries.weddingId, weddingId),
              eq(vendorEnquiries.directoryVendorId, directoryVendorId),
            ),
          )
          .all(),
      );
      return row as EnquiryRow | undefined;
    });

  const couldMove = (row: EnquiryRow, claimant: string | null, now: Temporal.Instant): boolean =>
    row.routing === "email" &&
    row.status === "open" &&
    row.zapChatId === null &&
    !(row.emailDueAt !== null && row.emailDueAt.epochMilliseconds > now.epochMilliseconds) &&
    !(claimant && !deps.zap);

  const takesThreads = (gate: VendorGateAnswer): boolean =>
    !routesByEmail(gate) && gate !== "unavailable";

  const reopen = (
    row: EnquiryRow,
    listing: DirectoryVendorRow,
  ): Effect.Effect<EnquiryDto, never, DbService> =>
    Effect.gen(function* () {
      const now = Temporal.Now.instant();
      const claimant = listing.claimedByProfileId;
      const zap = deps.zap;
      if (!couldMove(row, claimant, now)) return toDto(row);
      if (!takesThreads(yield* gateFor(listing))) return toDto(row);

      const db = yield* DbService;
      const handoffUntil = claimant && zap ? handoffClaimUntil(now) : null;
      const flipped = yield* dbQuery(() =>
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
              or(isNull(vendorEnquiries.emailDueAt), lte(vendorEnquiries.emailDueAt, now)),
            ),
          )
          .run(),
      );
      if (rowsChanged(flipped) === 1) {
        yield* Effect.sync(() => metricEnquiryRouting(claimant ? "thread" : "buffered", "reopen"));
        if (claimant && zap) yield* flushBufferedEnquiry(zap, { ...row, handoffUntil }, claimant);
      }
      const [current] = yield* dbQuery(() =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, row.id)).all(),
      );
      return toDto(current ?? row);
    }).pipe(Effect.withSpan("cire.enquiries.reopen"));

  const refuseAsEnquired = Effect.annotateCurrentSpan("refused", "already_enquired").pipe(
    Effect.andThen(Effect.fail(new AlreadyEnquired())),
  );

  const insertUnlessStored = (
    row: EnquiryRow,
    listing: DirectoryVendorRow,
  ): Effect.Effect<EnquiryDto | null, AlreadyEnquired, DbService> =>
    Effect.gen(function* () {
      const db = yield* DbService;
      const written = yield* dbQuery(() =>
        db
          .insert(vendorEnquiries)
          .values(row)
          .onConflictDoNothing({
            target: [vendorEnquiries.weddingId, vendorEnquiries.directoryVendorId],
          })
          .returning({ id: vendorEnquiries.id })
          .all(),
      );
      if (written.length > 0) return null;
      if (storedDetails(row)) return yield* refuseAsEnquired;
      const stored = yield* storedEnquiry(row.weddingId, row.directoryVendorId);
      if (!stored) {
        return yield* Effect.die(
          new Error("vendor_enquiries: the row that won the insert is gone"),
        );
      }
      return yield* reopen(stored, listing);
    });

  const openByEmail = (
    input: OpenEnquiryInput,
    listing: DirectoryVendorRow,
  ): Effect.Effect<OpenedEnquiry, OpenError, DbService> =>
    Effect.gen(function* () {
      const to = listing.email;
      if (!to) return yield* Effect.fail(new EnquiryNoReplyAddress());
      if (!input.repliesByEmailShown) {
        yield* Effect.sync(metricEnquiryDisclosureRefused);
        yield* Effect.annotateCurrentSpan("refused", "replies_by_email");
        return yield* Effect.fail(new EmailNotDisclosed());
      }
      const addresses = yield* coupleEmails(deps.organiserEmail, [input.createdBy]);
      if (addresses === null) return yield* Effect.fail(new CoupleEmailUnavailable());
      const coupleEmail = addresses.get(input.createdBy);
      if (!coupleEmail) return yield* Effect.fail(new CoupleEmailMissing());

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
        status: "open",
        createdBy: input.createdBy,
        quotedMinor: null,
        ...detailColumns(input.details, input.nameConsentVersion),
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const stored = yield* insertUnlessStored(row, listing);
      if (stored) return foundEnquiry(stored);
      yield* Effect.sync(() => metricEnquiryRouting("email", "open"));
      yield* countDetails(input.details);
      const sent = yield* deps.sendEmail(
        emailOnlyEnquiry({
          to,
          vendorName: listing.name,
          weddingName: input.weddingName,
          message: input.message,
          details: input.details,
          coupleEmail,
        }),
      );
      if (!sent) return newEnquiry(row);
      const [cleared] = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({
            emailDueAt: null,
            emailedAt: sql`COALESCE(${vendorEnquiries.emailedAt}, ${toEpochSeconds(now)})`,
          })
          .where(and(eq(vendorEnquiries.id, row.id), eq(vendorEnquiries.emailDueAt, claimUntil)))
          .returning({ emailedAt: vendorEnquiries.emailedAt })
          .all(),
      );
      if (cleared) return newEnquiry({ ...row, emailedAt: cleared.emailedAt });
      const [current] = yield* dbQuery(() =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, row.id)).all(),
      );
      if (!current) return yield* Effect.fail(new EnquiryNotFound());
      return newEnquiry(current);
    });

  return {
    gateFor,

    storedEnquiry,

    secondSend(
      row: EnquiryRow,
      listing: Pick<ListingReach, "claimedByProfileId">,
      gate: VendorGateAnswer,
    ): "stands" | "can_move" {
      return couldMove(row, listing.claimedByProfileId, Temporal.Now.instant()) &&
        takesThreads(gate)
        ? "can_move"
        : "stands";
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
          yield* Effect.logWarning("enquiry: event names consent version refused");
          return yield* Effect.fail(new NamesConsentOutdated());
        }
        return yield* resolveDetails(weddingId, chosen);
      }).pipe(Effect.withSpan("cire.enquiries.checkDetails"));
    },

    open(input: OpenEnquiryInput): Effect.Effect<OpenedEnquiry, OpenError, DbService> {
      return Effect.gen(function* () {
        const listing = input.listing;
        if (!listing) return yield* Effect.fail(new EnquiryNotFound());

        const existing = yield* storedEnquiry(input.weddingId, input.directoryVendorId);
        if (existing) {
          if (input.details) return yield* refuseAsEnquired;
          return foundEnquiry(yield* reopen(existing, listing));
        }

        if (listing.listed !== "live") return yield* Effect.fail(new EnquiryNotFound());

        const claimedBy = listing.claimedByProfileId;
        if (deps.gate?.enforced && claimedBy && listing.ownerOrgId === null) {
          yield* Effect.logError(
            "cire.enquiries: a claimed listing has no owner organisation; routing it ungated",
          );
        }
        const gate = yield* gateFor(listing);
        yield* Effect.annotateCurrentSpan("gate", gate);
        if (routesByEmail(gate)) return yield* openByEmail(input, listing);
        if (gate === "unavailable") {
          yield* Effect.logError(
            "cire.enquiries: billing could not answer; routed as for a subscriber",
          );
        }

        if (claimedBy && !deps.zap) return yield* Effect.fail(new ZapUnavailable());

        const vendorId = yield* ensureVendorRow(
          input.weddingId,
          input.directoryVendorId,
          listing,
          input.category,
        );

        let zapChatId: string | null = null;
        let pendingBody: string | null = null;
        if (claimedBy) {
          const zap = deps.zap!;
          const { chatId } = yield* Effect.promise(() =>
            zap.provisionC2bChat({
              memberProfileIds: [input.createdBy, claimedBy],
              createdByProfileId: input.createdBy,
              title: input.weddingName,
            }),
          );
          yield* Effect.promise(() =>
            zap.sendC2bMessage(chatId, {
              senderProfileId: input.createdBy,
              body: input.message,
            }),
          );
          zapChatId = chatId;
        } else {
          pendingBody = input.message;
        }

        const now = Temporal.Now.instant();
        const row: EnquiryRow = {
          id: `enq_${crypto.randomUUID()}`,
          weddingId: input.weddingId,
          directoryVendorId: input.directoryVendorId,
          vendorId,
          zapChatId,
          pendingBody,
          handoffChatId: null,
          routing: "thread",
          emailDueAt: null,
          emailCarriesAddress: false,
          emailedAt: null,
          emailAttempts: 0,
          emailFailedAt: null,
          handoffUntil: null,
          status: "open",
          createdBy: input.createdBy,
          quotedMinor: null,
          ...detailColumns(input.details, input.nameConsentVersion),
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        };
        const stored = yield* insertUnlessStored(row, listing);
        if (stored) return foundEnquiry(stored);
        yield* Effect.sync(() =>
          metricEnquiryRouting(
            gate === "unavailable" ? "fallback" : claimedBy ? "thread" : "buffered",
            "open",
          ),
        );

        yield* countDetails(input.details);

        const unclaimed = !claimedBy;
        const data: Types.Mutable<EnquiryNewThreadData> = {
          vendorName: listing.name,
          weddingName: input.weddingName,
          message: input.message,
          threadUrl: threadUrl(deps.threadBaseUrl, row.id),
          unclaimed,
        };
        if (unclaimed) data.claimUrl = input.claimUrl;
        if (input.details) data.details = detailRows(input.details);
        if (listing.email) {
          yield* deps.sendEmail({ template: "enquiry-new", to: listing.email, data });
        }
        if (unclaimed && listing.leadForwardEmail) {
          yield* deps.sendEmail({ template: "enquiry-new", to: listing.leadForwardEmail, data });
        }

        return newEnquiry(row);
      }).pipe(Effect.withSpan("cire.enquiries.open"));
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
            Object.assign(toDto(r.enquiry), { vendorName: r.vendorName, category: r.category }),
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
            yield* Effect.logWarning("vendor inbox read the first listings only", {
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
            Object.assign(toDto(r), {
              vendorName: r.vendorName,
              category: r.category,
              weddingName: r.weddingName,
              currency: r.currency,
              claimedByProfileId: r.claimedByProfileId,
            }),
        );
      }).pipe(Effect.withSpan("cire.enquiries.vendor_inbox"));
    },

    getMessages(enquiry: EnquiryRow): Effect.Effect<MessageDto[], EnquiryError, DbService> {
      return Effect.gen(function* () {
        if (enquiry.zapChatId) {
          if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
          const zap = deps.zap;
          const chatId = enquiry.zapChatId;
          const { messages } = yield* Effect.promise(() =>
            zap.listC2bMessages(chatId, { limit: 50 }),
          );
          return messages.map((m) => ({
            id: m.id,
            senderProfileId: m.senderProfileId,
            body: m.body,
            createdAt: m.createdAt,
          }));
        }
        if (enquiry.pendingBody !== null) {
          return [
            {
              id: "pending",
              senderProfileId: enquiry.createdBy,
              body: enquiry.pendingBody,
              createdAt: enquiry.createdAt.epochMilliseconds,
            },
          ];
        }
        return [];
      }).pipe(Effect.withSpan("cire.enquiries.getMessages"));
    },

    reply(input: ReplyEnquiryInput): Effect.Effect<MessageDto, EnquiryError, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const { enquiry } = input;
        if (!enquiry.zapChatId) return yield* Effect.fail(new EnquiryAwaitingVendor());
        if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
        const zap = deps.zap;
        const chatId = enquiry.zapChatId;

        const sent = yield* Effect.promise(() =>
          zap.sendC2bMessage(chatId, {
            senderProfileId: input.senderProfileId,
            body: input.message,
          }),
        );

        const now = Temporal.Now.instant();
        yield* dbQuery(() =>
          db
            .update(vendorEnquiries)
            .set({ lastMessageAt: now, updatedAt: now })
            .where(eq(vendorEnquiries.id, enquiry.id))
            .run(),
        );

        if (input.recipientEmail) {
          yield* deps.sendEmail({
            template: "enquiry-reply",
            to: input.recipientEmail,
            data: {
              recipientName: input.recipientName,
              senderName: input.senderName,
              message: input.message,
              threadUrl: threadUrl(deps.threadBaseUrl, enquiry.id),
            },
          });
        }

        return {
          id: sent.messageId,
          senderProfileId: input.senderProfileId,
          body: input.message,
          createdAt: sent.createdAt,
        };
      }).pipe(Effect.withSpan("cire.enquiries.reply"));
    },

    quote(
      input: QuoteEnquiryInput,
    ): Effect.Effect<EnquiryDto, EnquiryError | QuoteCurrencyChanged, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const { enquiry } = input;
        if (!enquiry.zapChatId) return yield* Effect.fail(new EnquiryAwaitingVendor());
        if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
        const zap = deps.zap;
        const chatId = enquiry.zapChatId;

        const now = Temporal.Now.instant();
        const canBeQuoted = and(
          eq(vendorEnquiries.id, enquiry.id),
          ne(vendorEnquiries.status, "closed"),
          weddingIsLive,
        );
        const inItsCurrency = exists(
          db
            .select({ id: vendorEnquiries.id })
            .from(vendorEnquiries)
            .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
            .where(and(canBeQuoted, eq(weddings.currency, input.currency))),
        );
        const [quoted] = yield* dbQuery(() =>
          commitBatchResults(db, [
            db
              .update(vendorEnquiries)
              .set({
                quotedMinor: input.amountMinor,
                status: "quoted",
                lastMessageAt: now,
                updatedAt: now,
              })
              .where(and(eq(vendorEnquiries.id, enquiry.id), inItsCurrency)),
            db
              .update(vendors)
              .set({ quotedMinor: input.amountMinor, updatedAt: now })
              .where(and(eq(vendors.id, enquiry.vendorId), inItsCurrency)),
          ]),
        );
        if (rowsChanged(quoted) !== 1) {
          const [wedding] = yield* dbQuery(() =>
            db
              .select({ currency: weddings.currency })
              .from(vendorEnquiries)
              .innerJoin(weddings, eq(vendorEnquiries.weddingId, weddings.id))
              .where(canBeQuoted)
              .all(),
          );
          if (!wedding) return yield* Effect.fail(new EnquiryNotFound());
          return yield* Effect.fail(new QuoteCurrencyChanged({ currency: wedding.currency }));
        }

        const amountFormatted = formatMinor(input.amountMinor, input.currency);
        const quoteBody = input.note
          ? `Quote: ${amountFormatted}\n${input.note}`
          : `Quote: ${amountFormatted}`;
        yield* Effect.promise(() =>
          zap.sendC2bMessage(chatId, { senderProfileId: input.senderProfileId, body: quoteBody }),
        );

        if (input.coupleEmail && input.vendorName) {
          const data: Types.Mutable<EmailTemplateData<"enquiry-quote">> = {
            vendorName: input.vendorName,
            amountFormatted,
            threadUrl: threadUrl(deps.threadBaseUrl, enquiry.id),
          };
          if (input.note) data.note = input.note;
          yield* deps.sendEmail({ template: "enquiry-quote", to: input.coupleEmail, data });
        }

        const updated: EnquiryRow = {
          ...enquiry,
          quotedMinor: input.amountMinor,
          status: "quoted",
          lastMessageAt: now,
          updatedAt: now,
        };
        return toDto(updated);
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
