import { Elysia, t } from "elysia";

import {
  buildClearSessionCookies,
  buildClearSessionMarkerCookie,
  buildSessionCookies,
  readSessionCookie,
} from "../../lib/cookie-session";
import { publicGrantErrorMessage, sessionStatusUnknown } from "../../lib/grant-failure";
import { metricAuthTokenRefreshMalformed } from "../../metrics";
import type { AuthRouteContext } from "./context";
import { toTokenResponseCookieOnly } from "./context";
import { errorResponse, tokenResponse } from "./response-schemas";

const PROFILE_ID_PATTERN = /^usr_[a-z0-9_]{1,64}$/;

export function createTokenRoutes(ctx: AuthRouteContext) {
  const { auth, run, cookieConfig, rateLimit, socketIpOf, rl } = ctx;
  return new Elysia()
    .post(
      "/token",
      async ({ body, set, headers, server, request }) => {
        set.headers["cache-control"] = "no-store";

        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "token_refresh",
          rl.tokenRefresh,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }

        const { grant_type, profile_id } = body as { grant_type: string; profile_id?: string };

        if (grant_type !== "refresh_token") {
          set.status = 400;
          return { error: "unsupported_grant_type" };
        }

        const refresh_token = readSessionCookie(headers.cookie, cookieConfig);
        if (!refresh_token) {
          set.status = 400;
          set.headers["set-cookie"] = buildClearSessionMarkerCookie(cookieConfig);
          return { error: "invalid_request" };
        }
        if (profile_id !== undefined && !PROFILE_ID_PATTERN.test(profile_id)) {
          metricAuthTokenRefreshMalformed();
          set.status = 400;
          set.headers["set-cookie"] = buildClearSessionMarkerCookie(cookieConfig);
          return { error: "invalid_grant", message: "AuthError: Invalid or expired session" };
        }
        try {
          const tokens = await run(auth.refreshTokens(refresh_token, profile_id));
          set.headers["set-cookie"] = buildSessionCookies(tokens.refreshToken, cookieConfig);
          return toTokenResponseCookieOnly(tokens);
        } catch (e) {
          set.status = 400;
          if (!sessionStatusUnknown(e)) {
            set.headers["set-cookie"] = buildClearSessionMarkerCookie(cookieConfig);
          }
          return { error: "invalid_grant", message: publicGrantErrorMessage(e) };
        }
      },
      {
        body: t.Object({
          grant_type: t.String(),
          profile_id: t.Optional(t.String()),
        }),
        response: {
          200: tokenResponse,
          400: errorResponse,
          429: errorResponse,
        },
        detail: { operationId: "refreshSession" },
      },
    )
    .post(
      "/logout",
      async ({ set, headers, server, request }) => {
        const rlErr = await rateLimit(
          headers,
          socketIpOf({ server, request }),
          "logout",
          rl.logout,
        );
        if (rlErr) {
          set.status = 429;
          return rlErr;
        }
        const cookieToken = readSessionCookie(headers.cookie, cookieConfig);
        if (cookieToken) {
          try {
            await run(auth.invalidateSession(cookieToken));
          } catch {}
        }
        set.headers["set-cookie"] = buildClearSessionCookies(cookieConfig);
        return { success: true };
      },
      {
        response: {
          200: t.Object({ success: t.Boolean() }),
          429: errorResponse,
        },
        detail: { operationId: "logout" },
      },
    );
}
