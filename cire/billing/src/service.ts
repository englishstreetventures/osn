import type * as Worker from "@shared/billing-worker/service";

import type { VendorFeatureId, VendorPlanId } from "./plans";
import type { WeddingProductId } from "./products";

export type {
  AcknowledgePurchaseAnswer,
  AcknowledgeRequest,
  Answer,
  CallRefusal,
  CheckAnswer,
  CheckoutAnswer,
  CompletePurchaseAnswer,
  ForgetAnswer,
  PortalAnswer,
  PortalRequest,
  PurchaseAnswer,
  PurchaseCallRefusal,
  PurchaseRefRequest,
  PurchaseRefusal,
  PurchaseStartedAnswer,
  PurchaseStatus,
  Refusal,
  RefundAnswer,
  RefundPurchaseAnswer,
} from "@shared/billing-worker/service";
export type { Currency, VendorFeatureId, VendorPlanId } from "./plans";
export type { WeddingProductId } from "./products";

/** A checkout for one of Cire's vendor plans. */
export type CheckoutRequest = Worker.CheckoutRequest<VendorPlanId>;

/** An organisation's vendor subscriptions, grants and feature answers. */
export type StatusAnswer = Worker.StatusAnswer<VendorPlanId, VendorFeatureId>;

/** Every vendor plan, with the amounts Stripe holds. */
export type CatalogueAnswer = Worker.CatalogueAnswer<VendorPlanId>;

/** Every wedding upgrade, with the amount Stripe holds. */
export type ProductsAnswer = Worker.ProductsAnswer<WeddingProductId>;

/** A purchase of one wedding upgrade. */
export type PurchaseRequest = Worker.PurchaseRequest<WeddingProductId>;

/** Where one wedding upgrade's purchase stands. */
export type PurchaseStatusAnswer = Worker.PurchaseStatusAnswer<WeddingProductId>;

/** The calls cire-api's `BILLING` binding makes. */
export type BillingServiceCalls = Worker.BillingServiceCalls<
  VendorPlanId,
  VendorFeatureId,
  WeddingProductId
>;
