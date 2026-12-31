import { timingSafeEqualString } from "@shared/crypto/timing-safe";
import {
  decodeReplayCursor,
  type DeletionRecordBucket,
  encodeReplayCursor,
} from "@shared/db-utils/deletion-replay";
import { checkReplayWindow } from "@shared/db-utils/replay-engine";
import type { RateLimiterBackend } from "@shared/rate-limit";
import { Temporal } from "@shared/temporal";
import { Effect, Option, Schema } from "effect";
import { Elysia, type HTTPHeaders } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { getClientIp, isUnresolvedIp } from "../lib/client-ip";
import { type RunSecret, runSecretFor } from "../lib/run-secret";
import { metricDeletionReplayBearerRefused } from "../metrics";
import { runCire } from "../observability";
import {
  CIRE_REPLAY_RELEASE_MAX,
  releaseCireHolds,
  replayCireRecords,
} from "../services/deletion-replay";

/** The shortest secret the route accepts; a shorter one leaves it off (501). */
export const MIN_DELETION_REPLAY_SECRET_LENGTH = 32;

const PREFIX = "/internal/deletion-records";

const Ms = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 9_999_999_999_999 }),
);

const ReplayBody = Schema.Struct({
  since: Ms,
  restoredAt: Ms,
  run: Ms,
  dryRun: Schema.Boolean,
  cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(80))),
});

const ReleaseBody = Schema.Struct({
  release: Schema.Array(Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(CIRE_REPLAY_RELEASE_MAX),
  ),
  dryRun: Schema.Boolean,
});

const decodeBody = Schema.decodeUnknownOption(Schema.Union([ReplayBody, ReleaseBody]), {
  onExcessProperty: "error",
});

export interface DeletionReplayRouteOptions {
  /** The bearer the operator presents; absent, or too short, every call answers 501. */
  readonly secret: RunSecret;
  /** The `DELETION_RECORDS` bucket; null where none is bound, and every call answers 501. */
  readonly bucket: DeletionRecordBucket | null;
  /** Per-IP limiter a refused bearer spends (fail-closed on an unresolved IP). */
  readonly limiter: RateLimiterBackend;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so each seat that goes is queued for it. */
  readonly aiExpected: boolean;
  /** Whether the Musubi support Worker is expected here (`supportExpected`), so each person a finished erasure ended is queued for it. */
  readonly supportExpected: boolean;
}

type SetStatus = { status?: number | string; headers: HTTPHeaders };

const refuse = <A>(set: SetStatus, status: number, body: A): A => {
  set.status = status;
  return body;
};

/**
 * The operator's replay of cire-api's deletion records after a restore of
 * `cire-db`, one bounded call at a time: `POST /internal/deletion-records/replay`.
 * `services/deletion-replay.ts` holds the rules; this route checks who calls
 * and what they send, and answers counts.
 *
 * **Who may call it.** A bearer secret, `CIRE_DELETION_REPLAY_SECRET`, compared
 * in constant time with the whole `Authorization` header. The operator puts a
 * fresh one on the Worker for a run and deletes it after; absent, or shorter
 * than {@link MIN_DELETION_REPLAY_SECRET_LENGTH} characters, the route answers
 * 501, never opens. It is read from each request's `env`, because an isolate
 * keeps its app across a secret put or deleted. Only a refused caller spends
 * the per-IP limiter, as on the operator's erasure. Mounted before the CSRF
 * origin guard: the call comes from a terminal, with no browser `Origin`.
 *
 * **What it takes.** One of two JSON bodies, decoded with Effect Schema and
 * refusing a field neither names. A replay call: `since` (the restore point,
 * unix milliseconds), `restoredAt` (when the restore finished: the window
 * ends there), `run` (names the run's operator list), `dryRun` (decide and
 * count, write nothing) and `cursor` (where the last call stopped, absent on
 * a run's first call). A release call: `release` (the hold keys
 * `operator/holds.json` names, at most {@link CIRE_REPLAY_RELEASE_MAX}, none
 * repeated) and `dryRun`.
 *
 * **Refusals, in order**, each before the bucket or the database is read: a
 * body neither shape takes (422); the secret off (501); a bearer missing or
 * wrong (401, or 429 with `retry-after: 60` once its address has spent the
 * limiter, or when its address cannot be resolved; each counted on
 * `cire.deletion.replay.bearer_refusals` by `result` alone); no bucket bound (501
 * `no_bucket`); a window out of bounds (400
 * `bad_restore_point`, `bad_restored_at`), a cursor that is not one (400
 * `bad_cursor`) or a repeated key (400 `bad_release`). Then a live replay
 * call without the sweep stop answers 409 `sweeps_not_stopped`, a window
 * larger than one call reads 409 `window_too_large` with its size, and a
 * cursor whose record is no longer in the window 409 `window_changed`. A
 * bucket that fails answers 503 `bucket_unavailable`; anything else 500
 * `internal`.
 *
 * Every answer is `no-store` and holds counts, flags and fixed tokens, and
 * the cursor; never an id or a hold key. Logs carry counts and error tags.
 */
export const createInternalDeletionReplayRoutes = (
  db: Db,
  { secret: runSecret, bucket, limiter, aiExpected, supportExpected }: DeletionReplayRouteOptions,
) =>
  new Elysia({ prefix: PREFIX }).post(
    "/replay",
    { parse: () => ({}) },
    async ({ request, set }) => {
      set.headers["cache-control"] = "no-store";

      const raw: unknown = await request.json().catch(() => undefined);
      const decoded = decodeBody(raw);
      if (Option.isNone(decoded)) return refuse(set, 422, { error: "invalid_request" });
      const body = decoded.value;

      const secret = runSecretFor(runSecret, request);
      if (!secret || secret.length < MIN_DELETION_REPLAY_SECRET_LENGTH) {
        return refuse(set, 501, { error: "The deletion replay is off on this instance" });
      }
      const presented = request.headers.get("authorization");
      if (presented === null || !timingSafeEqualString(presented, `Bearer ${secret}`)) {
        const ip = getClientIp(request.headers);
        if (isUnresolvedIp(ip) || !(await limiter.check(ip))) {
          metricDeletionReplayBearerRefused("limited");
          set.headers["retry-after"] = "60";
          return refuse(set, 429, { error: "Too many requests" });
        }
        metricDeletionReplayBearerRefused("unauthorised");
        return refuse(set, 401, { error: "Unauthorized" });
      }
      if (bucket === null) return refuse(set, 501, { error: "no_bucket" });

      const nowMs = Temporal.Now.instant().epochMilliseconds;
      const failed = (tag: string) =>
        Effect.logError("deletion replay call failed").pipe(
          Effect.annotateLogs({ tag }),
          Effect.as(
            tag === "ReplayStoreError"
              ? refuse(set, 503, { error: "bucket_unavailable" })
              : refuse(set, 500, { error: "internal" }),
          ),
        );
      const settle = <A, E extends { readonly _tag: string }>(
        effect: Effect.Effect<A, E, DbService>,
      ) =>
        runCire(
          effect.pipe(
            Effect.provideService(DbService, db),
            Effect.catch((error) => failed(error._tag)),
            Effect.catchDefect(() => failed("defect")),
          ),
        );

      if ("release" in body) {
        if (new Set(body.release).size !== body.release.length) {
          return refuse(set, 400, { error: "bad_release" });
        }
        return settle(
          releaseCireHolds({ bucket, keys: body.release, nowMs, dryRun: body.dryRun }).pipe(
            Effect.map((answer) => ({ ok: true as const, dryRun: body.dryRun, ...answer })),
          ),
        );
      }

      const outOfBounds = checkReplayWindow({
        since: body.since,
        restoredAt: body.restoredAt,
        nowMs,
      });
      if (outOfBounds === "restore_point") return refuse(set, 400, { error: "bad_restore_point" });
      if (outOfBounds === "restored_at") return refuse(set, 400, { error: "bad_restored_at" });
      let cursor: string | null = null;
      if (body.cursor !== undefined) {
        cursor = decodeReplayCursor(body.cursor);
        if (cursor === null) return refuse(set, 400, { error: "bad_cursor" });
      }

      return settle(
        replayCireRecords({
          bucket,
          sinceMs: body.since,
          untilMs: body.restoredAt,
          run: body.run,
          dryRun: body.dryRun,
          cursor,
          nowMs,
          aiExpected,
          supportExpected,
        }).pipe(
          Effect.map((answer) => ({
            ok: true as const,
            dryRun: body.dryRun,
            done: answer.done,
            cursor: answer.cursor === null ? null : encodeReplayCursor(answer.cursor),
            records: answer.records,
            unreadable: answer.unreadable,
            counts: answer.counts,
            holdsPlaced: answer.holdsPlaced,
            held: answer.held,
            operatorList: answer.operatorList,
            holdsList: answer.holdsList,
            sweepsStopped: answer.sweepsStopped,
            sessionsEnded: answer.sessionsEnded,
            householdSessionsEnded: answer.householdSessionsEnded,
            accountEmailsCleared: answer.accountEmailsCleared,
          })),
          Effect.catchTag("ReplayWindowTooLarge", (error) =>
            Effect.logError("deletion replay window too large").pipe(
              Effect.annotateLogs({ records: error.records }),
              Effect.as(refuse(set, 409, { error: "window_too_large", records: error.records })),
            ),
          ),
          Effect.catchTag("SweepsNotStopped", () =>
            Effect.succeed(refuse(set, 409, { error: "sweeps_not_stopped" })),
          ),
          Effect.catchTag("ReplayWindowChanged", () =>
            Effect.succeed(refuse(set, 409, { error: "window_changed" })),
          ),
        ),
      );
    },
  );
