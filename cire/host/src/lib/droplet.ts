import type { ChangeSource } from "@ui-sdk/core";
import { createSignal } from "solid-js";

const EDGE = 8;

/**
 * How a checklist row's popover arrives as a droplet (`droplet-popover` in
 * `global.css`). Opened with a key on its trigger it is there at once
 * (`data-instant`): a keyboard action is repeated too often to wait on a
 * growth. Opened again while it is still shrinking away, it grows from the
 * size it has reached (`data-caught`) rather than from the drop's first frame.
 *
 * It hangs from the trigger's end, or from its start when the end would push
 * it past the window's start edge and the start would push it less far past
 * the other edge, as Kobalte's flip chose: `align` is read each time the
 * popover is placed, with the panel already measured.
 *
 * Call `opening` from the popover's `onOpenChange` as it opens, with that
 * call's details; pass `panel` as `PopoverContent`'s ref, `align(trigger)` as
 * its `align`, and spread `attrs()` on it.
 */
export function createDroplet() {
  let panel: HTMLElement | undefined;
  const [instant, setInstant] = createSignal(false);
  const [caught, setCaught] = createSignal(false);
  return {
    panel: (el: HTMLElement) => {
      panel = el;
    },
    opening: (details: { source: ChangeSource }) => {
      setInstant(details.source === "keyboard");
      setCaught(panel?.isConnected === true && panel.hasAttribute("data-ending-style"));
    },
    align: (trigger: HTMLElement | undefined): "start" | "end" => {
      if (!trigger) return "end";
      const width = panel?.offsetWidth ?? 0;
      const { left, right } = trigger.getBoundingClientRect();
      const pastStart = EDGE - (right - width);
      const pastEnd = left + width - (window.innerWidth - EDGE);
      return pastStart > 0 && pastEnd < pastStart ? "start" : "end";
    },
    attrs: () => ({
      "data-instant": instant() ? "" : undefined,
      "data-caught": caught() ? "" : undefined,
    }),
  };
}
