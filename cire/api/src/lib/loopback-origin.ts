const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** How {@link loopbackOrigin} may be widened. */
export interface LoopbackOptions {
  /** Also take `*.localhost` over `https`, where portless serves the dev apps. A resolver may send that name off this machine, so only its certificate proves who answers. */
  readonly portlessHosts?: boolean;
}

/**
 * `raw` as a bare loopback origin, or `undefined` when it is unset or blank.
 * `label` names what it may point at in a refusal ("a local Stripe stand-in").
 */
export function loopbackOrigin(
  name: string,
  raw: string | undefined,
  label: string,
  { portlessHosts = false }: LoopbackOptions = {},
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
    !(
      LOOPBACK_HOSTS.has(url.hostname) ||
      (portlessHosts && url.protocol === "https:" && url.hostname.endsWith(".localhost"))
    ) ||
    url.username !== "" ||
    url.password !== "" ||
    !bare
  ) {
    throw new Error(`${name} must be a loopback origin (${label}) and nothing else`);
  }
  return url.origin;
}
