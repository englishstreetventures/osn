/**
 * The one shape a local stand-in's override may take: an `http:` or `https:`
 * origin on this machine, with no credentials, path, query or fragment.
 * Read by `src/local.ts` alone, through `local-stripe.ts` and
 * `local-billing.ts`; each override carries something that must not leave
 * the machine. A refusal names the variable and the stand-in, never the
 * value.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * `raw` as a bare loopback origin, or `undefined` when it is unset or blank.
 * `label` names the stand-in in a refusal ("a local Stripe stand-in").
 */
export function loopbackOrigin(
  name: string,
  raw: string | undefined,
  label: string,
): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL; it may only name ${label}`);
  }
  const bare = url.pathname === "/" && url.search === "" && url.hash === "";
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !LOOPBACK_HOSTS.has(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    !bare
  ) {
    throw new Error(`${name} must be a loopback origin (${label}) and nothing else`);
  }
  return url.origin;
}
