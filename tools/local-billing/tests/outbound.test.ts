import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { stripeOutbound } from "../src/outbound";

const realFetch = globalThis.fetch;
let networkCalls: string[] = [];

beforeEach(() => {
  networkCalls = [];
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      networkCalls.push(String(input instanceof Request ? input.url : input));
      return new Response("reached the network", { status: 200 });
    },
    { preconnect: realFetch.preconnect },
  );
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const KEY = `sk_test_local_${"a".repeat(64)}`;

const keyed = (url: string, authorization = `Bearer ${KEY}`) =>
  new Request(url, { headers: { authorization } });

const stripeRecording = () => {
  const handled: string[] = [];
  return {
    handled,
    stripe: {
      handle: async (request: { readonly url: string }) => {
        handled.push(request.url);
        return Response.json({ object: "list", data: [] });
      },
    },
  };
};

describe("the billing Worker's outbound fetch", () => {
  test.each([
    "https://example.com/",
    "https://api.stripe.com.example.test/v1/prices",
    "https://example.test/v1/prices?host=api.stripe.com",
    "https://files.stripe.com/v1/files",
    "http://api.stripe.com/v1/prices",
  ])("to %s answers 502 and reaches neither local Stripe nor the network", async (url) => {
    const { stripe, handled } = stripeRecording();
    const answer = await stripeOutbound(stripe, KEY)(keyed(url));
    expect(answer.status).toBe(502);
    expect(handled).toEqual([]);
    expect(networkCalls).toEqual([]);
  });

  test("to https://api.stripe.com with the Worker's key goes to local Stripe and never to the network", async () => {
    const { stripe, handled } = stripeRecording();
    const answer = await stripeOutbound(
      stripe,
      KEY,
    )(keyed("https://api.stripe.com/v1/prices?lookup_keys%5B0%5D=gold_v1"));
    expect(answer.status).toBe(200);
    expect(handled).toEqual(["https://api.stripe.com/v1/prices?lookup_keys%5B0%5D=gold_v1"]);
    expect(networkCalls).toEqual([]);
  });

  test.each([
    ["no authorization", new Request("https://api.stripe.com/v1/checkout/sessions/cs_1")],
    [
      "another key",
      keyed("https://api.stripe.com/v1/checkout/sessions/cs_1", "Bearer sk_test_other"),
    ],
    [
      "the key with more after it",
      keyed("https://api.stripe.com/v1/checkout/sessions/cs_1", `Bearer ${KEY}x`),
    ],
    ["the key without Bearer", keyed("https://api.stripe.com/v1/checkout/sessions/cs_1", KEY)],
  ])(
    "to https://api.stripe.com with %s answers 401 and never reaches local Stripe",
    async (_name, request) => {
      const { stripe, handled } = stripeRecording();
      const answer = await stripeOutbound(stripe, KEY)(request);
      expect(answer.status).toBe(401);
      expect(handled).toEqual([]);
      expect(networkCalls).toEqual([]);
    },
  );
});
