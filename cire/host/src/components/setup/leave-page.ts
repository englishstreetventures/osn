import { EASE_CROSS, fade, still } from "./scene/motion";

const GONE_MS = 170;
const SAID = ["id", "name", "for", "form", "aria-live", "role"];

/**
 * A copy of the question that is about to go, or null where nothing should fade:
 * for less motion, or a page nobody sees. The function it answers lays the copy
 * where the question stood and fades it off the one that has arrived, so the page
 * is never blank between them. The page that arrives starts at its top, so the
 * copy stands higher in it by `scrolled`, how far this one had been scrolled. It
 * can be neither read out nor reached.
 */
export function copyLeaving(
  ask: HTMLElement,
  question: HTMLElement,
  scrolled: number,
): (() => void) | null {
  const old = question.firstElementChild;
  if (!(old instanceof HTMLElement) || still() || document.hidden) return null;
  const at = old.getBoundingClientRect();
  const from = ask.getBoundingClientRect();
  const copy = old.cloneNode(true) as HTMLElement;
  for (const part of [copy, ...copy.querySelectorAll("*")]) {
    for (const name of SAID) part.removeAttribute(name);
  }
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "absolute",
    left: `${at.left - from.left}px`,
    top: `${at.top - from.top - scrolled}px`,
    width: `${at.width}px`,
    pointerEvents: "none",
  });
  return () => {
    ask.append(copy);
    const timing = { duration: GONE_MS, easing: EASE_CROSS, hold: true };
    fade(copy, [1, 0], timing, () => copy.remove());
  };
}
