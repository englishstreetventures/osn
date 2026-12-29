import { createEffect } from "solid-js";

/**
 * Keeps the reader in the panel when `change` takes away what held the focus:
 * the panel takes it, without scrolling. Focus that was outside `region`, or
 * nowhere, is left alone.
 */
export function keepFocusThrough(
  change: () => boolean,
  region: () => HTMLElement | undefined,
  panel: () => HTMLElement | undefined,
): void {
  createEffect(
    () => {
      change();
      return { held: region()?.contains(document.activeElement) ?? false };
    },
    ({ held }) => {
      if (held && document.activeElement === document.body) panel()?.focus({ preventScroll: true });
    },
  );
}
