/** Max display-name length accepted from the organiser portal. */
export const MAX_DISPLAY_NAME = 120;

/**
 * Derive a URL-safe base slug from a display name: lowercase, ASCII-ish, words
 * joined by single hyphens. Empty input (e.g. an all-emoji name) falls back to
 * `"wedding"` so we always have something to suffix.
 */
export function slugifyDisplayName(displayName: string): string {
  const base = displayName
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base.length > 0 ? base : "wedding";
}
