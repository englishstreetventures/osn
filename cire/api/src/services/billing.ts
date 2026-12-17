import type * as BillingWorker from "@cire/billing/service";
import { Clock, Data, Duration, Effect } from "effect";

import { type BillingCallMethod, metricBillingCall } from "../metrics";

/** How long one call over the binding may take before it counts as `unavailable`. */
export const BILLING_CALL_TIMEOUT = "3 seconds";

/** {@link BILLING_CALL_TIMEOUT} for a purchase call, which no person waits on. */
export const PURCHASE_CALL_TIMEOUT = "10 seconds";

/** {@link PURCHASE_CALL_TIMEOUT} for `refundPurchase`, which waits on a Stripe refund inside the Worker. */
export const PURCHASE_REFUND_TIMEOUT = "25 seconds";

/** The Worker vars that switch vendor billing on, each read on only as the exact text `true`. */
export interface VendorBillingVars {
  readonly VENDOR_BILLING_CHECKOUT_ENABLED?: string | undefined;
  readonly VENDOR_BILLING_ENFORCED?: string | undefined;
  readonly VENDOR_BILLING_INR_ENABLED?: string | undefined;
}

/** Vendor billing's three switches, as `fetch` and the scheduled sweep both read them. */
export interface VendorBillingFlags {
  /** The vendor billing routes exist. */
  readonly checkoutEnabled: boolean;
  /** Enquiries are routed by whether the listing's organisation holds `vendor_pro`. */
  readonly enforced: boolean;
  /** Checkout offers INR prices. */
  readonly inrEnabled: boolean;
}

export const vendorBillingFlags = (vars: VendorBillingVars): VendorBillingFlags => ({
  checkoutEnabled: vars.VENDOR_BILLING_CHECKOUT_ENABLED === "true",
  enforced: vars.VENDOR_BILLING_ENFORCED === "true",
  inrEnabled: vars.VENDOR_BILLING_INR_ENABLED === "true",
});

/** Whether this deployment sells wedding upgrades: `WEDDING_UPGRADES_ENABLED` is the exact text `true`. */
export const sellsWeddingUpgrades = (vars: {
  readonly WEDDING_UPGRADES_ENABLED?: string | undefined;
}): boolean => vars.WEDDING_UPGRADES_ENABLED === "true";

const VENDOR_PRO = "vendor_pro";

/** Why the Worker answered a call `ok: false`, or `unavailable` for a failure it could not explain. */
export type BillingRefusalReason = BillingWorker.CallRefusal;

/** What a checkout asks the Worker for. `plan` is forwarded as given; the Worker refuses an unknown one. */
export interface BillingCheckoutInput {
  readonly plan: string;
  readonly currency: string;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

/**
 * The binding's methods cire-api calls, as `BillingService` in
 * `cire/billing/src/entry.ts` serves them. RPC arguments are untyped at run
 * time, so `plan` is a plain string here: the Worker checks it.
 */
export interface BillingBinding {
  check(
    ref: string,
    feature: typeof VENDOR_PRO,
  ): Promise<BillingWorker.Answer<BillingWorker.CheckAnswer>>;
  status(ref: string): Promise<BillingWorker.StatusAnswer>;
  checkout(
    input: Omit<BillingWorker.CheckoutRequest, "plan"> & { readonly plan: string },
  ): Promise<BillingWorker.CheckoutAnswer>;
  portal(input: BillingWorker.PortalRequest): Promise<BillingWorker.PortalAnswer>;
  catalogue(): Promise<BillingWorker.CatalogueAnswer>;
  products(): Promise<BillingWorker.ProductsAnswer>;
  purchase(input: BillingWorker.PurchaseRequest): Promise<BillingWorker.PurchaseStartedAnswer>;
  purchaseStatus(
    input: BillingWorker.PurchaseRefRequest,
  ): Promise<BillingWorker.PurchaseStatusAnswer>;
  completePurchase(
    input: BillingWorker.PurchaseRefRequest,
  ): Promise<BillingWorker.CompletePurchaseAnswer>;
  refundPurchase(
    input: BillingWorker.PurchaseRefRequest,
  ): Promise<BillingWorker.RefundPurchaseAnswer>;
  acknowledgePurchase(
    input: BillingWorker.AcknowledgeRequest,
  ): Promise<BillingWorker.AcknowledgePurchaseAnswer>;
}

/** A call the Worker refused, or one that failed; `reason` is the Worker's, or `unavailable`. */
export class BillingRefused extends Data.TaggedError("BillingRefused")<{
  readonly method: BillingCallMethod;
  readonly reason: BillingRefusalReason;
}> {}

/** {@link BillingRefused} for a purchase call, with the purchase calls' own reasons. */
export class PurchaseRefused extends Data.TaggedError("PurchaseRefused")<{
  readonly method: BillingCallMethod;
  readonly reason: BillingWorker.PurchaseCallRefusal;
}> {}

/** Whether an organisation holds `vendor_pro`: `unavailable` when the Worker could not say. */
export type VendorProAnswer = "yes" | "no" | "unavailable";

type Success<A> = Extract<A, { readonly ok: true }>;
type StatusAnswer = Success<Awaited<ReturnType<BillingBinding["status"]>>>;

/** An organisation's subscriptions, grants and feature answers, without its reference. */
export type BillingStatusDto = Omit<StatusAnswer, "ok" | "customerRef">;

/** Every plan the Worker sells, with the amounts Stripe holds. */
export type BillingCatalogueEntry = Success<
  Awaited<ReturnType<BillingBinding["catalogue"]>>
>["plans"][number];

export interface BillingClient {
  /** Does the organisation hold `vendor_pro`? Never fails. */
  holdsVendorPro(orgId: string): Effect.Effect<VendorProAnswer>;
  status(orgId: string): Effect.Effect<BillingStatusDto, BillingRefused>;
  checkout(
    orgId: string,
    input: BillingCheckoutInput,
  ): Effect.Effect<{ readonly url: string }, BillingRefused>;
  portal(orgId: string, returnUrl: string): Effect.Effect<{ readonly url: string }, BillingRefused>;
  catalogue(): Effect.Effect<readonly BillingCatalogueEntry[], BillingRefused>;
}

/** Where one wedding upgrade's purchase stands, as the Worker holds it. */
export type PurchaseView = Success<BillingWorker.PurchaseStatusAnswer>;

/** Every status the Worker gives a purchase. */
export type PurchaseStatus = BillingWorker.PurchaseStatus;

/** One wedding upgrade the Worker sells, with the amount Stripe holds for it. */
export type ProductOffer = Success<BillingWorker.ProductsAnswer>["products"][number];

/** A wedding upgrade's product id, as the Worker names it. */
export type WeddingProductId = BillingWorker.WeddingProductId;

/** What `purchase` asks the Worker for: one wedding upgrade, under cire's `upg_` reference. */
export type PurchaseRequest = BillingWorker.PurchaseRequest;

/** The Checkout page the Worker opened, or answered again, for one purchase. */
export type PurchaseStarted = Success<BillingWorker.PurchaseStartedAnswer>;

/** The purchase calls buying and settling an upgrade make, each by its `upg_` reference. */
export interface PurchaseClient {
  /** Every product the Worker sells, within `timeout` (the client's own budget when absent). */
  products(timeout?: Duration.Input): Effect.Effect<readonly ProductOffer[], PurchaseRefused>;
  purchase(input: PurchaseRequest): Effect.Effect<PurchaseStarted, PurchaseRefused>;
  purchaseStatus(reference: string): Effect.Effect<PurchaseView, PurchaseRefused>;
  completePurchase(
    reference: string,
  ): Effect.Effect<Success<BillingWorker.CompletePurchaseAnswer>, PurchaseRefused>;
  refundPurchase(
    reference: string,
  ): Effect.Effect<Success<BillingWorker.RefundPurchaseAnswer>, PurchaseRefused>;
  acknowledgePurchase(
    reference: string,
    status: PurchaseStatus,
  ): Effect.Effect<Success<BillingWorker.AcknowledgePurchaseAnswer>, PurchaseRefused>;
}

function originOf(issuer: string): string | null {
  return URL.canParse(issuer) ? new URL(issuer).origin : null;
}

type AnyAnswer<Reason> =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: Reason | "unavailable" };

const callBinding = <
  A extends AnyAnswer<Reason>,
  Reason extends string,
  E extends { readonly reason: Reason | "unavailable" },
>(
  bound: BillingBinding | undefined,
  method: BillingCallMethod,
  timeout: Duration.Input,
  run: (bound: BillingBinding) => Promise<A>,
  refuse: (reason: Reason | "unavailable") => E,
): Effect.Effect<Success<A>, E> => {
  const unavailable = refuse("unavailable");
  const answered: Effect.Effect<A, E> =
    bound === undefined
      ? Effect.fail(unavailable)
      : Effect.tryPromise({ try: () => run(bound), catch: () => unavailable }).pipe(
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () => Effect.fail(unavailable),
          }),
        );
  return answered.pipe(
    Effect.flatMap((answer): Effect.Effect<Success<A>, E> =>
      answer.ok ? Effect.succeed(answer as Success<A>) : Effect.fail(refuse(answer.error)),
    ),
    Effect.tap(() => Effect.sync(() => metricBillingCall(method, "ok"))),
    Effect.tapError((refused) =>
      Effect.sync(() =>
        metricBillingCall(method, refused.reason === "unavailable" ? "unavailable" : "refused"),
      ),
    ),
    Effect.withSpan(`cire.billing.${method}`),
  );
};

/**
 * The client over `binding`, for organisations on the network `issuer`
 * names. An absent binding, or an issuer that is not a URL, makes every call
 * `unavailable` without calling anything.
 */
export function createBillingClient(
  binding: BillingBinding | undefined,
  issuer: string,
): BillingClient {
  const origin = originOf(issuer);
  const refOf = (orgId: string): string => `${origin}:${orgId}`;

  const call = <A extends object>(
    method: BillingCallMethod,
    run: (bound: BillingBinding) => Promise<BillingWorker.Answer<A>>,
  ) =>
    callBinding(
      origin === null ? undefined : binding,
      method,
      BILLING_CALL_TIMEOUT,
      run,
      (reason: BillingRefusalReason) => new BillingRefused({ method, reason }),
    );

  return {
    holdsVendorPro: (orgId) =>
      call("check", (bound) => bound.check(refOf(orgId), VENDOR_PRO)).pipe(
        Effect.map((answer): VendorProAnswer => (answer.allowed ? "yes" : "no")),
        Effect.catchTag("BillingRefused", () => Effect.succeed<VendorProAnswer>("unavailable")),
      ),
    status: (orgId) =>
      call("status", (bound) => bound.status(refOf(orgId))).pipe(
        Effect.map(({ subscriptions, grants, features }) => ({ subscriptions, grants, features })),
      ),
    checkout: (orgId, input) =>
      call("checkout", (bound) =>
        bound.checkout({
          ref: refOf(orgId),
          plan: input.plan,
          currency: input.currency,
          successUrl: input.successUrl,
          cancelUrl: input.cancelUrl,
        }),
      ).pipe(Effect.map(({ url }) => ({ url }))),
    portal: (orgId, returnUrl) =>
      call("portal", (bound) => bound.portal({ ref: refOf(orgId), returnUrl })).pipe(
        Effect.map(({ url }) => ({ url })),
      ),
    catalogue: () =>
      call("catalogue", (bound) => bound.catalogue()).pipe(Effect.map(({ plans }) => plans)),
  };
}

/** How {@link createPurchaseClient} times its calls. */
export interface PurchaseClientOptions {
  /**
   * One budget for every call, `refundPurchase` included, in place of each
   * call's own. A settle a person waits on passes {@link BILLING_CALL_TIMEOUT}
   * and leaves what it could not finish to the queue.
   */
  readonly timeout?: Duration.Input;
}

/** The purchase calls over `binding`; with none bound, every call is `unavailable`. */
export function createPurchaseClient(
  binding: BillingBinding | undefined,
  options: PurchaseClientOptions = {},
): PurchaseClient {
  const call = <A extends object>(
    method: BillingCallMethod,
    run: (bound: BillingBinding) => Promise<BillingWorker.PurchaseAnswer<A>>,
    timeout: Duration.Input = PURCHASE_CALL_TIMEOUT,
  ) =>
    callBinding(
      binding,
      method,
      options.timeout ?? timeout,
      run,
      (reason: BillingWorker.PurchaseCallRefusal) => new PurchaseRefused({ method, reason }),
    );

  return {
    products: (timeout) =>
      callBinding(
        binding,
        "products",
        timeout ?? options.timeout ?? PURCHASE_CALL_TIMEOUT,
        (bound) => bound.products(),
        (reason: BillingWorker.PurchaseCallRefusal) =>
          new PurchaseRefused({ method: "products", reason }),
      ).pipe(Effect.map(({ products }) => products)),
    purchase: (input) => call("purchase", (bound) => bound.purchase(input)),
    purchaseStatus: (reference) =>
      call("purchaseStatus", (bound) => bound.purchaseStatus({ reference })),
    completePurchase: (reference) =>
      call("completePurchase", (bound) => bound.completePurchase({ reference })),
    refundPurchase: (reference) =>
      call(
        "refundPurchase",
        (bound) => bound.refundPurchase({ reference }),
        PURCHASE_REFUND_TIMEOUT,
      ),
    acknowledgePurchase: (reference, status) =>
      call("acknowledgePurchase", (bound) => bound.acknowledgePurchase({ reference, status })),
  };
}

/**
 * The vendor gate's answer for an organisation: asked, and asked once more
 * when the first answer is `unavailable`, both inside one
 * {@link BILLING_CALL_TIMEOUT}. A first call that failed at once gets a
 * second try with what is left; one that timed out gets none, so a hung
 * Worker costs the caller one timeout, not two. Still `unavailable` after
 * that, the caller decides what a failure means; the enquiry path treats it
 * as a subscriber, so a paying vendor is never sent to email by an outage.
 */
export const askVendorPro = (
  client: BillingClient,
  orgId: string,
): Effect.Effect<VendorProAnswer> =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const first = yield* client.holdsVendorPro(orgId);
    if (first !== "unavailable") return first;
    const left =
      Duration.toMillis(BILLING_CALL_TIMEOUT) - ((yield* Clock.currentTimeMillis) - started);
    if (left <= 0) return first;
    return yield* client.holdsVendorPro(orgId).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(left),
        orElse: () => Effect.succeed<VendorProAnswer>("unavailable"),
      }),
    );
  });
