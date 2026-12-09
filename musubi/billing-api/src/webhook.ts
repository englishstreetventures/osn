import { billingWebhookRoute } from "@shared/billing/elysia";
import type { Effect } from "effect";
import { Elysia } from "elysia";

import type { VendorBilling } from "./billing";

export const WEBHOOK_PATH = "/webhook";

export interface WebhookApp {
  handle(request: Request): Promise<Response>;
}

export const createWebhookApp = (
  billing: Pick<VendorBilling, "handleWebhook">,
  run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>,
): WebhookApp =>
  new Elysia({ aot: false }).use(billingWebhookRoute(billing, { path: WEBHOOK_PATH, run }));
