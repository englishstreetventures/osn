const DISOWN_PATH = "/recovery/disown";

let captured: string | null = null;

/** Reads `token` from a `#token=<value>` URL fragment, or null if absent. */
export function parseDisownToken(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const token = new URLSearchParams(raw).get("token")?.trim() ?? "";
  return token.length > 0 ? token : null;
}

/**
 * Reads `/recovery/disown#token=<value>` once on boot, keeps the token in
 * memory, and clears the fragment so it stays out of history and referrers.
 */
export function captureDisownToken(): void {
  if (typeof window === "undefined") return;
  const path = window.location.pathname.replace(/(.)\/$/, "$1");
  if (path !== DISOWN_PATH) {
    captured = null;
    return;
  }
  const token = parseDisownToken(window.location.hash);
  captured = token;
  if (!token) return;
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search,
  );
}

/** The disown token captured on this page load, or null when absent. */
export function disownToken(): string | null {
  return captured;
}

/** Clears the captured disown token from memory once it has been spent. */
export function clearDisownToken(): void {
  captured = null;
}
