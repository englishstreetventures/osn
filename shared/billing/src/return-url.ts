const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/**
 * The URL parsed once, or `null` when it does not parse or its scheme is not
 * `https:`. Plain `http:` passes only on `localhost` and `127.0.0.1`, for
 * development.
 */
export function parseReturnUrl(url: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === "https:") return parsed;
  return parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname) ? parsed : null;
}

/** True when `origin` is exactly the origin of a URL {@link parseReturnUrl} accepts. */
export function isReturnOrigin(origin: string): boolean {
  return parseReturnUrl(origin)?.origin === origin;
}

/**
 * The URL as it parsed (`href`), when {@link parseReturnUrl} accepts it and
 * its origin is one of `origins`; `null` otherwise. Send Stripe this string,
 * never the one given, so the URL a buyer returns to is the one checked.
 */
export function allowedReturnUrl(
  url: string,
  origins: { has(origin: string): boolean },
): string | null {
  const parsed = parseReturnUrl(url);
  return parsed !== null && origins.has(parsed.origin) ? parsed.href : null;
}
