import type { ForgetReply, OrganisationBillingBinding } from "../services/organisation-billing";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the local billing Worker `BILLING_HTTP_URL` names; `null` when it is unset or blank. */
export function localBillingBinding(env: {
  readonly BILLING_HTTP_URL?: string | undefined;
}): OrganisationBillingBinding | null {
  const origin = loopbackOrigin("BILLING_HTTP_URL", env.BILLING_HTTP_URL, "a local billing Worker");
  if (origin === null) return null;
  return {
    forget: async (ref) => {
      const response = await fetch(`${origin}/forget`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([ref]),
      });
      if (!response.ok) throw new Error(`local billing Worker: forget answered ${response.status}`);
      return (await response.json()) as ForgetReply;
    },
  };
}
