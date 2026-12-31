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

/**
 * Gives focus to the nearest place around `from` that names where the reader
 * is, for when what held it has just been replaced: a panel that takes focus,
 * the heading of one that does not, or of its title row, else the page or the
 * dialog. It scrolls nothing.
 */
export function focusAround(from: Element | null): void {
  for (let el = from; el instanceof HTMLElement; el = el.parentElement) {
    const isEnd = el.matches("main, dialog");
    if (isEnd && !el.hasAttribute("tabindex")) el.tabIndex = -1;
    const at = el.hasAttribute("tabindex")
      ? el
      : el.querySelector<HTMLElement>(
          ':scope > h2[tabindex="-1"], :scope > header > h2[tabindex="-1"]',
        );
    if (at) {
      at.focus({ preventScroll: true });
      return;
    }
  }
}
