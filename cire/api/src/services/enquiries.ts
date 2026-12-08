/**
 * Enquiry BFF service (Vendors S4) — the orchestration layer behind the couple's
 * vendor-enquiry threads. It ties three subsystems together per enquiry:
 *   - the wedding-scoped `vendors` CRM row (create-if-missing on open),
 *   - the Zap c2b chat (provisioned eagerly for a CLAIMED listing, deferred to
 *     claim time for an UNCLAIMED one — the first message buffers in
 *     `pendingBody` until then),
 *   - transactional email to the vendor / couple.
 *
 * INJECTED DEPS, NOT SINGLETONS. `createEnquiryService(deps)` takes its
 * `ZapChatClient | null`, an already-wrapped `sendEmail` (error channel `never`
 * — the route swallows `EmailError` so a broken transport never fails an
 * enquiry; it answers whether the transport accepted the email), and
 * `threadBaseUrl`. Tests stub all three. The service NEVER imports a
 * module-level zap/email singleton.
 *
 * TWO LOCKED DECISIONS this file implements:
 *   1. Claimed → provision + send now; unclaimed → buffer `pendingBody`, null
 *      `zapChatId`.
 *   2. An operator-confirmed claim → each buffered enquiry is handed into Zap
 *      (`flushBufferedEnquiry`, run by the daily cron).
 *
 * THE VENDOR GATE (`VENDOR_BILLING_ENFORCED`). While it is enforced, a new
 * enquiry to a listing an organisation owns asks the billing Worker whether
 * that organisation holds `vendor_pro` (asked once more when billing cannot
 * answer). One that does not gets the enquiry as an email (`routing` =
 * `email`): the whole message, with Reply going to the couple's address, and
 * no thread in Cire; the message stays in `pending_body`. Until the transport
 * accepts that email the row holds `email_due_at`, and the daily sweep tries
 * it again (`claim-review.ts`), a few times at most. `routesByEmail` is the one
 * test of whether an answer routes by email. Every other answer
 * routes as before, a thread with a claimant and a buffer without; when
 * billing cannot answer, that is one error line, so a paying vendor is never
 * sent to email by an outage. Not enforced, or a listing with no owner
 * organisation, never asks billing. The composer reads the same answer
 * (`gateFor`) to tell the couple the vendor gets their address, and a new
 * enquiry routed by email is refused, before any write, unless the composer
 * says it did (`repliesByEmailShown`).
 *
 * open() is idempotent on `(weddingId, directoryVendorId)` via the
 * `vendor_enquiries_wedding_directory_uniq` index: a repeat returns the existing
 * enquiry with no re-provision and no second email. The one exception is an
 * open email enquiry whose organisation now subscribes (or the gate is no
 * longer enforced): it becomes a thread, and with a claimant its stored
 * message is posted into a new chat, once.
 */

import { directoryVendors, vendorEnquiries, vendors, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import type { EmailTemplateData, SendEmailInput } from "@shared/email";
import type { EnquiryNewThreadData } from "@shared/email/templates";
import { and, desc, eq, inArray, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";
import { Data, Effect, type Types } from "effect";

import { commitBatch, type Db, DbService, dbQuery } from "../db";
import { epochSeconds, weddingIsLive } from "../db/live-wedding";
import {
  encodeEnquiryCursor,
  type EnquiryCursor,
  type EnquiryPageRequest,
} from "../lib/enquiry-page";
import { formatMinor } from "../lib/money";
import type { ServiceCategory } from "../lib/service-categories";
import { metricEnquiryDisclosureRefused, metricEnquiryRouting } from "../metrics";
import { askVendorPro, type BillingClient } from "./billing";
import { budgetService } from "./budget";
import type { DirectoryVendorRow } from "./directory";
import type { OsnOrganiserEmailLookup } from "./osn-bridge";
import { vendorsService } from "./vendors";
import { type ZapChatClient, ZapChatRejected } from "./zap-bridge";

// ---------------------------------------------------------------------------
// Tagged errors
// ---------------------------------------------------------------------------

/** No enquiry with this id (missing or another wedding's). 404-class. */
class EnquiryNotFound extends Data.TaggedError("EnquiryNotFound") {}
/** Reply/quote attempted before the vendor claimed + the chat was provisioned. 409 `awaiting_vendor`. */
export class EnquiryAwaitingVendor extends Data.TaggedError("EnquiryAwaitingVendor") {}
/** `deps.zap` is null — the vendor-chat feature is disabled (missing/corrupt config). 503-class. */
export class ZapUnavailable extends Data.TaggedError("ZapUnavailable") {}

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

/** Every way opening an enquiry is refused. */
type OpenError =
  | EnquiryError
  | EnquiryNoReplyAddress
  | CoupleEmailUnavailable
  | CoupleEmailMissing
  | EmailNotDisclosed;

// ---------------------------------------------------------------------------
// Row + DTO shapes
// ---------------------------------------------------------------------------

/** The `vendor_enquiries` row as Drizzle returns it (timestamps are `Date`). */
export interface EnquiryRow {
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
  emailDueAt: Date | null;
  /** Whether its email carries the couple's address and reply-to: only one routed to email as the couple sent it. */
  emailCarriesAddress: boolean;
  /** When the transport first accepted its email. Written once. */
  emailedAt: Date | null;
  /** Sends of its email tried. */
  emailAttempts: number;
  /** When the sweep stopped trying an email it could not send. */
  emailFailedAt: Date | null;
  /** A hand-off to Zap in flight until this time. */
  handoffUntil: Date | null;
  status: "open" | "quoted" | "closed";
  createdBy: string;
  quotedMinor: number | null;
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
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
}

export interface EnquiryListItem extends EnquiryDto {
  vendorName: string;
  category: string;
}

/** One row of a vendor's inbox: the couple's enquiry, plus the wedding's display name. */
export interface VendorInboxItem extends EnquiryListItem {
  weddingName: string;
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

/** The columns a DTO is built from — the row without its hand-off staging. */
type EnquiryDtoSource = Omit<
  EnquiryRow,
  "pendingBody" | "handoffChatId" | "emailDueAt" | "emailAttempts" | "handoffUntil"
>;

const toDto = (r: EnquiryDtoSource): EnquiryDto => ({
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
  lastMessageAt: r.lastMessageAt.getTime(),
  createdAt: r.createdAt.getTime(),
  updatedAt: r.updatedAt.getTime(),
});

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// The vendor gate
// ---------------------------------------------------------------------------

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

/** How long the couple's address lookup may take before it counts as unanswered. */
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
  readonly coupleEmail: string | null;
}

export const emailOnlyEnquiry = (enquiry: EmailOnlyEnquiry): SendEmailInput => {
  const data = {
    emailOnly: true,
    vendorName: enquiry.vendorName,
    weddingName: enquiry.weddingName,
    message: enquiry.message,
  } as const;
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

/** The end of a claim of `ms` taken at `now`, in whole seconds as the columns store it. */
const claimEnd = (now: Date, ms: number): Date =>
  new Date(Math.ceil((now.getTime() + ms) / 1000) * 1000);

/** The end of an email claim taken at `now`. */
export const emailClaimUntil = (now: Date): Date => claimEnd(now, EMAIL_CLAIM_MS);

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
export const handoffClaimUntil = (now: Date): Date => claimEnd(now, HANDOFF_CLAIM_MS);

interface OpenEnquiryInput {
  weddingId: string;
  weddingName: string;
  directoryVendorId: string;
  category: string;
  message: string;
  createdBy: string;
  listing: DirectoryVendorRow | null;
  claimUrl: string;
  /**
   * Whether the composer told the couple that this vendor replies by email
   * and gets their address. It guards the race between the composer's read
   * and the send for an honest client; it is not a record, and nothing
   * stores it.
   */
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
  vendorName: string;
  currency: string;
}

interface AddToBudgetInput {
  enquiry: EnquiryRow;
  vendorName: string;
  category: ServiceCategory;
}

// ---------------------------------------------------------------------------
// Inbox pages
// ---------------------------------------------------------------------------

/**
 * Both inboxes list newest first by `(last_message_at, id)`, the trailing
 * columns of `vendor_enquiries_wedding_last_msg_idx` and
 * `vendor_enquiries_directory_last_msg_idx`, so a page is read in index order
 * and the read stops at its LIMIT.
 */
const newestFirst = [desc(vendorEnquiries.lastMessageAt), desc(vendorEnquiries.id)] as const;

/**
 * Rows after the cursor in inbox order. Compared as a row value, which seeks
 * the index on both columns; `last_message_at` holds epoch seconds, the
 * cursor's own unit.
 */
const afterCursor = (after: EnquiryCursor | null): SQL | undefined =>
  after === null
    ? undefined
    : sql`(${vendorEnquiries.lastMessageAt}, ${vendorEnquiries.id}) < (${after.lastMessageAt}, ${after.id})`;

/** Inbox order over rows already read: the order of {@link newestFirst}. Ids are ASCII, so a code-unit compare matches SQLite's. */
const byNewestFirst = (
  a: { lastMessageAt: Date; id: string },
  b: { lastMessageAt: Date; id: string },
): number =>
  b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * Cut `limit + 1` rows read to a page, with the cursor after its last row when
 * the extra row came back. `keyOf` names the enquiry a row carries.
 */
function toPage<R, T>(
  rows: readonly R[],
  limit: number,
  keyOf: (row: R) => { lastMessageAt: Date; id: string },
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

/**
 * Listings per vendor-inbox statement. Each listing is one arm of a
 * `UNION ALL`, and D1 runs on workerd's SQLite, which caps a compound SELECT at
 * five terms (`SQLITE_LIMIT_COMPOUND_SELECT`; wiki/shared/d1-limits.md).
 */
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

/** The columns a vendor-inbox row needs, flat and uniquely named so an arm can be a subquery. */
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
  lastMessageAt: vendorEnquiries.lastMessageAt,
  createdAt: vendorEnquiries.createdAt,
  updatedAt: vendorEnquiries.updatedAt,
  vendorName: vendors.name,
  category: vendors.category,
  weddingName: weddings.displayName,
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
      // A soft-deleted wedding's enquiries, and its name, drop out.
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
 * record and the failure path release it.
 */
export function flushBufferedEnquiry(
  zap: ZapChatClient,
  enq: Pick<EnquiryRow, "id" | "createdBy" | "pendingBody" | "handoffChatId">,
  vendorProfileId: string,
): Effect.Effect<boolean, never, DbService> {
  return Effect.suspend(() => flushOnce(zap, enq, vendorProfileId));
}

function flushOnce(
  zap: ZapChatClient,
  enq: Pick<EnquiryRow, "id" | "createdBy" | "pendingBody" | "handoffChatId">,
  vendorProfileId: string,
): Effect.Effect<boolean, never, DbService> {
  // The chat this attempt holds, for the failure path to keep.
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
    const now = new Date();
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
        // Move the enquiry to the back of the sweep's queue (ordered by
        // `updated_at`) so one that keeps failing cannot hold every run's
        // slots, and keep the chat for the retry. Drop it only when zap
        // refused that chat for good, which no retry on it could get past.
        const db = yield* DbService;
        const kept = cause instanceof ZapChatRejected ? null : chatId;
        yield* dbQuery(() =>
          db
            .update(vendorEnquiries)
            .set({
              updatedAt: new Date(),
              handoffChatId: sql`CASE WHEN ${vendorEnquiries.zapChatId} IS NULL THEN ${kept} ELSE NULL END`,
              handoffUntil: null,
            })
            .where(eq(vendorEnquiries.id, enq.id))
            .run(),
        ).pipe(Effect.catchDefect(() => Effect.void));
        return false;
      }),
    ),
    Effect.withSpan("cire.enquiries.flushBuffered"),
  );
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createEnquiryService(deps: EnquiryServiceDeps) {
  /** The gate's answer for a listing, asked as `open` asks it: once more when billing cannot answer. */
  const gateFor = (listing: {
    readonly ownerOrgId: string | null;
  }): Effect.Effect<VendorGateAnswer> => vendorGate(deps.gate, listing.ownerOrgId, true);

  /**
   * Create-if-missing the wedding-scoped `vendors` CRM row for a listing.
   * `vendorsService.create` INSERTs unconditionally; the
   * `vendors_wedding_directory_uniq` partial index makes a repeat throw — caught
   * as a defect, we SELECT the existing row instead. So a listing already in the
   * S1 Vendors module (with no enquiry yet) is reused rather than duplicated.
   */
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
              // The insert failed for a reason other than the dedup index —
              // re-raise as a defect so it surfaces rather than silently vanishing.
              return yield* Effect.die(
                new Error("vendors.create failed and no existing row to fall back to"),
              );
            }
            return (existing as { id: string }).id;
          }),
        ),
      );

  /** The enquiry stored for a (wedding, listing) pair, if any. */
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

  /**
   * An existing enquiry opened again. An open email enquiry with no chat whose
   * organisation now holds `vendor_pro`, or whose gate is no longer enforced,
   * becomes a thread: with a claimant and Zap its stored message is posted
   * into a new chat; without a claimant it waits as a buffered thread for the
   * hand-off. The flip matches only an email row with no chat and no claim
   * on its email still holding, so of two racing re-opens one wins, and a
   * send in flight is not doubled by a thread. Anything else is returned as
   * it is, unwritten; so is an email enquiry with a claimant and no Zap,
   * which nothing could deliver. The flip clears an owed email: the thread
   * delivers the message instead. With a claimant it also takes the hand-off
   * claim, so the daily sweep does not hand the enquiry off at the same time.
   * It keeps `emailed_at`: an email that went out stays sent.
   */
  const reopen = (
    row: EnquiryRow,
    listing: DirectoryVendorRow,
  ): Effect.Effect<EnquiryDto, never, DbService> =>
    Effect.gen(function* () {
      const now = new Date();
      const claimHolds = row.emailDueAt !== null && row.emailDueAt > now;
      if (
        row.routing !== "email" ||
        row.status !== "open" ||
        row.zapChatId !== null ||
        claimHolds
      ) {
        return toDto(row);
      }
      const claimant = listing.claimedByProfileId;
      const zap = deps.zap;
      if (claimant && !zap) return toDto(row);
      const gate = yield* vendorGate(deps.gate, listing.ownerOrgId, true);
      if (routesByEmail(gate) || gate === "unavailable") return toDto(row);

      const db = yield* DbService;
      const flipped = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({
            routing: "thread",
            emailDueAt: null,
            handoffUntil: claimant && zap ? handoffClaimUntil(now) : null,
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
        if (claimant && zap) yield* flushBufferedEnquiry(zap, row, claimant);
      }
      const [current] = yield* dbQuery(() =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, row.id)).all(),
      );
      return toDto(current ?? row);
    }).pipe(Effect.withSpan("cire.enquiries.reopen"));

  /**
   * Writes `row`, unless another open of the same (wedding, listing) stored its
   * enquiry first, as `vendor_enquiries_wedding_directory_uniq` decides on
   * both drivers. Answers null when `row` was written; otherwise the stored
   * enquiry, opened again, and the caller sends nothing.
   */
  const insertUnlessStored = (
    row: EnquiryRow,
    listing: DirectoryVendorRow,
  ): Effect.Effect<EnquiryDto | null, never, DbService> =>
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
      const stored = yield* storedEnquiry(row.weddingId, row.directoryVendorId);
      if (!stored) {
        return yield* Effect.die(
          new Error("vendor_enquiries: the row that won the insert is gone"),
        );
      }
      return yield* reopen(stored, listing);
    });

  /**
   * A new enquiry to an organisation without `vendor_pro`: the whole message
   * sent to the listing's address, with Reply going to the couple, and kept
   * in `pending_body` with no chat. Refused before any write when the
   * listing has no address, when the composer did not tell the couple their
   * address goes with it, or when the couple's address cannot be had. The row is
   * written owing its email, claimed by this request; the claim is cleared
   * once the transport accepts the email, and a refused send leaves it owed
   * for the daily sweep. Another open that stored the enquiry first wins: this
   * one answers that enquiry and sends nothing.
   */
  const openByEmail = (
    input: OpenEnquiryInput,
    listing: DirectoryVendorRow,
  ): Effect.Effect<EnquiryDto, OpenError, DbService> =>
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
      const now = new Date();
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
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const stored = yield* insertUnlessStored(row, listing);
      if (stored) return stored;
      yield* Effect.sync(() => metricEnquiryRouting("email", "open"));
      const sent = yield* deps.sendEmail(
        emailOnlyEnquiry({
          to,
          vendorName: listing.name,
          weddingName: input.weddingName,
          message: input.message,
          coupleEmail,
        }),
      );
      if (!sent) return toDto(row);
      const [cleared] = yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({
            emailDueAt: null,
            emailedAt: sql`COALESCE(${vendorEnquiries.emailedAt}, ${epochSeconds(now)})`,
          })
          .where(and(eq(vendorEnquiries.id, row.id), eq(vendorEnquiries.emailDueAt, claimUntil)))
          .returning({ emailedAt: vendorEnquiries.emailedAt })
          .all(),
      );
      // The transport took it and this request's claim still held, so the
      // couple is told it went.
      if (cleared) return toDto({ ...row, emailedAt: cleared.emailedAt });
      // Another writer moved the row while the email was in flight — a
      // re-open or the sweep once the claim ran out, or an account erasure —
      // so the answer is what the row holds now.
      const [current] = yield* dbQuery(() =>
        db.select().from(vendorEnquiries).where(eq(vendorEnquiries.id, row.id)).all(),
      );
      if (!current) return yield* Effect.fail(new EnquiryNotFound());
      return toDto(current);
    });

  return {
    /**
     * The gate's answer for a listing, as `open` would get it for a new
     * enquiry. The composer's read routes by it, so the notice that a vendor
     * replies by email shows exactly when `open` would send one.
     */
    gateFor,

    /**
     * Open (or reuse) the enquiry for a (wedding, listing) pair — spec §5. The
     * vendor gate decides, before any write, whether it is a thread or an
     * email (see the file header).
     */
    open(input: OpenEnquiryInput): Effect.Effect<EnquiryDto, OpenError, DbService> {
      return Effect.gen(function* () {
        // Listing (name/email/phone for the CRM row + its claim state) is
        // resolved once by the caller and passed down.
        const listing = input.listing;
        if (!listing) return yield* Effect.fail(new EnquiryNotFound());

        // (2) Idempotency: an existing enquiry for (wedding, listing) is
        // returned as-is — no re-provision, no second email — unless it is an
        // email enquiry the gate would now route to a thread.
        const existing = yield* storedEnquiry(input.weddingId, input.directoryVendorId);
        if (existing) return yield* reopen(existing, listing);

        // A new enquiry goes to a live listing only, as browse and add-to-wedding
        // see it: anything else is not found, before billing is asked, so the
        // answer says nothing of whether a hidden listing's organisation pays.
        // An enquiry stored while it was live still opens again above.
        if (listing.listed !== "live") return yield* Effect.fail(new EnquiryNotFound());

        const claimedBy = listing.claimedByProfileId;
        // A confirm writes the owner organisation and the claimant together,
        // so a claimant with no owner is a fault: it is routed ungated.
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

        // A CLAIMED listing has no future buffered-enquiry flush (the claim already
        // happened), so if zap is disabled we must NOT buffer — that message would
        // strand forever. Fail ZapUnavailable up front, BEFORE any write (no CRM
        // vendors row, no enquiry INSERT), so nothing is orphaned; the route
        // surfaces it as 503 and the couple retries. Only genuinely UNCLAIMED
        // listings buffer.
        if (claimedBy && !deps.zap) return yield* Effect.fail(new ZapUnavailable());

        // (1) Create-if-missing the CRM vendor row.
        const vendorId = yield* ensureVendorRow(
          input.weddingId,
          input.directoryVendorId,
          listing,
          input.category,
        );

        // (3) Claimed → provision + send now; unclaimed → buffer pendingBody.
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

        // (4) INSERT the enquiry.
        const now = new Date();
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
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        };
        // A claimed listing's loser has already posted into a chat of its own
        // above; the stored enquiry keeps the winner's.
        const stored = yield* insertUnlessStored(row, listing);
        if (stored) return stored;
        yield* Effect.sync(() =>
          metricEnquiryRouting(
            gate === "unavailable" ? "fallback" : claimedBy ? "thread" : "buffered",
            "open",
          ),
        );

        // (5) Email the vendor (enquiry-new). Unclaimed → claim CTA + a separate
        // copy to the lead-forward address if set.
        const unclaimed = !claimedBy;
        const url = threadUrl(deps.threadBaseUrl, row.id);
        if (listing.email) {
          const data: Types.Mutable<EnquiryNewThreadData> = {
            vendorName: listing.name,
            weddingName: input.weddingName,
            message: input.message,
            threadUrl: url,
            unclaimed,
          };
          if (unclaimed) data.claimUrl = input.claimUrl;
          yield* deps.sendEmail({ template: "enquiry-new", to: listing.email, data });
        }
        if (unclaimed && listing.leadForwardEmail) {
          yield* deps.sendEmail({
            template: "enquiry-new",
            to: listing.leadForwardEmail,
            data: {
              vendorName: listing.name,
              weddingName: input.weddingName,
              message: input.message,
              threadUrl: url,
              unclaimed: true,
              claimUrl: input.claimUrl,
            },
          });
        }

        return toDto(row);
      }).pipe(Effect.withSpan("cire.enquiries.open"));
    },

    /** Couple inbox: one page of a wedding's enquiries, newest first, with vendor name + category. */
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

    /**
     * Vendor inbox: one page of the enquiries on every listing the caller's
     * organisations own, newest first. An organisation owns at most one listing.
     *
     * Up to {@link MAX_LISTING_ARMS_PER_QUERY} organisations — nearly every
     * caller — is one statement, an arm per organisation that finds its listing
     * itself. More is two steps: the listings (one bound parameter for the whole
     * org list, at most {@link MAX_INBOX_LISTINGS}), then a statement per five
     * listings, merged here. Each listing contributes at most a page and one
     * row, so a page reads that many rows per listing however long the inbox.
     */
    vendorInbox(
      orgIds: readonly string[],
      page: EnquiryPageRequest,
    ): Effect.Effect<EnquiryPage<VendorInboxItem>, never, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        // Sorted, so the same caller makes the same statements on every page.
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
          // At most one row per organisation (`directory_vendors_owner_uniq`).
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
            }),
        );
      }).pipe(Effect.withSpan("cire.enquiries.vendor_inbox"));
    },

    /** Thread messages: real Zap history, or the single synthesized pending DTO. */
    getMessages(enquiry: EnquiryRow): Effect.Effect<MessageDto[], EnquiryError, DbService> {
      return Effect.gen(function* () {
        if (enquiry.zapChatId) {
          if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
          const zap = deps.zap;
          const chatId = enquiry.zapChatId;
          // Cap the fetch: an unbounded thread could blow the Workers 6MB
          // response wall. v1 has no cursor UI — just the ceiling.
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
        // Unprovisioned: surface the couple's buffered first message so they see
        // what's waiting to reach the vendor.
        if (enquiry.pendingBody !== null) {
          return [
            {
              id: "pending",
              senderProfileId: enquiry.createdBy,
              body: enquiry.pendingBody,
              createdAt: enquiry.createdAt.getTime(),
            },
          ];
        }
        return [];
      }).pipe(Effect.withSpan("cire.enquiries.getMessages"));
    },

    /** Post a reply into a provisioned thread + email the other party. */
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

        const now = new Date();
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

    /** Attach a quote: mirror it into both tables, message Zap, email the couple. */
    quote(input: QuoteEnquiryInput): Effect.Effect<EnquiryDto, EnquiryError, DbService> {
      return Effect.gen(function* () {
        const db = yield* DbService;
        const { enquiry } = input;
        // A quote presupposes a claimed vendor (chat provisioned) — guard anyway.
        if (!enquiry.zapChatId) return yield* Effect.fail(new EnquiryAwaitingVendor());
        if (!deps.zap) return yield* Effect.fail(new ZapUnavailable());
        const zap = deps.zap;
        const chatId = enquiry.zapChatId;

        const now = new Date();
        // Mirror the quote into vendor_enquiries (+ status) AND the linked
        // vendors row — one atomic batch, since the two quoted_minor columns
        // must agree (a failure between two separate updates silently diverged
        // them).
        yield* dbQuery(() =>
          commitBatch(db, [
            db
              .update(vendorEnquiries)
              .set({
                quotedMinor: input.amountMinor,
                status: "quoted",
                lastMessageAt: now,
                updatedAt: now,
              })
              .where(eq(vendorEnquiries.id, enquiry.id)),
            db
              .update(vendors)
              .set({ quotedMinor: input.amountMinor, updatedAt: now })
              .where(eq(vendors.id, enquiry.vendorId)),
          ]),
        );

        const amountFormatted = formatMinor(input.amountMinor, input.currency);
        const quoteBody = input.note
          ? `Quote: ${amountFormatted}\n${input.note}`
          : `Quote: ${amountFormatted}`;
        yield* Effect.promise(() =>
          zap.sendC2bMessage(chatId, { senderProfileId: input.senderProfileId, body: quoteBody }),
        );

        if (input.coupleEmail) {
          const data: Types.Mutable<EmailTemplateData<"enquiry-quote">> = {
            vendorName: input.vendorName,
            amountFormatted,
            threadUrl: threadUrl(deps.threadBaseUrl, enquiry.id),
          };
          if (input.note) data.note = input.note;
          yield* deps.sendEmail({ template: "enquiry-quote", to: input.coupleEmail, data });
        }

        // Build the DTO from known values rather than re-reading.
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

    /** Push the enquiry's quote into the budget as a new item. */
    addToBudget(
      input: AddToBudgetInput,
    ): Effect.Effect<{ budgetItemId: string }, EnquiryError, DbService> {
      return Effect.gen(function* () {
        const { enquiry } = input;
        const item = yield* budgetService
          .createItem({
            weddingId: enquiry.weddingId,
            category: input.category,
            name: input.vendorName,
            estimateMinor: null,
            quotedMinor: enquiry.quotedMinor,
            actualMinor: null,
            notes: null,
          })
          .pipe(
            // Unreachable: a fixed line names no events, so there is nothing to
            // check against the wedding. A defect rather than an EnquiryError, so
            // it surfaces instead of being mapped to a reason shown to the couple.
            Effect.catchTag("EventNotInWedding", (error) => Effect.die(error)),
          );
        return { budgetItemId: item.id };
      }).pipe(Effect.withSpan("cire.enquiries.addToBudget"));
    },
  };
}
