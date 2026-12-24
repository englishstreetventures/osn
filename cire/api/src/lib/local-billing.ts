import type { BillingBinding } from "../services/billing";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the local billing Worker `BILLING_HTTP_URL` names; `undefined` when it is unset or blank. */
export function localBillingBinding(env: {
  readonly BILLING_HTTP_URL?: string | undefined;
}): BillingBinding | undefined {
  const origin = loopbackOrigin(
    "BILLING_HTTP_URL",
    env.BILLING_HTTP_URL,
    "a local billing Worker",
    { portlessHosts: true },
  );
  if (origin === undefined) return undefined;

  const call = async <A>(method: keyof BillingBinding, args: readonly unknown[]): Promise<A> => {
    const response = await fetch(`${origin}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!response.ok)
      throw new Error(`local billing Worker: ${method} answered ${response.status}`);
    return (await response.json()) as A;
  };

  return {
    check: (ref, feature) => call("check", [ref, feature]),
    status: (ref) => call("status", [ref]),
    checkout: (input) => call("checkout", [input]),
    portal: (input) => call("portal", [input]),
    catalogue: () => call("catalogue", []),
    products: () => call("products", []),
    purchase: (input) => call("purchase", [input]),
    purchaseStatus: (input) => call("purchaseStatus", [input]),
    completePurchase: (input) => call("completePurchase", [input]),
    refundPurchase: (input) => call("refundPurchase", [input]),
    acknowledgePurchase: (input) => call("acknowledgePurchase", [input]),
  };
}
