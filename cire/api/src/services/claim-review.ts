import { directoryVendors, vendorEnquiries, weddings } from "@cire/db";
import { toEpochSeconds } from "@cire/db/instant";
import { jsonEachIn, rowsChanged } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { unionAll } from "drizzle-orm/sqlite-core";
import { Clock, Data, Effect } from "effect";

import { commitBatchResults, type Db, DbService, dbQuery } from "../db";
import { weddingIsLive } from "../db/live-wedding";
import { metricEnquiryRouting, metricVendorClaimReview } from "../metrics";
import {
  asZapMessage,
  coupleEmails,
  EMAIL_ATTEMPTS,
  emailClaimUntil,
  emailOpenedChat,
  type EmailOnlyDelivery,
  emailOnlyEnquiry,
  type EmailOutcome,
  type EnquiryGate,
  flushBufferedEnquiry,
  handoffClaimUntil,
  havingAProfile,
  routesByEmail,
  senderSeated,
  senderSeatedOn,
  takesAcceptedEmail,
  timedSender,
  vendorGate,
  type VendorGateAnswer,
  type VendorMail,
  withinEmailTime,
} from "./enquiries";
import { type DetailColumns, storedDetails } from "./enquiry-details";
import {
  lateEmailRecord,
  mayDeliver,
  mayEmail,
  type RecordedEmail,
  releaseRefused,
  senderMade,
} from "./enquiry-limit";
import type { OsnProfileDisplayResolver } from "./osn-bridge";
import { type PurgeStopOptions, restoreStopState } from "./purge-stop";
import type { ZapChatClient } from "./zap-bridge";

class ClaimReviewSweepError extends Data.TaggedError("ClaimReviewSweepError")<{
  reason: string;
}> {}

/** Waiting enquiries one run hands off while `ENQUIRY_HANDOFFS_PER_RUN` is not set. */
export const HANDOFFS_PER_RUN = 10;

/** Owed emails one run sends while `ENQUIRY_OWED_EMAILS_PER_RUN` is not set. */
export const OWED_EMAILS_PER_RUN = 5;

const MOST_PER_RUN = 100;

const UNSEATED_READ = 5;

const READ_PAST_CAP = 20;

/**
 * A per-run cap as a variable gives it: `byDefault` when it is absent or blank,
 * and `"invalid"` for anything but a whole number from 1 to 100 in digits.
 */
export const perRunCap = (raw: string | undefined, byDefault: number): number | "invalid" => {
  const said = raw?.trim() ?? "";
  if (said === "") return byDefault;
  const cap = /^\d+$/.test(said) ? Number(said) : 0;
  return cap >= 1 && cap <= MOST_PER_RUN ? cap : "invalid";
};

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
  /** Buffered enquiries handed off this run, {@link HANDOFFS_PER_RUN} when absent. */
  limit?: number;
  /** Owed emails sent this run, {@link OWED_EMAILS_PER_RUN} when absent. */
  owedEmailLimit?: number;
  /** The least time between the starts of two emails to vendors, in milliseconds. Absent, they do not wait. */
  emailPauseMs?: number;
  /**
   * Called once when at least one claim waits. It must not fail: the caller
   * absorbs a transport error, so a mail outage cannot stop the hand-off.
   */
  alertOperator?: (summary: PendingClaimsSummary) => Effect.Effect<void, never>;
  /** The vendor gate. Absent or not enforced, every buffered enquiry goes to its vendor's thread. */
  gate?: EnquiryGate;
  /** How a non-subscriber's enquiry is sent as an email. Absent, such an enquiry stays buffered. */
  emailOnly?: EmailOnlyDelivery;
  /**
   * How a vendor is told of each enquiry this run delivered, unless an email
   * about it already reached them. Absent, they are not.
   */
  vendorMail?: VendorMail;
  /**
   * Says which senders still have a profile. A waiting enquiry is delivered
   * only for one who does, so while this is absent or does not answer, none is.
   */
  resolveDisplays?: OsnProfileDisplayResolver | undefined;
  /** Where the restore's stop is read. Absent, as for a local run that binds no bucket, none stands. */
  restoreStop?: Pick<PurgeStopOptions, "bucket" | "deployed">;
}

interface DueEnquiry extends DetailColumns {
  id: string;
  createdBy: string;
  pendingBody: string | null;
  ownerOrgId: string | null;
  vendorName: string;
  vendorEmail: string | null;
  weddingName: string;
  senderSeated: boolean;
  senderMade: boolean;
  directoryVendorId: string;
  emailedAt: Temporal.Instant | null;
}

interface WaitingEnquiry extends DueEnquiry {
  updatedAt: Temporal.Instant;
}

interface OwedEnquiry extends DueEnquiry {
  emailCarriesAddress: boolean;
}

const dueColumns = {
  id: vendorEnquiries.id,
  createdBy: vendorEnquiries.createdBy,
  pendingBody: vendorEnquiries.pendingBody,
  ownerOrgId: directoryVendors.ownerOrgId,
  vendorName: directoryVendors.name,
  vendorEmail: directoryVendors.email,
  weddingName: weddings.displayName,
  senderSeated,
  senderMade: senderMade.as("sender_made"),
  directoryVendorId: vendorEnquiries.directoryVendorId,
  emailedAt: vendorEnquiries.emailedAt,
  sharedEvents: vendorEnquiries.sharedEvents,
  sharedArea: vendorEnquiries.sharedArea,
  sharedGuestCount: vendorEnquiries.sharedGuestCount,
};

const liveWedding = and(eq(weddings.id, vendorEnquiries.weddingId), weddingIsLive);

const waitingForThread = (now: Temporal.Instant) =>
  and(
    // WARNING: literals, not bound values: SQLite uses the partial vendor_enquiries_buffered_idx only when this WHERE visibly implies its own.
    sql`${vendorEnquiries.status} = 'open'`,
    sql`${vendorEnquiries.routing} = 'thread'`,
    isNull(vendorEnquiries.zapChatId),
    isNotNull(vendorEnquiries.pendingBody),
    isNotNull(directoryVendors.ownerOrgId),
    mayDeliver(now, directoryVendors.id),
  );

const owedAnEmail = (now: Temporal.Instant) =>
  and(lte(vendorEnquiries.emailDueAt, now), sql`${vendorEnquiries.status} = 'open'`, mayEmail(now));

const itsListing = eq(directoryVendors.id, vendorEnquiries.directoryVendorId);

/**
 * The open enquiries that wait for a chat with the owner of their listing, on
 * live weddings, to listings that {@link mayDeliver} lets be written to. Those
 * for a run of up to `limit` whose sender has a seat that reads enquiries, and
 * of up to {@link UNSEATED_READ} whose sender has none, which only an email may
 * deliver, so that these take no place from the others. Each of the two reads
 * {@link READ_PAST_CAP} rows more than that, since {@link firstOfEachPair}
 * leaves some. Each arm reads `vendor_enquiries_buffered_idx` in order, least
 * recently tried first, and passes over an enquiry to a listing nobody owns
 * before it looks for that email or for the seat.
 */
export const waitingEnquiriesQuery = (db: Db, now: Temporal.Instant, limit: number) => {
  const arm = (seated: boolean, places: number, name: string) => {
    const seat = seated ? sql`1` : sql`0`;
    const rows = db
      .select({
        ...dueColumns,
        senderSeated: seat.mapWith(Boolean).as("sender_seated"),
        updatedAt: vendorEnquiries.updatedAt,
      })
      .from(vendorEnquiries)
      .innerJoin(directoryVendors, itsListing)
      .innerJoin(weddings, liveWedding)
      // WARNING: "= 1", not a bare EXISTS: SQLite turns a bare one into a join and looks for the seat before it knows that the listing has an owner.
      .where(and(waitingForThread(now), sql`${senderSeatedOn(weddings.id)} = ${seat}`))
      .orderBy(asc(vendorEnquiries.updatedAt), asc(vendorEnquiries.id))
      .limit(places + READ_PAST_CAP)
      .as(name);
    return db.select().from(rows);
  };
  return unionAll(arm(true, limit, "seated"), arm(false, UNSEATED_READ, "unseated"));
};

const leastRecentlyTried = (a: WaitingEnquiry, b: WaitingEnquiry): number =>
  a.updatedAt.epochMilliseconds - b.updatedAt.epochMilliseconds || (a.id < b.id ? -1 : 1);

/**
 * The open email enquiries whose email is still owed and due by `now`, least
 * recently tried first, on live weddings, to listings that {@link mayEmail}
 * lets be emailed: those for a run of up to `limit`, and {@link READ_PAST_CAP}
 * more. Reads `vendor_enquiries_email_due_idx` in order.
 */
export const owedEmailsQuery = (db: Db, now: Temporal.Instant, limit: number) =>
  db
    .select({
      ...dueColumns,
      emailCarriesAddress: vendorEnquiries.emailCarriesAddress,
    })
    .from(vendorEnquiries)
    .innerJoin(directoryVendors, itsListing)
    .innerJoin(weddings, liveWedding)
    .where(owedAnEmail(now))
    .orderBy(asc(vendorEnquiries.updatedAt), asc(vendorEnquiries.id))
    .limit(limit + READ_PAST_CAP);

const emailPair = (row: DueEnquiry): string | null =>
  row.senderMade && row.emailedAt === null && row.vendorEmail && row.pendingBody !== null
    ? JSON.stringify([row.createdBy, row.directoryVendorId])
    : null;

const firstOfEachPair = <Row extends DueEnquiry>(inOrder: readonly Row[]): Row[] => {
  const taken = new Set<string>();
  return inOrder.filter((row) => {
    const pair = emailPair(row);
    if (pair === null) return true;
    if (taken.has(pair)) return false;
    taken.add(pair);
    return true;
  });
};

interface LaneCount {
  readonly cap: number;
  readonly read: number;
  readonly held: number;
  readonly taken: number;
}

const leavesNone = ({ cap, read, taken }: LaneCount): boolean =>
  taken < cap && read < cap + READ_PAST_CAP;

const logWhatIsLeft = (
  now: Temporal.Instant,
  handOffs: LaneCount,
  emails: LaneCount,
): Effect.Effect<void, never, DbService> =>
  Effect.gen(function* () {
    if (leavesNone(handOffs) && leavesNone(emails)) return;
    const db = yield* DbService;
    const counting = () =>
      db
        .select({ n: count() })
        .from(vendorEnquiries)
        .innerJoin(directoryVendors, itsListing)
        .innerJoin(weddings, liveWedding);
    const [[waiting], [owed]] = yield* dbQuery(() =>
      commitBatchResults(db, [
        counting().where(waitingForThread(now)),
        counting().where(owedAnEmail(now)),
      ]),
    ).pipe(Effect.map((results) => results as [[{ n: number }], [{ n: number }]]));
    const handOffsLeft = waiting.n - handOffs.taken;
    const emailsLeft = owed.n - emails.taken;
    if (handOffsLeft + emailsLeft === 0) return;
    yield* Effect.logInfo(
      "cire.claimReview: the run hit a per-run cap; the rest wait for a later run",
      {
        handOffCap: handOffs.cap,
        handOffsLeft,
        handOffsHeld: handOffs.held,
        emailCap: emails.cap,
        emailsLeft,
        emailsHeld: emails.held,
      },
    );
  }).pipe(
    Effect.catchDefect((cause) =>
      Effect.logWarning("cire.claimReview: what a capped run leaves could not be counted", {
        reason: String(cause),
      }),
    ),
  );

const pacer = (pauseMs: number): Effect.Effect<void> => {
  let nextStart = 0;
  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const start = Math.max(now, nextStart);
    nextStart = start + pauseMs;
    if (start > now) yield* Effect.sleep(start - now);
  });
};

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

interface SentAsEmail {
  readonly accepted: number;
  readonly refused: readonly RecordedEmail[];
}

const sendAsEmail = (
  free: readonly DueEnquiry[],
  owed: readonly OwedEnquiry[],
  delivery: EmailOnlyDelivery | undefined,
  itsTurn: Effect.Effect<void>,
): Effect.Effect<SentAsEmail, never, DbService> =>
  Effect.gen(function* () {
    const db = yield* DbService;
    const now = Temporal.Now.instant();
    const claimUntil = emailClaimUntil(now);
    const recordOfClaimed = (sends: readonly Sendable[]) =>
      lateEmailRecord(
        db,
        sql`${inArray(vendorEnquiries.id, jsonEachIn(sends.map((s) => s.row.id)))} AND ${eq(vendorEnquiries.emailDueAt, claimUntil)}`,
        now,
      );

    const claimStands = (id: string) =>
      dbQuery(() =>
        db
          .select({ id: vendorEnquiries.id })
          .from(vendorEnquiries)
          .where(and(eq(vendorEnquiries.id, id), eq(vendorEnquiries.emailDueAt, claimUntil)))
          .all(),
      ).pipe(
        Effect.map((held) => (held.length > 0 ? "stands" : "withdrawn")),
        Effect.catchDefect((cause) =>
          Effect.logError(
            "cire.claimReview: whether an enquiry still stands could not be read; its email waits for a later run",
            { reason: String(cause) },
          ).pipe(Effect.as("unread" as const)),
        ),
      );

    const unsendable = owed.filter((row) => !row.vendorEmail || row.pendingBody === null);
    const owedLeft = owed.filter((row) => !unsendable.includes(row));
    const wantsAddress = (row: OwedEnquiry) => row.emailCarriesAddress && row.senderSeated;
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

    const claimed = <Row>(claim: BatchItem<"sqlite">, sends: readonly Sendable[]) =>
      sends.length > 0
        ? folded(() => commitBatchResults(db, [claim, recordOfClaimed(sends)]), []).pipe(
            Effect.map(([rows]) => (rows ?? []) as readonly Row[]),
          )
        : Effect.succeed([]);
    const claimedThreads = yield* claimed<{ id: string; emailedAt: Temporal.Instant | null }>(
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
            or(isNull(vendorEnquiries.handoffUntil), lte(vendorEnquiries.handoffUntil, now)),
            mayDeliver(now),
          ),
        )
        .returning({ id: vendorEnquiries.id, emailedAt: vendorEnquiries.emailedAt }),
      threads,
    );
    const claimedOwed = yield* claimed<{ id: string; emailAttempts: number }>(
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
            mayEmail(now),
          ),
        )
        .returning({ id: vendorEnquiries.id, emailAttempts: vendorEnquiries.emailAttempts }),
      owedSends,
    );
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
              Effect.gen(function* () {
                yield* itsTurn;
                const claim = yield* claimStands(s.row.id);
                if (claim !== "stands") return claim;
                return yield* delivery.sendEmail(
                  emailOnlyEnquiry({
                    to: s.to,
                    vendorName: s.row.vendorName,
                    weddingName: s.row.weddingName,
                    message: s.message,
                    details: storedDetails(s.row),
                    coupleEmail: s.coupleEmail,
                  }),
                );
              }).pipe(
                Effect.catchDefect((cause) =>
                  Effect.logError("cire.claimReview: an enquiry could not be sent as an email", {
                    reason: String(cause),
                  }).pipe(Effect.as<EmailOutcome>("unknown")),
                ),
                Effect.map((outcome) => ({ id: s.row.id, outcome })),
              ),
            { concurrency: 5 },
          )
        : [];
    const accepted = outcomes.filter((o) => o.outcome === "taken").map((o) => o.id);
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
                takesAcceptedEmail(claimUntil),
              ),
            )
            .run(),
        undefined,
      );
    }

    const lastTries = outcomes
      .filter(
        ({ id, outcome }) =>
          (outcome === "refused" || outcome === "unknown") &&
          (attemptsOf.get(id) ?? 0) >= EMAIL_ATTEMPTS,
      )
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
        yield* Effect.logError(
          "cire.claimReview: vendor enquiry emails could not be sent and are no longer tried",
          {
            enquiries: givenUp,
          },
        );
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
        "cire.claimReview: vendor enquiries cannot be sent as an email yet; left for a later run",
        { enquiries: waiting.length, deliveryWired: delivery !== undefined },
      );
    }

    return {
      accepted: accepted.length,
      refused: outcomes
        .filter(({ outcome }) => outcome === "refused" || outcome === "unread")
        .map((o) => ({ enquiryId: o.id, emailAt: now })),
    };
  }).pipe(Effect.withSpan("cire.claimReview.sendAsEmail"));

interface ClaimedHandoff {
  readonly id: string;
  readonly pendingBody: string | null;
  readonly handoffChatId: string | null;
  readonly emailedAt: Temporal.Instant | null;
}

const handOff = (
  zap: ZapChatClient,
  row: DueEnquiry,
  { held, handoffUntil }: { held: ClaimedHandoff; handoffUntil: Temporal.Instant },
  mail: VendorMail | undefined,
): Effect.Effect<{ delivered: boolean; refused: RecordedEmail | null }, never, DbService> =>
  Effect.gen(function* () {
    const { pendingBody, handoffChatId, emailedAt } = held;
    const to = mail && emailedAt === null ? row.vendorEmail : null;
    const handedOff = yield* flushBufferedEnquiry(zap, {
      id: row.id,
      createdBy: row.createdBy,
      pendingBody,
      handoffChatId,
      handoffUntil,
      weddingName: row.weddingName,
      willEmail: Boolean(to),
      checksClaim: true,
    });
    if (!handedOff?.emailAt || !mail || !to || pendingBody === null) {
      return { delivered: handedOff !== null, refused: null };
    }
    const outcome = yield* emailOpenedChat(mail.sendEmail, row.id, {
      to,
      vendorName: row.vendorName,
      weddingName: row.weddingName,
      message: asZapMessage(pendingBody),
      details: storedDetails(row),
      enquiriesUrl: mail.enquiriesUrl,
    }).pipe(
      Effect.catchDefect((cause) =>
        Effect.logError("cire.claimReview: a vendor could not be told of an enquiry").pipe(
          Effect.annotateLogs({ enquiryId: row.id, reason: String(cause) }),
          Effect.as<EmailOutcome>("unknown"),
        ),
      ),
    );
    return {
      delivered: true,
      refused: outcome === "refused" ? { enquiryId: row.id, emailAt: handedOff.emailAt } : null,
    };
  });

const withASenderHere = (
  resolve: OsnProfileDisplayResolver | undefined,
  seated: readonly DueEnquiry[],
  unseated: readonly DueEnquiry[],
): Effect.Effect<DueEnquiry[], never, DbService> =>
  Effect.gen(function* () {
    const senders = [...new Set(seated.map((row) => row.createdBy))];
    const present =
      senders.length > 0 ? yield* havingAProfile(resolve, senders) : new Set<string>();
    const kept = seated.filter((row) => present?.has(row.createdBy));
    const left = [...unseated, ...seated.filter((row) => !kept.includes(row))];
    if (left.length === 0) return kept;

    yield* Effect.logWarning(
      "cire.claimReview: a waiting enquiry's sender has no seat on the wedding that reads enquiries, or osn-api did not say that they have a profile; left for a later run",
      {
        enquiries: left.length,
        withoutASeat: unseated.length,
        osnAnswered: present !== null,
        due: seated.length + unseated.length,
      },
    );
    const db = yield* DbService;
    yield* dbQuery(() =>
      db
        .update(vendorEnquiries)
        .set({ updatedAt: Temporal.Now.instant() })
        .where(
          and(
            inArray(vendorEnquiries.id, jsonEachIn(left.map((row) => row.id))),
            isNull(vendorEnquiries.zapChatId),
          ),
        )
        .run(),
    ).pipe(Effect.catchDefect(() => Effect.void));
    return kept;
  }).pipe(Effect.withSpan("cire.claimReview.withASenderHere"));

const claimHandoffs = (
  ids: readonly string[],
): Effect.Effect<
  { held: Map<string, ClaimedHandoff>; handoffUntil: Temporal.Instant },
  never,
  DbService
> =>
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
            senderSeated,
            mayDeliver(now),
          ),
        )
        .returning({
          id: vendorEnquiries.id,
          pendingBody: vendorEnquiries.pendingBody,
          handoffChatId: vendorEnquiries.handoffChatId,
          emailedAt: vendorEnquiries.emailedAt,
        })
        .all(),
    ).pipe(
      Effect.catchDefect((cause) =>
        Effect.logError("cire.claimReview: buffered enquiries could not be claimed for hand-off", {
          reason: String(cause),
        }).pipe(Effect.as([] as ClaimedHandoff[])),
      ),
    );
    return { held: new Map(claimed.map((claim) => [claim.id, claim])), handoffUntil };
  });

export const claimReviewService = {
  /**
   * `zap` null (vendor chat not configured) skips the hand-off and leaves
   * every enquiry buffered for a run that has it.
   *
   * While the restore's stop stands or cannot be read (`restoreStop`), the run
   * hands over and emails no enquiry: until the replay has run, a restored
   * enquiry can be to a listing that was deleted. The operators are still told
   * of the claims that wait.
   */
  sweep(
    zap: ZapChatClient | null,
    options: ClaimReviewSweepOptions = {},
  ): Effect.Effect<ClaimReviewSweepResult, ClaimReviewSweepError, DbService> {
    const limit = options.limit ?? HANDOFFS_PER_RUN;
    const owedEmailLimit = options.owedEmailLimit ?? OWED_EMAILS_PER_RUN;
    const itsTurn = pacer(options.emailPauseMs ?? 0);
    const inTurn = (send: VendorMail["sendEmail"]): VendorMail["sendEmail"] => {
      const timed = timedSender(send);
      return (msg) => itsTurn.pipe(Effect.andThen(timed(msg)));
    };
    const vendorMail = options.vendorMail && {
      ...options.vendorMail,
      sendEmail: inTurn(options.vendorMail.sendEmail),
    };
    const emailOnly = options.emailOnly && {
      ...options.emailOnly,
      sendEmail: timedSender(options.emailOnly.sendEmail),
    };
    return Effect.gen(function* () {
      const db = yield* DbService;

      const now = Temporal.Now.instant();
      const [waiting, [counted], owed] = yield* Effect.all(
        [
          dbQuery(() => waitingEnquiriesQuery(db, now, limit).all()),
          dbQuery(() =>
            db
              .select({
                n: count(),
                oldest: sql<number | null>`min(${directoryVendors.reviewRequestedAt})`.mapWith(
                  Number,
                ),
              })
              .from(directoryVendors)
              .where(gt(directoryVendors.reviewOrgId, ""))
              .all(),
          ),
          dbQuery(() => owedEmailsQuery(db, now, owedEmailLimit).all()),
        ],
        { concurrency: 3 },
      ).pipe(
        Effect.catchDefect((e) => Effect.fail(new ClaimReviewSweepError({ reason: String(e) }))),
      );

      const pending = counted?.n ?? 0;
      if (pending > 0) {
        yield* Effect.logWarning("cire.claimReview: vendor claims awaiting operator review", {
          pending,
        });
        if (options.alertOperator) {
          const oldestMs = counted?.oldest != null ? counted.oldest * 1000 : now.epochMilliseconds;
          const oldestWaitingDays = Math.max(
            0,
            Math.floor((now.epochMilliseconds - oldestMs) / DAY_MS),
          );
          yield* withinEmailTime(
            options.alertOperator({ pending, oldestWaitingDays }),
            "vendor-claim-review-pending",
            undefined,
          ).pipe(Effect.withSpan("cire.claimReview.alertOperator"));
        }
      }

      const stop = yield* restoreStopState({
        ...(options.restoreStop ?? { bucket: undefined, deployed: false }),
        nowMs: now.epochMilliseconds,
      });
      if (stop.stopped) {
        yield* stop.ageDays === null
          ? Effect.logError("vendor enquiries paused by the restore stop")
          : Effect.logWarning("vendor enquiries paused by the restore stop", {
              age_days: stop.ageDays,
            });
        return { handedOff: 0, pending };
      }

      const seated = waiting.filter((row) => row.senderSeated);
      const mayGo = firstOfEachPair([
        ...seated.toSorted(leastRecentlyTried),
        ...waiting.filter((row) => !row.senderSeated).toSorted(leastRecentlyTried),
      ]);
      const candidates = [
        ...mayGo.filter((row) => row.senderSeated).slice(0, limit),
        ...mayGo.filter((row) => !row.senderSeated).slice(0, UNSEATED_READ),
      ];
      const orgs = [
        ...new Set(candidates.flatMap((row) => (row.ownerOrgId ? [row.ownerOrgId] : []))),
      ];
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
      const byEmail = (row: DueEnquiry) => routesByEmail(gateOf(row));
      const unseated = candidates.filter((row) => !row.senderSeated && !byEmail(row));
      const due = candidates
        .filter((row) => !unseated.includes(row))
        .toSorted(leastRecentlyTried)
        .slice(0, limit);
      const owedMayGo = firstOfEachPair(owed);
      yield* logWhatIsLeft(
        now,
        {
          cap: limit,
          read: seated.length,
          held: waiting.length - mayGo.length,
          taken: due.length,
        },
        {
          cap: owedEmailLimit,
          read: owed.length,
          held: owed.length - owedMayGo.length,
          taken: Math.min(owedMayGo.length, owedEmailLimit),
        },
      );
      const free = due.filter(byEmail);
      const forThreads = due.filter((row) => !byEmail(row));
      const deliverable = zap
        ? yield* withASenderHere(options.resolveDisplays, forThreads, unseated)
        : [];
      const fallback = (zap ? deliverable : forThreads).filter(
        (row) => gateOf(row) === "unavailable",
      ).length;
      if (fallback > 0) {
        yield* Effect.logError(
          "cire.claimReview: billing could not answer; handing enquiries to their threads as for a subscriber",
          { enquiries: fallback },
        );
      }

      const claimed =
        deliverable.length > 0 ? yield* claimHandoffs(deliverable.map((row) => row.id)) : null;
      const mine = deliverable.flatMap((row) => {
        const held = claimed?.held.get(row.id);
        return claimed && held
          ? [{ row, claim: { held, handoffUntil: claimed.handoffUntil } }]
          : [];
      });
      const outcomes = zap
        ? yield* Effect.forEach(
            mine,
            ({ row, claim }) =>
              handOff(zap, row, claim, vendorMail).pipe(
                Effect.map((outcome) => ({ ...outcome, row })),
              ),
            { concurrency: 5 },
          )
        : [];

      const written = new Set(
        [...free, ...outcomes.filter((o) => o.delivered).map((o) => o.row)].map(emailPair),
      );
      written.delete(null);
      const isWritten = (row: DueEnquiry) => written.has(emailPair(row));
      const emails = [
        ...owedMayGo.filter((row) => !isWritten(row)),
        ...owedMayGo.filter(isWritten),
      ].slice(0, owedEmailLimit);
      const { accepted: emailed, refused } =
        free.length + emails.length > 0
          ? yield* sendAsEmail(free, emails, emailOnly, itsTurn)
          : { accepted: 0, refused: [] };
      yield* releaseRefused([
        ...refused,
        ...outcomes.flatMap((outcome) => (outcome.refused ? [outcome.refused] : [])),
      ]);

      if (!zap) {
        if (forThreads.length > 0) {
          yield* Effect.logWarning(
            "cire.claimReview: waiting enquiries not delivered: vendor chat is not configured",
            {
              due: forThreads.length,
            },
          );
        }
        return { handedOff: 0, pending };
      }

      const handedOff = outcomes.filter((outcome) => outcome.delivered).length;
      const failed = outcomes.length - handedOff;
      yield* Effect.sync(() => {
        if (handedOff > 0) metricVendorClaimReview("handed_off", handedOff);
        if (failed > 0) metricVendorClaimReview("handoff_error", failed);
        for (const { row } of mine) {
          metricEnquiryRouting(gateOf(row) === "unavailable" ? "fallback" : "thread", "handoff");
        }
      });

      yield* Effect.logInfo("cire.claimReview: sweep complete", {
        handedOff,
        failed,
        emailed,
        pending,
      });
      return { handedOff, pending };
    }).pipe(Effect.withSpan("cire.claimReview.sweep"));
  },
};
