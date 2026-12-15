import type { ChangeSource } from "@ui-sdk/core";
import { createSignal } from "solid-js";

/**
 * How a checklist row's popover arrives as a droplet (`droplet-popover` in
 * `global.css`). Opened with a key on its trigger it is there at once
 * (`data-instant`): a keyboard action is repeated too often to wait on a
 * growth. Opened again while it is still shrinking away, it grows from the
 * size it has reached (`data-caught`) rather than from the drop's first frame.
 *
 * Call `opening` from the popover's `onOpenChange` as it opens, with that
 * call's details; pass `panel` as `PopoverContent`'s ref and spread `attrs()`
 * on it.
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
    attrs: () => ({
      "data-instant": instant() ? "" : undefined,
      "data-caught": caught() ? "" : undefined,
    }),
  };
}
