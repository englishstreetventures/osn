import { onCleanup } from "solid-js";

/**
 * A control that takes focus under `target` stops clear of a save bar fixed or
 * stuck to the foot of the window: the bar's measured height (`--save-bar-h`,
 * written by `saveBarHeight`) plus half a rem. A browser counts a control
 * behind the bar as in view and scrolls nowhere for it; the margin makes it
 * scroll (WCAG 2.4.11). Goes on the box that holds the rows, never on the bar,
 * whose own buttons must not move the page.
 */
export const CLEAR_OF_SAVE_BAR =
  "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mb-[calc(var(--save-bar-h,0px)+0.5rem)]";

/**
 * A ref for the save bar that writes its height as `--save-bar-h` on the box
 * `target` names, and again whenever it changes (an error row joins the bar,
 * its line wraps). The offset is measured, never a guess: the bar's content
 * grows. Make it where the bar is made, in the branch that draws it, so the
 * observer and the property end with the bar.
 *
 * With `column`, a bar as wide as the window also learns how far in from each
 * edge that box stands (`--save-bar-start`, `--save-bar-end`), so it holds its
 * words and buttons over the rows they save (`save-bar-column` in
 * `global.css`). The box and the rail are watched for it: on some widths
 * collapsing the rail moves the page without resizing it.
 */
export function saveBarHeight(
  target: (bar: HTMLElement) => HTMLElement,
  options: { column?: boolean } = {},
): (bar: HTMLElement) => void {
  let stop: (() => void) | undefined;
  onCleanup(() => stop?.());
  return (bar) => {
    const box = target(bar);
    const last = new Map<string, string>();
    const set = (el: HTMLElement, property: string, px: number) => {
      const value = `${px}px`;
      if (last.get(property) === value) return;
      last.set(property, value);
      el.style.setProperty(property, value);
    };
    const write = () => {
      const at = bar.getBoundingClientRect();
      const rows = options.column ? box.getBoundingClientRect() : undefined;
      set(box, "--save-bar-h", at.height);
      if (!rows) return;
      set(bar, "--save-bar-start", Math.max(0, rows.left - at.left));
      set(bar, "--save-bar-end", Math.max(0, at.right - rows.right));
    };
    queueMicrotask(write);
    const observer = new ResizeObserver(write);
    observer.observe(bar, { box: "border-box" });
    if (options.column) {
      const rail = document.querySelector("[data-rail]");
      if (rail) observer.observe(rail);
      observer.observe(box);
    }
    stop = () => {
      observer.disconnect();
      box.style.removeProperty("--save-bar-h");
    };
  };
}
