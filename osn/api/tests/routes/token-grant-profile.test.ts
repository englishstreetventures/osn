import { Effect, Layer, ManagedRuntime } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CookieSessionConfig } from "../../src/lib/cookie-session";
import * as metrics from "../../src/metrics";
import type { AuthRouteContext } from "../../src/routes/auth/context";
import { DEV_PRINCIPAL } from "../../src/routes/auth/dev-login";
import { createTokenRoutes } from "../../src/routes/auth/tokens";

const cookieConfig: CookieSessionConfig = { secure: false };
const runtime = ManagedRuntime.make(Layer.empty);

function recordingApp() {
  const grants: unknown[][] = [];
  const ctx = {
    auth: {
      refreshTokens: (...args: unknown[]) => {
        grants.push(args);
        return Effect.succeed({ accessToken: "acc", refreshToken: "ses_next", expiresIn: 300 });
      },
    },
    run: (effect: Effect.Effect<unknown, unknown>) => runtime.runPromise(effect),
    cookieConfig,
    rateLimit: async () => null,
    socketIpOf: () => "127.0.0.1",
    rl: {
      tokenRefresh: { check: async () => true },
      logout: { check: async () => true },
    },
  } as unknown as AuthRouteContext;
  return { app: createTokenRoutes(ctx), grants };
}

function grant(app: ReturnType<typeof createTokenRoutes>, fields: Record<string, string>) {
  return app.handle(
    new Request("http://localhost/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        cookie: "osn_session=ses_live",
      },
      body: new URLSearchParams({ grant_type: "refresh_token", ...fields }).toString(),
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /token profile_id", () => {
  it("hands the named profile to the grant", async () => {
    const { app, grants } = recordingApp();

    const res = await grant(app, { profile_id: "usr_0123456789ab" });

    expect(res.status).toBe(200);
    expect(grants).toEqual([["ses_live", "usr_0123456789ab"]]);
  });

  it("hands the dev principal's profile id to the grant", async () => {
    const { app, grants } = recordingApp();

    const res = await grant(app, { profile_id: DEV_PRINCIPAL.profileId });

    expect(res.status).toBe(200);
    expect(grants).toEqual([["ses_live", DEV_PRINCIPAL.profileId]]);
  });

  it("names no profile when the field is absent", async () => {
    const { app, grants } = recordingApp();

    const res = await grant(app, {});

    expect(res.status).toBe(200);
    expect(grants).toEqual([["ses_live", undefined]]);
  });

  it.each([
    ["an empty profile_id", ""],
    ["a value that is not a profile id", "usr_0123456789ab' OR 1=1"],
  ])(
    "refuses %s before any grant, and retracts the marker but not the session cookie",
    async (_name, profileId) => {
      const { app, grants } = recordingApp();
      const counted = vi.spyOn(metrics, "metricAuthTokenRefreshMalformed");

      const res = await grant(app, { profile_id: profileId });

      expect(res.status).toBe(400);
      expect(((await res.json()) as { error?: string }).error).toBe("invalid_grant");
      const cookies = res.headers.getSetCookie();
      expect(cookies.some((c) => c.startsWith("osn_has_session=;"))).toBe(true);
      expect(cookies.some((c) => c.startsWith("osn_session="))).toBe(false);
      expect(grants).toEqual([]);
      expect(counted).toHaveBeenCalledTimes(1);
    },
  );
});
