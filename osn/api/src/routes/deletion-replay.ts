import { type Db, DbLive } from "@osn/db/service";
import {
  decodeReplayCursor,
  type DeletionRecordBucket,
  encodeReplayCursor,
  REPLAY_CURSOR_PATTERN,
  REPLAY_LOOKBACK_MS,
} from "@shared/db-utils/deletion-replay";
import { checkReplayWindow } from "@shared/db-utils/replay-engine";
import type { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";
import { Elysia, status, t } from "elysia";

import { forkBackground } from "../lib/background";
import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { now as clockNow } from "../lib/clock";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { createAuthService, type AuthConfig } from "../services/auth";
import {
  type CireOrganiserRevokeConfig,
  revokeCireSessionsOfProfile,
} from "../services/cire-organiser-revoke";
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
  /** cire's back-channel, for the sessions of a profile the replay deletes again. */
  readonly cireOrganiserRevoke: CireOrganiserRevokeConfig;
  /** Whether the Musubi AI Worker is expected here (`aiExpected`), so a profile the replay deletes again is queued for it. */
  readonly aiExpected: boolean;
  /** Whether the Musubi support Worker is expected here (`supportExpected`), so a profile the replay deletes again is queued for it. */
  readonly supportExpected: boolean;
}

export interface DeletionReplayRouteOptions {
  /** Reads the clock. */
  readonly now?: () => Temporal.Instant;
}

const MS = t.Integer({ minimum: 0, maximum: 9_999_999_999_999 });

const badRequest = (set: { status?: number | string }, error: string) => {
  set.status = 400;
  return { error };
};

interface ReplayBody {
  readonly since?: number;
  readonly restoredAt?: number;
  readonly run?: number;
  readonly dryRun: boolean;
  readonly cursor?: string;
  readonly holdRequestsBefore?: number;
  readonly release?: ReadonlyArray<string>;
}

type ReplayCall =
  | { readonly kind: "release"; readonly keys: ReadonlyArray<string>; readonly dryRun: boolean }
  | {
      readonly kind: "replay";
      readonly since: number;
      readonly restoredAt: number;
      readonly run: number;
      readonly dryRun: boolean;
      readonly cursor: string | undefined;
      readonly holdRequestsBefore: number | undefined;
    };

function replayCallOf(body: ReplayBody): ReplayCall | null {
  const { since, restoredAt, run, dryRun, cursor, holdRequestsBefore, release } = body;
  if (release !== undefined) {
    const replayKeys = [since, restoredAt, run, cursor, holdRequestsBefore];
    return replayKeys.every((value) => value === undefined)
      ? { kind: "release", keys: release, dryRun }
      : null;
  }
  if (since === undefined || restoredAt === undefined || run === undefined) return null;
  return { kind: "replay", since, restoredAt, run, dryRun, cursor, holdRequestsBefore };
}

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
 * schema, or a body that is neither a replay call nor a release call (422); the secret (501 off, 401); no bucket (501); inputs out of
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
  const profiles = createProfileService(auth, {
    aiExpected: config.aiExpected,
    supportExpected: config.supportExpected,
  });
  const now = options.now ?? clockNow;

  return new Elysia({ prefix: "/internal/deletion-records" }).post(
    "/replay",
    {
      body: t.Object(
        {
          since: t.Optional(MS),
          restoredAt: t.Optional(MS),
          run: t.Optional(MS),
          dryRun: t.Boolean(),
          cursor: t.Optional(t.String({ pattern: REPLAY_CURSOR_PATTERN, maxLength: 80 })),
          holdRequestsBefore: t.Optional(MS),
          release: t.Optional(
            t.Array(t.String({ pattern: "^[0-9a-f]{32}$" }), {
              minItems: 1,
              maxItems: REPLAY_RELEASE_MAX,
            }),
          ),
        },
        { additionalProperties: false },
      ),
    },
    async ({ body, headers, set }) => {
      set.headers["cache-control"] = "no-store";
      const call = replayCallOf(body);
      if (call === null) return status(422, { error: "replay_or_release" });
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
      const at = now();
      try {
        if (call.kind === "release") {
          const keys = call.keys;
          if (new Set(keys).size !== keys.length) return badRequest(set, "bad_release");
          const answer = await run(releaseOsnHolds({ bucket, keys, dryRun: call.dryRun, now: at }));
          return { ok: true, dryRun: call.dryRun, ...answer };
        }
        const outOfBounds = checkReplayWindow({
          since: call.since,
          restoredAt: call.restoredAt,
          nowMs: at.epochMilliseconds,
        });
        if (outOfBounds === "restore_point") return badRequest(set, "bad_restore_point");
        if (outOfBounds === "restored_at") return badRequest(set, "bad_restored_at");
        const before = call.holdRequestsBefore;
        if (
          before !== undefined &&
          (before < call.since - REPLAY_LOOKBACK_MS || before > call.restoredAt)
        ) {
          return badRequest(set, "bad_hold_requests_before");
        }
        const cursor = call.cursor === undefined ? null : decodeReplayCursor(call.cursor);
        if (call.cursor !== undefined && cursor === null) return badRequest(set, "bad_cursor");
        const result = await run(
          replayOsnRecords({
            bucket,
            sinceMs: call.since,
            untilMs: call.restoredAt,
            run: call.run,
            dryRun: call.dryRun,
            cursor,
            holdRequestsBefore: before ?? null,
            heldHandleDigest: auth.heldHandleDigest,
            deleteProfile: (accountId, profileId) =>
              profiles.deleteProfile(accountId, profileId, (written) =>
                forkBackground(
                  revokeCireSessionsOfProfile(
                    config.cireOrganiserRevoke,
                    profileId,
                    written,
                    "profile_deleted",
                  ),
                ),
              ),
            now: at,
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
          dryRun: call.dryRun,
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
  );
}
