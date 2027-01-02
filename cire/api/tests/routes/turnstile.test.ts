import { describe, it, expect, beforeAll } from "bun:test";

import { guests } from "@cire/db";
import { events as seedEvents } from "@cire/db/seed";
import { createRateLimiter } from "@shared/rate-limit";
import { createTurnstileVerifier, type TurnstileVerifier } from "@shared/turnstile";
import { eq } from "drizzle-orm";

import { createApp } from "../../src/app";
import { createDb, seedDb } from "../../src/db/setup";
import { captureLogs } from "../test-helpers/capture-logs";
import { fakeSupportWorker } from "../test-helpers/support-worker";

const db = createDb(":memory:");
beforeAll(() => seedDb(db));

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

const headers = (extra: Record<string, string> = {}) => ({
  "Content-Type": "application/json",
  "cf-connecting-ip": "203.0.113.7",
  Origin: "http://localhost:4321",
  ...extra,
});

function appWith(verifier: TurnstileVerifier | null) {
  return createApp(db, {
    claimLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
    turnstileVerifier: verifier,
  });
}

describe("Turnstile gate — UNCONFIGURED is a clean no-op", () => {
  it("/api/claim succeeds with no token when Turnstile is unconfigured", async () => {
    const app = appWith(null);
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
      }),
    );
    expect(res.status).toBe(200);
  });
});

describe("Turnstile gate on /api/claim — CONFIGURED (fail-closed)", () => {
  it("passes a valid token through to the credential lookup", async () => {
    const verifier = stubVerifier(true);
    const app = appWith(verifier);
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11", turnstileToken: "good" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(verifier.calls).toHaveLength(1);
    expect(verifier.calls[0]!.token).toBe("good");
    expect(verifier.calls[0]!.remoteip).toBe("203.0.113.7");
  });

  it("rejects (403) a missing token BEFORE the credential lookup", async () => {
    const verifier = stubVerifier(true);
    const app = appWith(verifier);
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("rejects (403) an invalid token", async () => {
    const app = appWith(stubVerifier(false));
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11", turnstileToken: "bad" }),
      }),
    );
    expect(res.status).toBe(403);
  });
});

describe("Turnstile is NOT enforced on /api/rsvp — claimed guests are already trusted", () => {
  async function claimSession(verifier: TurnstileVerifier): Promise<string> {
    const app = appWith(verifier);
    const res = await app.fetch(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ publicId: "TESTONE-IVY-AA11", turnstileToken: "good" }),
      }),
    );
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie");
    expect(cookie).not.toBeNull();
    return cookie!.split(";")[0]!;
  }

  it("accepts an RSVP with a valid session and NO token, even when Turnstile is configured", async () => {
    const verifier = stubVerifier(true);
    const sessionCookie = await claimSession(verifier);
    const callsAfterClaim = verifier.calls.length;
    const [ada] = db
      .select({ id: guests.id })
      .from(guests)
      .where(eq(guests.firstName, "Ada"))
      .all();
    const app = appWith(verifier);
    const res = await app.fetch(
      new Request("http://localhost/api/rsvp", {
        method: "POST",
        headers: headers({ Cookie: sessionCookie }),
        body: JSON.stringify({
          rsvps: [
            {
              guestId: ada!.id,
              eventId: seedEvents.hindu.id,
              status: "attending",
            },
          ],
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(verifier.calls.length).toBe(callsAfterClaim);
  });
});

describe("what is logged when Cloudflare refuses a send", () => {
  const SECRET = "a-secret-that-is-wrong";
  const TOKEN = "a-token-from-the-widget";
  const LINE = "Turnstile refused our secret";

  const claiming = async (verifier: TurnstileVerifier | null) =>
    (
      await appWith(verifier).fetch(
        new Request("http://localhost/api/claim", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({ publicId: "TESTONE-IVY-AA11", turnstileToken: TOKEN }),
        }),
      )
    ).status;
  const askingForHelp = async (verifier: TurnstileVerifier | null) =>
    (
      await createApp(db, {
        support: { binding: fakeSupportWorker().binding, expected: true, open: true },
        supportTurnstileVerifier: verifier,
        supportOpenLimiter: createRateLimiter({ maxRequests: 10_000, windowMs: 60_000 }),
      }).fetch(
        new Request("http://localhost/api/support/open", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            from: "guest",
            slug: "any-invite",
            page: "invite",
            sendKey: "00000000-0000-4000-8000-000000000001",
            text: "Help",
            replyTo: "guest@example.test",
            turnstileToken: TOKEN,
          }),
        }),
      )
    ).status;

  const logged = async (
    ask: typeof claiming,
    status: number,
    ...codes: readonly string[]
  ): Promise<string> => {
    const verifier = createTurnstileVerifier(SECRET, async () =>
      Response.json({ success: false, "error-codes": codes }, { status }),
    );
    return captureLogs(async () => {
      expect(await ask(verifier)).toBe(403);
    });
  };

  it.each([
    ["claim", "invalid-input-secret", claiming],
    ["claim", "missing-input-secret", claiming],
    ["support", "invalid-input-secret", askingForHelp],
    ["support", "missing-input-secret", askingForHelp],
  ] as const)("names the %s gate once, as an error, for %s", async (endpoint, code, ask) => {
    const logs = await logged(ask, 400, code);
    expect(logs.split(LINE)).toHaveLength(2);
    expect(logs).toContain("ERROR");
    expect(logs).toContain(JSON.stringify({ endpoint }));
    for (const hidden of [SECRET, TOKEN, "203.0.113.7"]) expect(logs).not.toContain(hidden);
  });

  it("names the gate once, as an error, where it refuses Cloudflare's test secret", async () => {
    const answer = { success: true, metadata: { result_with_testing_key: true } };
    const verifier = createTurnstileVerifier(SECRET, async () => Response.json(answer), {
      refuseTestingSecret: true,
    });
    const logs = await captureLogs(async () => {
      expect(await askingForHelp(verifier)).toBe(403);
    });
    expect(logs.split(LINE)).toHaveLength(2);
    expect(logs).toContain("ERROR");
    expect(logs).toContain(JSON.stringify({ endpoint: "support" }));
    for (const hidden of [SECRET, TOKEN, "203.0.113.7"]) expect(logs).not.toContain(hidden);
  });

  it("is nothing of our secret for a token that is wrong or spent, or a Cloudflare that is down", async () => {
    for (const ask of [claiming, askingForHelp]) {
      expect(await logged(ask, 200, "invalid-input-response")).not.toContain(LINE);
      expect(await logged(ask, 200, "timeout-or-duplicate")).not.toContain(LINE);
      expect(await logged(ask, 503)).not.toContain(LINE);
    }
  });
});
