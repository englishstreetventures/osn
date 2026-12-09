import { Data } from "effect";

/** A plan id no `definePlan` declared. */
export class UnknownPlan extends Data.TaggedError("UnknownPlan")<{ readonly planId: string }> {}

/** A feature id no plan declares. */
export class UnknownFeature extends Data.TaggedError("UnknownFeature")<{
  readonly featureId: string;
}> {}

/**
 * The plan cannot be sold: Stripe has no active price under its lookup key
 * (`missing`, not synced), or the price there names another plan (`mismatched`).
 */
export class PlanUnavailable extends Data.TaggedError("PlanUnavailable")<{
  readonly planId: string;
  readonly reason: "missing" | "mismatched";
}> {}

/** The plan's Stripe price has no amount in the requested currency. */
export class CurrencyNotOffered extends Data.TaggedError("CurrencyNotOffered")<{
  readonly planId: string;
  readonly currency: string;
}> {}

/** The customer already holds a live subscription in the plan's group. */
export class AlreadySubscribed extends Data.TaggedError("AlreadySubscribed")<{
  readonly group: string;
}> {}

/**
 * A checkout for this customer is under way: a session completed and its
 * webhook has not landed, or another request is creating one right now.
 */
export class CheckoutInFlight extends Data.TaggedError("CheckoutInFlight")<{}> {}

/**
 * A Checkout or portal return URL whose origin is not allowed: for a plan one
 * of `returnOrigins`, for a product one of the product's own. Refused before
 * any provider call, so Stripe never sends a buyer to it.
 */
export class ReturnUrlRefused extends Data.TaggedError("ReturnUrlRefused")<{
  readonly field: "successUrl" | "cancelUrl" | "returnUrl";
}> {}

/** A product id no `defineProduct` declared for this consumer. */
export class UnknownProduct extends Data.TaggedError("UnknownProduct")<{
  readonly productId: string;
}> {}

/**
 * The product cannot be sold: Stripe has no active price under its lookup key
 * (`missing`), the price there names another plan or product (`mismatched`),
 * recurs (`recurring`), has another tax behaviour (`tax_behavior`), or offers
 * no amount in the product's currency (`currency`).
 */
export class ProductUnavailable extends Data.TaggedError("ProductUnavailable")<{
  readonly productId: string;
  readonly reason: "missing" | "mismatched" | "recurring" | "tax_behavior" | "currency";
}> {}

/**
 * The reference is spent: its purchase is for another product, its Checkout
 * page has closed, or it is the reference being replaced. Start again with a
 * new reference.
 */
export class ReferenceUsed extends Data.TaggedError("ReferenceUsed")<{}> {}

/**
 * The reference's purchase has no Checkout page yet, and this call's return
 * URLs differ from the first call's. Start again with a new reference.
 */
export class ReferenceRetryChanged extends Data.TaggedError("ReferenceRetryChanged")<{}> {}

/** The purchase, or the one being replaced, has been paid or is past payment. */
export class PurchaseUnsettled extends Data.TaggedError("PurchaseUnsettled")<{}> {}

/** No purchase holds this reference for this consumer. */
export class PurchaseNotFound extends Data.TaggedError("PurchaseNotFound")<{}> {}

/** The purchase's status does not allow the call. `status` is the one read last. */
export class PurchaseStateRefused extends Data.TaggedError("PurchaseStateRefused")<{
  readonly status: string;
}> {}

/** Only `paid`, `refunded`, `refund_failed` and `refunded_by_person` are acknowledged. */
export class AcknowledgementRefused extends Data.TaggedError("AcknowledgementRefused")<{
  readonly status: string;
}> {}

/** The customer has never been to checkout, so there is no portal to open. */
export class NoBillingCustomer extends Data.TaggedError("NoBillingCustomer")<{}> {}

/** Another process holds this customer's access lease, or kept writing under it. */
export class AccessBusy extends Data.TaggedError("AccessBusy")<{}> {}

/** The consumer's `onAccess` hook failed or ran past its timeout. */
export class AccessHookError extends Data.TaggedError("AccessHookError")<{
  readonly reason: "failed" | "timeout";
}> {}

/**
 * A storage call failed. `message` is the adapter's own fixed text and `code`
 * the database's error code (`SQLITE_CONSTRAINT_FOREIGNKEY`) or the error's
 * class name: never the database's message, which can quote SQL and the
 * values bound into it.
 */
export class BillingStorageError extends Data.TaggedError("BillingStorageError")<{
  readonly operation: string;
  readonly message: string;
  readonly code?: string;
}> {}

/** A billing provider call failed. Carries the provider's code, never its message. */
export class BillingProviderError extends Data.TaggedError("BillingProviderError")<{
  readonly reason: string;
  readonly status?: number;
  readonly code?: string;
}> {}

/** A webhook body that cannot be shown to come from the provider. Answered 400. */
export class WebhookSignatureError extends Data.TaggedError("WebhookSignatureError")<{
  readonly reason: "malformed" | "no-match" | "too-old" | "unconfigured";
}> {}
