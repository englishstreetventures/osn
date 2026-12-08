/**
 * The billing client: cire-api's calls to the billing Worker
 * (`@musubi/billing-api`) over the `BILLING` service binding.
 *
 * The Worker knows organisations by customer reference,
 * `<issuer origin>:<organisation id>`; the client builds it from the OSN
 * issuer cire-api trusts and a listing's `owner_org_id`, and never takes one
 * from a caller.
 *
 * Every call is bounded by {@link BILLING_CALL_TIMEOUT}, so a hung Worker
 * costs a request at most that long. A call the Worker refuses, one that
 * throws or times out, and any call with no binding bound fail
 * {@link BillingRefused} naming why; `unavailable` covers every failure the
 * Worker could not explain. The client writes no log line: each caller logs
 * once, in its own words, what a failure meant for it. It never logs or
 * returns a reference.
 *
 * Spans: `cire.billing.<method>`. Metric: `cire.billing.call.count`.
 */

import type * as BillingWorker from "@musubi/billing-api/service";
import { Clock, Data, Duration, Effect } from "effect";

import { type BillingCallMethod, metricBillingCall } from "../metrics";

/** How long one call over the binding may take before it counts as `unavailable`. */
export const BILLING_CALL_TIMEOUT = "3 seconds";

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

/** The feature every Cire vendor gate asks about. */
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
 * `musubi/billing-api/src/entry.ts` declares them. RPC arguments are untyped
 * at run time, so `plan` is a plain string here: the Worker checks it.
 */
export interface BillingBinding {
  check(
    ref: string,
    feature: typeof VENDOR_PRO,
  ): Promise<BillingWorker.Answer<BillingWorker.CheckAnswer>>;
  status(ref: string): ReturnType<typeof BillingWorker.status>;
  checkout(
    input: Omit<BillingWorker.CheckoutRequest, "plan"> & { readonly plan: string },
  ): ReturnType<typeof BillingWorker.checkout>;
  portal(input: BillingWorker.PortalRequest): ReturnType<typeof BillingWorker.portal>;
  catalogue(): ReturnType<typeof BillingWorker.catalogue>;
}

/** A call the Worker refused, or one that failed; `reason` is the Worker's, or `unavailable`. */
export class BillingRefused extends Data.TaggedError("BillingRefused")<{
  readonly method: BillingCallMethod;
  readonly reason: BillingRefusalReason;
}> {}

/** Whether an organisation holds `vendor_pro`: `unavailable` when the Worker could not say. */
export type VendorProAnswer = "yes" | "no" | "unavailable";

type Success<A> = Exclude<A, BillingWorker.Refusal>;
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

/** The issuer's origin, or `null` when it is not a URL: a reference needs a bare origin. */
function originOf(issuer: string): string | null {
  return URL.canParse(issuer) ? new URL(issuer).origin : null;
}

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

  /** One call: bounded, every failure a BillingRefused, its span and its count. */
  const call = <A extends object>(
    method: BillingCallMethod,
    run: (bound: BillingBinding) => Promise<BillingWorker.Answer<A>>,
  ): Effect.Effect<A, BillingRefused> => {
    const unavailable = new BillingRefused({ method, reason: "unavailable" });
    const bound = binding;
    const answered: Effect.Effect<BillingWorker.Answer<A>, BillingRefused> = bound === undefined ||
    origin === null
      ? Effect.fail(unavailable)
      : Effect.tryPromise({ try: () => run(bound), catch: () => unavailable }).pipe(
          Effect.timeoutOrElse({
            duration: BILLING_CALL_TIMEOUT,
            orElse: () => Effect.fail(unavailable),
          }),
        );
    return answered.pipe(
      Effect.flatMap((answer) =>
        answer.ok
          ? Effect.succeed(answer)
          : Effect.fail(new BillingRefused({ method, reason: answer.error })),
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
