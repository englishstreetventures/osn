/**
 * The `BILLING` binding for the Bun dev server, answered by a stand-in over
 * HTTP: `BILLING_HTTP_URL`, a loopback origin only. The E2E suite sets it, to
 * its own stand-in (`tools/e2e/src/billing.ts`); `bun run dev` leaves it
 * unset and binds nothing, so a deleted organisation's billing forget stays
 * queued.
 *
 * Read by `src/local.ts` alone. Every call carries an organisation's customer
 * reference, so anything but a bare loopback origin stops the server, and the
 * refusal names the variable, never the value. The Worker never reads it, and
 * the secret inventory forbids it on every deployed tier.
 *
 * `forget(ref)` is `POST <origin>/forget` with `[ref]` as its JSON body, and
 * answers the stand-in's JSON body. A status other than 2xx, or no answer at
 * all, rejects, which the drain counts as `failed`.
 */

import type { ForgetReply, OrganisationBillingBinding } from "../services/organisation-billing";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The binding over the stand-in `BILLING_HTTP_URL` names; `null` when it is unset or blank. */
export function localBillingBinding(env: {
  readonly BILLING_HTTP_URL?: string | undefined;
}): OrganisationBillingBinding | null {
  const value = env.BILLING_HTTP_URL?.trim();
  if (!value) return null;
  if (!URL.canParse(value)) {
    throw new Error("BILLING_HTTP_URL is not a URL; it may only name a local billing stand-in");
  }
  const url = new URL(value);
  const bare = url.pathname === "/" && url.search === "" && url.hash === "";
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !LOOPBACK_HOSTS.has(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    !bare
  ) {
    throw new Error(
      "BILLING_HTTP_URL must be a loopback origin (a local billing stand-in) and nothing else",
    );
  }
  const origin = url.origin;
  return {
    forget: async (ref) => {
      const response = await fetch(`${origin}/forget`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify([ref]),
      });
      if (!response.ok) throw new Error(`billing stand-in forget answered ${response.status}`);
      // Decoded by the drain, as an answer over the binding is.
      return (await response.json()) as ForgetReply;
    },
  };
}
