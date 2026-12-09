import { type Accessor, createEffect, createSignal, onFlush, untrack } from "solid-js";

/**
 * A row's popover opens with the focus on its panel, not on the first thing
 * inside it. Left to itself Kobalte focuses the first field or the list, and
 * Chromium draws the focus ring on that even after a mouse click, so the
 * organiser sees a ring on a field they never touched. The panel is the
 * `role="dialog"` element, `tabindex="-1"` with no outline of its own: a
 * screen reader hears the popover's name, and Tab or an arrow moves into it.
 *
 * Without scrolling: Kobalte mounts the panel at the page's top left and puts
 * it beside its trigger a frame later, and a scrolling focus would carry the
 * page up to that corner.
 *
 * Pass it as a modal `Popover.Content`'s `onOpenAutoFocus`: Kobalte fires that
 * for a modal popover alone (`createPanelFocus` is the one that is not).
 */
export function focusPanelOnOpen(event: Event): void {
  const panel = event.currentTarget;
  if (!(panel instanceof HTMLElement)) return;
  event.preventDefault();
  panel.focus({ preventScroll: true });
}

/**
 * `focusPanelOnOpen` for a popover that is not modal, for which Kobalte moves
 * the focus neither in as it opens nor back to its trigger as it closes. The
 * panel takes the focus a frame after it opens, once Kobalte has put it beside
 * its trigger, without scrolling. A close from inside the panel (Escape, Tab)
 * gives the focus back to the trigger; one the organiser made outside it (a
 * press, or the focus moving elsewhere) leaves the focus where it went.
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
        // Once every write the close made is drawn, so what the trigger's
        // focus shows (a tooltip, say) reads the page as it now stands.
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

/**
 * Which input opened a row's popover, for its `data-instant`. Opened with
 * Enter or Space on its trigger, the popover is there at once: a keyboard
 * action is repeated too often to wait on a growth. A pointer press on the
 * trigger lets it grow again. Spread `triggerProps` on `Popover.Trigger`,
 * whose own pointer handler runs these first.
 */
export function createOpenedBy() {
  const [instant, setInstant] = createSignal(false);
  return {
    instant,
    triggerProps: {
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") setInstant(true);
      },
      onPointerDown: () => setInstant(false),
    },
  };
}
