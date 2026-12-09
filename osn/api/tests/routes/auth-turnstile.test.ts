import type { TurnstileVerifier } from "@shared/turnstile";
import { Layer } from "effect";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";

import { createAuthRoutes } from "../../src/routes/auth";
import { makeTestAuthConfig } from "../helpers/auth-config";
import { createTestLayer } from "../helpers/db";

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
});
