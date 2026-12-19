import { describe, expect, it } from "bun:test";

import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import {
  createStripeClient,
  createStripeClientFromEnv,
  encodeStripeForm,
  STRIPE_API_VERSION,
  STRIPE_CALL_TIMEOUT,
  type StripeError,
  verifyStripeWebhook,
  WEBHOOK_TOLERANCE_SECONDS,
} from "../../src/services/stripe";

const SECRET = "whsec_test_secret";

function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return handler(String(input), init ?? {});
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function reasonAfterTimeout(call: Effect.Effect<unknown, StripeError>): Promise<string> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.flip(call));
      yield* TestClock.withLive(Effect.sleep("20 millis"));
      yield* TestClock.adjust(STRIPE_CALL_TIMEOUT);
      const settled = yield* TestClock.withLive(
        Fiber.join(fiber).pipe(Effect.timeoutOption("1 second")),
      );
      return Option.match(settled, {
        onNone: () => "still running",
        onSome: (failure) => failure.reason,
      });
    }).pipe(Effect.provide(TestClock.layer())),
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const ACCOUNT = {
  id: "acct_123",
  charges_enabled: true,
  payouts_enabled: false,
  details_submitted: true,
  default_currency: "aud",
};

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("encodeStripeForm", () => {
  it("drops absent fields rather than sending them empty", () => {
    expect(encodeStripeForm({ email: null, country: "AU" })).toBe("country=AU");
    expect(encodeStripeForm({ email: undefined, country: "AU" })).toBe("country=AU");
  });

  it("escapes values that would otherwise change the shape of the body", () => {
    expect(encodeStripeForm({ return_url: "https://x.test/a?b=c&d=e" })).toBe(
      "return_url=https%3A%2F%2Fx.test%2Fa%3Fb%3Dc%26d%3De",
    );
  });
});

describe("createStripeClient", () => {
  it("creates an express account, pinned to an API version and keyed per wedding and generation", async () => {
    const { impl, calls } = stubFetch(() => json(ACCOUNT));
    const client = createStripeClient({
      secretKey: "sk_test",
      apiBase: "https://stripe.test",
      fetchImpl: impl,
    });

    const account = await Effect.runPromise(
      client.createAccount({ country: "AU", email: "a@b.test", weddingId: "wed_1", generation: 2 }),
    );

    expect(account).toEqual({
      id: "acct_123",
      chargesEnabled: true,
      payoutsEnabled: false,
      detailsSubmitted: true,
      defaultCurrency: "AUD",
    });
    const call = calls[0];
    expect(call?.url).toBe("https://stripe.test/v1/accounts");
    const headers = call?.init.headers as Headers;
    expect(headers.get("authorization")).toBe("Bearer sk_test");
    expect(headers.get("stripe-version")).toMatch(/^\d{4}-\d{2}-\d{2}\.[a-z]+$/);
    expect(headers.get("stripe-version")).toBe(STRIPE_API_VERSION);
    expect(headers.get("idempotency-key")).toBe("cire-account-wed_1-2");
    expect(String(call?.init.body)).toContain(
      "capabilities%5Bcard_payments%5D%5Brequested%5D=true",
    );
  });

  it("reports no settlement currency rather than guessing one", async () => {
    const { impl } = stubFetch(() =>
      json({ id: "acct_123", charges_enabled: false, payouts_enabled: false }),
    );
    const client = createStripeClient({
      secretKey: "sk_test",
      apiBase: "https://stripe.test",
      fetchImpl: impl,
    });

    const account = await Effect.runPromise(client.retrieveAccount("acct_123"));

    expect(account.defaultCurrency).toBeNull();
  });

  it("returns Stripe's code and never its message", async () => {
    const { impl, calls } = stubFetch(() =>
      json(
        {
          error: {
            code: "account_invalid",
            message: "No such account: acct_secret; the key sk_live_abc was used",
          },
        },
        400,
      ),
    );
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });

    const failure = await Effect.runPromise(Effect.flip(client.retrieveAccount("acct_missing")));

    expect(failure.reason).toBe("rejected");
    expect(failure.status).toBe(400);
    expect(failure.code).toBe("account_invalid");
    const call = calls[0];
    expect(call?.init.method).toBe("GET");
    expect(call?.url).toContain("/v1/accounts/acct_missing");
    expect(JSON.stringify(failure)).not.toContain("sk_live_abc");
  });

  it("fails as a value when the network does, never as a throw", async () => {
    const impl = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });
    const failure = await Effect.runPromise(Effect.flip(client.retrieveAccount("acct_1")));
    expect(failure.reason).toBe("unreachable");
  });

  it("reports a non-JSON body as unreadable, with the status that carried it", async () => {
    const { impl } = stubFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });
    const failure = await Effect.runPromise(Effect.flip(client.retrieveAccount("acct_1")));
    expect(failure.reason).toBe("unreadable");
    expect(failure.status).toBe(502);
  });

  it("times out when the headers arrive and the body never finishes, and aborts the request", async () => {
    const { impl, calls } = stubFetch(
      () =>
        new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });

    expect(await reasonAfterTimeout(client.retrieveAccount("acct_1"))).toBe("timeout");
    expect(calls[0]?.init.signal?.aborted).toBe(true);
  });

  it("times out when the headers never arrive, and aborts the request", async () => {
    const inits: RequestInit[] = [];
    const impl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      inits.push(init ?? {});
      return new Promise<Response>(() => {});
    }) as unknown as typeof fetch;
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });

    expect(await reasonAfterTimeout(client.retrieveAccount("acct_1"))).toBe("timeout");
    expect(inits[0]?.signal?.aborted).toBe(true);
  });

  it("refuses a 200 that is not the account it asked for", async () => {
    const { impl } = stubFetch(() => json({ object: "account" }));
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });
    const failure = await Effect.runPromise(Effect.flip(client.retrieveAccount("acct_1")));
    expect(failure.reason).toBe("unexpected account payload");
  });

  it("mints a hosted onboarding link with both return paths", async () => {
    const { impl, calls } = stubFetch(() =>
      json({ url: "https://connect.stripe.test/setup/abc", expires_at: 1_800_000_000 }),
    );
    const client = createStripeClient({
      secretKey: "sk_test",
      apiBase: "https://stripe.test",
      fetchImpl: impl,
    });

    const link = await Effect.runPromise(
      client.createAccountLink({
        accountId: "acct_123",
        refreshUrl: "https://host.test/refresh",
        returnUrl: "https://host.test/return",
      }),
    );

    expect(link.url).toBe("https://connect.stripe.test/setup/abc");
    expect(link.expiresAt).toBe(1_800_000_000);
    expect(calls[0]?.url).toBe("https://stripe.test/v1/account_links");
    expect(calls[0]?.init.method).toBe("POST");
    const body = String(calls[0]?.init.body);
    expect(body).toContain("account=acct_123");
    expect(body).toContain("type=account_onboarding");
    expect(body).toContain("refresh_url=https%3A%2F%2Fhost.test%2Frefresh");
    expect(body).toContain("return_url=https%3A%2F%2Fhost.test%2Freturn");
    const headers = calls[0]?.init.headers as Headers;
    expect(headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(headers.get("idempotency-key")).toBeNull();
  });

  it("refuses a 200 that is missing the link url or its expiry", async () => {
    const input = {
      accountId: "acct_123",
      refreshUrl: "https://host.test/refresh",
      returnUrl: "https://host.test/return",
    };
    for (const payload of [
      { url: "https://connect.stripe.test/x" },
      { expires_at: 1_800_000_000 },
    ]) {
      const { impl } = stubFetch(() => json(payload));
      const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });
      const failure = await Effect.runPromise(Effect.flip(client.createAccountLink(input)));
      expect(failure.reason).toBe("unexpected account link payload");
    }
  });
});

describe("createCheckoutSession", () => {
  const INPUT = {
    accountId: "acct_couple",
    amountMinor: 12_500,
    currency: "AUD",
    productName: "Wedding gift",
    successUrl: "https://invite.test/x/registry?gift=thanks",
    cancelUrl: "https://invite.test/x/registry?gift=cancelled",
    metadata: { contributionId: "rct_1" },
    clientReferenceId: "rct_1",
    idempotencyKey: "cire-gift-abc",
    expiresAt: 1_900_000_000,
  };

  it("acts as the couple's connected account, which is what makes the charge direct", async () => {
    const { impl, calls } = stubFetch(() => json({ id: "cs_1", url: "https://pay.test/cs_1" }));
    const client = createStripeClient({
      secretKey: "sk_test",
      apiBase: "https://stripe.test",
      fetchImpl: impl,
    });

    const session = await Effect.runPromise(client.createCheckoutSession(INPUT));

    expect(session).toEqual({ id: "cs_1", url: "https://pay.test/cs_1" });
    const call = calls[0];
    expect(call?.url).toBe("https://stripe.test/v1/checkout/sessions");
    const headers = call?.init.headers as Headers;
    expect(headers.get("stripe-account")).toBe("acct_couple");
    expect(headers.get("idempotency-key")).toBe("cire-gift-abc");
  });

  it("prices the gift inline, in minor units", async () => {
    const { impl, calls } = stubFetch(() => json({ id: "cs_1", url: "https://pay.test/cs_1" }));
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });

    await Effect.runPromise(client.createCheckoutSession(INPUT));

    const body = String(calls[0]?.init.body);
    expect(body).toContain("mode=payment");
    expect(body).toContain("line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=12500");
    expect(body).toContain("line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=aud");
    expect(body).toContain("metadata%5BcontributionId%5D=rct_1");
    expect(body).toContain("expires_at=1900000000");
  });

  it("refuses a 200 that is not a session it can send anyone to", async () => {
    const { impl } = stubFetch(() => json({ id: "cs_1" }));
    const client = createStripeClient({ secretKey: "sk_test", fetchImpl: impl });
    const failure = await Effect.runPromise(Effect.flip(client.createCheckoutSession(INPUT)));
    expect(failure.reason).toBe("unexpected checkout session payload");
  });
});

describe("createStripeClientFromEnv", () => {
  it("is null without a key — a deployment with no Stripe has no payment surface", () => {
    expect(createStripeClientFromEnv({})).toBeNull();
    expect(createStripeClientFromEnv({ STRIPE_SECRET_KEY: "" })).toBeNull();
    expect(createStripeClientFromEnv({ STRIPE_SECRET_KEY: "   " })).toBeNull();
  });

  it("builds a client when a key is set", () => {
    expect(createStripeClientFromEnv({ STRIPE_SECRET_KEY: "sk_test" })).not.toBeNull();
  });
});

describe("verifyStripeWebhook", () => {
  const now = 1_800_000_000;
  const body = JSON.stringify({ id: "evt_1", type: "account.updated" });

  async function signedHeader(at = now, secret = SECRET): Promise<string> {
    return `t=${at},v1=${await hmacHex(secret, `${at}.${body}`)}`;
  }

  it("accepts a delivery Stripe signed, and returns the parsed body", async () => {
    const event = await Effect.runPromise(
      verifyStripeWebhook({
        payload: body,
        signatureHeader: await signedHeader(),
        secret: SECRET,
        now,
      }),
    );
    expect(event).toEqual({ id: "evt_1", type: "account.updated" });
  });

  it("accepts a delivery signed with any of several rotating secrets", async () => {
    const header = `t=${now},v1=${await hmacHex("whsec_old", `${now}.${body}`)},v1=${await hmacHex(
      SECRET,
      `${now}.${body}`,
    )}`;
    await Effect.runPromise(
      verifyStripeWebhook({ payload: body, signatureHeader: header, secret: SECRET, now }),
    );
  });

  it("refuses a delivery nobody signed", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({ payload: body, signatureHeader: null, secret: SECRET, now }),
      ),
    );
    expect(failure.reason).toBe("malformed");
  });

  it("refuses a header without the parts the check needs", async () => {
    for (const header of ["", "t=123", `v1=${"0".repeat(64)}`, "nonsense"]) {
      const failure = await Effect.runPromise(
        Effect.flip(
          verifyStripeWebhook({ payload: body, signatureHeader: header, secret: SECRET, now }),
        ),
      );
      expect(failure.reason).toBe("malformed");
    }
  });

  it("refuses a body that was changed after signing", async () => {
    const header = await signedHeader();
    const failure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({
          payload: JSON.stringify({ id: "evt_1", type: "account.updated", extra: true }),
          signatureHeader: header,
          secret: SECRET,
          now,
        }),
      ),
    );
    expect(failure.reason).toBe("no-match");
  });

  it("refuses a signature made with another secret", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({
          payload: body,
          signatureHeader: await signedHeader(now, "whsec_someone_else"),
          secret: SECRET,
          now,
        }),
      ),
    );
    expect(failure.reason).toBe("no-match");
  });

  it("refuses a delivery older than the tolerance, and one from the future", async () => {
    const stale = now - WEBHOOK_TOLERANCE_SECONDS - 1;
    const staleFailure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({
          payload: body,
          signatureHeader: await signedHeader(stale),
          secret: SECRET,
          now,
        }),
      ),
    );
    expect(staleFailure.reason).toBe("too-old");

    const ahead = now + WEBHOOK_TOLERANCE_SECONDS + 1;
    const aheadFailure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({
          payload: body,
          signatureHeader: await signedHeader(ahead),
          secret: SECRET,
          now,
        }),
      ),
    );
    expect(aheadFailure.reason).toBe("too-old");
  });

  it("accepts one at the edge of the window", async () => {
    await Effect.runPromise(
      verifyStripeWebhook({
        payload: body,
        signatureHeader: await signedHeader(now - WEBHOOK_TOLERANCE_SECONDS),
        secret: SECRET,
        now,
      }),
    );
  });

  it("refuses everything when no signing secret is configured", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(
        verifyStripeWebhook({
          payload: body,
          signatureHeader: await signedHeader(),
          secret: null,
          now,
        }),
      ),
    );
    expect(failure.reason).toBe("unconfigured");
  });

  it("refuses a signed body that is not JSON", async () => {
    const payload = "not json";
    const header = `t=${now},v1=${await hmacHex(SECRET, `${now}.${payload}`)}`;
    const failure = await Effect.runPromise(
      Effect.flip(verifyStripeWebhook({ payload, signatureHeader: header, secret: SECRET, now })),
    );
    expect(failure.reason).toBe("malformed");
  });
});
