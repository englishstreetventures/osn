import type { BillingBinding } from "../../src/services/billing";

/** One call a fake binding received, with what it was given. */
export type BillingBindingCall =
  | { readonly method: "check"; readonly input: { readonly ref: string; readonly feature: string } }
  | { readonly method: "status"; readonly input: { readonly ref: string } }
  | { readonly method: "checkout"; readonly input: Parameters<BillingBinding["checkout"]>[0] }
  | { readonly method: "portal"; readonly input: Parameters<BillingBinding["portal"]>[0] }
  | { readonly method: "catalogue" | "products"; readonly input: null }
  | { readonly method: "purchase"; readonly input: Parameters<BillingBinding["purchase"]>[0] }
  | {
      readonly method: "purchaseStatus" | "completePurchase" | "refundPurchase";
      readonly input: { readonly reference: string };
    }
  | {
      readonly method: "acknowledgePurchase";
      readonly input: Parameters<BillingBinding["acknowledgePurchase"]>[0];
    };

/** The answer every method gives when a case names none: the Worker could not say. */
export const BILLING_UNAVAILABLE = { ok: false, error: "unavailable" } as const;

/**
 * A stand-in for the `BILLING` service binding: each method answers as `over`
 * says, and `unavailable` where it says nothing. `calls` records every call in
 * order, so a test can prove a refusal reached no method at all. `over.purchase`
 * runs inside the call, before its answer reaches cire-api, so a test can read
 * what cire-api had written by then.
 */
export function fakeBillingBinding(over: Partial<BillingBinding> = {}): {
  readonly binding: BillingBinding;
  readonly calls: BillingBindingCall[];
} {
  const calls: BillingBindingCall[] = [];
  const binding: BillingBinding = {
    check: (ref, feature) => {
      calls.push({ method: "check", input: { ref, feature } });
      return over.check ? over.check(ref, feature) : Promise.resolve(BILLING_UNAVAILABLE);
    },
    status: (ref) => {
      calls.push({ method: "status", input: { ref } });
      return over.status ? over.status(ref) : Promise.resolve(BILLING_UNAVAILABLE);
    },
    checkout: (input) => {
      calls.push({ method: "checkout", input });
      return over.checkout ? over.checkout(input) : Promise.resolve(BILLING_UNAVAILABLE);
    },
    portal: (input) => {
      calls.push({ method: "portal", input });
      return over.portal ? over.portal(input) : Promise.resolve(BILLING_UNAVAILABLE);
    },
    catalogue: () => {
      calls.push({ method: "catalogue", input: null });
      return over.catalogue ? over.catalogue() : Promise.resolve(BILLING_UNAVAILABLE);
    },
    products: () => {
      calls.push({ method: "products", input: null });
      return over.products ? over.products() : Promise.resolve(BILLING_UNAVAILABLE);
    },
    purchase: (input) => {
      calls.push({ method: "purchase", input });
      return over.purchase ? over.purchase(input) : Promise.resolve(BILLING_UNAVAILABLE);
    },
    purchaseStatus: (input) => {
      calls.push({ method: "purchaseStatus", input });
      return over.purchaseStatus
        ? over.purchaseStatus(input)
        : Promise.resolve(BILLING_UNAVAILABLE);
    },
    completePurchase: (input) => {
      calls.push({ method: "completePurchase", input });
      return over.completePurchase
        ? over.completePurchase(input)
        : Promise.resolve(BILLING_UNAVAILABLE);
    },
    refundPurchase: (input) => {
      calls.push({ method: "refundPurchase", input });
      return over.refundPurchase
        ? over.refundPurchase(input)
        : Promise.resolve(BILLING_UNAVAILABLE);
    },
    acknowledgePurchase: (input) => {
      calls.push({ method: "acknowledgePurchase", input });
      return over.acknowledgePurchase
        ? over.acknowledgePurchase(input)
        : Promise.resolve(BILLING_UNAVAILABLE);
    },
  };
  return { binding, calls };
}

/** A binding whose `check` answers `vendor_pro` with `allowed`, as an active subscription or none. */
export const vendorProAnswer = (allowed: boolean): Partial<BillingBinding> => ({
  check: async () =>
    allowed
      ? { ok: true, allowed: true, reason: "subscription", status: "active", until: null }
      : { ok: true, allowed: false, reason: "none", status: null, until: null },
});
