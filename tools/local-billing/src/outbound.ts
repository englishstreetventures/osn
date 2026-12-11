import { timingSafeEqual } from "node:crypto";

import type { StripeApiRequest } from "@tools/local-stripe";

const STRIPE_HOST = "api.stripe.com";

/**
 * The billing Worker's outbound fetch: a request to `https://api.stripe.com`
 * that carries `authorization: Bearer <secretKey>` goes to `stripe`; one
 * without that key answers 401, and one to any other address 502, neither
 * leaving the process. Miniflare serves this function to any local caller
 * that names it, so the key is what keeps them from local Stripe.
 */
export function stripeOutbound(
  stripe: { handle(request: StripeApiRequest): Promise<Response> },
  secretKey: string,
): (request: StripeApiRequest) => Promise<Response> {
  const expected = Buffer.from(`Bearer ${secretKey}`);
  const keyed = (request: StripeApiRequest) => {
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  return async (request) => {
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.hostname !== STRIPE_HOST) {
      return new Response("outbound refused: the local billing Worker reaches local Stripe alone", {
        status: 502,
      });
    }
    if (!keyed(request)) {
      return new Response("outbound refused: not the billing Worker's Stripe key", {
        status: 401,
      });
    }
    return stripe.handle(request);
  };
}
