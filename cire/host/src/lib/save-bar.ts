import { onCleanup } from "solid-js";

import { sticks } from "./scroll-to-results";

/**
 * A control that takes focus under `target` stops clear of a save bar fixed or
 * stuck to the foot of the window: the phone's tab bar the save bar stands on
 * (`--foot-h`), the save bar's measured height (`--save-bar-h`, written by
 * `saveBarHeight`) and half a rem. Outside the box that names, a bar fixed over
 * the page still counts (`--fixed-bar-h`). A browser counts a control behind the
 * bar as in view and scrolls nowhere for it; the margin makes it scroll (WCAG
 * 2.4.11). Goes on the box that holds the rows, never on the bar, whose own
 * buttons must not move the page.
 */
export const CLEAR_OF_SAVE_BAR =
  "[&_:is(button,input,select,textarea,a,summary,[tabindex])]:scroll-mb-[calc(var(--foot-h,0px)+var(--save-bar-h,var(--fixed-bar-h,0px))+0.5rem)]";

/** The same for the bars stuck to the top of the window: the top bar and the
 *  view's own (`--chrome-h`, `--bar-h`). */
export const CLEAR_OF_STUCK_STACK =
  "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";

/** {@link CLEAR_OF_SAVE_BAR} for one element that is scrolled to and takes no focus. */
export const STOPS_CLEAR_OF_SAVE_BAR =
  "scroll-mb-[calc(var(--foot-h,0px)+var(--save-bar-h,0px)+0.5rem)]";

/**
 * The box of a bar fixed to the foot of the window over the page: the guests
 * editor's, and a WithJoy file's preview's. Drawn in a `Portal`, with what it
 * holds in a `save-bar-column`. It starts where the sidebar ends
 * (`--save-bar-edge`, written by {@link saveBarHeight} with `column`), so it
 * covers none of the sidebar's rows, and at the window's edge where there is no
 * sidebar.
 */
export const FIXED_BAR =
  "border-border bg-surface/95 bar-rise fixed start-(--save-bar-edge,0px) end-0 bottom-(--foot-h) z-40 border-t backdrop-blur max-[20rem]:max-h-[40svh] max-[20rem]:overflow-y-auto max-[20rem]:overscroll-contain";

/**
 * The room a {@link FIXED_BAR} takes, kept after whatever ends the page, so the
 * last of it scrolls clear of the bar. A view marked `data-bar-room`, as both
 * views with such a bar are, has a bar that comes and goes under someone
 * reading, so the room stands as long as the view does and the page never
 * changes length for it.
 */
export const ROOM_FOR_FIXED_BAR =
  "pb-(--fixed-bar-h,0px) has-data-bar-room:pb-[max(9rem,var(--fixed-bar-h,0px))] md:has-data-bar-room:pb-[max(6rem,var(--fixed-bar-h,0px))] max-[20rem]:has-data-bar-room:pb-[40svh]";

/**
 * A ref for the save bar that writes its height as `--save-bar-h` on the box
 * `target` names, and again whenever it changes (an error row joins the bar,
 * its line wraps) or the window does. A bar in the page's flow, as the
 * builder's is in a frame narrower than 20rem and an event form's on a short
 * window, covers nothing and writes `0px`. The offset is measured,
 * never a guess: the bar's content grows. Make it where the bar is made, in the
 * branch that draws it, so the observer and the property end with the bar.
 *
 * While the bar sticks, the toasts stand on it: `--toast-lift` on the root is
 * how far above the window's foot, or the tab bar there, its top edge is. A bar
 * in a page's side column stands as far up as the column's own foot.
 *
 * A bar fixed over the page also writes its height as `--fixed-bar-h` on the
 * root, the room the page keeps after its last row ({@link ROOM_FOR_FIXED_BAR}).
 * A stuck one keeps its own room in the page's flow and writes none.
 *
 * With `column`, a `FIXED_BAR` also learns where the sidebar ends
 * (`--save-bar-edge`) and how far in from each of its own ends that box stands
 * (`--save-bar-start`, `--save-bar-end`), so it holds its
 * words and buttons over the rows they are about (`save-bar-column` in
 * `global.css`). A bar that covers more than those rows takes two of these refs,
 * one naming each box. The box and the rail are watched for it: on some widths
 * collapsing the rail moves the page without resizing it. The bar moves in the
 * next frame, not in the observer's callback: it is watched too, and a watched
 * box resized there makes the browser report a loop.
 */
export function saveBarHeight(
  target: (bar: HTMLElement) => HTMLElement,
  options: { column?: boolean } = {},
): (bar: HTMLElement) => void {
  let stop: (() => void) | undefined;
  onCleanup(() => stop?.());
  return (bar) => {
    const box = target(bar);
    const rail = options.column ? document.querySelector("[data-rail]") : null;
    const root = document.documentElement;
    const last = new Map<string, string>();
    const set = (el: HTMLElement, property: string, px: number) => {
      const value = `${px}px`;
      if (last.get(property) === value) return;
      last.set(property, value);
      el.style.setProperty(property, value);
    };
    const write = () => {
      const at = bar.getBoundingClientRect();
      const height = sticks(bar) ? at.height : 0;
      const side = bar.closest("[data-bench-side]");
      const under = side ? Math.max(0, root.clientHeight - side.getBoundingClientRect().bottom) : 0;
      set(box, "--save-bar-h", height);
      set(root, "--toast-lift", height > 0 ? height + under : 0);
      set(root, "--fixed-bar-h", getComputedStyle(bar).position === "fixed" ? at.height : 0);
    };
    const lineUp = () => {
      const rows = box.getBoundingClientRect();
      const edge = rail?.getBoundingClientRect().right ?? 0;
      const end = bar.getBoundingClientRect().right;
      set(bar, "--save-bar-edge", edge);
      set(bar, "--save-bar-start", Math.max(0, rows.left - edge));
      set(bar, "--save-bar-end", Math.max(0, end - rows.right));
    };
    const place = () => {
      if (options.column) lineUp();
      write();
    };
    let frame = 0;
    queueMicrotask(place);
    window.addEventListener("resize", place);
    const observer = new ResizeObserver(() => {
      write();
      if (!options.column) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(lineUp);
    });
    observer.observe(bar, { box: "border-box" });
    if (options.column) {
      if (rail) observer.observe(rail);
      observer.observe(box);
    }
    stop = () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", place);
      box.style.removeProperty("--save-bar-h");
      root.style.removeProperty("--toast-lift");
      root.style.removeProperty("--fixed-bar-h");
    };
  };
}
