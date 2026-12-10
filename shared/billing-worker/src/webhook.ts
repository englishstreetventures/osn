import type { Billing } from "@shared/billing";
import { billingWebhookRoute } from "@shared/billing/elysia";
import type { Effect } from "effect";
import { Elysia } from "elysia";

export const WEBHOOK_PATH = "/webhook";

export interface WebhookApp {
  handle(request: Request): Promise<Response>;
}

export const createWebhookApp = (
  billing: Pick<Billing<string, string>, "handleWebhook">,
  run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>,
): WebhookApp =>
  new Elysia({ aot: false }).use(billingWebhookRoute(billing, { path: WEBHOOK_PATH, run }));
