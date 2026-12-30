import {
  makeOidcTestIssuer,
  stubTokenEndpoint,
  tokenResponse,
  TEST_PROFILE_ID,
  type OidcTestIssuer,
} from "@shared/osn-auth-client/testing/oidc-issuer";
import { ManagedRuntime } from "effect";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createAuthRoutes } from "../../src/routes/auth";
import { webSessionService } from "../../src/services/webSession";
import { createTestLayer } from "../helpers/db";
import { nowMs } from "../helpers/time";

const RETURN_ORIGIN = "https://pulse.test.invalid";
const RETURN_TO = `${RETURN_ORIGIN}/home`;

let issuer: OidcTestIssuer;

beforeAll(async () => {
  issuer = await makeOidcTestIssuer({ returnOrigin: RETURN_ORIGIN });
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const cookieOf = (res: Response, name: string): string | null =>
  res.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.split(";")[0] ?? null;

function setup() {
  const layer = createTestLayer();
  const idToken = { value: "" };
  const exchange = { during: async () => {} };
  const stub = stubTokenEndpoint(async () => {
    await exchange.during();
    return tokenResponse(idToken.value);
  });
  const app = createAuthRoutes(layer, {
    oidc: issuer.config({ _fetch: stub.fetch }),
    secureCookies: true,
    loginFallbackUrl: `${RETURN_ORIGIN}/login`,
    startLimiter: { check: () => true },
    sessionLimiter: { check: () => true },
    clientIpConfig: { trustedProxyCount: 1 },
  });
  const get = (path: string, cookie = "") =>
    app.handle(
      new Request(`http://localhost${path}`, {
        headers: { "x-forwarded-for": "203.0.113.7", cookie },
      }),
    );
  async function signIn(during: () => Promise<void> = async () => {}): Promise<Response> {
    exchange.during = during;
    const started = await get(`/api/auth/oidc/start?return_to=${encodeURIComponent(RETURN_TO)}`);
    const { searchParams } = new URL(started.headers.get("location") ?? "");
    idToken.value = await issuer.signIdToken({ nonce: searchParams.get("nonce") ?? "" });
    return get(
      `/api/auth/oidc/callback?code=abc&state=${searchParams.get("state")}`,
      cookieOf(started, "__Host-pulse_oidc_tx") ?? "",
    );
  }
  return { get, signIn, runtime: ManagedRuntime.make(layer) };
}

describe("GET /api/auth/oidc/callback while the profile's sessions are revoked", () => {
  it.each([
    ["in the second the callback began", 0, 0],
    ["in a later second", 1, 3],
  ])("signs nobody in when that is %s, and signs the next one in", async (_, revoked, made) => {
    const start = Math.ceil(nowMs() / 1_000);
    const at = (seconds: number) => vi.setSystemTime((start + seconds) * 1_000);
    const { get, signIn, runtime } = setup();
    const ended: number[] = [];

    at(0);
    const refused = await signIn(async () => {
      at(revoked);
      ended.push(
        await runtime.runPromise(webSessionService.revokeAllForProfiles([TEST_PROFILE_ID])),
      );
      at(made);
    });
    expect(ended).toEqual([0]);
    expect(refused.status).toBe(302);
    expect(new URL(refused.headers.get("location") ?? "").searchParams.get("auth_error")).toBe(
      "sign_in_failed",
    );
    expect(cookieOf(refused, "__Host-pulse_web_session")).toBeNull();

    at(made + 1);
    const next = cookieOf(await signIn(), "__Host-pulse_web_session");
    const probe = await get("/api/auth/session", next ?? "");
    expect(await probe.json()).toMatchObject({ signedIn: true, osnProfileId: TEST_PROFILE_ID });
  });
});
