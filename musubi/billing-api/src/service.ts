/**
 * The calls a product makes over the service binding, as plain functions.
 * `BillingService` in `entry.ts` is a thin shell over these.
 *
 * Every call decodes its customer reference first, so a malformed one is
 * refused before any read or write. Every call answers a result instead of
 * throwing: `{ ok: true, ... }`, or `{ ok: false, error }` naming why. A
 * product treats `unavailable` (the database or Stripe failed) as "no".
 */

import type {
  AccessBusy,
  AccessHookError,
  AlreadySubscribed,
  BillingProviderError,
  BillingStatus,
  BillingStorageError,
  CatalogueEntry,
  CheckoutInFlight,
  CurrencyNotOffered,
  NoBillingCustomer,
  PlanUnavailable,
  ReturnUrlRefused,
  UnknownFeature,
  UnknownPlan,
} from "@shared/billing";
import { Data, Effect } from "effect";

import type { VendorBilling } from "./billing";
import { metricCall, type BindingMethod, type CallRefusal } from "./metrics";
import { isCurrency, type VendorFeatureId, type VendorPlanId } from "./plans";
import { InvalidCustomerRef, parseCustomerRef } from "./refs";

export type { BindingMethod, CallRefusal } from "./metrics";

export interface ServiceDeps {
  readonly billing: VendorBilling;
  /** `BILLING_CHECKOUT_ENABLED` is `true`; `checkout` refuses otherwise. */
  readonly checkoutEnabled: boolean;
  /** Runs a call that cannot fail, with the Worker's logger and tracer. */
  readonly run: <A>(effect: Effect.Effect<A>) => Promise<A>;
}

export interface Refusal {
  readonly ok: false;
  readonly error: CallRefusal;
}

export type Answer<A extends object> = ({ readonly ok: true } & A) | Refusal;

export interface CheckAnswer {
  readonly allowed: boolean;
  readonly reason: "subscription" | "trial" | "grace" | "grant" | "none";
  /** The deciding subscription's Stripe status, or `null` when none bears on it. */
  readonly status: string | null;
  /** When the access ends (exclusive), epoch milliseconds; `null` when denied or open-ended. */
  readonly until: number | null;
}

export interface CheckoutRequest {
  readonly ref: string;
  readonly plan: VendorPlanId;
  /** `AUD` or `INR`, either case; any other is refused before Stripe is called. */
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

export interface PortalRequest {
  readonly ref: string;
  readonly returnUrl: string;
}

/** A refusal the Worker makes itself, before the package is called. */
class Refused extends Data.TaggedError("Refused")<{ readonly reason: CallRefusal }> {}

type Failure =
  | Refused
  | InvalidCustomerRef
  | UnknownFeature
  | UnknownPlan
  | PlanUnavailable
  | CurrencyNotOffered
  | AlreadySubscribed
  | CheckoutInFlight
  | ReturnUrlRefused
  | NoBillingCustomer
  | AccessBusy
  | AccessHookError
  | BillingStorageError
  | BillingProviderError;

const reasonOf = (failure: Failure): CallRefusal => {
  switch (failure._tag) {
    case "Refused":
      return failure.reason;
    case "InvalidCustomerRef":
      return "invalid_ref";
    case "UnknownFeature":
      return "unknown_feature";
    case "UnknownPlan":
      return "unknown_plan";
    case "PlanUnavailable":
      return "plan_unavailable";
    case "CurrencyNotOffered":
      return "currency_refused";
    case "AlreadySubscribed":
      return "already_subscribed";
    case "CheckoutInFlight":
      return "checkout_in_flight";
    case "ReturnUrlRefused":
      return "return_url_refused";
    case "NoBillingCustomer":
      return "no_billing_customer";
    case "AccessBusy":
    case "AccessHookError":
    case "BillingStorageError":
    case "BillingProviderError":
      return "unavailable";
  }
};

/** What a buyer's own state explains; every other refusal is a fault worth an error line. */
const EXPECTED: ReadonlySet<CallRefusal> = new Set([
  "already_subscribed",
  "checkout_in_flight",
  "no_billing_customer",
]);

const refuse = (method: BindingMethod, failure: Failure): Effect.Effect<Refusal> => {
  const reason = reasonOf(failure);
  const line = EXPECTED.has(reason)
    ? Effect.logInfo("billing_api: call refused")
    : Effect.logError("billing_api: call refused");
  return line.pipe(
    Effect.annotateLogs({ method, reason, cause: failure._tag }),
    Effect.andThen(Effect.sync(() => metricCall(method, reason))),
    Effect.as({ ok: false, error: reason } as const),
  );
};

/** One call over the binding: its span, its metric, and every failure turned into a refusal. */
const call = <A extends object>(
  method: BindingMethod,
  body: Effect.Effect<A, Failure>,
): Effect.Effect<Answer<A>> =>
  body.pipe(
    Effect.map((value): Answer<A> => ({ ok: true, ...value })),
    Effect.tap(() => Effect.sync(() => metricCall(method, "ok"))),
    Effect.catch((failure) => refuse(method, failure)),
    Effect.catchDefect(() =>
      Effect.logError("billing_api: call failed unexpectedly").pipe(
        Effect.annotateLogs({ method }),
        Effect.andThen(Effect.sync(() => metricCall(method, "unavailable"))),
        Effect.as({ ok: false, error: "unavailable" } as const),
      ),
    ),
    Effect.withSpan(`billing_api.${method}`),
  );

/** The reference, unchanged, once it decodes; RPC arguments are untyped at run time. */
const decodeRef = (ref: unknown): Effect.Effect<string, InvalidCustomerRef> =>
  Effect.try({
    try: () => {
      if (typeof ref !== "string") {
        throw new InvalidCustomerRef({
          reason: "issuer",
          message: "the reference is not a string",
        });
      }
      parseCustomerRef(ref);
      return ref;
    },
    catch: (error) =>
      error instanceof InvalidCustomerRef
        ? error
        : new InvalidCustomerRef({ reason: "issuer", message: "the reference did not decode" }),
  });

/** Does this organisation hold this feature? The database only. */
export const check = (
  deps: ServiceDeps,
  ref: string,
  feature: VendorFeatureId,
): Promise<Answer<CheckAnswer>> =>
  deps.run(
    call(
      "check",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(ref);
        const access = yield* deps.billing.check(customerRef, feature);
        return {
          allowed: access.allowed,
          reason: access.reason,
          status: access.status,
          until: access.until?.getTime() ?? null,
        };
      }),
    ),
  );

/** Every subscription, grant and feature answer the Worker holds for this organisation. */
export const status = (
  deps: ServiceDeps,
  ref: string,
): Promise<Answer<BillingStatus<VendorPlanId, VendorFeatureId>>> =>
  deps.run(
    call(
      "status",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(ref);
        return yield* deps.billing.status(customerRef);
      }),
    ),
  );

/**
 * A Stripe Checkout URL for a subscription. Refused, before Stripe is called,
 * while checkout is off, for a currency other than AUD or INR, and for a
 * return URL off the allowed origins.
 */
export const checkout = (
  deps: ServiceDeps,
  input: CheckoutRequest,
): Promise<Answer<{ readonly url: string; readonly reused: boolean }>> =>
  deps.run(
    call(
      "checkout",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(input.ref);
        if (!deps.checkoutEnabled) {
          return yield* Effect.fail(new Refused({ reason: "checkout_disabled" }));
        }
        // The package writes a customer row before it can refuse a currency,
        // so the Worker refuses every currency but its own first.
        const currency = typeof input.currency === "string" ? input.currency.toUpperCase() : "";
        if (!isCurrency(currency)) {
          return yield* Effect.fail(new Refused({ reason: "currency_refused" }));
        }
        const session = yield* deps.billing.checkout({
          customerRef,
          planId: input.plan,
          currency,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
        });
        return { url: session.url, reused: session.reused };
      }),
    ),
  );

/** A Stripe customer portal URL for an organisation that has been to Checkout. */
export const portal = (
  deps: ServiceDeps,
  input: PortalRequest,
): Promise<Answer<{ readonly url: string }>> =>
  deps.run(
    call(
      "portal",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(input.ref);
        const session = yield* deps.billing.portal({ customerRef, returnUrl: input.returnUrl });
        return { url: session.url };
      }),
    ),
  );

/** Every plan with the amounts, currencies and tax behaviour Stripe holds. Cached per isolate. */
export const catalogue = (
  deps: ServiceDeps,
): Promise<Answer<{ readonly plans: readonly CatalogueEntry<VendorPlanId>[] }>> =>
  deps.run(
    call(
      "catalogue",
      Effect.gen(function* () {
        return { plans: yield* deps.billing.catalogue() };
      }),
    ),
  );

/**
 * Erasure: deletes the organisation's Stripe customer, which ends its
 * subscriptions, then its billing rows. The caller needs nothing more.
 * `forgotten` is false when the Worker held nothing for the reference, as a
 * repeat after a success finds. `unavailable` leaves every row, so calling
 * again finishes the erasure.
 */
export const forget = (
  deps: ServiceDeps,
  ref: string,
): Promise<Answer<{ readonly forgotten: boolean }>> =>
  deps.run(
    call(
      "forget",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(ref);
        return { forgotten: yield* deps.billing.forgetCustomer({ customerRef }) };
      }),
    ),
  );
