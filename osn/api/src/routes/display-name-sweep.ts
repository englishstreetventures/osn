import { type Db, DbLive } from "@osn/db/service";
import type { Temporal } from "@shared/temporal";
import { Effect, Layer } from "effect";
import { Elysia, t } from "elysia";

import { refuseWithoutBearerSecret } from "../lib/bearer-secret";
import { now as clockNow } from "../lib/clock";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { safeErrorSummary } from "../metrics";
import { displayNameSweepCall } from "../services/display-name-sweep";
import { CHANGE_NOTICE_SECRET_MIN_LENGTH } from "./change-notices";

const RUN_ID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

export interface DisplayNameSweepRouteConfig {
  /**
   * The operator's bearer: `OSN_CHANGE_NOTICE_SECRET`, which only this
   * Worker and the production Environment hold. Unset or under 32
   * characters, every call answers 501.
   */
  readonly secret: string | undefined;
}

export interface DisplayNameSweepRouteOptions {
  readonly now?: () => Temporal.Instant;
  readonly newRunId?: () => string;
}

/**
 * `POST /internal/display-names/normalise`: the operator's run that applies
 * the display-name rule to names stored before it, one page of profiles a
 * call (`services/display-name-sweep.ts` holds the rules). Body: `dryRun`
 * (decide and count, write no name) and `runId` (the run to go on with; absent,
 * a new run starts and ends every earlier one).
 *
 * Refusals, in order, before anything is read or written: Elysia's schema
 * (422); the secret (501 off, 401). Then 409 `no_run` for a run a later start
 * replaced or one of the other mode, and 409 `busy` when another call of the
 * run moved it first, which on D1 writes nothing. Every answer holds counts, flags,
 * fixed tokens and the run's random id; never a name or a profile id.
 */
export function createDisplayNameSweepRoutes(
  config: DisplayNameSweepRouteConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  runtime?: AppRuntime,
  options: DisplayNameSweepRouteOptions = {},
) {
  const { run } = makeAppRunner(runtime, Layer.merge(dbLayer, loggerLayer));
  const now = options.now ?? clockNow;
  const newRunId = options.newRunId ?? (() => crypto.randomUUID());

  return new Elysia({ prefix: "/internal/display-names" }).post(
    "/normalise",
    {
      body: t.Object({
        dryRun: t.Boolean(),
        runId: t.Optional(t.String({ pattern: RUN_ID_PATTERN })),
      }),
    },
    async ({ body, headers, set }) => {
      set.headers["cache-control"] = "no-store";
      const refused = refuseWithoutBearerSecret(
        config.secret,
        headers.authorization,
        set,
        "Display-name runs are off on this instance",
        CHANGE_NOTICE_SECRET_MIN_LENGTH,
      );
      if (refused) return refused;
      try {
        const outcome = await run(
          displayNameSweepCall({
            dryRun: body.dryRun,
            runId: body.runId,
            now: now(),
            newRunId,
          }),
        );
        if (outcome.kind !== "done") {
          set.status = 409;
          return { error: outcome.kind };
        }
        return {
          ok: true,
          dryRun: body.dryRun,
          runId: outcome.runId,
          finished: outcome.finished,
          ...outcome.counts,
        };
      } catch (error) {
        await run(
          Effect.logError("display name sweep failed").pipe(
            Effect.annotateLogs({ dry_run: body.dryRun, ...safeErrorSummary(error) }),
          ),
        );
        set.status = 500;
        return { error: "internal" };
      }
    },
  );
}
