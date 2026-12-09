const PINTEREST_HOSTS = [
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
] as const;

const SAFE_LINK_HOSTS = new Set<string>([
  "pin.it",
  ...PINTEREST_HOSTS,
  ...PINTEREST_HOSTS.map((h) => `www.${h}`),
]);

const EMBEDDABLE_BOARD_HOSTS = new Set<string>([
  ...PINTEREST_HOSTS,
  ...PINTEREST_HOSTS.map((h) => `www.${h}`),
]);

const PATH_SEGMENT_NO_SPACE = "(?:(?!%20)[A-Za-z0-9._~%-])+";
const BOARD_PATH_PATTERN = new RegExp(
  `^/${PATH_SEGMENT_NO_SPACE}/${PATH_SEGMENT_NO_SPACE}(/${PATH_SEGMENT_NO_SPACE})?/?$`,
);

function parseHttpsUrl(url: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" ? parsed : null;
}

/**
 * Is `url` a safe https Pinterest URL to put in an outbound `<a href>`?
 *
 * Loose on path shape (any board / pin / profile / `pin.it` short link),
 * strict on scheme + host. This gate keeps the moodboard reachable even when
 * the URL can't be embedded as a board widget.
 */
export function isSafePinterestLinkUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  if (!parsed) return false;
  return SAFE_LINK_HOSTS.has(parsed.hostname);
}

/**
 * Is `url` an embeddable Pinterest *board* URL that `pinit_main.js` can render?
 *
 * Strict `/user/board` (optionally `/user/board/section`) shape on a supported
 * Pinterest host. `pin.it` short links and bare pins/profiles are rejected —
 * they still surface via the fallback link above.
 */
export function isEmbeddablePinterestBoardUrl(url: string): boolean {
  const parsed = parseHttpsUrl(url);
  if (!parsed) return false;
  if (!EMBEDDABLE_BOARD_HOSTS.has(parsed.hostname)) return false;
  if (parsed.search !== "" || parsed.hash !== "") return false;
  return BOARD_PATH_PATTERN.test(parsed.pathname);
}
