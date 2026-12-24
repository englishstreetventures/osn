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

/** The root size over the 16px a guessed height was measured at. */
export function rootScale(): number {
  return rootFontPx() / 16;
}

/** A guessed row size, measured at 16px a rem, at `scale` times that. */
export function scaledGuess(guess: { fixed: number; perPart: number }, scale: number) {
  return { fixed: guess.fixed * scale, perPart: guess.perPart * scale };
}

/** True in a window narrower than 20rem, where the narrow-frame rules hold. */
export function isNarrowFrame(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 20 * rootFontPx();
}
