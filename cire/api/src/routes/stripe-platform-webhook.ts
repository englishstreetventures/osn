import { Effect, Option, Schema } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { dispatchNotice } from "../lib/owner-notice-email";
import { MAX_EVENT_BYTES, readBoundedText } from "../lib/webhook-body";
import { runCire } from "../observability";
import { RefundFailedObject } from "../schemas/upgrade";
import { verifyStripeWebhook } from "../services/stripe";
import type { UpgradeService } from "../services/upgrades";

const CHECKOUT_COMPLETED = "checkout.session.completed";
const CHECKOUT_EXPIRED = "checkout.session.expired";
const CHECKOUT_ASYNC_FAILED = "checkout.session.async_payment_failed";
const REFUND_FAILED = "refund.failed";

export interface StripePlatformWebhookDeps {
  /** Stripe's signing secret for THIS endpoint. Absent ⇒ do not mount. */
  readonly webhookSecret: string;
  readonly upgrades: UpgradeService;
}

interface EventEnvelope {
  type?: unknown;
  account?: unknown;
  data?: { object?: unknown };
}

interface SessionObject {
  id?: unknown;
  payment_intent?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  currency?: unknown;
  client_reference_id?: unknown;
  metadata?: { purchaseId?: unknown };
}

const str = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

const purchaseIdOf = (session: SessionObject | undefined): string | null =>
  str(session?.client_reference_id) ?? str(session?.metadata?.purchaseId);

export const createStripePlatformWebhookRoutes = (db: Db, deps: StripePlatformWebhookDeps) =>
  new Elysia().post(
    "/api/stripe/platform-webhook",
    { parse: () => ({}) },
    async ({ request, set }) => {
      const signatureHeader = request.headers.get("stripe-signature");
      if (!signatureHeader) {
        set.status = 400;
        return { error: "invalid_signature", reason: "malformed" };
      }
      const declared = Number.parseInt(request.headers.get("content-length") ?? "", 10);
      if (Number.isFinite(declared) && declared > MAX_EVENT_BYTES) {
        set.status = 400;
        return { error: "invalid_signature", reason: "malformed" };
      }
      const payload = await readBoundedText(request, MAX_EVENT_BYTES);
      if (payload === null) {
        set.status = 400;
        return { error: "invalid_signature", reason: "malformed" };
      }
      const now = Math.floor(Date.now() / 1000);

      return runCire(
        Effect.gen(function* () {
          const event = yield* verifyStripeWebhook({
            payload,
            signatureHeader,
            secret: deps.webhookSecret,
            now,
          });
          const envelope = event as EventEnvelope;
          const type = typeof envelope.type === "string" ? envelope.type : "";

          if (str(envelope.account) !== null) {
            return { received: true, outcome: "not_platform" };
          }

          if (type === CHECKOUT_COMPLETED) {
            const session = envelope.data?.object as SessionObject;
            const sessionId = str(session?.id);
            const purchaseId = purchaseIdOf(session);
            if (!sessionId || !purchaseId) {
              return { received: true, outcome: "unknown" };
            }
            const outcome = yield* deps.upgrades.settlePurchase({
              purchaseId,
              checkoutSessionId: sessionId,
              paid: session?.payment_status === "paid",
              paidAmountMinor:
                typeof session?.amount_total === "number" ? session.amount_total : null,
              paidCurrency: str(session?.currency),
              paymentIntentId: str(session?.payment_intent),
              deferNotice: (notice) =>
                dispatchNotice(request, notice.pipe(Effect.provideService(DbService, db))),
            });
            return { received: true, outcome };
          }

          if (type === CHECKOUT_EXPIRED || type === CHECKOUT_ASYNC_FAILED) {
            const session = envelope.data?.object as SessionObject;
            const sessionId = str(session?.id);
            const purchaseId = purchaseIdOf(session);
            if (!sessionId || !purchaseId) {
              return { received: true, outcome: "unknown" };
            }
            const outcome = yield* deps.upgrades.failPurchase({
              purchaseId,
              checkoutSessionId: sessionId,
              status: type === CHECKOUT_EXPIRED ? "expired" : "failed",
            });
            return { received: true, outcome };
          }

          if (type === REFUND_FAILED) {
            const refund = Schema.decodeUnknownOption(RefundFailedObject)(envelope.data?.object);
            if (Option.isNone(refund)) return { received: true, outcome: "unknown" };
            const outcome = yield* deps.upgrades.refundFailed({
              purchaseId: refund.value.metadata.purchaseId,
              refundId: refund.value.id,
              paymentIntentId: refund.value.payment_intent ?? null,
            });
            return { received: true, outcome };
          }

          return { received: true };
        }).pipe(
          Effect.provideService(DbService, db),
          Effect.catchTag("StripeSignatureError", (error) =>
            Effect.sync(() => {
              set.status = 400;
              return { error: "invalid_signature", reason: error.reason };
            }),
          ),
          Effect.tapDefect((cause) => Effect.logError("stripe platform webhook defect", cause)),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              set.status = 500;
              return { error: "Internal error" };
            }),
          ),
        ),
      );
    },
  );
