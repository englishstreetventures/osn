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
 * On the bar it writes how far in from each edge that box stands
 * (`--save-bar-start`, `--save-bar-end`), so a bar as wide as the window holds
 * its words and buttons over the rows they save (`save-bar-column` in
 * `global.css`). The rail is watched too: on some widths collapsing it moves
 * the page without resizing it.
 */
export function saveBarHeight(
  target: (bar: HTMLElement) => HTMLElement,
): (bar: HTMLElement) => void {
  let stop: (() => void) | undefined;
  onCleanup(() => stop?.());
  return (bar) => {
    const box = target(bar);
    const write = () => {
      const at = bar.getBoundingClientRect();
      const rows = box.getBoundingClientRect();
      box.style.setProperty("--save-bar-h", `${at.height}px`);
      bar.style.setProperty("--save-bar-start", `${Math.max(0, rows.left - at.left)}px`);
      bar.style.setProperty("--save-bar-end", `${Math.max(0, at.right - rows.right)}px`);
    };
    queueMicrotask(write);
    const observer = new ResizeObserver(write);
    const rail = document.querySelector("[data-rail]");
    if (rail) observer.observe(rail);
    observer.observe(box);
    observer.observe(bar, { box: "border-box" });
    stop = () => {
      observer.disconnect();
      box.style.removeProperty("--save-bar-h");
    };
  };
}
