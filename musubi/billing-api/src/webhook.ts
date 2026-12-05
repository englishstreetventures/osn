/**
 * The Worker's one public route: `POST /webhook`, Stripe's deliveries. Every
 * other path answers 404; products reach the Worker over the service binding
 * only.
 *
 * The package's route verifies the signature over the unread body, caps it at
 * 64 KB, refuses Connect events and stores no payload; this file only mounts
 * it.
 */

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
  // `aot: false`: workerd refuses the code Elysia's ahead-of-time compiler emits.
  new Elysia({ aot: false }).use(billingWebhookRoute(billing, { path: WEBHOOK_PATH, run }));
