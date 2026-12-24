import { directoryVendors, vendorEnquiries, weddingHosts, weddings } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { Data, Effect } from "effect";

import { type Db, DbService, dbQuery, outerColumn } from "../db";
import { weddingIsLive } from "../db/live-wedding";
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
import { type DetailColumns, storedDetails } from "./enquiry-details";
import type { ZapChatClient } from "./zap-bridge";

class ClaimReviewSweepError extends Data.TaggedError("ClaimReviewSweepError")<{
  reason: string;
}> {}

const HANDOFFS_PER_RUN = 10;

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

interface DueEnquiry extends DetailColumns {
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

interface OwedEnquiry extends DueEnquiry {
  emailCarriesAddress: boolean;
  creatorSeated: boolean;
}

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
  sharedEvents: vendorEnquiries.sharedEvents,
  sharedArea: vendorEnquiries.sharedArea,
  sharedGuestCount: vendorEnquiries.sharedGuestCount,
};

const liveWedding = and(eq(weddings.id, vendorEnquiries.weddingId), weddingIsLive);

/**
 * The open email enquiries whose email is still owed and due by `now`, least
 * recently tried first, on live weddings. Reads `vendor_enquiries_email_due_idx`
 * in order.
 */
export const owedEmailsQuery = (db: Db, now: Temporal.Instant, limit: number) =>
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

interface Sendable {
  readonly row: DueEnquiry;
  readonly to: string;
  readonly message: string;
  readonly coupleEmail: string | null;
}

const folded = <A>(write: () => A | Promise<A>, fallback: A): Effect.Effect<A, never, DbService> =>
  dbQuery(write).pipe(
    Effect.catchDefect((cause) =>
      Effect.logError("cire.claimReview: an enquiry could not be sent as an email", {
        reason: String(cause),
      }).pipe(Effect.as(fallback)),
    ),
  );

const sendAsEmail = (
  free: readonly DueEnquiry[],
  owed: readonly OwedEnquiry[],
  delivery: EmailOnlyDelivery | undefined,
): Effect.Effect<number, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const claimUntil = emailClaimUntil(now);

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

    const claimedThreads =
      threads.length > 0
        ? yield* folded(
            () =>
              db
                .update(vendorEnquiries)
                .set({
                  routing: "email",
                  emailDueAt: sql`CASE WHEN ${vendorEnquiries.emailedAt} IS NULL THEN ${toEpochSeconds(claimUntil)} END`,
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
                    details: storedDetails(s.row),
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
    const withoutAddress = sends.filter((s) => s.coupleEmail === null).map((s) => s.row.id);

    if (accepted.length > 0) {
      yield* folded(
        () =>
          db
            .update(vendorEnquiries)
            .set({
              emailDueAt: null,
              emailedAt: sql`COALESCE(${vendorEnquiries.emailedAt}, ${toEpochSeconds(now)})`,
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

    const lastTries = outcomes
      .filter((o) => !o.accepted && (attemptsOf.get(o.id) ?? 0) >= EMAIL_ATTEMPTS)
      .map((o) => o.id);
    const unsendableIds = unsendable.map((row) => row.id);
    if (unsendableIds.length + lastTries.length > 0) {
      const addressed = db
        .select({ one: sql`1` })
        .from(directoryVendors)
        .where(
          and(
            eq(directoryVendors.id, vendorEnquiries.directoryVendorId),
            ne(directoryVendors.email, ""),
          ),
        );
      const ended = yield* folded(
        () =>
          db
            .update(vendorEnquiries)
            .set({ emailDueAt: null, emailFailedAt: now })
            .where(
              and(
                eq(vendorEnquiries.routing, "email"),
                or(
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(lastTries)),
                    eq(vendorEnquiries.emailDueAt, claimUntil),
                  ),
                  and(
                    inArray(vendorEnquiries.id, jsonEachIn(unsendableIds)),
                    eq(vendorEnquiries.status, "open"),
                    lte(vendorEnquiries.emailDueAt, now),
                    or(isNull(vendorEnquiries.pendingBody), notExists(addressed)),
                  ),
                ),
              ),
            )
            .run(),
        undefined,
      );
      const givenUp = ended === undefined ? 0 : rowsChanged(ended);
      if (givenUp > 0) {
        yield* Effect.logError("vendor enquiry emails could not be sent and are no longer tried", {
          enquiries: givenUp,
        });
      }
    }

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

const claimHandoffs = (
  ids: readonly string[],
): Effect.Effect<{ held: Set<string>; handoffUntil: Temporal.Instant }, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const handoffUntil = handoffClaimUntil(now);
    const claimed = yield* dbQuery(() =>
      db
        .update(vendorEnquiries)
        .set({ handoffUntil })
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
    return { held: new Set(claimed.map((row) => row.id)), handoffUntil };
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

      const now = Temporal.Now.instant();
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
              .innerJoin(weddings, liveWedding)
              .where(
                and(
                  // WARNING: literals, not bound values: SQLite uses the partial vendor_enquiries_buffered_idx only when this WHERE visibly implies its own.
                  sql`${vendorEnquiries.status} = 'open'`,
                  sql`${vendorEnquiries.routing} = 'thread'`,
                  isNull(vendorEnquiries.zapChatId),
                  isNotNull(vendorEnquiries.pendingBody),
                  isNotNull(directoryVendors.claimedByProfileId),
                ),
              )
              .orderBy(asc(vendorEnquiries.updatedAt), asc(vendorEnquiries.id))
              .limit(limit)
              .all(),
          ),
          dbQuery(() =>
            db
              .select({
                n: count(),
                oldest: sql<number | null>`min(${directoryVendors.reviewRequestedAt})`.mapWith(
                  Number,
                ),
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
          const oldestMs = counted?.oldest != null ? counted.oldest * 1000 : now.epochMilliseconds;
          const oldestWaitingDays = Math.max(
            0,
            Math.floor((now.epochMilliseconds - oldestMs) / DAY_MS),
          );
          yield* options
            .alertOperator({ pending, oldestWaitingDays })
            .pipe(Effect.withSpan("cire.claimReview.alertOperator"));
        }
      }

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

      const claimed =
        threads.length > 0 ? yield* claimHandoffs(threads.map((row) => row.id)) : null;
      const mine = threads.filter((row) => claimed?.held.has(row.id));
      const outcomes = yield* Effect.all(
        mine.map((row) =>
          flushBufferedEnquiry(
            zap,
            {
              id: row.id,
              createdBy: row.createdBy,
              pendingBody: row.pendingBody,
              handoffChatId: row.handoffChatId,
              handoffUntil: claimed?.handoffUntil ?? null,
            },
            row.vendorProfileId!,
          ),
        ),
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
