import type { Effect } from "effect";
import { Elysia } from "elysia";

import type { WebhookResult } from "../billing/types";

export interface WebhookRouteOptions {
  readonly path: string;
  /** The consumer's runtime, so the handler logs through its redacting logger. */
  readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
}

export const billingWebhookRoute = (
  billing: { handleWebhook(request: Request): Effect.Effect<WebhookResult> },
  options: WebhookRouteOptions,
) =>
  new Elysia().post(
    options.path,
    async ({ request, set }) => {
      const result = await options.run(billing.handleWebhook(request));
      set.status = result.status;
      return result.body;
    },
    { parse: () => ({}) },
  );
