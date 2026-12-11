import { billingWebhookHandler } from "@shared/billing/webhook";
import type { Effect } from "effect";

import type { VendorBilling } from "./billing";

export const WEBHOOK_PATH = "/webhook";

export interface WebhookApp {
  handle(request: Request): Promise<Response>;
}

/** `POST /webhook` reaches the billing webhook; every other request answers 404. */
export const createWebhookApp = (
  billing: Pick<VendorBilling, "handleWebhook">,
  run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>,
): WebhookApp => {
  const webhook = billingWebhookHandler(billing, { run });
  return {
    handle: (request) =>
      request.method === "POST" && new URL(request.url).pathname === WEBHOOK_PATH
        ? webhook(request)
        : Promise.resolve(new Response(null, { status: 404 })),
  };
};
