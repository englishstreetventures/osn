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
 *    message, without the couple's address or a reply-to, since the couple
 *    sent it before anything could tell them a vendor would get their
 *    address; the email asks the vendor to subscribe. That needs the
 *    listing's address and a real transport; without either the enquiry
 *    stays buffered, moved to the back of the queue, with one warning a run.
 *    An enquiry whose email already went out once (`emailed_at`) is recorded
 *    as an email again without a second send.
 *  - Owed emails. An email enquiry whose email the transport did not accept
 *    keeps `email_due_at`; once that time has passed the sweep sends it
 *    again, up to `OWED_EMAILS_PER_RUN` a run, least recently tried first, so
 *    a failed send is retried and one that keeps failing cannot hold every
 *    slot. An email routed at open carries the couple's address and reply-to
 *    again, while its creator still holds a seat on the wedding and osn-api
 *    has an address for them (one lookup a run); otherwise it goes without
 *    them. One refused on its last allowed try (`EMAIL_ATTEMPTS`), or whose
 *    listing has no address, is given up (`email_failed_at`), with one error
 *    line a run.
 *  - One writer at a time. Every send first claims its rows, in one UPDATE
 *    for the conversions and one for the owed emails, each matching only rows
 *    still in the state the sweep read; the claim is cleared, in one UPDATE,
 *    for every email the transport accepted. So two runs never send one
 *    enquiry twice. A hand-off first claims its rows the same way
 *    (`handoff_until`), and skips one whose claim another writer holds, such
 *    as a re-open handing it off.
 *
 * Each hand-off costs two zap-api calls (provision and send, or on a retry
 * that reuses its chat, list and send) and one D1 write, after one claim for
 * all of them. Emails cost at most five D1 writes a run whatever their number
 * (two claims, one clear, one give-up, one move to the back) and one Resend
 * call each. The owed-email read adds one D1 query. The gate adds at most one
 * billing call per organisation and the address lookup one osn-api call. The
 * reminder adds one Resend call. The cron's one invocation shares the Free
 * plan's per-invocation ceilings (50 external subrequests, 50 D1 queries)
 * with the other jobs (`wiki/shared/free-tier-limits.md`). `HANDOFFS_PER_RUN`
 * bounds the enquiries taken per run; the rest wait for the next day.
 */
import { directoryVendors, vendorEnquiries, weddingHosts, weddings } from "@cire/db";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { Data, Effect } from "effect";

import { type Db, DbService, dbQuery, outerColumn } from "../db";
import { epochSeconds, weddingIsLive } from "../db/live-wedding";
import { metricEnquiryRouting, metricVendorClaimReview } from "../metrics";
import {
  coupleEmails,
  EMAIL_ATTEMPTS,
  emailClaimUntil,
  type EmailOnlyDelivery,
  emailOnlyEnquiry,
  type EnquiryGate,
  flushBufferedEnquiry,
  handoffClaimUntil,
  routesByEmail,
  vendorGate,
  type VendorGateAnswer,
} from "./enquiries";
import type { ZapChatClient } from "./zap-bridge";

class ClaimReviewSweepError extends Data.TaggedError("ClaimReviewSweepError")<{
  reason: string;
}> {}

/** Buffered enquiries handed off per cron run: 20 zap calls, one claim and 10 D1 writes. */
const HANDOFFS_PER_RUN = 10;

/** Owed emails tried again per cron run: 5 Resend calls. */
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
}

/** An email still owed, with what decides whether it carries the couple's address. */
interface OwedEnquiry extends DueEnquiry {
  emailCarriesAddress: boolean;
  /** The enquiry's creator still holds a seat on its wedding. */
  creatorSeated: boolean;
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
};

/** The wedding an enquiry belongs to, joined only while it is live (not soft-deleted). */
const liveWedding = and(eq(weddings.id, vendorEnquiries.weddingId), weddingIsLive);

/**
 * The open email enquiries whose email is still owed and due by `now`, least
 * recently tried first, on live weddings. Reads `vendor_enquiries_email_due_idx`
 * in order.
 */
export const owedEmailsQuery = (db: Db, now: Date, limit: number) =>
  db
    .select({
      ...dueColumns,
      emailCarriesAddress: vendorEnquiries.emailCarriesAddress,
      creatorSeated:
        sql<boolean>`EXISTS (SELECT 1 FROM ${weddingHosts} WHERE ${weddingHosts.weddingId} = ${outerColumn(vendorEnquiries.weddingId)} AND ${weddingHosts.osnProfileId} = ${outerColumn(vendorEnquiries.createdBy)})`.mapWith(
          Boolean,
        ),
    })
    .from(vendorEnquiries)
    .innerJoin(directoryVendors, eq(directoryVendors.id, vendorEnquiries.directoryVendorId))
    .innerJoin(weddings, liveWedding)
    .where(and(lte(vendorEnquiries.emailDueAt, now), sql`${vendorEnquiries.status} = 'open'`))
    .orderBy(asc(vendorEnquiries.updatedAt), asc(vendorEnquiries.id))
    .limit(limit);

const DAY_MS = 24 * 60 * 60 * 1000;

/** One email the sweep may send, and the address it carries, if any. */
interface Sendable {
  readonly row: DueEnquiry;
  readonly to: string;
  readonly message: string;
  readonly coupleEmail: string | null;
}

/** Runs one of the sweep's folded writes; a database failure is logged once and answers `fallback`. */
const folded = <A>(write: () => A | Promise<A>, fallback: A): Effect.Effect<A, never, DbService> =>
  dbQuery(write).pipe(
    Effect.catchDefect((cause) =>
      Effect.logError("cire.claimReview: an enquiry could not be sent as an email", {
        reason: String(cause),
      }).pipe(Effect.as(fallback)),
    ),
  );

/**
 * Sends `free` (buffered threads of vendors without `vendor_pro`) and `owed`
 * (emails still owed) as emails. Answers how many the transport accepted.
 *
 *  1. Sort. An owed email whose listing has no address is given up. One that
 *     carries the couple's address and whose creator still holds a seat is
 *     looked up (one call for all); while osn-api does not answer it waits.
 *     Without delivery wired, or without a listing address for a thread,
 *     nothing can be sent: those wait too.
 *  2. Claim, in one UPDATE for the threads and one for the owed emails, each
 *     matching only rows still in the state read: an open thread with no chat
 *     and no hand-off claim held, or an open email still due. A thread
 *     becomes `email`, owed and claimed, carrying no address, unless its
 *     email already went out once: then it is recorded as `email`, keeps
 *     whether that email carried the address, and is not sent again. Each
 *     owed claim counts one more try.
 *  3. Send each claimed row's email.
 *  4. Clear the claim of every accepted email in one UPDATE, guarded on this
 *     run's claim, write `emailed_at` once, and record that a send without
 *     the couple's address carried none.
 *  5. Give up, in one UPDATE, every refused email on its last try and every
 *     owed email with no listing address, unless another writer has claimed
 *     it since; one error line counts them.
 *  6. Move every row that waits to the back of its queue, with one warning.
 */
const sendAsEmail = (
  free: readonly DueEnquiry[],
  owed: readonly OwedEnquiry[],
  delivery: EmailOnlyDelivery | undefined,
): Effect.Effect<number, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = new Date();
    const claimUntil = emailClaimUntil(now);

    // 1. Sort.
    const unsendable = owed.filter((row) => !row.vendorEmail || row.pendingBody === null);
    const owedLeft = owed.filter((row) => !unsendable.includes(row));
    const wantsAddress = (row: OwedEnquiry) => row.emailCarriesAddress && row.creatorSeated;
    const askFor = [...new Set(owedLeft.filter(wantsAddress).map((row) => row.createdBy))];
    const addresses =
      delivery && askFor.length > 0
        ? yield* coupleEmails(delivery.lookup, askFor)
        : new Map<string, string>();

    const threads: Sendable[] = [];
    const owedSends: Sendable[] = [];
    const waiting: string[] = [];
    for (const row of free) {
      if (delivery && row.vendorEmail && row.pendingBody !== null) {
        threads.push({ row, to: row.vendorEmail, message: row.pendingBody, coupleEmail: null });
      } else {
        waiting.push(row.id);
      }
    }
    for (const row of owedLeft) {
      if (!delivery || (wantsAddress(row) && addresses === null)) {
        waiting.push(row.id);
      } else {
        owedSends.push({
          row,
          to: row.vendorEmail!,
          message: row.pendingBody!,
          coupleEmail: wantsAddress(row) ? (addresses?.get(row.createdBy) ?? null) : null,
        });
      }
    }

    // 2. Claim.
    const claimedThreads =
      threads.length > 0
        ? yield* folded(
            () =>
              db
                .update(vendorEnquiries)
                .set({
                  routing: "email",
                  emailDueAt: sql`CASE WHEN ${vendorEnquiries.emailedAt} IS NULL THEN ${epochSeconds(claimUntil)} END`,
                  // The email this sends carries no address; one already sent
                  // keeps what it carried.
                  emailCarriesAddress: sql`CASE WHEN ${vendorEnquiries.emailedAt} IS NULL THEN 0 ELSE ${vendorEnquiries.emailCarriesAddress} END`,
                  emailAttempts: sql`CASE WHEN ${vendorEnquiries.emailedAt} IS NULL THEN 1 ELSE ${vendorEnquiries.emailAttempts} END`,
                  emailFailedAt: null,
                  handoffUntil: null,
                  updatedAt: now,
                })
                .where(
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(threads.map((s) => s.row.id))),
                    eq(vendorEnquiries.status, "open"),
                    eq(vendorEnquiries.routing, "thread"),
                    isNull(vendorEnquiries.zapChatId),
                    or(
                      isNull(vendorEnquiries.handoffUntil),
                      lte(vendorEnquiries.handoffUntil, now),
                    ),
                  ),
                )
                .returning({ id: vendorEnquiries.id, emailedAt: vendorEnquiries.emailedAt })
                .all(),
            [],
          )
        : [];
    const claimedOwed =
      owedSends.length > 0
        ? yield* folded(
            () =>
              db
                .update(vendorEnquiries)
                .set({
                  emailDueAt: claimUntil,
                  emailAttempts: sql`${vendorEnquiries.emailAttempts} + 1`,
                  updatedAt: now,
                })
                .where(
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(owedSends.map((s) => s.row.id))),
                    eq(vendorEnquiries.status, "open"),
                    eq(vendorEnquiries.routing, "email"),
                    lte(vendorEnquiries.emailDueAt, now),
                  ),
                )
                .returning({ id: vendorEnquiries.id, emailAttempts: vendorEnquiries.emailAttempts })
                .all(),
            [],
          )
        : [];
    if (claimedThreads.length > 0) {
      yield* Effect.sync(() => {
        for (const _ of claimedThreads) metricEnquiryRouting("email", "handoff");
      });
    }

    // 3. Send, in the order read.
    const attemptsOf = new Map<string, number>([
      ...claimedThreads.map((c) => [c.id, 1] as const),
      ...claimedOwed.map((c) => [c.id, c.emailAttempts] as const),
    ]);
    const toSend = new Set([
      ...claimedThreads.filter((c) => c.emailedAt === null).map((c) => c.id),
      ...claimedOwed.map((c) => c.id),
    ]);
    const sends = [...threads, ...owedSends].filter((s) => toSend.has(s.row.id));
    const outcomes =
      delivery && sends.length > 0
        ? yield* Effect.forEach(
            sends,
            (s) =>
              delivery
                .sendEmail(
                  emailOnlyEnquiry({
                    to: s.to,
                    vendorName: s.row.vendorName,
                    weddingName: s.row.weddingName,
                    message: s.message,
                    coupleEmail: s.coupleEmail,
                  }),
                )
                .pipe(
                  Effect.catchDefect((cause) =>
                    Effect.logError("cire.claimReview: an enquiry could not be sent as an email", {
                      reason: String(cause),
                    }).pipe(Effect.as(false)),
                  ),
                  Effect.map((accepted) => ({ id: s.row.id, accepted })),
                ),
            { concurrency: 5 },
          )
        : [];
    const accepted = outcomes.filter((o) => o.accepted).map((o) => o.id);
    // Sends that went without the couple's address: the row says so in the
    // statement that records the send.
    const withoutAddress = sends.filter((s) => s.coupleEmail === null).map((s) => s.row.id);

    // 4. Clear.
    if (accepted.length > 0) {
      yield* folded(
        () =>
          db
            .update(vendorEnquiries)
            .set({
              emailDueAt: null,
              emailedAt: sql`COALESCE(${vendorEnquiries.emailedAt}, ${epochSeconds(now)})`,
              emailCarriesAddress: sql`CASE WHEN ${inArray(vendorEnquiries.id, jsonEachIn(withoutAddress))} THEN 0 ELSE ${vendorEnquiries.emailCarriesAddress} END`,
            })
            .where(
              and(
                inArray(vendorEnquiries.id, jsonEachIn(accepted)),
                eq(vendorEnquiries.emailDueAt, claimUntil),
              ),
            )
            .run(),
        undefined,
      );
    }

    // 5. Give up.
    const lastTries = outcomes
      .filter((o) => !o.accepted && (attemptsOf.get(o.id) ?? 0) >= EMAIL_ATTEMPTS)
      .map((o) => o.id);
    const givingUp = [...unsendable.map((row) => row.id), ...lastTries];
    if (givingUp.length > 0) {
      const ended = yield* folded(
        () =>
          db
            .update(vendorEnquiries)
            .set({ emailDueAt: null, emailFailedAt: now })
            .where(
              and(
                inArray(vendorEnquiries.id, jsonEachIn(givingUp)),
                eq(vendorEnquiries.routing, "email"),
                or(
                  eq(vendorEnquiries.emailDueAt, claimUntil),
                  lte(vendorEnquiries.emailDueAt, now),
                ),
              ),
            )
            .run(),
        undefined,
      );
      const count = ended === undefined ? 0 : rowsChanged(ended);
      if (count > 0) {
        yield* Effect.logError("vendor enquiry emails could not be sent and are no longer tried", {
          enquiries: count,
        });
      }
    }

    // 6. Move to the back.
    if (waiting.length > 0) {
      yield* dbQuery(() =>
        db
          .update(vendorEnquiries)
          .set({ updatedAt: now })
          .where(
            and(
              inArray(vendorEnquiries.id, jsonEachIn(waiting)),
              eq(vendorEnquiries.status, "open"),
              or(
                and(eq(vendorEnquiries.routing, "thread"), isNull(vendorEnquiries.zapChatId)),
                and(eq(vendorEnquiries.routing, "email"), lte(vendorEnquiries.emailDueAt, now)),
              ),
            ),
          )
          .run(),
      ).pipe(Effect.catchDefect(() => Effect.void));
      yield* Effect.logWarning(
        "vendor enquiries cannot be sent as an email yet; left for a later run",
        { enquiries: waiting.length, deliveryWired: delivery !== undefined },
      );
    }

    return accepted.length;
  }).pipe(Effect.withSpan("cire.claimReview.sendAsEmail"));

/**
 * Claims the hand-off of `ids` for this run (`handoff_until`), in one UPDATE
 * matching only open threads with no chat whose claim no other writer holds.
 * Answers the ids claimed; a database failure claims none, with one error line.
 */
const claimHandoffs = (ids: readonly string[]): Effect.Effect<Set<string>, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = new Date();
    const claimed = yield* dbQuery(() =>
      db
        .update(vendorEnquiries)
        .set({ handoffUntil: handoffClaimUntil(now) })
        .where(
          and(
            inArray(vendorEnquiries.id, jsonEachIn(ids)),
            eq(vendorEnquiries.status, "open"),
            eq(vendorEnquiries.routing, "thread"),
            isNull(vendorEnquiries.zapChatId),
            or(isNull(vendorEnquiries.handoffUntil), lte(vendorEnquiries.handoffUntil, now)),
          ),
        )
        .returning({ id: vendorEnquiries.id })
        .all(),
    ).pipe(
      Effect.catchDefect((cause) =>
        Effect.logError("cire.claimReview: buffered enquiries could not be claimed for hand-off", {
          reason: String(cause),
        }).pipe(Effect.as([] as Array<{ id: string }>)),
      ),
    );
    return new Set(claimed.map((row) => row.id));
  });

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
              // A soft-deleted wedding's enquiry stays buffered: no chat is
              // opened with the couple and their message is not sent. A
              // restore puts it back in the queue.
              .innerJoin(weddings, liveWedding)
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
      const free = due.filter((row) => routesByEmail(gateOf(row)));
      const threads = due.filter((row) => !routesByEmail(gateOf(row)));
      const fallback = threads.filter((row) => gateOf(row) === "unavailable").length;
      if (fallback > 0) {
        yield* Effect.logError(
          "cire.claimReview: billing could not answer; handing enquiries to their threads as for a subscriber",
          { enquiries: fallback },
        );
      }

      const emailed =
        free.length + owed.length > 0 ? yield* sendAsEmail(free, owed, options.emailOnly) : 0;

      if (!zap) {
        if (threads.length > 0) {
          yield* Effect.logWarning("vendor claim hand-off waiting: vendor chat is not configured", {
            due: threads.length,
          });
        }
        return { handedOff: 0, pending };
      }

      // One writer hands an enquiry off: a row whose claim another writer
      // holds (a re-open handing it off, or another run) is left to it.
      const claimed =
        threads.length > 0 ? yield* claimHandoffs(threads.map((row) => row.id)) : null;
      const mine = threads.filter((row) => claimed?.has(row.id));
      const outcomes = yield* Effect.all(
        mine.map((row) => flushBufferedEnquiry(zap, row, row.vendorProfileId!)),
        { concurrency: 5 },
      );
      const handedOff = outcomes.filter(Boolean).length;
      const failed = outcomes.length - handedOff;
      yield* Effect.sync(() => {
        if (handedOff > 0) metricVendorClaimReview("handed_off", handedOff);
        if (failed > 0) metricVendorClaimReview("handoff_error", failed);
        for (const row of mine) {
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
