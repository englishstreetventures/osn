/**
 * The `BILLING` binding for the local dev server, answered by a stand-in over
 * HTTP: `BILLING_HTTP_URL`, a loopback origin only. The E2E suite sets it, to
 * its own stand-in; `bun run dev` leaves it unset and binds nothing, so the
 * vendor gate, when enforced, finds billing unavailable.
 *
 * Read by `src/local.ts` alone. Every call carries an organisation's customer
 * reference, so anything but a loopback origin stops the server. The Worker
 * never reads it, and the secret inventory forbids it on every deployed tier.
 *
 * Each method is `POST <origin>/<method>` with the call's arguments as a JSON
 * array, and answers the stand-in's JSON body. A status other than 2xx, or
 * no answer at all, rejects, which the billing client counts as
 * `unavailable` (`services/billing.ts`).
 */

import type { BillingBinding } from "../services/billing";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the stand-in `BILLING_HTTP_URL` names; `undefined` when it is unset or blank. */
export function localBillingBinding(env: {
  readonly BILLING_HTTP_URL?: string | undefined;
}): BillingBinding | undefined {
  const origin = loopbackOrigin(
    "BILLING_HTTP_URL",
    env.BILLING_HTTP_URL,
    "a local billing stand-in",
  );
  if (origin === undefined) return undefined;

  const call = async <A>(method: keyof BillingBinding, args: readonly unknown[]): Promise<A> => {
    const response = await fetch(`${origin}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new Error(`billing stand-in ${method} answered ${response.status}`);
    return (await response.json()) as A;
  };

  return {
    check: (ref, feature) => call("check", [ref, feature]),
    status: (ref) => call("status", [ref]),
    checkout: (input) => call("checkout", [input]),
    portal: (input) => call("portal", [input]),
    catalogue: () => call("catalogue", []),
  };
}
