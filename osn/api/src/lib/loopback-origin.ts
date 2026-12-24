const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * `raw` as a bare origin on this machine, or `null` when it is unset or blank:
 * a loopback one, or `https` on a `*.localhost` name portless serves, whose
 * certificate proves who answers. Throws on any other, naming the variable and
 * never its value. `label` says what it may point at ("a local billing Worker").
 */
export function loopbackOrigin(
  name: string,
  raw: string | undefined,
  label: string,
): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!URL.canParse(value)) throw new Error(`${name} is not a URL; it may only name ${label}`);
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
    throw new Error(`${name} must be a loopback origin (${label}) and nothing else`);
  }
  return url.origin;
}
