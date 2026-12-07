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
 *
 * Each hand-off costs two zap-api calls (provision and send, or on a retry
 * that reuses its chat, list and send) and one D1 write; an email instead
 * costs one D1 write and one Resend call. The gate adds at most one billing
 * call per organisation and the address lookup one osn-api call. The
 * reminder adds one Resend call. The cron's one
 * invocation shares the Free plan's per-invocation ceilings (50 external
 * subrequests, 50 D1 queries) with the other jobs
 * (`wiki/shared/free-tier-limits.md`). `HANDOFFS_PER_RUN` bounds the enquiries
 * taken per run; the rest wait for the next day.
 */
import { directoryVendors, vendorEnquiries, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { DbService, dbQuery } from "../db";
import { weddingIdIsLive } from "../db/live-wedding";
import { metricEnquiryRouting, metricVendorClaimReview } from "../metrics";
import {
  coupleEmails,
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

/** A buffered enquiry the sweep takes, with what routing and sending it need. */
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
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Sends each of `free`'s buffered enquiries as an email: the whole message to
 * the listing's address, with Reply going to the couple. Each is first marked
 * `email` by an UPDATE that matches only an open thread with no chat, so an
 * enquiry is sent at most once. One that cannot be sent (no delivery wired,
 * no listing address, no couple address) stays buffered and moves to the
 * back of the queue, with one warning for all of them. Answers how many were
 * sent.
 */
const sendAsEmail = (
  free: readonly DueEnquiry[],
  delivery: EmailOnlyDelivery | undefined,
): Effect.Effect<number, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const addresses = delivery
      ? yield* coupleEmails(delivery.lookup, [...new Set(free.map((row) => row.createdBy))])
      : null;
    const sendable = free.flatMap((row) => {
      const coupleEmail = addresses?.get(row.createdBy);
      return row.vendorEmail && row.pendingBody !== null && coupleEmail
        ? [{ row, to: row.vendorEmail, message: row.pendingBody, coupleEmail }]
        : [];
    });
    const stuck = free.filter((row) => !sendable.some((s) => s.row.id === row.id));

    if (stuck.length > 0) {
      yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({ updatedAt: new Date() })
          .where(
            and(
              inArray(vendorEnquiries.id, jsonEachIn(stuck.map((row) => row.id))),
              eq(vendorEnquiries.routing, "thread"),
              isNull(vendorEnquiries.zapChatId),
            ),
          )
          .run(),
      ).pipe(Effect.catchDefect(() => Effect.void));
      yield* Effect.logWarning(
        "vendor enquiries to organisations without vendor_pro cannot be sent as an email yet; left buffered",
        { enquiries: stuck.length, deliveryWired: delivery !== undefined },
      );
    }

    if (!delivery || sendable.length === 0) return 0;
    const sent = yield* Effect.forEach(
      sendable,
      ({ row, to, message, coupleEmail }) =>
        Effect.gen(function* () {
          const marked = yield* dbQuery(() =>
            db
              .update(vendorEnquiries)
              .set({ routing: "email", updatedAt: new Date() })
              .where(
                and(
                  eq(vendorEnquiries.id, row.id),
                  eq(vendorEnquiries.status, "open"),
                  eq(vendorEnquiries.routing, "thread"),
                  isNull(vendorEnquiries.zapChatId),
                ),
              )
              .run(),
          );
          if (rowsChanged(marked) !== 1) return false;
          yield* Effect.sync(() => metricEnquiryRouting("email", "handoff"));
          yield* delivery.sendEmail(
            emailOnlyEnquiry({
              to,
              vendorName: row.vendorName,
              weddingName: row.weddingName,
              message,
              coupleEmail,
            }),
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

      const [due, [counted]] = yield* Effect.all(
        [
          dbQuery(() =>
            db
              .select({
                id: vendorEnquiries.id,
                createdBy: vendorEnquiries.createdBy,
                pendingBody: vendorEnquiries.pendingBody,
                handoffChatId: vendorEnquiries.handoffChatId,
                vendorProfileId: directoryVendors.claimedByProfileId,
                ownerOrgId: directoryVendors.ownerOrgId,
                vendorName: directoryVendors.name,
                vendorEmail: directoryVendors.email,
                weddingName: weddings.displayName,
              })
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
        ],
        { concurrency: 2 },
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

      const emailed = free.length > 0 ? yield* sendAsEmail(free, options.emailOnly) : 0;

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
