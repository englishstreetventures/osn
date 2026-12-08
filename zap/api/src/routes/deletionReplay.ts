import {
  decodeReplayCursor,
  type DeletionRecordBucket,
  encodeReplayCursor,
  REPLAY_CURSOR_PATTERN,
} from "@shared/db-utils/deletion-replay";
import { checkReplayWindow } from "@shared/db-utils/replay-engine";
import { DbLive, type Db } from "@zap/db/service";
import { Effect, type Layer, ManagedRuntime } from "effect";
import { Elysia, t } from "elysia";

import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { replayZapRecords } from "../services/deletionReplay";

/** A shorter secret is treated as none: the route stays off. */
export const DELETION_REPLAY_SECRET_MIN_LENGTH = 32;

const MS = t.Integer({ minimum: 0, maximum: 9_999_999_999_999 });

export interface ZapDeletionReplayOptions {
  /** Unix milliseconds. */
  readonly now?: () => number;
  /** The secret; by default `ZAP_DELETION_REPLAY_SECRET`, read per request as workerd fills `process.env` only inside a handler. */
  readonly secret?: () => string | undefined;
}

/**
 * `POST /internal/deletion-records/replay`: the operator's replay of zap-api's
 * deletion records after a restore of its database, one bounded call at a
 * time (`services/deletionReplay.ts`). Body: `since` (the restore point, unix
 * milliseconds), `restoredAt` (when the restore finished: the window ends
 * there), `run` (names the run's operator list), `dryRun` and `cursor`.
 *
 * Refusals, in order, before the bucket or the database is read: Elysia's
 * schema (422); `ZAP_DELETION_REPLAY_SECRET` (501 unset or under 32
 * characters, 401); no bucket (501); inputs out of bounds or a malformed
 * cursor (400). Every answer holds counts, flags and fixed tokens: never an
 * id or a key.
 */
export function createDeletionReplayRoutes(
  bucket: DeletionRecordBucket | null,
  dbLayer: Layer.Layer<Db> = DbLive,
  options: ZapDeletionReplayOptions = {},
) {
  // Built once per factory, never per request.
  const runtime = ManagedRuntime.make(dbLayer);
  const now = options.now ?? (() => Date.now());
  const secret = options.secret ?? (() => process.env.ZAP_DELETION_REPLAY_SECRET);

  return new Elysia({ prefix: "/internal/deletion-records" }).post(
    "/replay",
    async ({ body, headers, set }) => {
      set.headers["cache-control"] = "no-store";
      const refused = refuseWithoutBearerSecret(
        secret(),
        headers.authorization,
        set,
        "The deletion replay is off on this instance",
        DELETION_REPLAY_SECRET_MIN_LENGTH,
      );
      if (refused) return refused;
      if (bucket === null) {
        set.status = 501;
        return { error: "no_bucket" };
      }
      const nowMs = now();
      const outOfBounds = checkReplayWindow({
        since: body.since,
        restoredAt: body.restoredAt,
        nowMs,
      });
      if (outOfBounds === "restore_point") {
        set.status = 400;
        return { error: "bad_restore_point" };
      }
      if (outOfBounds === "restored_at") {
        set.status = 400;
        return { error: "bad_restored_at" };
      }
      const cursor = body.cursor === undefined ? null : decodeReplayCursor(body.cursor);
      if (body.cursor !== undefined && cursor === null) {
        set.status = 400;
        return { error: "bad_cursor" };
      }
      try {
        const result = await runtime.runPromise(
          replayZapRecords({
            bucket,
            sinceMs: body.since,
            untilMs: body.restoredAt,
            run: body.run,
            dryRun: body.dryRun,
            cursor,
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
          operatorList: answer.operatorList,
        };
      } catch (error) {
        const tag =
          typeof error === "object" && error !== null && "_tag" in error
            ? String((error as { _tag: unknown })._tag)
            : "defect";
        await runtime.runPromise(
          Effect.logError("deletion replay call failed").pipe(Effect.annotateLogs({ tag })),
        );
        set.status = tag === "ReplayStoreError" ? 503 : 500;
        return { error: tag === "ReplayStoreError" ? "bucket_unavailable" : "internal" };
      }
    },
    {
      body: t.Object({
        since: MS,
        restoredAt: MS,
        run: MS,
        dryRun: t.Boolean(),
        cursor: t.Optional(t.String({ pattern: REPLAY_CURSOR_PATTERN, maxLength: 80 })),
      }),
    },
  );
}
