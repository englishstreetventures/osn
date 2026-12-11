import type { Effect } from "effect";

import type { WebhookResult } from "../billing/types";

export interface WebhookHandlerOptions {
  /** The consumer's runtime, so the handler logs through its redacting logger. */
  readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
}

/**
 * The webhook endpoint as a plain fetch handler. It hands the request to
 * verification unread, since Stripe signs the exact bytes, and answers the
 * result's status and JSON body. The consumer routes `POST <path>` to it.
 */
export const billingWebhookHandler =
  (
    billing: { handleWebhook(request: Request): Effect.Effect<WebhookResult> },
    options: WebhookHandlerOptions,
  ) =>
  async (request: Request): Promise<Response> => {
    const result = await options.run(billing.handleWebhook(request));
    return Response.json(result.body, { status: result.status });
  };
