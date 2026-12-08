import {
  observeWindowOffset,
  observeWindowRect,
  type PartialKeys,
  type VirtualItem,
  Virtualizer,
  type VirtualizerOptions,
  windowScroll,
} from "@tanstack/virtual-core";
import { createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";

export type WindowVirtualizerOptions<T extends Element> = PartialKeys<
  VirtualizerOptions<Window, T>,
  "getScrollElement" | "observeElementRect" | "observeElementOffset" | "scrollToFn"
>;

/** Equal when every item is at the same index, under the same key, at the same place. */
function sameItems(a: readonly VirtualItem[], b: readonly VirtualItem[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i]!;
      return (
        x.index === y.index &&
        x.key === y.key &&
        x.start === y.start &&
        x.end === y.end &&
        x.size === y.size &&
        x.lane === y.lane
      );
    })
  );
}

/**
 * A `@tanstack/virtual-core` virtualizer over the window, for Solid 2: what
 * `@tanstack/solid-virtual`'s `createWindowVirtualizer` was, which has no
 * Solid 2 release.
 *
 * Options may be getters: each one read while the options are applied is
 * tracked, and a change applies them again. `getVirtualItems` and
 * `getTotalSize` are reactive reads, changing when the library reports a
 * change; the virtual items notify only when one moves, changes key or
 * size, or the drawn set changes. Every other member is the library's own.
 */
export function createWindowVirtualizer<T extends Element>(
  options: WindowVirtualizerOptions<T>,
): Virtualizer<Window, T> {
  // Bumped on each change the library reports; what the two reads below track.
  const [changes, setChanges] = createSignal(0);
  const resolved = (): VirtualizerOptions<Window, T> => ({
    getScrollElement: () => (typeof document !== "undefined" ? window : null),
    observeElementRect: observeWindowRect,
    observeElementOffset: observeWindowOffset,
    scrollToFn: windowScroll,
    initialOffset: () =>
      typeof document !== "undefined" ? (options.horizontal ? window.scrollX : window.scrollY) : 0,
    ...options,
    onChange: (instance, sync) => {
      instance._willUpdate();
      setChanges((n) => n + 1);
      options.onChange?.(instance, sync);
    },
  });

  const instance = new Virtualizer<Window, T>(untrack(resolved));

  // The options are applied again here, before the items are read, so a
  // change of count or key lays the rows out in the same pass that draws them.
  const items = createMemo(
    () => {
      changes();
      instance.setOptions(resolved());
      return [...instance.getVirtualItems()];
    },
    { equals: sameItems },
  );
  const totalSize = createMemo(() => {
    items();
    changes();
    return instance.getTotalSize();
  });

  // The library watches the window only while enabled: it starts (or stops)
  // watching once the options say so.
  createEffect(
    () => options.enabled,
    () => {
      instance._willUpdate();
    },
    { defer: true },
  );
  onSettled(() => {
    const stop = instance._didMount();
    instance._willUpdate();
    return stop;
  });

  return new Proxy(instance, {
    get(target, prop) {
      if (prop === "getVirtualItems") return items;
      if (prop === "getTotalSize") return totalSize;
      return target[prop as keyof Virtualizer<Window, T>];
    },
  });
}
