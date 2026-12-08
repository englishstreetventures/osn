import { type Db, DbLive } from "@osn/db/service";
import {
  decodeReplayCursor,
  type DeletionRecordBucket,
  encodeReplayCursor,
  REPLAY_CURSOR_PATTERN,
  REPLAY_LOOKBACK_MS,
} from "@shared/db-utils/deletion-replay";
import { checkReplayWindow } from "@shared/db-utils/replay-engine";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { createAuthService, type AuthConfig } from "../services/auth";
import { releaseOsnHolds, REPLAY_RELEASE_MAX, replayOsnRecords } from "../services/deletion-replay";
import { createProfileService } from "../services/profile";

/** A shorter secret is treated as none: the route stays off. */
export const DELETION_REPLAY_SECRET_MIN_LENGTH = 32;

export interface DeletionReplayRouteConfig {
  /** `OSN_DELETION_REPLAY_SECRET`. Unset or under 32 characters, every call answers 501. */
  readonly secret: string | undefined;
  /** The `DELETION_RECORDS` bucket; null where none is bound, and every call answers 501. */
  readonly bucket: DeletionRecordBucket | null;
  readonly authConfig: AuthConfig;
}

export interface DeletionReplayRouteOptions {
  /** Unix milliseconds. */
  readonly now?: () => number;
}

const MS = t.Integer({ minimum: 0, maximum: 9_999_999_999_999 });

/** The answer to a refusal of the call's inputs; nothing was read or written. */
const badRequest = (set: { status?: number | string }, error: string) => {
  set.status = 400;
  return { error };
};

/**
 * `POST /internal/deletion-records/replay`: the operator's replay of osn-api's
 * deletion records after a restore of its database, one bounded call at a
 * time (`services/deletion-replay.ts` holds the rules). A replay call's body:
 * `since` (the restore point, unix milliseconds), `restoredAt` (when the
 * restore finished: the window ends there), `run` (names the run's operator
 * list), `dryRun` (decide and count, write nothing), `cursor` (where the last
 * call stopped) and `holdRequestsBefore` (the time of the latest withdrawal
 * whose record was lost, from the logs). A release call's body: `release`
 * (the hold keys the operator names) and `dryRun`.
 *
 * Refusals, in order, before the bucket or the database is read: Elysia's
 * schema (422); the secret (501 off, 401); no bucket (501); inputs out of
 * bounds or a malformed cursor (400). A live replay call then needs the
 * sweep stop in the bucket (409 `sweeps_not_stopped`). Every answer holds
 * counts, flags and fixed tokens: never an id or a key.
 */
export function createDeletionReplayRoutes(
  config: DeletionReplayRouteConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  runtime?: AppRuntime,
  options: DeletionReplayRouteOptions = {},
) {
  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const auth = createAuthService(config.authConfig);
  const profiles = createProfileService(auth);
  const now = options.now ?? (() => Date.now());

  return new Elysia({ prefix: "/internal/deletion-records" }).post(
    "/replay",
    async ({ body, headers, set }) => {
      set.headers["cache-control"] = "no-store";
      const refused = refuseWithoutBearerSecret(
        config.secret,
        headers.authorization,
        set,
        "The deletion replay is off on this instance",
        DELETION_REPLAY_SECRET_MIN_LENGTH,
      );
      if (refused) return refused;
      const bucket = config.bucket;
      if (bucket === null) {
        set.status = 501;
        return { error: "no_bucket" };
      }
      const nowMs = now();
      try {
        if (body.release !== undefined) {
          const keys: ReadonlyArray<string> = body.release;
          if (new Set(keys).size !== keys.length) return badRequest(set, "bad_release");
          const answer = await run(releaseOsnHolds({ bucket, keys, dryRun: body.dryRun, nowMs }));
          return { ok: true, dryRun: body.dryRun, ...answer };
        }
        const outOfBounds = checkReplayWindow({
          since: body.since,
          restoredAt: body.restoredAt,
          nowMs,
        });
        if (outOfBounds === "restore_point") return badRequest(set, "bad_restore_point");
        if (outOfBounds === "restored_at") return badRequest(set, "bad_restored_at");
        const before = body.holdRequestsBefore;
        if (
          before !== undefined &&
          (before < body.since - REPLAY_LOOKBACK_MS || before > body.restoredAt)
        ) {
          return badRequest(set, "bad_hold_requests_before");
        }
        const cursor = body.cursor === undefined ? null : decodeReplayCursor(body.cursor);
        if (body.cursor !== undefined && cursor === null) return badRequest(set, "bad_cursor");
        const result = await run(
          replayOsnRecords({
            bucket,
            sinceMs: body.since,
            untilMs: body.restoredAt,
            run: body.run,
            dryRun: body.dryRun,
            cursor,
            holdRequestsBefore: before ?? null,
            heldHandleDigest: auth.heldHandleDigest,
            deleteProfile: (accountId, profileId) => profiles.deleteProfile(accountId, profileId),
            nowMs,
          }).pipe(
            Effect.map((answer) => ({ ok: true as const, answer })),
            Effect.catchTag("ReplayWindowTooLarge", (error) =>
              Effect.logError("deletion replay window too large").pipe(
                Effect.annotateLogs({ records: error.records }),
                Effect.as({
                  ok: false as const,
                  error: "window_too_large",
                  records: error.records,
                }),
              ),
            ),
            Effect.catchTag("SweepsNotStopped", () =>
              Effect.succeed({ ok: false as const, error: "sweeps_not_stopped", records: null }),
            ),
            Effect.catchTag("ReplayWindowChanged", () =>
              Effect.succeed({ ok: false as const, error: "window_changed", records: null }),
            ),
          ),
        );
        if (!result.ok) {
          set.status = 409;
          return result.records === null
            ? { error: result.error }
            : { error: result.error, records: result.records };
        }
        const { answer } = result;
        return {
          ok: true,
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
        };
      } catch (error) {
        const tag =
          typeof error === "object" && error !== null && "_tag" in error
            ? String((error as { _tag: unknown })._tag)
            : "defect";
        await run(
          Effect.logError("deletion replay call failed").pipe(Effect.annotateLogs({ tag })),
        );
        set.status = tag === "ReplayStoreError" ? 503 : 500;
        return { error: tag === "ReplayStoreError" ? "bucket_unavailable" : "internal" };
      }
    },
    {
      body: t.Union([
        t.Object(
          {
            since: MS,
            restoredAt: MS,
            run: MS,
            dryRun: t.Boolean(),
            cursor: t.Optional(t.String({ pattern: REPLAY_CURSOR_PATTERN, maxLength: 80 })),
            holdRequestsBefore: t.Optional(MS),
            // Elysia drops a field a schema does not name, so each shape
            // refuses the other's by name: a body holding both is a 422.
            release: t.Optional(t.Never()),
          },
          { additionalProperties: false },
        ),
        t.Object(
          {
            release: t.Array(t.String({ pattern: "^[0-9a-f]{32}$" }), {
              minItems: 1,
              maxItems: REPLAY_RELEASE_MAX,
            }),
            dryRun: t.Boolean(),
            since: t.Optional(t.Never()),
            restoredAt: t.Optional(t.Never()),
            run: t.Optional(t.Never()),
            cursor: t.Optional(t.Never()),
            holdRequestsBefore: t.Optional(t.Never()),
          },
          { additionalProperties: false },
        ),
      ]),
    },
  );
}
