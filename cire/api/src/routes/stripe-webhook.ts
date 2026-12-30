import { epochSecondsToInstant } from "@cire/db/instant";
import { Temporal } from "@shared/temporal";
import { Effect } from "effect";
import { Elysia } from "elysia";

import { DbService } from "../db";
import type { Db } from "../db";
import { MAX_EVENT_BYTES, readBoundedText } from "../lib/webhook-body";
import { metricRegistryStripeUnmatched } from "../metrics";
import type { StripeUnmatchedEvent } from "../metrics";
import { runCire } from "../observability";
import { registryService } from "../services/registry";
import { verifyStripeWebhook } from "../services/stripe";

const reportUnmatched = (event: StripeUnmatchedEvent, stripeAccountId: string) =>
  registryService.stripeAccountTypeNamed(stripeAccountId).pipe(
    Effect.tap((account) => Effect.sync(() => metricRegistryStripeUnmatched(event, account))),
    Effect.flatMap((account) =>
      account === "standard"
        ? Effect.logInfo("stripe webhook: money event on a Standard account's own charge").pipe(
            Effect.annotateLogs({ event }),
          )
        : Effect.logWarning("stripe webhook: money event for a gift cire has no row for").pipe(
            Effect.annotateLogs({ event, account }),
          ),
    ),
  );

const GIFT_ID_PREFIX = "rct_";

const ACCOUNT_UPDATED = "account.updated";
const CHECKOUT_COMPLETED = "checkout.session.completed";
const CHECKOUT_ASYNC_SUCCEEDED = "checkout.session.async_payment_succeeded";
const CHECKOUT_ASYNC_FAILED = "checkout.session.async_payment_failed";
const CHECKOUT_EXPIRED = "checkout.session.expired";
const CHARGE_REFUNDED = "charge.refunded";
const ACCOUNT_DEAUTHORIZED = "account.application.deauthorized";
const DISPUTE_CREATED = "charge.dispute.created";
const DISPUTE_CLOSED = "charge.dispute.closed";

export interface StripeWebhookDeps {
  /** Stripe's signing secret for this endpoint. Absent ⇒ do not mount. */
  readonly webhookSecret: string;
}

interface StripeEventEnvelope {
  type?: unknown;
  created?: unknown;
  account?: unknown;
  data?: { object?: unknown };
}

interface CheckoutSessionObject {
  id?: unknown;
  payment_intent?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  currency?: unknown;
  client_reference_id?: unknown;
  metadata?: { contributionId?: unknown };
}

interface ChargeObject {
  payment_intent?: unknown;
  currency?: unknown;
  refunded?: unknown;
  amount_refunded?: unknown;
}

interface DisputeObject {
  created?: unknown;
  payment_intent?: unknown;
  status?: unknown;
}

function disputeVerdict(status: unknown): "won" | "lost" | null {
  if (status === "won" || status === "warning_closed") return "won";
  return status === "lost" ? "lost" : null;
}

function disputeOpenedAt(created: unknown, now: number): Temporal.Instant | null {
  return typeof created === "number" && Number.isInteger(created) && created > 0 && created <= now
    ? epochSecondsToInstant(created)
    : null;
}

function metaString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function contributionIdOf(session: CheckoutSessionObject | undefined): string | null {
  return metaString(session?.client_reference_id) ?? metaString(session?.metadata?.contributionId);
}

export const createStripeWebhookRoutes = (db: Db, deps: StripeWebhookDeps) =>
  new Elysia().post("/api/stripe/webhook", { parse: () => ({}) }, async ({ request, set }) => {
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
    const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

    return runCire(
      Effect.gen(function* () {
        const event = yield* verifyStripeWebhook({
          payload,
          signatureHeader,
          secret: deps.webhookSecret,
          now,
        });
        const envelope = event as StripeEventEnvelope;
        const type = typeof envelope.type === "string" ? envelope.type : "";

        if (type === ACCOUNT_UPDATED) {
          const account = envelope.data?.object as {
            id?: unknown;
            charges_enabled?: unknown;
            payouts_enabled?: unknown;
            default_currency?: unknown;
          };
          if (typeof account?.id !== "string") {
            return { received: true };
          }
          const matched = yield* registryService.applyStripeAccountState({
            id: account.id,
            chargesEnabled: account.charges_enabled === true,
            payoutsEnabled: account.payouts_enabled === true,
            defaultCurrency:
              typeof account.default_currency === "string" && account.default_currency.length > 0
                ? account.default_currency.toUpperCase()
                : undefined,
            observedAt: typeof envelope.created === "number" ? envelope.created : undefined,
          });
          return { received: true, matched };
        }

        if (type === CHECKOUT_COMPLETED || type === CHECKOUT_ASYNC_SUCCEEDED) {
          const session = envelope.data?.object as CheckoutSessionObject;
          const stripeAccountId = metaString(envelope.account);
          const sessionId = metaString(session?.id);
          const contributionId = contributionIdOf(session);
          if (
            !stripeAccountId ||
            !sessionId ||
            !contributionId ||
            !contributionId.startsWith(GIFT_ID_PREFIX)
          ) {
            return { received: true, outcome: "unknown" };
          }

          const outcome = yield* registryService.settleContribution({
            contributionId,
            checkoutSessionId: sessionId,
            stripeAccountId,
            paymentIntentId: metaString(session?.payment_intent),
            paid: type === CHECKOUT_ASYNC_SUCCEEDED || session?.payment_status === "paid",
            stripeAmountPaid:
              typeof session?.amount_total === "number" ? session.amount_total : null,
            paidCurrency: metaString(session?.currency),
          });
          return { received: true, outcome };
        }

        if (type === CHECKOUT_ASYNC_FAILED || type === CHECKOUT_EXPIRED) {
          const session = envelope.data?.object as CheckoutSessionObject;
          const stripeAccountId = metaString(envelope.account);
          const sessionId = metaString(session?.id);
          const contributionId = contributionIdOf(session);
          if (
            !stripeAccountId ||
            !sessionId ||
            !contributionId ||
            !contributionId.startsWith(GIFT_ID_PREFIX)
          ) {
            return { received: true, outcome: "unknown" };
          }

          const outcome = yield* registryService.failContribution({
            contributionId,
            checkoutSessionId: sessionId,
            stripeAccountId,
          });
          return { received: true, outcome };
        }

        if (type === CHARGE_REFUNDED) {
          const charge = envelope.data?.object as ChargeObject;
          const stripeAccountId = metaString(envelope.account);
          const paymentIntentId = metaString(charge?.payment_intent);
          if (!stripeAccountId || !paymentIntentId) {
            return { received: true, outcome: "unknown" };
          }
          const outcome = yield* registryService.refundContribution({
            paymentIntentId,
            stripeAccountId,
            stripeAmountRefunded:
              typeof charge?.amount_refunded === "number" ? charge.amount_refunded : null,
            chargeCurrency: metaString(charge?.currency),
            fullyRefunded: charge?.refunded === true,
          });
          if (outcome === "unknown") yield* reportUnmatched("refund", stripeAccountId);
          return { received: true, outcome };
        }

        if (type === ACCOUNT_DEAUTHORIZED) {
          const stripeAccountId = metaString(envelope.account);
          if (!stripeAccountId) return { received: true };
          const matched = yield* registryService.detachStripeAccount({
            accountId: stripeAccountId,
            observedAt: typeof envelope.created === "number" ? envelope.created : undefined,
          });
          return { received: true, matched };
        }

        if (type === DISPUTE_CREATED || type === DISPUTE_CLOSED) {
          const dispute = envelope.data?.object as DisputeObject;
          const stripeAccountId = metaString(envelope.account);
          const paymentIntentId = metaString(dispute?.payment_intent);
          if (!stripeAccountId || !paymentIntentId) {
            return { received: true, outcome: "unknown" };
          }
          const resolution = type === DISPUTE_CREATED ? "opened" : disputeVerdict(dispute?.status);
          if (!resolution) {
            return { received: true, outcome: "ignored" };
          }
          const outcome = yield* registryService.disputeContribution({
            paymentIntentId,
            stripeAccountId,
            resolution,
            disputeCreatedAt: disputeOpenedAt(dispute?.created, now),
          });
          if (outcome === "unknown") yield* reportUnmatched("dispute", stripeAccountId);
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
        Effect.tapDefect((cause) => Effect.logError("stripe webhook defect", cause)),
        Effect.catchDefect(() =>
          Effect.sync(() => {
            set.status = 500;
            return { error: "Internal error" };
          }),
        ),
      ),
    );
  });
