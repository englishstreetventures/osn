import type {
  AccessBusy,
  AccessHookError,
  AlreadySubscribed,
  Billing,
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

import { metricCall, type BindingMethod, type CallRefusal } from "./metrics";
import { InvalidCustomerRef, parseCustomerRef } from "./refs";

export type { BindingMethod, CallRefusal } from "./metrics";

/** The billing calls the binding's methods make. */
export type ServiceBilling<
  PlanId extends string = string,
  FeatureId extends string = string,
> = Pick<
  Billing<PlanId, FeatureId>,
  "check" | "status" | "checkout" | "portal" | "catalogue" | "forgetCustomer"
>;

export interface ServiceDeps<PlanId extends string = string, FeatureId extends string = string> {
  readonly billing: ServiceBilling<PlanId, FeatureId>;
  /** The catalogue's currencies, upper case; `checkout` refuses any other. */
  readonly currencies: readonly string[];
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

/** Every subscription, grant and feature answer the Worker holds for an organisation. */
export type StatusAnswer<
  PlanId extends string = string,
  FeatureId extends string = string,
> = Answer<BillingStatus<PlanId, FeatureId>>;

export type CheckoutAnswer = Answer<{ readonly url: string; readonly reused: boolean }>;

export type PortalAnswer = Answer<{ readonly url: string }>;

export type CatalogueAnswer<PlanId extends string = string> = Answer<{
  readonly plans: readonly CatalogueEntry<PlanId>[];
}>;

export type ForgetAnswer = Answer<{ readonly forgotten: boolean }>;

/** The calls a binding to `BillingService` makes. */
export interface BillingServiceCalls<
  PlanId extends string = string,
  FeatureId extends string = string,
> {
  check(ref: string, feature: FeatureId): Promise<Answer<CheckAnswer>>;
  status(ref: string): Promise<StatusAnswer<PlanId, FeatureId>>;
  checkout(input: CheckoutRequest<PlanId>): Promise<CheckoutAnswer>;
  portal(input: PortalRequest): Promise<PortalAnswer>;
  catalogue(): Promise<CatalogueAnswer<PlanId>>;
  forget(ref: string): Promise<ForgetAnswer>;
}

/** The one call a binding to `BillingErasure` makes. */
export interface BillingErasureCalls {
  forget(ref: string): Promise<ForgetAnswer>;
}

export interface CheckoutRequest<PlanId extends string = string> {
  readonly ref: string;
  readonly plan: PlanId;
  /** One of the catalogue's currencies, either case; any other is refused before Stripe is called. */
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

export interface PortalRequest {
  readonly ref: string;
  readonly returnUrl: string;
}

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
export const check = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
  ref: string,
  feature: FeatureId,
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
export const status = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
  ref: string,
): Promise<StatusAnswer<PlanId, FeatureId>> =>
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
 * while checkout is off, for a currency the catalogue does not list, and for
 * a return URL off the allowed origins.
 */
export const checkout = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
  input: CheckoutRequest<PlanId>,
): Promise<CheckoutAnswer> =>
  deps.run(
    call(
      "checkout",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(input.ref);
        if (!deps.checkoutEnabled) {
          return yield* Effect.fail(new Refused({ reason: "checkout_disabled" }));
        }
        const currency = typeof input.currency === "string" ? input.currency.toUpperCase() : "";
        if (!deps.currencies.includes(currency)) {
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
export const portal = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
  input: PortalRequest,
): Promise<PortalAnswer> =>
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
export const catalogue = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
): Promise<CatalogueAnswer<PlanId>> =>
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
export const forget = <PlanId extends string, FeatureId extends string>(
  deps: ServiceDeps<PlanId, FeatureId>,
  ref: string,
): Promise<ForgetAnswer> =>
  deps.run(
    call(
      "forget",
      Effect.gen(function* () {
        const customerRef = yield* decodeRef(ref);
        return { forgotten: yield* deps.billing.forgetCustomer({ customerRef }) };
      }),
    ),
  );
