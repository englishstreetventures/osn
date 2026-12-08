import type { RateLimiterBackend } from "@shared/rate-limit";
import { Effect, Schema } from "effect";
import { Elysia } from "elysia";

import { osnAuth } from "../middleware/osn-auth";
import type { OsnAuthOptions } from "../middleware/osn-auth";
import { rateLimitMiddlewareByUser } from "../middleware/rate-limit";
import { runCire } from "../observability";
import { CheckoutCurrencyBody, CheckoutPlanBody } from "../schemas/vendor-billing";
import type {
  BillingCatalogueEntry,
  BillingClient,
  BillingRefusalReason,
  BillingRefused,
  BillingStatusDto,
} from "../services/billing";
import type { OsnOrgMembershipResolver } from "../services/osn-bridge";

/**
 * Vendor billing, over the billing Worker (`services/billing.ts`):
 *
 *   GET  /api/vendor/orgs/:orgId/billing           — billing state, plans and whether the gate is enforced (any member)
 *   POST /api/vendor/orgs/:orgId/billing/checkout  — `{ plan, currency }` → Checkout `{ url }` (admin)
 *   POST /api/vendor/orgs/:orgId/billing/portal    — customer-portal `{ url }` (admin)
 *
 * Every route needs an OSN session (`osnAuth`), spends the caller's own
 * budget (`rateLimitMiddlewareByUser`), then checks the caller's role in the
 * organisation before any Worker call: none is 403 `not_org_member`, and a
 * member who is not an admin is 403 `forbidden` on both sessions. The
 * organisation's reference is built by the client from the URL's org id. The
 * return URLs are the vendor portal's root on its own origin, never anything
 * the request names, with the org id and how the vendor left as query
 * parameters (`?org=<id>&billing=done|cancelled|return`), encoded so an id
 * cannot add or replace a parameter.
 *
 * The currency is compared exactly, `AUD` or `INR`; anything else is 400
 * `currency_refused` with no Worker call. The plan id is forwarded as given,
 * and the Worker refuses one it does not know. A refusal is answered with the
 * Worker's own code: 409 for one the vendor can act on, 400 for a bad
 * request, and 503 for a Worker misconfigured for this caller (logged once,
 * method and reason only) or one that could not answer (`billing_unavailable`).
 *
 * Mounted only when `VENDOR_BILLING_CHECKOUT_ENABLED` is on and the `BILLING`
 * binding is bound; otherwise the routes do not exist.
 *
 * Spans: `cire.billing_routes.read|checkout|portal`.
 */

// The handler reads the body itself, so Elysia must not consume it first.
const manualParse = { parse: () => ({}) };

/** Shown only while `VENDOR_BILLING_INR_ENABLED` is on. */
const INR = "INR";

/** Refusals that mean the Worker is set up wrong for this caller, not that the vendor did anything. */
const MISCONFIGURED: ReadonlySet<BillingRefusalReason> = new Set([
  "checkout_disabled",
  "return_url_refused",
  "plan_unavailable",
  "invalid_ref",
]);

/** The status and code a Worker refusal answers with. */
interface RefusalResponse {
  readonly status: 400 | 409 | 503;
  readonly error: string;
}

function refusalResponse(reason: BillingRefusalReason): RefusalResponse {
  switch (reason) {
    case "already_subscribed":
    case "checkout_in_flight":
    case "no_billing_customer":
      return { status: 409, error: reason };
    case "currency_refused":
    case "unknown_plan":
      return { status: 400, error: reason };
    case "checkout_disabled":
    case "return_url_refused":
    case "plan_unavailable":
    case "invalid_ref":
      return { status: 503, error: reason };
    case "unknown_feature":
    case "unavailable":
      return { status: 503, error: "billing_unavailable" };
  }
}

type Set_ = { status?: number | string };

const refused = (set: Set_, failure: BillingRefused) =>
  (MISCONFIGURED.has(failure.reason)
    ? Effect.logError("cire.billing_routes: the billing Worker refused a call as misconfigured", {
        method: failure.method,
        reason: failure.reason,
      })
    : Effect.void
  ).pipe(
    Effect.map(() => {
      const { status, error } = refusalResponse(failure.reason);
      set.status = status;
      return { error };
    }),
  );

const internal = (set: Set_) =>
  Effect.sync(() => {
    set.status = 500;
    return { error: "Internal error" };
  });

function unauthorised(set: Set_) {
  set.status = 401;
  return { error: "unauthorised" };
}

function notMember(set: Set_) {
  set.status = 403;
  return { error: "not_org_member" };
}

function forbidden(set: Set_) {
  set.status = 403;
  return { error: "forbidden" };
}

function badRequest(set: Set_, error: "currency_refused" | "unknown_plan") {
  set.status = 400;
  return { error };
}

/** What a vendor sees of a subscription: no provider ids. */
function subscriptionView(subscription: BillingStatusDto["subscriptions"][number]) {
  return {
    planId: subscription.planId,
    status: subscription.status,
    interval: subscription.interval,
    currency: subscription.currency,
    currentPeriodEnd: subscription.currentPeriod?.end ?? null,
    trialEnd: subscription.trialEnd,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    pastDueSince: subscription.pastDueSince,
    currentPeriodPaid: subscription.currentPeriodPaid,
  };
}

/** The organisation's billing state as the portal shows it: no provider ids, no operator names. */
function statusView(status: BillingStatusDto) {
  return {
    subscriptions: status.subscriptions.map(subscriptionView),
    grants: status.grants.map((grant) => ({
      featureId: grant.featureId,
      expiresAt: grant.expiresAt,
    })),
    features: status.features,
  };
}

/** A plan as the portal offers it, without INR unless `inr`. */
function planView(plan: BillingCatalogueEntry, inr: boolean) {
  return {
    planId: plan.planId,
    name: plan.name,
    interval: plan.interval,
    available: plan.available,
    taxBehavior: plan.taxBehavior,
    defaultCurrency: plan.defaultCurrency,
    prices: inr ? plan.prices : plan.prices.filter((price) => price.currency !== INR),
  };
}

export interface VendorBillingDeps {
  readonly billing: BillingClient;
  readonly orgMembership: OsnOrgMembershipResolver;
  /** Where Checkout and the portal send the vendor back. */
  readonly vendorPortalOrigin: string;
  /** `VENDOR_BILLING_INR_ENABLED`: list INR prices. */
  readonly inrEnabled: boolean;
  /** `VENDOR_BILLING_ENFORCED`: the read says whether the enquiry gate routes by `vendor_pro`. */
  readonly enforced: boolean;
  /** Per profile, across all three routes. */
  readonly limiter: RateLimiterBackend;
}

export function createVendorBillingRoutes(osnAuthOptions: OsnAuthOptions, deps: VendorBillingDeps) {
  const { billing, orgMembership, inrEnabled, enforced, limiter } = deps;
  /** The portal's root, naming the organisation and how the vendor left Stripe. */
  const back = (orgId: string, how: "done" | "cancelled" | "return") => {
    const url = new URL("/", deps.vendorPortalOrigin);
    url.search = new URLSearchParams({ org: orgId, billing: how }).toString();
    return url.href;
  };

  return new Elysia({ prefix: "/api/vendor/orgs/:orgId/billing" })
    .use(osnAuth(osnAuthOptions))
    .use(rateLimitMiddlewareByUser(limiter))
    .get("/", async ({ params, set, osnProfileId: profileId }) => {
      if (!profileId) return unauthorised(set);
      const role = await orgMembership(params.orgId, profileId);
      if (!role) return notMember(set);

      return runCire(
        Effect.all([billing.status(params.orgId), billing.catalogue()], {
          concurrency: 2,
        }).pipe(
          Effect.map(([status, plans]) => ({
            status: statusView(status),
            plans: plans.map((plan) => planView(plan, inrEnabled)),
            canManage: role === "admin",
            enforced,
          })),
          Effect.catchTag("BillingRefused", (failure) => refused(set, failure)),
          Effect.catchDefect(() => internal(set)),
          Effect.withSpan("cire.billing_routes.read"),
        ),
      );
    })
    .post(
      "/checkout",
      async ({ params, request, set, osnProfileId: profileId }) => {
        if (!profileId) return unauthorised(set);
        const role = await orgMembership(params.orgId, profileId);
        if (!role) return notMember(set);
        if (role !== "admin") return forbidden(set);

        const raw: unknown = await request.json().catch(() => null);

        return runCire(
          Effect.gen(function* () {
            const { currency } = yield* Schema.decodeUnknownEffect(CheckoutCurrencyBody)(raw).pipe(
              Effect.mapError(() => "currency_refused" as const),
            );
            const { plan } = yield* Schema.decodeUnknownEffect(CheckoutPlanBody)(raw).pipe(
              Effect.mapError(() => "unknown_plan" as const),
            );
            return yield* billing.checkout(params.orgId, {
              plan,
              currency,
              successUrl: back(params.orgId, "done"),
              cancelUrl: back(params.orgId, "cancelled"),
            });
          }).pipe(
            Effect.catchTag("BillingRefused", (failure) => refused(set, failure)),
            Effect.catch((field) => Effect.sync(() => badRequest(set, field))),
            Effect.catchDefect(() => internal(set)),
            Effect.withSpan("cire.billing_routes.checkout"),
          ),
        );
      },
      manualParse,
    )
    .post("/portal", async ({ params, set, osnProfileId: profileId }) => {
      if (!profileId) return unauthorised(set);
      const role = await orgMembership(params.orgId, profileId);
      if (!role) return notMember(set);
      if (role !== "admin") return forbidden(set);

      return runCire(
        billing.portal(params.orgId, back(params.orgId, "return")).pipe(
          Effect.catchTag("BillingRefused", (failure) => refused(set, failure)),
          Effect.catchDefect(() => internal(set)),
          Effect.withSpan("cire.billing_routes.portal"),
        ),
      );
    });
}
