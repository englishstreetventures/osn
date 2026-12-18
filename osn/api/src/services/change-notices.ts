import { accounts, changeNoticeRuns } from "@osn/db/schema";
import { Db } from "@osn/db/service";
import {
  type ChangeNoticeData,
  EmailError,
  EmailService,
  type SendEmailInput,
} from "@shared/email";
import type { Temporal } from "@shared/temporal";
import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { Cause, Data, type Duration, Effect, Exit, Option } from "effect";

import { fromEpochSeconds, toDbDate, toEpochSeconds } from "../lib/clock";
import { metricChangeNoticeBatch, metricChangeNoticeEmails } from "../metrics";

/** The most addresses one call sends: one provider batch. */
export const CHANGE_NOTICE_BATCH_LIMIT = 100;

/** A key older than this, with a send not refused, is past what the provider remembers: 23 h of its 24. */
export const CHANGE_NOTICE_KEY_STALE_SECONDS = 23 * 60 * 60;

export class ChangeNoticeDbError extends Data.TaggedError("ChangeNoticeDbError")<{
  readonly cause: unknown;
}> {}

/** What a dry run reports: counts only. */
export interface ChangeNoticeCounts {
  readonly finished: boolean;
  /** Accounts in the audience the run has not passed yet. */
  readonly toSend: number;
  /** Accounts left out because their processing is restricted. */
  readonly skipped: number;
  readonly sentSoFar: number;
  readonly failedSoFar: number;
  /** Addresses in a batch the route will not send again without the operator. */
  readonly unconfirmed: number;
}

/** What one call of the run did. */
export type ChangeNoticeBatchOutcome =
  | { readonly kind: "finished"; readonly sentSoFar: number; readonly failedSoFar: number }
  | {
      readonly kind: "sent";
      readonly sent: number;
      readonly failed: number;
      readonly sentSoFar: number;
      readonly failedSoFar: number;
    }
  | { readonly kind: "busy" }
  | { readonly kind: "unconfirmed"; readonly count: number }
  | { readonly kind: "pending_exceeds_limit"; readonly count: number }
  | { readonly kind: "rate_limited" }
  | { readonly kind: "refused" }
  | { readonly kind: "unknown" };

/** One call of the run. */
export interface ChangeNoticeBatchRequest {
  readonly noticeId: string;
  /** The template's data, one object for every recipient, so it renders once. */
  readonly data: ChangeNoticeData;
  /** The most addresses this call may send, 1 to {@link CHANGE_NOTICE_BATCH_LIMIT}. */
  readonly limit: number;
  /** Send an `unconfirmed` batch again under a new key: some in it may get the notice twice. */
  readonly resendUnconfirmed: boolean;
  /** When the call runs. */
  readonly now: Temporal.Instant;
  /** How long the provider call may take before its outcome counts as unknown. */
  readonly timeout: Duration.Input;
  /** A fresh idempotency key. */
  readonly newKey: () => string;
}

const query = <A>(run: () => Promise<A>): Effect.Effect<A, ChangeNoticeDbError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new ChangeNoticeDbError({ cause }) });

/**
 * How long before the run started an account must have been created to be in
 * its audience. A sign-up takes its `created_at` before it commits, so without
 * a margin an account could commit after a batch was claimed and fall inside
 * it. An account created in that minute signed up under the page already live.
 */
export const CHANGE_NOTICE_AUDIENCE_MARGIN_SECONDS = 60;

const audienceCutoff = (startedAt: number) =>
  toDbDate(fromEpochSeconds(startedAt - CHANGE_NOTICE_AUDIENCE_MARGIN_SECONDS));

const inAudience = (startedAt: number) =>
  and(lte(accounts.createdAt, audienceCutoff(startedAt)), isNull(accounts.processingRestrictedAt));

const after = (cursor: string | null) => (cursor === null ? undefined : gt(accounts.id, cursor));

const cursorIs = (cursor: string | null) =>
  cursor === null ? isNull(changeNoticeRuns.cursor) : eq(changeNoticeRuns.cursor, cursor);

const CLEAR_PENDING = {
  pendingKey: null,
  pendingLast: null,
  pendingCount: null,
  pendingSince: null,
  pendingAttempts: null,
  pendingRefused: null,
  pendingState: null,
} as const;

/** Counts for a dry run. Reads only; writes nothing and sends nothing. */
export const changeNoticeCounts = (
  noticeId: string,
  at: Temporal.Instant,
): Effect.Effect<ChangeNoticeCounts, ChangeNoticeDbError, Db> =>
  Effect.gen(function* () {
    const { db } = yield* Db;
    const nowSec = toEpochSeconds(at);
    const [row] = yield* query(() =>
      db.select().from(changeNoticeRuns).where(eq(changeNoticeRuns.noticeId, noticeId)).limit(1),
    );
    const finished = row?.finishedAt !== null && row?.finishedAt !== undefined;
    const cursor = row?.cursor ?? null;
    const startedAt = row?.startedAt ?? nowSec;
    const passed = cursor === null ? sql`0` : sql`${accounts.id} <= ${cursor}`;
    const [counts] = yield* query(() =>
      db
        .select({
          toSend:
            sql<number>`coalesce(sum(case when ${accounts.processingRestrictedAt} is null and not (${passed}) then 1 else 0 end), 0)`.mapWith(
              Number,
            ),
          skipped:
            sql<number>`coalesce(sum(case when ${accounts.processingRestrictedAt} is not null then 1 else 0 end), 0)`.mapWith(
              Number,
            ),
        })
        .from(accounts)
        .where(lte(accounts.createdAt, audienceCutoff(startedAt))),
    );
    const stale =
      row?.pendingKey != null &&
      nowSec - (row.pendingSince ?? nowSec) > CHANGE_NOTICE_KEY_STALE_SECONDS &&
      (row.pendingAttempts ?? 0) > (row.pendingRefused ?? 0);
    const unconfirmed =
      row?.pendingKey != null && (row.pendingState === "unconfirmed" || stale)
        ? (row.pendingCount ?? 0)
        : 0;
    return {
      finished,
      toSend: finished ? 0 : (counts?.toSend ?? 0),
      skipped: counts?.skipped ?? 0,
      sentSoFar: row?.sent ?? 0,
      failedSoFar: row?.failed ?? 0,
      unconfirmed,
    };
  }).pipe(
    Effect.withSpan("change_notice.dry_run", { attributes: { "change_notice.id": noticeId } }),
  );

type Answer =
  | { readonly kind: "accepted"; readonly accepted: number; readonly refused: number }
  | { readonly kind: "unconfirmed"; readonly status: number }
  | { readonly kind: "busy"; readonly status: number }
  | { readonly kind: "rate_limited"; readonly status: number | undefined }
  | { readonly kind: "refused"; readonly status: number | undefined }
  | { readonly kind: "unknown"; readonly status: number | undefined };

function readAnswer(
  exit: Exit.Exit<
    Option.Option<{ readonly accepted: number; readonly refused: number }>,
    EmailError
  >,
): Answer {
  if (Exit.isSuccess(exit)) {
    return Option.isSome(exit.value)
      ? { kind: "accepted", ...exit.value.value }
      : { kind: "unknown", status: undefined };
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isNone(failure)) return { kind: "unknown", status: undefined };
  const error = failure.value;
  if (error.status === 409) {
    return error.providerError === "invalid_idempotent_request"
      ? { kind: "unconfirmed", status: 409 }
      : { kind: "busy", status: 409 };
  }
  if (error.reason === "rate_limited" || error.status === 429) {
    return { kind: "rate_limited", status: error.status };
  }
  if (error.reason === "render_failed") return { kind: "refused", status: undefined };
  if (error.status !== undefined && error.status >= 400 && error.status < 500) {
    return { kind: "refused", status: error.status };
  }
  if (error.reason === "dispatch_failed" && error.status === undefined) {
    return { kind: "refused", status: undefined };
  }
  return { kind: "unknown", status: error.status };
}

/**
 * One call of the run: claims the next batch, or takes up the batch in hand,
 * sends it under its key, and moves the run by what the provider answered.
 */
export const sendChangeNoticeBatch = (
  request: ChangeNoticeBatchRequest,
): Effect.Effect<ChangeNoticeBatchOutcome, ChangeNoticeDbError, Db | EmailService> =>
  Effect.gen(function* () {
    const { noticeId, limit } = request;
    const nowSec = toEpochSeconds(request.now);
    const { db } = yield* Db;
    const mailer = yield* EmailService;
    const send = mailer.sendKeyedBatch;
    if (send === undefined) return { kind: "refused" } as const;
    const ofNotice = eq(changeNoticeRuns.noticeId, noticeId);

    const [row] = yield* query(() =>
      db
        .insert(changeNoticeRuns)
        .values({ noticeId, startedAt: nowSec })
        .onConflictDoUpdate({
          target: changeNoticeRuns.noticeId,
          set: { noticeId: sql`excluded.notice_id` },
        })
        .returning(),
    );
    if (row === undefined) return yield* Effect.die("the run's row was neither written nor read");
    if (row.finishedAt !== null) {
      return { kind: "finished", sentSoFar: row.sent, failedSoFar: row.failed } as const;
    }

    let key: string;
    let last: string;
    let count: number;
    let recipients: ReadonlyArray<{ readonly id: string; readonly email: string }>;
    let resending = false;

    const inHand = row.pendingKey;
    if (inHand !== null) {
      count = row.pendingCount ?? 0;
      if (count > limit) return { kind: "pending_exceeds_limit", count } as const;
      const stale =
        nowSec - (row.pendingSince ?? nowSec) > CHANGE_NOTICE_KEY_STALE_SECONDS &&
        (row.pendingAttempts ?? 0) > (row.pendingRefused ?? 0);
      if (row.pendingState === "unconfirmed" || stale) {
        if (row.pendingState !== "unconfirmed" && !request.resendUnconfirmed) {
          const marked = yield* query(() =>
            db
              .update(changeNoticeRuns)
              .set({ pendingState: "unconfirmed" })
              .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, inHand)))
              .returning({ noticeId: changeNoticeRuns.noticeId }),
          );
          if (marked.length === 0) return { kind: "busy" } as const;
        }
        if (!request.resendUnconfirmed) {
          metricChangeNoticeBatch("unconfirmed");
          yield* Effect.logWarning("change notice batch unconfirmed").pipe(
            Effect.annotateLogs({ notice_id: noticeId, result: "unconfirmed", count }),
          );
          return { kind: "unconfirmed", count } as const;
        }
        const fresh = request.newKey();
        const rekeyed = yield* query(() =>
          db
            .update(changeNoticeRuns)
            .set({
              pendingKey: fresh,
              pendingSince: nowSec,
              pendingAttempts: 1,
              pendingRefused: 0,
              pendingState: "open",
            })
            .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, inHand)))
            .returning({ noticeId: changeNoticeRuns.noticeId }),
        );
        if (rekeyed.length === 0) return { kind: "busy" } as const;
        resending = true;
        yield* Effect.logWarning("change notice batch sent again under a new key").pipe(
          Effect.annotateLogs({ notice_id: noticeId, count }),
        );
        key = fresh;
      } else {
        const bumped = yield* query(() =>
          db
            .update(changeNoticeRuns)
            .set({ pendingAttempts: sql`${changeNoticeRuns.pendingAttempts} + 1` })
            .where(
              and(
                ofNotice,
                eq(changeNoticeRuns.pendingKey, inHand),
                eq(changeNoticeRuns.pendingAttempts, row.pendingAttempts ?? 0),
              ),
            )
            .returning({ noticeId: changeNoticeRuns.noticeId }),
        );
        if (bumped.length === 0) return { kind: "busy" } as const;
        key = inHand;
      }
      last = row.pendingLast ?? "";
      const pendingLast = last;
      recipients = yield* query(() =>
        db
          .select({ id: accounts.id, email: accounts.email })
          .from(accounts)
          .where(and(after(row.cursor), lte(accounts.id, pendingLast), inAudience(row.startedAt)))
          .orderBy(asc(accounts.id))
          .limit(resending ? CHANGE_NOTICE_BATCH_LIMIT : count + 1),
      );
      if (!resending && recipients.length > count) {
        const marked = yield* query(() =>
          db
            .update(changeNoticeRuns)
            .set({ pendingState: "unconfirmed" })
            .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, key)))
            .returning({ noticeId: changeNoticeRuns.noticeId }),
        );
        if (marked.length === 0) return { kind: "busy" } as const;
        metricChangeNoticeBatch("unconfirmed");
        yield* Effect.logWarning("change notice batch unconfirmed").pipe(
          Effect.annotateLogs({ notice_id: noticeId, result: "grew", count }),
        );
        return { kind: "unconfirmed", count } as const;
      }
    } else {
      recipients = yield* query(() =>
        db
          .select({ id: accounts.id, email: accounts.email })
          .from(accounts)
          .where(and(after(row.cursor), inAudience(row.startedAt)))
          .orderBy(asc(accounts.id))
          .limit(limit),
      );
      const newest = recipients.at(-1);
      if (newest === undefined) {
        const done = yield* query(() =>
          db
            .update(changeNoticeRuns)
            .set({ finishedAt: nowSec, cursor: null })
            .where(
              and(
                ofNotice,
                isNull(changeNoticeRuns.pendingKey),
                isNull(changeNoticeRuns.finishedAt),
                cursorIs(row.cursor),
              ),
            )
            .returning({ sent: changeNoticeRuns.sent, failed: changeNoticeRuns.failed }),
        );
        const counts = done[0];
        if (counts === undefined) return { kind: "busy" } as const;
        yield* Effect.logInfo("change notice run finished").pipe(
          Effect.annotateLogs({
            notice_id: noticeId,
            sent_total: counts.sent,
            failed_total: counts.failed,
          }),
        );
        return { kind: "finished", sentSoFar: counts.sent, failedSoFar: counts.failed } as const;
      }
      key = request.newKey();
      last = newest.id;
      count = recipients.length;
      const claimed = yield* query(() =>
        db
          .update(changeNoticeRuns)
          .set({
            pendingKey: key,
            pendingLast: last,
            pendingCount: count,
            pendingSince: nowSec,
            pendingAttempts: 1,
            pendingRefused: 0,
            pendingState: "open",
          })
          .where(
            and(
              ofNotice,
              isNull(changeNoticeRuns.pendingKey),
              isNull(changeNoticeRuns.finishedAt),
              cursorIs(row.cursor),
            ),
          )
          .returning({ noticeId: changeNoticeRuns.noticeId }),
      );
      if (claimed.length === 0) return { kind: "busy" } as const;
    }

    const advance = (accepted: number, refused: number) =>
      query(() =>
        db
          .update(changeNoticeRuns)
          .set({
            cursor: last,
            sent: sql`${changeNoticeRuns.sent} + ${accepted}`,
            failed: sql`${changeNoticeRuns.failed} + ${refused}`,
            ...CLEAR_PENDING,
          })
          .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, key)))
          .returning({ sent: changeNoticeRuns.sent, failed: changeNoticeRuns.failed }),
      );

    if (recipients.length === 0) {
      const moved = yield* advance(0, 0);
      const counts = moved[0];
      return counts === undefined
        ? ({ kind: "busy" } as const)
        : ({
            kind: "sent",
            sent: 0,
            failed: 0,
            sentSoFar: counts.sent,
            failedSoFar: counts.failed,
          } as const);
    }

    const inputs: SendEmailInput[] = recipients.map((recipient) => ({
      template: "change-notice",
      to: recipient.email,
      data: request.data,
    }));
    const answer = readAnswer(
      yield* Effect.exit(
        send(inputs, { idempotencyKey: key }).pipe(Effect.timeoutOption(request.timeout)),
      ),
    );

    if (answer.kind === "accepted") {
      const moved = yield* advance(answer.accepted, answer.refused);
      const counts = moved[0];
      if (counts === undefined) return { kind: "busy" } as const;
      metricChangeNoticeBatch("sent");
      metricChangeNoticeEmails(answer.accepted, answer.refused);
      yield* Effect.logInfo("change notice batch sent").pipe(
        Effect.annotateLogs({
          notice_id: noticeId,
          accepted: answer.accepted,
          refused: answer.refused,
          sent_total: counts.sent,
        }),
      );
      return {
        kind: "sent",
        sent: answer.accepted,
        failed: answer.refused,
        sentSoFar: counts.sent,
        failedSoFar: counts.failed,
      } as const;
    }

    metricChangeNoticeBatch(answer.kind);
    yield* Effect.logWarning("change notice batch not sent").pipe(
      Effect.annotateLogs({
        notice_id: noticeId,
        result: answer.kind,
        status: answer.status ?? "none",
      }),
    );

    if (answer.kind === "unconfirmed") {
      const marked = yield* query(() =>
        db
          .update(changeNoticeRuns)
          .set({ pendingState: "unconfirmed" })
          .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, key)))
          .returning({ noticeId: changeNoticeRuns.noticeId }),
      );
      return marked.length === 0
        ? ({ kind: "busy" } as const)
        : ({ kind: "unconfirmed", count } as const);
    }
    if (answer.kind === "rate_limited" || answer.kind === "refused") {
      const allRefused = sql`${changeNoticeRuns.pendingRefused} + 1 = ${changeNoticeRuns.pendingAttempts}`;
      const unlessAllRefused = (column: SQLiteColumn) =>
        sql`CASE WHEN ${allRefused} THEN NULL ELSE ${column} END`;
      yield* query(() =>
        db
          .update(changeNoticeRuns)
          .set({
            pendingRefused: sql`CASE WHEN ${allRefused} THEN NULL ELSE ${changeNoticeRuns.pendingRefused} + 1 END`,
            pendingKey: unlessAllRefused(changeNoticeRuns.pendingKey),
            pendingLast: unlessAllRefused(changeNoticeRuns.pendingLast),
            pendingCount: unlessAllRefused(changeNoticeRuns.pendingCount),
            pendingSince: unlessAllRefused(changeNoticeRuns.pendingSince),
            pendingAttempts: unlessAllRefused(changeNoticeRuns.pendingAttempts),
            pendingState: unlessAllRefused(changeNoticeRuns.pendingState),
          })
          .where(and(ofNotice, eq(changeNoticeRuns.pendingKey, key))),
      );
      return { kind: answer.kind } as const;
    }
    return { kind: answer.kind } as const;
  }).pipe(
    Effect.withSpan("change_notice.send", { attributes: { "change_notice.id": request.noticeId } }),
  );
