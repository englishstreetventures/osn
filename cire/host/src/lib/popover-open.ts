import { type Accessor, createEffect, onFlush, untrack } from "solid-js";

/**
 * Focus for a Kobalte popover that is not modal, for which Kobalte moves the
 * focus neither in as it opens nor back to its trigger as it closes. The
 * panel — the `role="dialog"` element, `tabindex="-1"` with no outline of its
 * own — takes the focus a frame after it opens, once Kobalte has put it beside
 * its trigger, without scrolling: Kobalte mounts the panel at the page's top
 * left, and a scrolling focus would carry the page up to that corner. A close
 * from inside the panel (Escape, Tab) gives the focus back to the trigger; one
 * the organiser made outside it (a press, or the focus moving elsewhere) leaves
 * the focus where it went.
 *
 * Call `panel` from `Popover.Content`'s ref, pass `trigger` as
 * `Popover.Trigger`'s ref (or name the trigger in `options.trigger`), and
 * `onInteractOutside` as the content's.
 *
 * `options.target` picks what in the panel takes the focus, or `null` for
 * nothing (the panel itself by default); `options.giveBack` answers whether a
 * close should hand the focus back to the trigger (yes by default).
 */
export function createPanelFocus(
  open: Accessor<boolean>,
  options: {
    trigger?: () => HTMLElement | undefined;
    target?: (panel: HTMLElement) => HTMLElement | null;
    giveBack?: () => boolean;
  } = {},
) {
  let panel: HTMLElement | undefined;
  let trigger: HTMLElement | undefined;
  let outside = false;
  let frame = 0;
  createEffect(
    open,
    (isOpen) => {
      cancelAnimationFrame(frame);
      if (isOpen) {
        outside = false;
        frame = requestAnimationFrame(() => {
          if (!untrack(open) || !panel?.isConnected) return;
          const to = options.target ? options.target(panel) : panel;
          to?.focus({ preventScroll: true });
        });
      } else if (!outside && (options.giveBack?.() ?? true)) {
        onFlush(() => (options.trigger?.() ?? trigger)?.focus({ preventScroll: true }));
      }
    },
    { defer: true },
  );
  return {
    panel: (el: HTMLElement) => {
      panel = el;
    },
    trigger: (el: HTMLElement) => {
      trigger = el;
    },
    onInteractOutside: () => {
      outside = true;
    },
  };
}
