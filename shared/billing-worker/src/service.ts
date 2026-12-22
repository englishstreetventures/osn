import {
  PURCHASE_STATUSES,
  type AccessBusy,
  type AccessHookError,
  type AcknowledgementRefused,
  type AlreadySubscribed,
  type Billing,
  type BillingProviderError,
  type BillingStatus,
  type BillingStorageError,
  type CatalogueEntry,
  type CheckoutInFlight,
  type CurrencyNotOffered,
  type NoBillingCustomer,
  type PlanUnavailable,
  type ProductOffer,
  type ProductUnavailable,
  type PurchaseCalls,
  type PurchaseNotFound,
  type PurchaseStateRefused,
  type PurchaseStatus,
  type PurchaseUnsettled,
  type PurchaseView,
  type ReferenceRetryChanged,
  type ReferenceUsed,
  type RefundAnswer,
  type ReturnUrlRefused,
  type UnknownFeature,
  type UnknownPlan,
  type UnknownProduct,
} from "@shared/billing";
import type { Temporal } from "@shared/temporal";
import { Data, Effect } from "effect";

import { metricCall, type BindingMethod, type CallRefusal, type PurchaseRefusal } from "./metrics";
import { InvalidCustomerRef, parseCustomerRef } from "./refs";

export type { BindingMethod, CallRefusal, PurchaseRefusal } from "./metrics";
export type { ProductOffer, PurchaseStatus, RefundAnswer } from "@shared/billing";

/** The billing calls the binding's methods make. */
export type ServiceBilling<
  PlanId extends string = string,
  FeatureId extends string = string,
> = Pick<
  Billing<PlanId, FeatureId>,
  "check" | "status" | "checkout" | "portal" | "catalogue" | "forgetCustomer"
>;

/** The purchase calls the binding's methods make, all for the catalogue's one consumer. */
export type ServicePurchases<ProductId extends string = string> = Pick<
  PurchaseCalls<ProductId>,
  | "products"
  | "purchase"
  | "purchaseStatus"
  | "completePurchase"
  | "refundPurchase"
  | "acknowledgePurchase"
>;

export interface ServiceDeps<
  PlanId extends string = string,
  FeatureId extends string = string,
  ProductId extends string = string,
> {
  readonly billing: ServiceBilling<PlanId, FeatureId>;
  /** The catalogue's currencies, upper case; `checkout` refuses any other. */
  readonly currencies: readonly string[];
  /** `BILLING_CHECKOUT_ENABLED` is `true`; `checkout` refuses otherwise. */
  readonly checkoutEnabled: boolean;
  /** The catalogue consumer's purchase calls; `null` while the Worker sells nothing, and every purchase call answers `purchases_off`. */
  readonly purchases: ServicePurchases<ProductId> | null;
  /** `BILLING_PURCHASE_ENABLED` is `true`; `purchase` and `products` refuse otherwise, and the other purchase calls still answer. */
  readonly purchaseEnabled: boolean;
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

/** `T` as the binding sends it: each moment as ISO text with milliseconds, since an Instant does not clone. */
export type Sent<T> = T extends Temporal.Instant
  ? string
  : T extends object
    ? { readonly [K in keyof T]: Sent<T[K]> }
    : T;

/** Every subscription, grant and feature answer the Worker holds for an organisation. */
export type StatusAnswer<
  PlanId extends string = string,
  FeatureId extends string = string,
> = Answer<Sent<BillingStatus<PlanId, FeatureId>>>;

export type CheckoutAnswer = Answer<{ readonly url: string; readonly reused: boolean }>;

export type PortalAnswer = Answer<{ readonly url: string }>;

export type CatalogueAnswer<PlanId extends string = string> = Answer<{
  readonly plans: readonly CatalogueEntry<PlanId>[];
}>;

export type ForgetAnswer = Answer<{ readonly forgotten: boolean }>;

/**
 * Why a purchase call answered `ok: false`: a {@link PurchaseRefusal}, a
 * return URL off the product's origins, or `unavailable` when Stripe, the
 * database or the Worker's configuration failed.
 */
export type PurchaseCallRefusal = PurchaseRefusal | "return_url_refused" | "unavailable";

export interface PurchaseRefused {
  readonly ok: false;
  readonly error: PurchaseCallRefusal;
}

export type PurchaseAnswer<A extends object> = ({ readonly ok: true } & A) | PurchaseRefused;

/** Every product the catalogue's consumer buys, as `purchase` would sell it. */
export type ProductsAnswer<ProductId extends string = string> = PurchaseAnswer<{
  readonly products: readonly ProductOffer<ProductId>[];
}>;

/**
 * The Checkout page for one purchase; `sessionId` is Stripe's id for it, and
 * `expiresAt` is when it closes, epoch milliseconds.
 */
export type PurchaseStartedAnswer = PurchaseAnswer<{
  readonly sessionId: string;
  readonly url: string;
  readonly reused: boolean;
  readonly expiresAt: number;
}>;

/** Where one purchase stands, from the database alone; `expiresAt` in epoch milliseconds. */
export type PurchaseStatusAnswer<ProductId extends string = string> = PurchaseAnswer<
  Omit<PurchaseView<ProductId>, "expiresAt"> & { readonly expiresAt: number }
>;

export type CompletePurchaseAnswer = PurchaseAnswer<{ readonly status: "completed" }>;

export type RefundPurchaseAnswer = PurchaseAnswer<{ readonly status: RefundAnswer }>;

export type AcknowledgePurchaseAnswer = PurchaseAnswer<{
  readonly status: PurchaseStatus;
  readonly acknowledged: boolean;
}>;

/**
 * One purchase of `product`. `reference` is the consumer's own id for it, and
 * `replaces` an earlier one whose open page it closes; both match
 * `^[A-Za-z0-9_-]{1,128}$`.
 */
export interface PurchaseRequest<ProductId extends string = string> {
  readonly reference: string;
  readonly product: ProductId;
  /** On one of the product's return origins. */
  readonly successUrl: string;
  readonly cancelUrl: string;
  readonly replaces?: string;
}

export interface PurchaseRefRequest {
  readonly reference: string;
}

export interface AcknowledgeRequest extends PurchaseRefRequest {
  readonly status: PurchaseStatus;
}

/** The calls a binding to `BillingService` makes. */
export interface BillingServiceCalls<
  PlanId extends string = string,
  FeatureId extends string = string,
  ProductId extends string = string,
> {
  check(ref: string, feature: FeatureId): Promise<Answer<CheckAnswer>>;
  status(ref: string): Promise<StatusAnswer<PlanId, FeatureId>>;
  checkout(input: CheckoutRequest<PlanId>): Promise<CheckoutAnswer>;
  portal(input: PortalRequest): Promise<PortalAnswer>;
  catalogue(): Promise<CatalogueAnswer<PlanId>>;
  forget(ref: string): Promise<ForgetAnswer>;
  products(): Promise<ProductsAnswer<ProductId>>;
  purchase(input: PurchaseRequest<ProductId>): Promise<PurchaseStartedAnswer>;
  purchaseStatus(input: PurchaseRefRequest): Promise<PurchaseStatusAnswer<ProductId>>;
  completePurchase(input: PurchaseRefRequest): Promise<CompletePurchaseAnswer>;
  refundPurchase(input: PurchaseRefRequest): Promise<RefundPurchaseAnswer>;
  acknowledgePurchase(input: AcknowledgeRequest): Promise<AcknowledgePurchaseAnswer>;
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

class PurchaseCallRefused extends Data.TaggedError("PurchaseCallRefused")<{
  readonly reason: PurchaseRefusal;
}> {}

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

type PurchaseFailure =
  | PurchaseCallRefused
  | UnknownProduct
  | ReturnUrlRefused
  | ProductUnavailable
  | ReferenceUsed
  | ReferenceRetryChanged
  | PurchaseUnsettled
  | PurchaseNotFound
  | PurchaseStateRefused
  | AcknowledgementRefused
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

const purchaseReasonOf = (failure: PurchaseFailure): PurchaseCallRefusal => {
  switch (failure._tag) {
    case "PurchaseCallRefused":
      return failure.reason;
    case "UnknownProduct":
      return "unknown_product";
    case "ReturnUrlRefused":
      return "return_url_refused";
    case "ProductUnavailable":
      return "product_unavailable";
    case "ReferenceUsed":
      return "reference_used";
    case "ReferenceRetryChanged":
      return "retry_changed";
    case "PurchaseUnsettled":
      return "purchase_unsettled";
    case "PurchaseNotFound":
      return "purchase_not_found";
    case "PurchaseStateRefused":
      return "purchase_state_refused";
    case "AcknowledgementRefused":
      return "acknowledgement_refused";
    case "BillingStorageError":
    case "BillingProviderError":
      return "unavailable";
  }
};

const EXPECTED: ReadonlySet<CallRefusal | PurchaseRefusal> = new Set([
  "already_subscribed",
  "checkout_in_flight",
  "no_billing_customer",
  "reference_used",
  "purchase_unsettled",
  "purchase_state_refused",
  "acknowledgement_refused",
  "purchase_disabled",
]);

const answer = <
  A extends object,
  F extends { readonly _tag: string },
  R extends CallRefusal | PurchaseRefusal,
>(
  method: BindingMethod,
  body: Effect.Effect<A, F>,
  reasonFor: (failure: F) => R,
): Effect.Effect<
  ({ readonly ok: true } & A) | { readonly ok: false; readonly error: R | "unavailable" }
> =>
  body.pipe(
    Effect.map((value): { readonly ok: true } & A => ({ ok: true, ...value })),
    Effect.tap(() => Effect.sync(() => metricCall(method, "ok"))),
    Effect.catch((failure) => {
      const reason = reasonFor(failure);
      const line = EXPECTED.has(reason)
        ? Effect.logInfo("billing_api: call refused")
        : Effect.logError("billing_api: call refused");
      return line.pipe(
        Effect.annotateLogs({ method, reason, cause: failure._tag }),
        Effect.andThen(Effect.sync(() => metricCall(method, reason))),
        Effect.as({ ok: false, error: reason } as const),
      );
    }),
    Effect.catchDefect(() =>
      Effect.logError("billing_api: call failed unexpectedly").pipe(
        Effect.annotateLogs({ method }),
        Effect.andThen(Effect.sync(() => metricCall(method, "unavailable"))),
        Effect.as({ ok: false, error: "unavailable" } as const),
      ),
    ),
    Effect.withSpan(`billing_api.${method}`),
  );

const call = <A extends object>(
  method: BindingMethod,
  body: Effect.Effect<A, Failure>,
): Effect.Effect<Answer<A>> => answer(method, body, reasonOf);

const purchaseCall = <A extends object>(
  method: BindingMethod,
  body: Effect.Effect<A, PurchaseFailure>,
): Effect.Effect<PurchaseAnswer<A>> => answer(method, body, purchaseReasonOf);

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
          until: access.until?.epochMilliseconds ?? null,
        };
      }),
    ),
  );

const isoText = (at: Temporal.Instant) => at.toString({ smallestUnit: "millisecond" });
const isoTextOrNull = (at: Temporal.Instant | null) => (at === null ? null : isoText(at));

const sentStatus = (held: BillingStatus): Sent<BillingStatus> => ({
  customerRef: held.customerRef,
  subscriptions: held.subscriptions.map((subscription) => ({
    ...subscription,
    currentPeriod:
      subscription.currentPeriod === null
        ? null
        : {
            start: isoText(subscription.currentPeriod.start),
            end: isoText(subscription.currentPeriod.end),
          },
    trialEnd: isoTextOrNull(subscription.trialEnd),
    pastDueSince: isoTextOrNull(subscription.pastDueSince),
    paidPeriod:
      subscription.paidPeriod === null
        ? null
        : {
            id: subscription.paidPeriod.id,
            start: isoText(subscription.paidPeriod.start),
            end: isoText(subscription.paidPeriod.end),
          },
  })),
  grants: held.grants.map((grant) => ({ ...grant, expiresAt: isoTextOrNull(grant.expiresAt) })),
  features: Object.fromEntries(
    Object.entries(held.features).map(([feature, access]) => [
      feature,
      { ...access, until: isoTextOrNull(access.until) },
    ]),
  ),
});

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
        const held = yield* deps.billing.status(customerRef);
        return sentStatus(held) as Sent<BillingStatus<PlanId, FeatureId>>;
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

const REFERENCE = /^[A-Za-z0-9_-]{1,128}$/;

const isReference = (value: unknown): value is string =>
  typeof value === "string" && REFERENCE.test(value);

const isPurchaseStatus = (value: unknown): value is PurchaseStatus =>
  (PURCHASE_STATUSES as readonly unknown[]).includes(value);

const refused = (reason: PurchaseRefusal) => Effect.fail(new PurchaseCallRefused({ reason }));

const wellFormed = (input: unknown, withReplaces: boolean): boolean => {
  if (typeof input !== "object" || input === null) return false;
  const fields = input as { readonly reference?: unknown; readonly replaces?: unknown };
  if (!isReference(fields.reference)) return false;
  return !withReplaces || fields.replaces === undefined || isReference(fields.replaces);
};

const purchasesFor = <ProductId extends string>(
  deps: Pick<ServiceDeps<string, string, ProductId>, "purchases">,
  inputWellFormed: boolean,
): Effect.Effect<ServicePurchases<ProductId>, PurchaseCallRefused> => {
  if (deps.purchases === null) return refused("purchases_off");
  if (!inputWellFormed) return refused("invalid_reference");
  return Effect.succeed(deps.purchases);
};

/**
 * Every product the consumer buys, with the amount Stripe holds for it.
 * Cached per isolate. Refused wherever `purchase` is, so a caller never lists
 * what it could not buy.
 */
export const products = <PlanId extends string, FeatureId extends string, ProductId extends string>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
): Promise<ProductsAnswer<ProductId>> =>
  deps.run(
    purchaseCall(
      "products",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, true);
        if (!deps.purchaseEnabled) return yield* refused("purchase_disabled");
        return { products: yield* purchases.products() };
      }),
    ),
  );

/**
 * Opens, or answers again, the Stripe Checkout page for one purchase, for
 * the catalogue's consumer whatever the input names. Refused before Stripe
 * or the database while the Worker sells nothing or purchase is off.
 */
export const purchase = <PlanId extends string, FeatureId extends string, ProductId extends string>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
  input: PurchaseRequest<ProductId>,
): Promise<PurchaseStartedAnswer> =>
  deps.run(
    purchaseCall(
      "purchase",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, wellFormed(input, true));
        if (!deps.purchaseEnabled) return yield* refused("purchase_disabled");
        const started = yield* purchases.purchase({
          reference: input.reference,
          productId: input.product,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
          replaces: input.replaces,
        });
        return {
          sessionId: started.sessionId,
          url: started.url,
          reused: started.reused,
          expiresAt: started.expiresAt.epochMilliseconds,
        };
      }),
    ),
  );

/** Where one purchase stands. The database only. */
export const purchaseStatus = <
  PlanId extends string,
  FeatureId extends string,
  ProductId extends string,
>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
  input: PurchaseRefRequest,
): Promise<PurchaseStatusAnswer<ProductId>> =>
  deps.run(
    purchaseCall(
      "purchaseStatus",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, wellFormed(input, false));
        const view = yield* purchases.purchaseStatus({ reference: input.reference });
        return { ...view, expiresAt: view.expiresAt.epochMilliseconds };
      }),
    ),
  );

/** The consumer has delivered what was paid for; billing refunds it no more. */
export const completePurchase = <
  PlanId extends string,
  FeatureId extends string,
  ProductId extends string,
>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
  input: PurchaseRefRequest,
): Promise<CompletePurchaseAnswer> =>
  deps.run(
    purchaseCall(
      "completePurchase",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, wellFormed(input, false));
        return yield* purchases.completePurchase({ reference: input.reference });
      }),
    ),
  );

/** Refunds a paid purchase in full, once; answers where the refund stands. */
export const refundPurchase = <
  PlanId extends string,
  FeatureId extends string,
  ProductId extends string,
>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
  input: PurchaseRefRequest,
): Promise<RefundPurchaseAnswer> =>
  deps.run(
    purchaseCall(
      "refundPurchase",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, wellFormed(input, false));
        return yield* purchases.refundPurchase({ reference: input.reference });
      }),
    ),
  );

/** Records that the consumer has acted on a waiting status, which stops its re-send. */
export const acknowledgePurchase = <
  PlanId extends string,
  FeatureId extends string,
  ProductId extends string,
>(
  deps: ServiceDeps<PlanId, FeatureId, ProductId>,
  input: AcknowledgeRequest,
): Promise<AcknowledgePurchaseAnswer> =>
  deps.run(
    purchaseCall(
      "acknowledgePurchase",
      Effect.gen(function* () {
        const purchases = yield* purchasesFor(deps, wellFormed(input, false));
        if (!isPurchaseStatus(input.status)) return yield* refused("invalid_status");
        return yield* purchases.acknowledgePurchase({
          reference: input.reference,
          status: input.status,
        });
      }),
    ),
  );
