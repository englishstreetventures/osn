/**
 * One rem in px: the page's root size, which follows the browser's text size.
 * For a width measured in script and compared with a length kept in rem. 16
 * where there is no document or no computed size.
 */
export function rootFontPx(): number {
  if (typeof document === "undefined") return 16;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}
