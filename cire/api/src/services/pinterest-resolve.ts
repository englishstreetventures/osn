const PINTEREST_BOARD_HOSTS = new Set<string>([
  "pinterest.com",
  "pinterest.com.au",
  "pinterest.co.uk",
  "pinterest.ca",
  "pinterest.de",
  "pinterest.fr",
  "pinterest.es",
  "pinterest.it",
  "pinterest.nz",
  "pinterest.ie",
]);

const PIN_IT_HOSTS = new Set<string>(["pin.it", "www.pin.it"]);

// WARNING: the Worker follows redirects through every host in this set; add only first-party Pinterest hosts.
const REDIRECT_FOLLOW_HOSTS = new Set<string>([
  ...PIN_IT_HOSTS,
  "api.pinterest.com",
  ...PINTEREST_BOARD_HOSTS,
  ...[...PINTEREST_BOARD_HOSTS].map((h) => `www.${h}`),
]);

function isFollowableRedirectHost(host: string): boolean {
  return REDIRECT_FOLLOW_HOSTS.has(host.toLowerCase());
}

const BOARD_SEGMENT = "(?:(?!%20)[A-Za-z0-9._~%-])+";
const BOARD_PATH_PATTERN = new RegExp(
  `^/(${BOARD_SEGMENT})/(${BOARD_SEGMENT})(?:/${BOARD_SEGMENT})?/?$`,
);

function stripWww(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : host;
}

/**
 * Is `host` (case-insensitive, `www.`-insensitive) a host we'll fetch a short
 * link from? Exact-match against the allowlist — `pin.it.evil.com` and
 * `evilpin.it` do NOT match.
 */
export function isPinItHost(host: string): boolean {
  return PIN_IT_HOSTS.has(host.toLowerCase());
}

/** Is `url` a short link {@link resolvePinUrl} would look up? */
export function isPinItLink(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && isPinItHost(hostname);
}

/**
 * Pure canonicalisation: given a resolved location string, return the canonical
 * embeddable board URL or `null`.
 *
 * Rules:
 *  - https only; foreign hosts rejected; host must be a pinterest board host.
 *  - A `pin.it` short link as the FINAL location is rejected (it never resolved
 *    to a real board — null, keep original).
 *  - `/pin/<id>` is a single pin, NOT a board → null (keep original; the embed
 *    widget needs a board, and the link-out still works).
 *  - `/<user>` profile-only → null.
 *  - `/<user>/<board>` (optionally `/<user>/<board>/<section>`) → canonical
 *    `https://www.pinterest.com/<user>/<board>/` (host normalised to `www.`,
 *    ALL query params + fragment stripped, trailing slash added).
 */
export function canonicalizePinterestBoardUrl(location: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(location);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  const host = stripWww(parsed.hostname.toLowerCase());
  if (!PINTEREST_BOARD_HOSTS.has(host)) return null;

  if (/^\/pin\//i.test(parsed.pathname)) return null;

  const match = BOARD_PATH_PATTERN.exec(parsed.pathname);
  if (!match) return null;

  const path = parsed.pathname.replace(/\/+$/, "");
  return `https://www.${host}${path}/`;
}

/** Options for {@link resolvePinUrl}; defaults match the import call-site. */
interface ResolvePinUrlOptions {
  /** Max number of redirects to follow before giving up. */
  readonly maxRedirects?: number;
  /** Per-attempt timeout in ms (AbortController). */
  readonly timeoutMs?: number;
  /** Injectable fetch (tests). Defaults to global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 4000;

/**
 * Resolve a (possibly `pin.it`) pinterest URL to its canonical board URL.
 *
 * Contract (never throws, never blocks the import):
 *  - Input host NOT `pin.it`/`www.pin.it` → returned unchanged (we only fetch
 *    the short-link allowlist; everything else is the parser's problem). This
 *    also means an already-canonical `pinterest.com/<user>/<board>` URL passes
 *    straight through without a network call.
 *  - `pin.it` input → manual redirect loop (capped depth + timeout). The final
 *    location is canonicalised; if it's a real board we return the canonical
 *    URL, otherwise (non-pinterest host, single pin, profile, still a pin.it,
 *    any fetch error/timeout) we return the ORIGINAL url unchanged.
 */
export async function resolvePinUrl(
  url: string,
  options: ResolvePinUrlOptions = {},
): Promise<string> {
  const {
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = fetch,
  } = options;

  if (!isPinItLink(url)) return url;

  try {
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        // eslint-disable-next-line no-await-in-loop
        response = await fetchImpl(current, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": "cire-import/1.0" },
        });
      } finally {
        clearTimeout(timer);
      }

      const status = response.status;
      if (status >= 300 && status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          break;
        }
        const canonical = canonicalizePinterestBoardUrl(next.toString());
        if (canonical) return canonical;
        if (next.protocol !== "https:" || !isFollowableRedirectHost(next.hostname)) {
          return url;
        }
        current = next.toString();
        continue;
      }

      const canonical = canonicalizePinterestBoardUrl(current);
      return canonical ?? url;
    }
  } catch {
    return url;
  }

  return url;
}
