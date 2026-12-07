/**
 * The app-side half of vendor claim review. A redeemed claim waits on the
 * listing (`directory_vendors.review_*`) until an operator confirms or rejects
 * it with `scripts/cire-vendor-claim-review.ts`, which runs SQL against D1 and
 * so cannot run app code. Two things therefore happen here, on the daily cron:
 *
 *  - Hand-off. Couples' enquiries to an unclaimed listing wait as
 *    `pending_body` with no chat. Once a listing has a claimant
 *    (`claimed_by_profile_id`, written only by the operator's confirm), the
 *    sweep hands each such enquiry to the vendor (`flushBufferedEnquiry`). The
 *    work is read from that state, not from a flag, so an enquiry whose
 *    hand-off failed stays buffered and is retried the next day. Enquiries
 *    sent after the confirm go straight to the vendor. A failed hand-off
 *    moves its enquiry to the back of the queue.
 *  - Reminder. It counts the claims still waiting and logs a warning when any
 *    are. When the deployment configures an operator address, it also hands
 *    the count and the oldest claim's age to `alertOperator`, which the cron
 *    turns into one email: at most one a day, however many claims wait.
 *
 *  - The vendor gate. While `VENDOR_BILLING_ENFORCED` is on, each listing's
 *    organisation is asked once a run whether it holds `vendor_pro` (one
 *    call, no second try: an unanswered call hands the enquiry to its thread
 *    as for a subscriber, with one error line a run). An enquiry to one that
 *    does not is sent as an email instead (`routing` = `email`): the whole
 *    message, with Reply going to the couple. That needs the listing's
 *    address, the couple's address (one osn-api lookup a run for every such
 *    couple) and a real transport; without any of them the enquiry stays
 *    buffered, moved to the back of the queue, with one warning a run.
 *  - Owed emails. An email enquiry whose email the transport did not accept
 *    keeps `email_due_at`; once that time has passed the sweep sends it
 *    again, up to `OWED_EMAILS_PER_RUN` a run, so a failed send is retried,
 *    never lost. Every send first claims its row with an UPDATE that matches
 *    only the state the sweep read, then clears the claim once the transport
 *    accepts the email, so two runs never send one enquiry twice.
 *
 * Each hand-off costs two zap-api calls (provision and send, or on a retry
 * that reuses its chat, list and send) and one D1 write; an email instead
 * costs two D1 writes (the claim and its clear) and one Resend call. The
 * owed-email read adds one D1 query. The gate adds at most one billing
 * call per organisation and the address lookup one osn-api call. The
 * reminder adds one Resend call. The cron's one
 * invocation shares the Free plan's per-invocation ceilings (50 external
 * subrequests, 50 D1 queries) with the other jobs
 * (`wiki/shared/free-tier-limits.md`). `HANDOFFS_PER_RUN` bounds the enquiries
 * taken per run; the rest wait for the next day.
 */
import { directoryVendors, vendorEnquiries, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { type Db, DbService, dbQuery } from "../db";
import { weddingIdIsLive } from "../db/live-wedding";
import { metricEnquiryRouting, metricVendorClaimReview } from "../metrics";
import {
  coupleEmails,
  emailClaimUntil,
  type EmailOnlyDelivery,
  emailOnlyEnquiry,
  type EnquiryGate,
  flushBufferedEnquiry,
  vendorGate,
  type VendorGateAnswer,
} from "./enquiries";
import type { ZapChatClient } from "./zap-bridge";

class ClaimReviewSweepError extends Data.TaggedError("ClaimReviewSweepError")<{
  reason: string;
}> {}

/** Buffered enquiries handed off per cron run: 20 zap calls, 10 D1 writes. */
const HANDOFFS_PER_RUN = 10;

/** Owed emails tried again per cron run: 10 D1 writes and 5 Resend calls. */
const OWED_EMAILS_PER_RUN = 5;

interface ClaimReviewSweepResult {
  handedOff: number;
  pending: number;
}

/** What the operator reminder is told: counts only, never a listing or claimant. */
export interface PendingClaimsSummary {
  pending: number;
  oldestWaitingDays: number;
}

export interface ClaimReviewSweepOptions {
  /** Buffered enquiries handed off this run. */
  limit?: number;
  /**
   * Called once when at least one claim waits. It must not fail: the caller
   * absorbs a transport error, so a mail outage cannot stop the hand-off.
   */
  alertOperator?: (summary: PendingClaimsSummary) => Effect.Effect<void, never>;
  /** The vendor gate. Absent or not enforced, every buffered enquiry goes to its vendor's thread. */
  gate?: EnquiryGate;
  /** How a non-subscriber's enquiry is sent as an email. Absent, such an enquiry stays buffered. */
  emailOnly?: EmailOnlyDelivery;
}

/** An enquiry the sweep takes, with what routing and sending it need. */
interface DueEnquiry {
  id: string;
  createdBy: string;
  pendingBody: string | null;
  handoffChatId: string | null;
  vendorProfileId: string | null;
  ownerOrgId: string | null;
  vendorName: string;
  vendorEmail: string | null;
  weddingName: string;
  /** `null`: a buffered thread. Otherwise an owed email, due at this time as the sweep read it. */
  emailDueAt: Date | null;
}

/** The columns {@link DueEnquiry} is read from. */
const dueColumns = {
  id: vendorEnquiries.id,
  createdBy: vendorEnquiries.createdBy,
  pendingBody: vendorEnquiries.pendingBody,
  handoffChatId: vendorEnquiries.handoffChatId,
  vendorProfileId: directoryVendors.claimedByProfileId,
  ownerOrgId: directoryVendors.ownerOrgId,
  vendorName: directoryVendors.name,
  vendorEmail: directoryVendors.email,
  weddingName: weddings.displayName,
  emailDueAt: vendorEnquiries.emailDueAt,
};

/**
 * The open email enquiries whose email is still owed and due by `now`,
 * soonest due first, on live weddings. Reads `vendor_enquiries_email_due_idx`.
 */
export const owedEmailsQuery = (db: Db, now: Date, limit: number) =>
  db
    .select(dueColumns)
    .from(vendorEnquiries)
    .innerJoin(directoryVendors, eq(directoryVendors.id, vendorEnquiries.directoryVendorId))
    .innerJoin(weddings, eq(weddings.id, vendorEnquiries.weddingId))
    .where(
      and(
        lte(vendorEnquiries.emailDueAt, now),
        sql`${vendorEnquiries.status} = 'open'`,
        weddingIdIsLive(vendorEnquiries.weddingId),
      ),
    )
    .orderBy(asc(vendorEnquiries.emailDueAt), asc(vendorEnquiries.id))
    .limit(limit);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Sends each of `rows` as an email: the whole message to the listing's
 * address, with Reply going to the couple. A buffered thread (a free
 * vendor's) becomes an email here; an owed email is tried again. Each row is
 * first claimed by an UPDATE that matches only the state the sweep read (an
 * open thread with no chat, or an email still due at the time read), which
 * marks it `email` and owed until the claim runs out; the claim is cleared
 * once the transport accepts the email. So no enquiry is sent twice, and one
 * the transport refused stays owed for a later run. One that cannot be sent
 * (no delivery wired, no listing address, no couple address) is moved to the
 * back of its queue, with one warning for all of them. Answers how many the
 * transport accepted.
 */
const sendAsEmail = (
  rows: readonly DueEnquiry[],
  delivery: EmailOnlyDelivery | undefined,
): Effect.Effect<number, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const addresses = delivery
      ? yield* coupleEmails(delivery.lookup, [...new Set(rows.map((row) => row.createdBy))])
      : null;
    const sendable = rows.flatMap((row) => {
      const coupleEmail = addresses?.get(row.createdBy);
      return row.vendorEmail && row.pendingBody !== null && coupleEmail
        ? [{ row, to: row.vendorEmail, message: row.pendingBody, coupleEmail }]
        : [];
    });
    const stuck = rows.filter((row) => !sendable.some((s) => s.row.id === row.id));

    if (stuck.length > 0) {
      const now = new Date();
      const threads = stuck.filter((row) => row.emailDueAt === null).map((row) => row.id);
      const owed = stuck.filter((row) => row.emailDueAt !== null).map((row) => row.id);
      yield* Effect.all([
        threads.length > 0
          ? dbQuery(() =>
              db
                .update(vendorEnquiries)
                .set({ updatedAt: now })
                .where(
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(threads)),
                    eq(vendorEnquiries.routing, "thread"),
                    isNull(vendorEnquiries.zapChatId),
                  ),
                )
                .run(),
            )
          : Effect.void,
        owed.length > 0
          ? dbQuery(() =>
              db
                .update(vendorEnquiries)
                .set({ emailDueAt: emailClaimUntil(now) })
                .where(
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(owed)),
                    eq(vendorEnquiries.routing, "email"),
                    lte(vendorEnquiries.emailDueAt, now),
                  ),
                )
                .run(),
            )
          : Effect.void,
      ]).pipe(Effect.catchDefect(() => Effect.void));
      yield* Effect.logWarning(
        "vendor enquiries cannot be sent as an email yet; left for a later run",
        { enquiries: stuck.length, deliveryWired: delivery !== undefined },
      );
    }

    if (!delivery || sendable.length === 0) return 0;
    const sent = yield* Effect.forEach(
      sendable,
      ({ row, to, message, coupleEmail }) =>
        Effect.gen(function* () {
          const now = new Date();
          const claimUntil = emailClaimUntil(now);
          const readState =
            row.emailDueAt === null
              ? and(eq(vendorEnquiries.routing, "thread"), isNull(vendorEnquiries.zapChatId))
              : and(
                  eq(vendorEnquiries.routing, "email"),
                  eq(vendorEnquiries.emailDueAt, row.emailDueAt),
                );
          const claimed = yield* dbQuery(() =>
            db
              .update(vendorEnquiries)
              .set({ routing: "email", emailDueAt: claimUntil, updatedAt: now })
              .where(
                and(eq(vendorEnquiries.id, row.id), eq(vendorEnquiries.status, "open"), readState),
              )
              .run(),
          );
          if (rowsChanged(claimed) !== 1) return false;
          if (row.emailDueAt === null) {
            yield* Effect.sync(() => metricEnquiryRouting("email", "handoff"));
          }
          const accepted = yield* delivery.sendEmail(
            emailOnlyEnquiry({
              to,
              vendorName: row.vendorName,
              weddingName: row.weddingName,
              message,
              coupleEmail,
            }),
          );
          if (!accepted) return false;
          yield* dbQuery(() =>
            db
              .update(vendorEnquiries)
              .set({ emailDueAt: null })
              .where(
                and(eq(vendorEnquiries.id, row.id), eq(vendorEnquiries.emailDueAt, claimUntil)),
              )
              .run(),
          );
          return true;
        }).pipe(
          Effect.catchDefect((cause) =>
            Effect.logError("cire.claimReview: an enquiry could not be sent as an email", {
              reason: String(cause),
            }).pipe(Effect.as(false)),
          ),
        ),
      { concurrency: 5 },
    );
    return sent.filter(Boolean).length;
  }).pipe(Effect.withSpan("cire.claimReview.sendAsEmail"));

export const claimReviewService = {
  /**
   * `zap` null (vendor chat not configured) skips the hand-off and leaves
   * every enquiry buffered for a run that has it.
   */
  sweep(
    zap: ZapChatClient | null,
    options: ClaimReviewSweepOptions = {},
  ): Effect.Effect<ClaimReviewSweepResult, ClaimReviewSweepError, DbService> {
    const limit = options.limit ?? HANDOFFS_PER_RUN;
    return Effect.gen(function* () {
      const db = yield* DbService;

      const now = new Date();
      const [due, [counted], owed] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select(dueColumns)
              .from(vendorEnquiries)
              .innerJoin(
                directoryVendors,
                eq(directoryVendors.id, vendorEnquiries.directoryVendorId),
              )
              .innerJoin(weddings, eq(weddings.id, vendorEnquiries.weddingId))
              .where(
                and(
                  // Literals, not bound values: SQLite uses the partial
                  // `vendor_enquiries_buffered_idx` only when the query's
                  // WHERE visibly implies the index's own. An `email`
                  // enquiry keeps its message with no chat for good, and is
                  // never handed off.
                  sql`${vendorEnquiries.status} = 'open'`,
                  sql`${vendorEnquiries.routing} = 'thread'`,
                  isNull(vendorEnquiries.zapChatId),
                  isNotNull(vendorEnquiries.pendingBody),
                  isNotNull(directoryVendors.claimedByProfileId),
                  // A soft-deleted wedding's enquiry stays buffered: no chat is
                  // opened with the couple and their message is not sent. A
                  // restore puts it back in the queue.
                  weddingIdIsLive(vendorEnquiries.weddingId),
                ),
              )
              // Least recently tried first: a failed hand-off bumps
              // `updated_at`, so an enquiry that keeps failing moves to the
              // back instead of holding the run's slots.
              .orderBy(asc(vendorEnquiries.updatedAt), asc(vendorEnquiries.id))
              .limit(limit)
              .all(),
          ),
          dbQuery(() =>
            db
              .select({
                n: sql<number>`count(*)`,
                oldest: sql<number | null>`min(${directoryVendors.reviewRequestedAt})`,
              })
              .from(directoryVendors)
              .where(isNotNull(directoryVendors.reviewOrgId))
              .all(),
          ),
          dbQuery(() => owedEmailsQuery(db, now, OWED_EMAILS_PER_RUN).all()),
        ],
        { concurrency: 3 },
      ).pipe(
        Effect.catchDefect((e) => Effect.fail(new ClaimReviewSweepError({ reason: String(e) }))),
      );

      const pending = counted?.n ?? 0;
      if (pending > 0) {
        yield* Effect.logWarning("vendor claims awaiting operator review", { pending });
        if (options.alertOperator) {
          // `review_requested_at` is stored in seconds; the raw aggregate
          // bypasses Drizzle's timestamp mapping.
          const oldestMs = counted?.oldest != null ? counted.oldest * 1000 : Date.now();
          const oldestWaitingDays = Math.max(0, Math.floor((Date.now() - oldestMs) / DAY_MS));
          yield* options
            .alertOperator({ pending, oldestWaitingDays })
            .pipe(Effect.withSpan("cire.claimReview.alertOperator"));
        }
      }

      // The vendor gate: each organisation asked once this run.
      const orgs = [...new Set(due.flatMap((row) => (row.ownerOrgId ? [row.ownerOrgId] : [])))];
      const answers = new Map(
        yield* Effect.forEach(
          orgs,
          (org) =>
            vendorGate(options.gate, org, false).pipe(
              Effect.map((answer) => [org, answer] as const),
            ),
          { concurrency: 5 },
        ),
      );
      const gateOf = (row: DueEnquiry): VendorGateAnswer =>
        (row.ownerOrgId && answers.get(row.ownerOrgId)) || "ungated";
      const free = due.filter((row) => gateOf(row) === "free");
      const threads = due.filter((row) => gateOf(row) !== "free");
      const fallback = threads.filter((row) => gateOf(row) === "unavailable").length;
      if (fallback > 0) {
        yield* Effect.logError(
          "cire.claimReview: billing could not answer; handing enquiries to their threads as for a subscriber",
          { enquiries: fallback },
        );
      }

      const emailing = [...free, ...owed];
      const emailed = emailing.length > 0 ? yield* sendAsEmail(emailing, options.emailOnly) : 0;

      if (!zap) {
        if (threads.length > 0) {
          yield* Effect.logWarning("vendor claim hand-off waiting: vendor chat is not configured", {
            due: threads.length,
          });
        }
        return { handedOff: 0, pending };
      }

      const outcomes = yield* Effect.all(
        threads.map((row) => flushBufferedEnquiry(zap, row, row.vendorProfileId!)),
        { concurrency: 5 },
      );
      const handedOff = outcomes.filter(Boolean).length;
      const failed = outcomes.length - handedOff;
      yield* Effect.sync(() => {
        if (handedOff > 0) metricVendorClaimReview("handed_off", handedOff);
        if (failed > 0) metricVendorClaimReview("handoff_error", failed);
        for (const row of threads) {
          metricEnquiryRouting(gateOf(row) === "unavailable" ? "fallback" : "thread", "handoff");
        }
      });

      yield* Effect.logInfo("vendor claim review sweep complete", {
        handedOff,
        failed,
        emailed,
        pending,
      });
      return { handedOff, pending };
    }).pipe(Effect.withSpan("cire.claimReview.sweep"));
  },
};
