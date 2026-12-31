/**
 * Whether an answer may move focus: only while it is still in `part`, or
 * nowhere. Someone who has gone on to something else keeps their place.
 */
export function focusIsIn(part: Element | undefined): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || (part?.contains(active) ?? false);
}
