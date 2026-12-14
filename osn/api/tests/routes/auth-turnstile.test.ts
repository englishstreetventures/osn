import type { RateLimiterBackend } from "@shared/rate-limit";
import type { TurnstileVerifier } from "@shared/turnstile";
import { Layer } from "effect";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";

import {
  createInMemoryRecoveryLockoutStore,
  type RecoveryLockoutStore,
} from "../../src/lib/recovery-lockout-store";
import * as metrics from "../../src/metrics";
import { createAuthRoutes, createDefaultAuthRateLimiters } from "../../src/routes/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createCapturingTestLayer, createTestLayer } from "../helpers/db";

let config: Awaited<ReturnType<typeof makeTestAuthConfig>>;
beforeAll(async () => {
  config = await makeTestAuthConfig();
});

function stubVerifier(ok: boolean): TurnstileVerifier & {
  calls: Array<{ token: string | null | undefined; remoteip?: string | null }>;
} {
  const calls: Array<{ token: string | null | undefined; remoteip?: string | null }> = [];
  return {
    calls,
    async verify(token, remoteip) {
      calls.push({ token, remoteip });
      if (!token || token.trim() === "")
        return { ok: false, errorCodes: ["missing-input-response"] };
      return { ok, errorCodes: ok ? [] : ["invalid-input-response"] };
    },
  };
}

function buildApp(verifier: TurnstileVerifier | null) {
  const layer = createTestLayer();
  return createAuthRoutes(
    config,
    layer,
    Layer.empty,
    undefined,
    { secure: false },
    { trustedProxyCount: 1 },
    undefined,
    verifier,
  );
}

function countingLockout(): { store: RecoveryLockoutStore; calls: () => number } {
  let count = 0;
  const inner = createInMemoryRecoveryLockoutStore();
  return {
    calls: () => count,
    store: {
      backend: inner.backend,
      status: (id) => {
        count += 1;
        return inner.status(id);
      },
      recordFailure: (id) => {
        count += 1;
        return inner.recordFailure(id);
      },
      reset: (id, failures) => {
        count += 1;
        return inner.reset(id, failures);
      },
    },
  };
}

function buildCapturingApp(verifier: TurnstileVerifier | null) {
  const { layer, captured } = createCapturingTestLayer();
  const recoveryLockout = countingLockout();
  const totpLockout = countingLockout();
  const app = createAuthRoutes(
    {
      ...config,
      recoveryLockoutStore: recoveryLockout.store,
      totpLockoutStore: totpLockout.store,
    },
    layer,
    Layer.empty,
    undefined,
    { secure: false },
    { trustedProxyCount: 1 },
    undefined,
    verifier,
  );
  return { app, captured, recoveryLockout, totpLockout };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const headers = { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" };

describe("Turnstile gate — UNCONFIGURED (verifier null) is a clean no-op", () => {
  it("/register/begin proceeds with no token when Turnstile is unconfigured", async () => {
    const app = buildApp(null);
    const res = await app.handle(
      new Request("http://localhost/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: "a@example.com",
          handle: "noturnstile",
          birthdate: "1990-01-01",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { requestId: string }).requestId).toMatch(/^signup_/);
  });

  it("/login/passkey/begin proceeds with no token when Turnstile is unconfigured", async () => {
    const app = buildApp(null);
    const res = await app.handle(
      new Request("http://localhost/login/passkey/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ghost@example.com" }),
      }),
    );
    expect(res.status).toBe(200);
  });

  it("/login/recovery/email/begin proceeds with no token when Turnstile is unconfigured", async () => {
    const app = buildApp(null);
    const res = await app.handle(
      new Request("http://localhost/login/recovery/email/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ghost@example.com" }),
      }),
    );
    expect(res.status).toBe(202);
  });

  it("/login/recovery/complete proceeds past Turnstile with no token when unconfigured", async () => {
    const app = buildApp(null);
    const res = await app.handle(
      new Request("http://localhost/login/recovery/complete", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ghost", code: "0000-0000-0000-0000" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
  });

  it("/login/recovery/totp/complete proceeds past Turnstile with no token when unconfigured", async () => {
    const app = buildApp(null);
    const res = await app.handle(
      new Request("http://localhost/login/recovery/totp/complete", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ghost", code: "000000" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
  });
});

describe("Turnstile gate — CONFIGURED enforces siteverify (fail-closed)", () => {
  let verifier: ReturnType<typeof stubVerifier>;
  beforeEach(() => {
    verifier = stubVerifier(true);
  });

  it("/register/begin passes when the token verifies", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: "ok@example.com",
          handle: "okhandle",
          birthdate: "1990-01-01",
          turnstileToken: "good",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(verifier.calls).toHaveLength(1);
    expect(verifier.calls[0]!.token).toBe("good");
    expect(verifier.calls[0]!.remoteip).toBeNull();
  });

  it("/register/begin rejects (400 turnstile_failed) when the token is missing", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: "x@example.com",
          handle: "missingtok",
          birthdate: "1990-01-01",
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("turnstile_failed");
  });

  it("/register/begin rejects when the token is invalid", async () => {
    const app = buildApp(stubVerifier(false));
    const res = await app.handle(
      new Request("http://localhost/register/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: "y@example.com",
          handle: "badtok",
          birthdate: "1990-01-01",
          turnstileToken: "nope",
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("turnstile_failed");
  });

  it("passes cf-connecting-ip to siteverify as remoteip", async () => {
    const app = buildApp(verifier);
    await app.handle(
      new Request("http://localhost/register/begin", {
        method: "POST",
        headers: { ...headers, "cf-connecting-ip": "198.51.100.4" },
        body: JSON.stringify({
          email: "ip@example.com",
          handle: "iphandle",
          birthdate: "1990-01-01",
          turnstileToken: "good",
        }),
      }),
    );
    expect(verifier.calls[0]!.remoteip).toBe("198.51.100.4");
  });

  it("/login/passkey/begin rejects when the token is missing", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/login/passkey/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "user@example.com" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("turnstile_failed");
  });

  it("/login/passkey/begin EXEMPTS the no-identifier conditional-UI path (no token required)", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/login/passkey/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      }),
    );
    const json = (await res.json()) as { error?: string };
    expect(json.error).not.toBe("turnstile_failed");
    expect(res.status).toBe(200);
  });

  it("/login/passkey/begin passes when the token verifies", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/login/passkey/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "user@example.com", turnstileToken: "good" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(verifier.calls).toHaveLength(1);
  });

  it("/login/recovery/email/begin passes when the token verifies", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/login/recovery/email/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "user@example.com", turnstileToken: "good" }),
      }),
    );
    expect(res.status).toBe(202);
    expect(verifier.calls).toHaveLength(1);
    expect(verifier.calls[0]!.token).toBe("good");
    expect(verifier.calls[0]!.remoteip).toBeNull();
  });

  it("/login/recovery/email/begin rejects when the token is missing", async () => {
    const app = buildApp(verifier);
    const res = await app.handle(
      new Request("http://localhost/login/recovery/email/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "user@example.com" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("turnstile_failed");
  });

  it("/login/recovery/email/begin rejects when the token is invalid", async () => {
    const app = buildApp(stubVerifier(false));
    const res = await app.handle(
      new Request("http://localhost/login/recovery/email/begin", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "user@example.com", turnstileToken: "nope" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("turnstile_failed");
  });

  it("/login/recovery/email/begin passes cf-connecting-ip to siteverify as remoteip", async () => {
    const app = buildApp(verifier);
    await app.handle(
      new Request("http://localhost/login/recovery/email/begin", {
        method: "POST",
        headers: { ...headers, "cf-connecting-ip": "198.51.100.4" },
        body: JSON.stringify({ identifier: "user@example.com", turnstileToken: "good" }),
      }),
    );
    expect(verifier.calls[0]!.remoteip).toBe("198.51.100.4");
  });

  it.each([
    [
      "/login/recovery/complete",
      "recovery_complete" as const,
      { identifier: "victim", code: "0000-0000-0000-0000" },
    ],
    [
      "/login/recovery/totp/complete",
      "recovery_totp_complete" as const,
      { identifier: "victim", code: "000000" },
    ],
  ])(
    "%s rejects missing or invalid Turnstile token before any DB query or lockout call",
    async (path, endpoint, baseBody) => {
      const rejectedMetric = vi.spyOn(metrics, "metricAuthTurnstileRejected");
      const missingHarness = buildCapturingApp(verifier);
      const missing = await missingHarness.app.handle(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify(baseBody),
        }),
      );
      expect(missing.status).toBe(400);
      expect(missing.headers.get("cache-control")).toBe("no-store");
      expect(((await missing.json()) as { error: string }).error).toBe("turnstile_failed");
      expect(missingHarness.captured).toEqual([]);
      expect(missingHarness.recoveryLockout.calls()).toBe(0);
      expect(missingHarness.totpLockout.calls()).toBe(0);
      expect(rejectedMetric).toHaveBeenCalledWith(endpoint);

      const badHarness = buildCapturingApp(stubVerifier(false));
      const bad = await badHarness.app.handle(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...baseBody, turnstileToken: "nope" }),
        }),
      );
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { error: string }).error).toBe("turnstile_failed");
      expect(badHarness.captured).toEqual([]);
      expect(badHarness.recoveryLockout.calls()).toBe(0);
      expect(badHarness.totpLockout.calls()).toBe(0);
    },
  );

  it.each([
    ["/login/recovery/complete", { identifier: "victim", code: "0000-0000-0000-0000" }],
    ["/login/recovery/totp/complete", { identifier: "victim", code: "000000" }],
  ])(
    "%s forwards valid turnstileToken and cf-connecting-ip to siteverify and proceeds to recovery",
    async (path, baseBody) => {
      const { app } = buildCapturingApp(verifier);
      const res = await app.handle(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers: { ...headers, "cf-connecting-ip": "198.51.100.4" },
          body: JSON.stringify({ ...baseBody, turnstileToken: "good" }),
        }),
      );
      expect(verifier.calls).toHaveLength(1);
      expect(verifier.calls[0]).toEqual({ token: "good", remoteip: "198.51.100.4" });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
    },
  );

  it.each([
    ["/login/recovery/complete", { identifier: "victim", code: "0000-0000-0000-0000" }],
    ["/login/recovery/totp/complete", { identifier: "victim", code: "000000" }],
  ])(
    "%s returns 429 from rate limiter before calling Turnstile siteverify",
    async (path, baseBody) => {
      const layer = createTestLayer();
      const deny: RateLimiterBackend = { check: () => false };
      const app = createAuthRoutes(
        config,
        layer,
        Layer.empty,
        {
          ...createDefaultAuthRateLimiters(),
          recoveryComplete: deny,
          recoveryTotpComplete: deny,
        },
        { secure: false },
        { trustedProxyCount: 1 },
        undefined,
        verifier,
      );
      const res = await app.handle(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...baseBody, turnstileToken: "good" }),
        }),
      );
      expect(res.status).toBe(429);
      expect(verifier.calls).toEqual([]);
    },
  );
});
