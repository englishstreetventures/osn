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
    const answer = await stripeOutbound(stripe)(new Request(url));
    expect(answer.status).toBe(502);
    expect(handled).toEqual([]);
    expect(networkCalls).toEqual([]);
  });

  test("to https://api.stripe.com goes to local Stripe and never to the network", async () => {
    const { stripe, handled } = stripeRecording();
    const answer = await stripeOutbound(stripe)(
      new Request("https://api.stripe.com/v1/prices?lookup_keys%5B0%5D=gold_v1"),
    );
    expect(answer.status).toBe(200);
    expect(handled).toEqual(["https://api.stripe.com/v1/prices?lookup_keys%5B0%5D=gold_v1"]);
    expect(networkCalls).toEqual([]);
  });
});
