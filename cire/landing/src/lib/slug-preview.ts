/** The longest name cire-api accepts, in UTF-16 units, as `maxlength` counts them. */
export const MAX_NAME_LENGTH = 120;

/** The base slug cire-api makes from a display name; Cire appends six characters of its own. */
export function slugPreview(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base.length > 0 ? base : "wedding";
}

/**
 * The organiser portal, with the names as `?name=` when there are any. Setup's
 * names page opens with them filled in; it never submits on its own.
 */
export function claimHref(organiserUrl: string, name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return organiserUrl;
  return `${organiserUrl.replace(/\/+$/, "")}/?name=${encodeURIComponent(trimmed)}`;
}
