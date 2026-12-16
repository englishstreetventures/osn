import type { ForgetReply, OrganisationBillingBinding } from "../services/organisation-billing";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The binding over the local billing Worker `BILLING_HTTP_URL` names; `null` when it is unset or blank. */
export function localBillingBinding(env: {
  readonly BILLING_HTTP_URL?: string | undefined;
}): OrganisationBillingBinding | null {
  const value = env.BILLING_HTTP_URL?.trim();
  if (!value) return null;
  if (!URL.canParse(value)) {
    throw new Error("BILLING_HTTP_URL is not a URL; it may only name a local billing Worker");
  }
  const url = new URL(value);
  const bare = url.pathname === "/" && url.search === "" && url.hash === "";
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !(
      LOOPBACK_HOSTS.has(url.hostname) ||
      (url.protocol === "https:" && url.hostname.endsWith(".localhost"))
    ) ||
    url.username !== "" ||
    url.password !== "" ||
    !bare
  ) {
    throw new Error(
      "BILLING_HTTP_URL must be a loopback origin (a local billing Worker) and nothing else",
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
      if (!response.ok) throw new Error(`local billing Worker: forget answered ${response.status}`);
      return (await response.json()) as ForgetReply;
    },
  };
}
