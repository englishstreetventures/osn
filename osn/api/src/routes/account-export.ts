import { Db, DbLive } from "@osn/db/service";
import {
  getClientIp,
  isUnresolvedIp,
  type ClientIpOptions,
  type RateLimiterBackend,
} from "@shared/rate-limit";
import { Layer } from "effect";
import { Elysia } from "elysia";

import { resolveAccountWindowPrincipal } from "../lib/auth-derive";
import type { CookieSessionConfig } from "../lib/cookie-session";
import { createLiveSessionCheck } from "../lib/live-session";
import {
  arcFetchStream,
  OutboundKeyNotPublishedError,
  publishOutboundKey,
} from "../lib/outbound-arc";
import { publicError } from "../lib/public-error";
import { makeAppRunner, type AppRuntime } from "../lib/route-runtime";
import { metricAccountExportRequested } from "../metrics";
import {
  exportDownstreams,
  exportLines,
  ndjsonStream,
  type AiExportConfig,
  type SupportExportConfig,
} from "../services/account-export";
import { createAuthService, type AuthConfig } from "../services/auth";
import { isAuthError } from "../services/auth/errors";
import { NO_DELETION_APPS, type DeletionAppsConfig } from "../services/deletion-apps";
import { memoryLimiter, OSN_RATE_LIMITS } from "./auth/limiters";
import { errorResponse, stepUpRequiredResponse } from "./auth/response-schemas";

function exportFileName(instanceName: string): string {
  const slug = instanceName
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${slug}-account-export.ndjson` : "account-export.ndjson";
}

/**
 * `GET /account/export` (DSAR Art. 15 access / Art. 20 portability).
 *
 * Self-service, step-up gated, rate-limited to 1 export / 24 h / account.
 * Streams the bundle as NDJSON (see `services/account-export.ts` for the wire
 * contract and `[[wiki/compliance/dsar]]` for the locked spec). The step-up
 * token rides the `x-step-up-token` header (a GET has no body) and must carry
 * `purpose: "account_export"`.
 *
 * Reachable from a session of an account whose deletion is pending (its
 * `osn-pending-deletion` token), while the deletion is still pending: the
 * person can take a copy of their data before it goes.
 */
export function createAccountExportRoutes(
  authConfig: AuthConfig,
  cookieConfig: CookieSessionConfig,
  ai: AiExportConfig,
  support: SupportExportConfig,
  dbLayer: Layer.Layer<Db> = DbLive,
  loggerLayer: Layer.Layer<never> = Layer.empty,
  exportRateLimiter: RateLimiterBackend = memoryLimiter(OSN_RATE_LIMITS.accountExport),
  ipRateLimiter: RateLimiterBackend = memoryLimiter(OSN_RATE_LIMITS.accountExportIp),
  clientIpConfig: Omit<ClientIpOptions, "socketIp"> = {},
  runtime?: AppRuntime,
  deletionApps: DeletionAppsConfig = NO_DELETION_APPS,
) {
  const downstreams = exportDownstreams(deletionApps);
  const auth = createAuthService(authConfig);
  const contentDisposition = `attachment; filename="${exportFileName(authConfig.instanceName)}"`;
  const { run } = makeAppRunner<Db>(runtime, Layer.merge(dbLayer, loggerLayer));
  const { liveSession } = createLiveSessionCheck({ auth, run, cookieConfig });
  const handleError = (e: unknown) => publicError(e, loggerLayer);

  type IpCtx = {
    server: { requestIP?: (req: Request) => { address?: string } | null } | null;
    request: Request;
  };
  const socketIpOf = (ctx: IpCtx): string | null =>
    ctx.server?.requestIP?.(ctx.request)?.address ?? null;

  return new Elysia({ prefix: "/account" }).get(
    "/export",
    {
      response: {
        400: errorResponse,
        401: errorResponse,
        403: stepUpRequiredResponse,
        409: errorResponse,
        429: errorResponse,
        500: errorResponse,
      },
      detail: {
        operationId: "exportAccount",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description:
              "The export bundle as newline-delimited JSON, streamed. Sent as an attachment; each line is one record and the set of record types is the DSAR contract in `services/account-export.ts`.",
            content: { "application/x-ndjson": { schema: { type: "string" } } },
          },
        },
      },
    },
    async ({ headers, set, server, request }) => {
      const ip = getClientIp(headers, {
        ...clientIpConfig,
        socketIp: socketIpOf({ server, request }),
      });
      if (isUnresolvedIp(ip)) {
        metricAccountExportRequested("rate_limited");
        set.status = 429;
        return { error: "rate_limited" };
      }
      let ipAllowed: boolean;
      try {
        ipAllowed = await ipRateLimiter.check(ip);
      } catch {
        ipAllowed = false;
      }
      if (!ipAllowed) {
        metricAccountExportRequested("rate_limited");
        set.status = 429;
        return { error: "rate_limited" };
      }

      try {
        const claims = await resolveAccountWindowPrincipal(auth, headers.authorization);
        if (!claims) {
          set.status = 401;
          metricAccountExportRequested("unauthorized");
          return { error: "unauthorized" };
        }
        const profile = await run(
          claims.pendingDeletion
            ? auth.findProfileByIdIncludingTombstoned(claims.profileId)
            : auth.findProfileById(claims.profileId),
        );
        if (!profile || (claims.pendingDeletion && (profile.accountDeletedAt ?? null) === null)) {
          set.status = 401;
          metricAccountExportRequested("unauthorized");
          return { error: "unauthorized" };
        }

        const live = await liveSession("account_export", profile.accountId, claims, headers.cookie);
        if (live.refusal) {
          set.status = 409;
          metricAccountExportRequested("unauthorized");
          return live.refusal;
        }

        const stepUpToken = headers["x-step-up-token"];
        if (!stepUpToken) {
          set.status = 403;
          metricAccountExportRequested("step_up_failed");
          return { error: "step_up_required" };
        }
        try {
          await run(
            auth.verifyStepUpForAccountExport(profile.accountId, stepUpToken, {
              lastRecoveredAt: profile.lastRecoveredAt,
              knownLiveFamilyId: live.familyId,
            }),
          );
        } catch (e) {
          if (!isAuthError(e)) throw e;
          set.status = 403;
          metricAccountExportRequested("step_up_failed");
          const { body: errBody } = handleError(e);
          return { error: "step_up_required", detail: errBody };
        }

        let allowed: boolean;
        try {
          allowed = await exportRateLimiter.check(profile.accountId);
        } catch {
          allowed = false;
        }
        if (!allowed) {
          set.status = 429;
          metricAccountExportRequested("rate_limited");
          return { error: "rate_limited" };
        }

        const { db } = await run(Db);
        const key = downstreams.some((ds) => ds.url !== null)
          ? await run(publishOutboundKey(deletionApps.arc)).catch(() => null)
          : null;
        const stream = ndjsonStream(
          exportLines({
            db,
            accountId: profile.accountId,
            downstreams,
            ai,
            support,
            run,
            fetchStream: (ds, body) =>
              key === null
                ? Promise.reject(new OutboundKeyNotPublishedError())
                : arcFetchStream(key, ds.url ?? "", body, {
                    audience: ds.audience,
                    scope: "account:export",
                    timeoutMs: 10_000,
                  }),
          }),
        );
        metricAccountExportRequested("ok");
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "application/x-ndjson; charset=utf-8",
            "cache-control": "no-store",
            "content-disposition": contentDisposition,
          },
        });
      } catch (e) {
        metricAccountExportRequested("error");
        const { status, body: errBody } = handleError(e);
        set.status = status;
        return errBody;
      }
    },
  );
}
