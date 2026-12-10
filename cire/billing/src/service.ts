import type * as Worker from "@shared/billing-worker/service";

import type { VendorFeatureId, VendorPlanId } from "./plans";

export type {
  Answer,
  CallRefusal,
  CheckAnswer,
  CheckoutAnswer,
  ForgetAnswer,
  PortalAnswer,
  PortalRequest,
  Refusal,
} from "@shared/billing-worker/service";
export type { Currency, VendorFeatureId, VendorPlanId } from "./plans";

/** A checkout for one of Cire's vendor plans. */
export type CheckoutRequest = Worker.CheckoutRequest<VendorPlanId>;

/** An organisation's vendor subscriptions, grants and feature answers. */
export type StatusAnswer = Worker.StatusAnswer<VendorPlanId, VendorFeatureId>;

/** Every vendor plan, with the amounts Stripe holds. */
export type CatalogueAnswer = Worker.CatalogueAnswer<VendorPlanId>;

/** The calls cire-api's `BILLING` binding makes. */
export type BillingServiceCalls = Worker.BillingServiceCalls<VendorPlanId, VendorFeatureId>;
