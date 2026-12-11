import type { StripeApiRequest } from "@tools/local-stripe";

const STRIPE_HOST = "api.stripe.com";

/**
 * The billing Worker's outbound fetch: a request to `https://api.stripe.com`
 * goes to `stripe`, and every other answers 502 without leaving the process.
 */
export function stripeOutbound(stripe: {
  handle(request: StripeApiRequest): Promise<Response>;
}): (request: StripeApiRequest) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    if (url.protocol === "https:" && url.hostname === STRIPE_HOST) return stripe.handle(request);
    return new Response("outbound refused: the local billing Worker reaches local Stripe alone", {
      status: 502,
    });
  };
}
