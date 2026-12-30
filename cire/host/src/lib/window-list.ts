import {
  defaultRangeExtractor,
  observeWindowOffset,
  type Range,
  type VirtualItem,
} from "@tanstack/virtual-core";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js";

import { createWindowVirtualizer } from "./window-virtualizer";

/**
 * A long list that draws only the rows near the screen.
 *
 * The page scrolls the window, as it does everywhere in the portal, and the
 * list keeps its full height: a box as tall as every row, with the rows near
 * the screen drawn in it at their places (`cire/host/DESIGN.md` §Long lists
 * draw near the screen). `@tanstack/virtual-core` works out which rows those
 * are; this wraps it with what a portal list needs on top:
 *
 * - **Rows are kept by key, never by place.** The library keeps its own items
 *   by index, so a search that puts another household at index 4 would hand
 *   index 4's row the new household's place and leave the old household in it.
 *   `rows()` maps each drawn item back to the list's own object by key, and a
 *   `<For>` over it keeps a row with its object.
 * - **A row's size is cached under its key and how many parts it draws.** A
 *   search that shows two of a household's five guests makes it a different
 *   size; under its bare key the cached size would be wrong and the rows
 *   after it would jump as they are scrolled past.
 * - **The estimate for a row not yet drawn is frozen.** Fixed plus a size per
 *   part, per layout, fitted once from the first rows measured in that
 *   layout and never moved after: an estimate that kept learning would move
 *   every row not yet drawn, and the reader with them.
 * - **What stays drawn:** the rows near the screen, the row holding focus and
 *   one either side of it (so Tab and Shift+Tab always have a next row to go
 *   to, and a dialog gives focus back to a control still in the page), every
 *   key in `pins` (an open menu's row), and, while the page prints, all of
 *   them.
 * - **Nothing jumps.** The row across the foot of the stuck stack is where
 *   the reader is. A row above it that turns out a different size than was
 *   laid out — measured for the first time, or any row while the page
 *   scrolls up, or re-wrapped by a narrower panel — moves the page by the
 *   difference, before the frame is painted, so that row stays put. While a
 *   `reveal` lands, only the rows wholly above the line do: one drawn below
 *   the row it brings would push that row off its place. A change
 *   of layout puts it back as far from the stack's new foot, in the frame the
 *   layout changes, not the one after. The browser's
 *   own scroll anchoring is off for the box: the library corrects the scroll
 *   itself, and two corrections would move it twice.
 * - **Rows sit at `top`, or in flow between spacers, never a transform,** so
 *   a row is never a stacking context or a containing block for what sticks
 *   inside it, and they are in the document in list order, which is the order
 *   Tab takes.
 * - **A list edited in place (`inPlace`) holds the reader's row through an
 *   edit.** A row added, removed or put back above the reader — an undo far
 *   up the list — leaves the row across the stack's foot where it was. A row
 *   drawn on screen that gains or loses a part grows or shrinks at its foot,
 *   and the page does not move for it; one not drawn is measured afresh when
 *   it is. If the reader's own row leaves the list, the rows after it close
 *   up.
 *
 * This owns no markup: `windowed-rows.tsx` draws the box and the screen
 * reader's range line, in one of two ways. In `WindowedRows` the box is
 * `position: relative` at `totalSize()` px with `overflow-anchor: none`; each
 * row, drawn by the caller, is `position: absolute` across it at
 * `place(item).top` (`WINDOW_ROW`). A table's rows cannot leave its column
 * layout, so there the rows stay in flow, and a spacer before a row and one
 * after the last make up the rows not drawn (`flowSpacing`): the box is as
 * tall as every row without a height of its own. Either way each row carries
 * `data-index` from `place(item).index` and takes its ref from `row(item)`. For
 * print, every row is drawn in the page's flow: the absolute box is
 * `height: auto` with its rows `position: static`, and the spacers are not
 * drawn.
 */

export interface WindowListOptions<T> {
  /** The items, in list order. A store array is fine: only keys are compared. */
  items: Accessor<readonly T[]>;
  /** An item's identity, the same across a search, a reload and a layout change. */
  key: (item: T) => string;
  /** How many parts the item draws now: a household's members a search leaves. */
  parts: (item: T) => number;
  /** The layout the rows draw in. A change measures every row again. */
  layout: Accessor<string>;
  /** The px size of a row of `parts` parts in `layout`, until rows are measured. */
  guess: (layout: string) => { fixed: number; perPart: number };
  /** Keys whose rows stay drawn wherever the page is. */
  pins: Accessor<readonly string[]>;
  /** The stuck stack above the rows, as a CSS length read in the box's scope. */
  stack: string;
  /**
   * Where a list takes over from one just taken off the page ({@link
   * WindowList.where}): the row stands there before the first paint. Read once,
   * as the list is made.
   */
  start?: ListPlace | null;
  /** Rows drawn past each edge of the screen. */
  overscan?: number;
  /**
   * How many rows a layout's estimate is fitted from (3 if not given). A list
   * whose rows vary in ways their parts do not say — a line that wraps —
   * fits from more, or a few unlike rows fix the estimate for every row.
   */
  fitFrom?: number;
  /**
   * The list is edited where it is read: rows are added, removed and put back
   * while the reader is deep in it, and a row on screen gains and loses parts.
   * Holds the reader's row through each change (see above). The household
   * list does not pass it: its search moves the page itself, after any hold
   * would, so a hold there would change where no search lands.
   */
  inPlace?: boolean;
  /**
   * Called with each row's element as it enters the box: first drawn, drawn
   * again after leaving, or put back by a reorder. What the browser keeps on
   * an element and loses when it leaves the page — a sideways scroll — goes
   * back here.
   */
  onRowAdded?: (el: HTMLElement) => void;
}

/** Where a reader is in a list: the row across the foot of the stuck stack, and
 *  how much of its height is past it, 0 to 1. A share, not px: drawn another
 *  way, the row has another height. */
export interface ListPlace {
  key: string;
  gone: number;
}

/**
 * A `reveal` its caller waits on. The wait reads the row and the page on
 * every frame until they hold still, so only a caller that acts once they do
 * asks for it, and stops it once it no longer will.
 */
export interface RevealWait {
  settle: true;
  /** Ends the wait, with nothing, on the next frame. */
  signal?: AbortSignal;
}

export interface WindowList<T> {
  /** Ref for the box the rows sit in. */
  box: (el: HTMLElement) => void;
  /** The box's height in px: every row's, drawn or not. */
  totalSize: Accessor<number>;
  /** The items drawn now, in list order. */
  rows: Accessor<T[]>;
  /** Where `item` is drawn: its index in the list, and its top and foot in the box. */
  place: (item: T) => { index: number; top: number; end: number } | undefined;
  /**
   * The ref for `item`'s row: measured once drawn, and again when its index or
   * parts change. Called where the row is made (a `<For>` callback), which owns
   * what watches it.
   */
  row: (item: T) => (el: HTMLElement) => void;
  /** Scroll so row `index` starts `offset` px below the foot of the stuck stack. */
  reveal(index: number, offset?: number): void;
  /**
   * The same, and wait: settles once the row is drawn and it and the page
   * have held still from one frame to the next — the page has stopped moving
   * to it — with its element; with nothing if the row is not drawn by then,
   * or on the first frame after `wait.signal` aborts.
   */
  reveal(index: number, offset: number, wait: RevealWait): Promise<HTMLElement | undefined>;
  /**
   * Move the page by `delta` px, through the list. A move the list did not
   * make is heard only at the next scroll event; a row measured before then
   * would correct the page from where it was, and undo the move.
   */
  scrollBy: (delta: number) => void;
  /**
   * Take every drawn row at the size it now has, moving the page as any change
   * of size does. For a caller about to place the page by what is drawn: a row
   * measured after it would move the page a second time.
   */
  remeasure: () => void;
  /**
   * The row across the foot of the stuck stack, as the list last laid it out,
   * or null while the list's top is on screen. Read as a list is about to be
   * drawn another way, it is the place from before, whatever the page has
   * already done to the rows or the browser to the scroll. While a place is
   * still being held ({@link WindowList.stand}, or `start`) it is that place.
   */
  where: () => ListPlace | null;
  /**
   * Put the page back at a place {@link WindowList.where} gave, once what stands
   * above the list or the width of its rows has changed. Both are read again
   * first, and for a few frames after: a bar that wraps says its new height a
   * frame late, and a row can be measured before it has its new width. A
   * {@link WindowList.reveal} or {@link WindowList.scrollBy} in those frames
   * wins. For a list that stays on the page; one drawn afresh takes `start`.
   */
  stand: (place: ListPlace) => void;
  /** The run of rows drawn around the screen, 0-based, and how many there are. */
  range: Accessor<{ first: number; last: number; count: number } | null>;
  /**
   * The stuck stack's foot, in px from the window's top, as last read (on
   * mount, a change of width or of what sits above the box, and a change of
   * layout): no layout is forced to read it.
   */
  foot: () => number;
}

const AT_FOOT_PX = 2;
const LANDING_FRAMES = 3;

/** A px length from CSS, measured with a probe in `scope`. */
export function cssPx(value: string, scope: Element): number {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;height:${value}`;
  scope.append(probe);
  const px = probe.getBoundingClientRect().height;
  probe.remove();
  return px;
}

function fitRows(
  samples: readonly (readonly [parts: number, size: number])[],
  least: number,
): { fixed: number; perPart: number } | null {
  const n = samples.length;
  const distinct = new Set(samples.map(([parts]) => parts)).size;
  if (n < Math.max(3, least) || distinct < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of samples) {
    sx += x;
    sy += y;
    sxy += x * y;
    sxx += x * x;
  }
  const perPart = Math.max(0, (n * sxy - sx * sy) / (n * sxx - sx * sx));
  const fixed = Math.max(0, (sy - perPart * sx) / n);
  return { fixed, perPart };
}

interface Indexed<T> {
  list: readonly T[];
  keys: string[];
  sizeKeys: string[];
  byKey: Map<string, number>;
  joined: string;
}

const sizeKeyOf = (key: string, parts: number) => `${key}:${parts}`;
const keyOfSize = (sizeKey: string) => sizeKey.slice(0, sizeKey.lastIndexOf(":"));

export function createWindowList<T>(o: WindowListOptions<T>): WindowList<T> {
  let boxEl: HTMLElement | undefined;
  const [boxSeen, setBoxSeen] = createSignal(false);
  const [active, setActive] = createSignal<string | null>(null, { ownedWrite: true });
  const [printing, setPrinting] = createSignal(window.matchMedia("print").matches);
  const [fitted, setFitted] = createSignal(0);
  let fitCount = 0;
  let landing = 0;
  let held: ListPlace | null = null;

  let marginPx = 0;
  const [marginMoved, setMarginMoved] = createSignal(0);
  const margin = () => {
    marginMoved();
    return marginPx;
  };

  let partsByIndex: number[] = [];
  let listNow: readonly T[] = [];
  let layoutNow = "";
  let pad = 0;
  const fits = new Map<string, { fixed: number; perPart: number }>();
  const samples = new Map<string, [number, number][]>();

  const indexed = createMemo(
    (): Indexed<T> => {
      const list = [...o.items()];
      const keys = list.map(o.key);
      const parts = list.map(o.parts);
      const sizeKeys = keys.map((key, i) => sizeKeyOf(key, parts[i]!));
      partsByIndex = parts;
      listNow = list;
      return {
        list,
        keys,
        sizeKeys,
        byKey: new Map(keys.map((key, i) => [key, i])),
        joined: sizeKeys.join("\n"),
      };
    },
    {
      equals: (a, b) => a.joined === b.joined && a.list.every((item, i) => item === b.list[i]),
    },
  );

  let keyFn: { sizeKeys: readonly string[]; fit: number; at: (index: number) => string } | null =
    null;
  const keyFunction = (sizeKeys: readonly string[]) => {
    if (keyFn?.sizeKeys !== sizeKeys || keyFn.fit !== fitCount) {
      keyFn = { sizeKeys, fit: fitCount, at: (index) => sizeKeys[index]! };
    }
    return keyFn.at;
  };
  const getItemKey = createMemo(() => {
    const { sizeKeys } = indexed();
    fitted();
    return keyFunction(sizeKeys);
  });
  const itemKeyNow = () => keyFunction(untrack(indexed).sizeKeys);

  createEffect(
    () => {
      const key = active();
      return key !== null && !indexed().byKey.has(key);
    },
    (gone) => {
      if (gone) setActive(null);
    },
  );

  let pinnedNow = new Set<string>();
  const rangeExtractor = createMemo(() => {
    const { byKey, sizeKeys } = indexed();
    pinnedNow = new Set(
      o.pins().flatMap((key) => {
        const index = byKey.get(key);
        return index === undefined ? [] : [sizeKeys[index]!];
      }),
    );
    const all = printing();
    const extra: number[] = [];
    for (const key of o.pins()) {
      const index = byKey.get(key);
      if (index !== undefined) extra.push(index);
    }
    const focused = active();
    const at = focused === null ? undefined : byKey.get(focused);
    if (at !== undefined) extra.push(at - 1, at, at + 1);
    return (range: Range) => {
      if (all) return Array.from({ length: range.count }, (_, i) => i);
      const drawn = new Set(defaultRangeExtractor(range));
      for (const index of extra) if (index >= 0 && index < range.count) drawn.add(index);
      return [...drawn].toSorted((a, b) => a - b);
    };
  });

  let reportOffset: ((offset: number, isScrolling: boolean) => void) | undefined;

  const estimate = (index: number) => {
    const { fixed, perPart } = fits.get(layoutNow) ?? o.guess(layoutNow);
    return fixed + perPart * (partsByIndex[index] ?? 1);
  };

  const virtualizer = createWindowVirtualizer<HTMLElement>({
    get count() {
      return indexed().keys.length;
    },
    get getItemKey() {
      return getItemKey();
    },
    get rangeExtractor() {
      return rangeExtractor();
    },
    get scrollMargin() {
      return margin();
    },
    get enabled() {
      return boxSeen();
    },
    get scrollPaddingStart() {
      return pad;
    },
    estimateSize: estimate,
    observeElementOffset: (instance, report) => {
      reportOffset = report;
      const stop = observeWindowOffset(instance, report);
      return () => {
        if (reportOffset === report) reportOffset = undefined;
        stop?.();
      };
    },
    overscan: o.overscan ?? 4,
    measureElement: (el, entry) =>
      entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height,
    onChange: () => readMargin(),
  });

  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    const line = (instance.scrollOffset ?? 0) + footPx;
    if (landing > 0) return item.end <= line + AT_FOOT_PX;
    if (!instance.itemSizeCache.has(item.key) && !regrown.has(String(item.key))) {
      if (item.start >= line && pinnedNow.has(String(item.key))) return false;
      return item.start < line || instance.scrollDirection === "backward";
    }
    return item.end <= line + AT_FOOT_PX && instance.scrollDirection !== "backward";
  };

  function readMargin() {
    if (!boxEl?.isConnected) return;
    const top = boxEl.getBoundingClientRect().top + boxEl.clientTop + window.scrollY;
    if (Math.abs(top - marginPx) > 0.5) {
      marginPx = top;
      setMarginMoved((n) => n + 1);
    }
  }

  const stackFoot = () => (boxEl?.parentElement ? cssPx(o.stack, boxEl.parentElement) : 0);
  let footPx = 0;
  function reread() {
    readMargin();
    footPx = stackFoot();
  }

  const elements = new Map<string, HTMLElement>();
  const rowKeys = new WeakMap<Element, string>();
  const pending = new Set<HTMLElement>();
  const unmeasured = new Set<HTMLElement>();
  const rowSizeKeys = new WeakMap<Element, string>();
  const regrown = new Set<string>();
  let queued = false;

  function queueMeasure(el: HTMLElement) {
    pending.add(el);
    if (queued) return;
    queued = true;
    queueMicrotask(measurePending);
  }

  function measurePending() {
    queued = false;
    const els = [...pending].filter((el) => el.isConnected);
    pending.clear();
    if (els.length === 0) return;
    const keyOf = itemKeyNow();
    for (const el of els) {
      virtualizer.measureElement(el);
      const index = Number(el.getAttribute("data-index") ?? Number.NaN);
      if (!Number.isInteger(index) || index < 0) continue;
      const key = keyOf(index);
      if (virtualizer.itemSizeCache.has(key)) continue;
      const size = el.getBoundingClientRect().height;
      virtualizer.resizeItem(index, size);
      if (!virtualizer.itemSizeCache.has(key)) virtualizer.itemSizeCache.set(key, size);
    }
    learn(els);
  }

  function learn(els: readonly HTMLElement[]) {
    if (fits.has(layoutNow)) return;
    const seen = samples.get(layoutNow) ?? [];
    const keyOf = itemKeyNow();
    for (const el of els) {
      const index = Number(el.getAttribute("data-index") ?? Number.NaN);
      if (!Number.isInteger(index) || index < 0) continue;
      if (index >= listNow.length || pinnedNow.has(keyOf(index))) continue;
      const size = virtualizer.itemSizeCache.get(keyOf(index));
      if (size !== undefined) seen.push([partsByIndex[index] ?? 1, size]);
    }
    samples.set(layoutNow, seen);
    const fit = fitRows(seen, o.fitFrom ?? 3);
    if (!fit) return;
    fits.set(layoutNow, fit);
    fitCount += 1;
    setFitted(fitCount);
  }

  function nameRow(el: HTMLElement, key: string) {
    const before = rowKeys.get(el);
    if (before === key) return;
    if (before !== undefined && elements.get(before) === el) elements.delete(before);
    rowKeys.set(el, key);
    elements.set(key, el);
  }

  function row(item: T) {
    let el: HTMLElement | undefined;
    const ident = createMemo(() => {
      const { byKey, sizeKeys } = indexed();
      const index = byKey.get(o.key(item));
      return index === undefined ? "" : `${index}|${sizeKeys[index]}`;
    });
    createEffect(ident, (now) => {
      if (!el) return;
      const sizeKey = now.slice(now.indexOf("|") + 1);
      if (sizeKey !== "") nameRow(el, keyOfSize(sizeKey));
      const before = rowSizeKeys.get(el);
      if (before !== undefined && before !== sizeKey) {
        regrown.delete(before);
        if (o.inPlace && sizeKey !== "") regrown.add(sizeKey);
      }
      rowSizeKeys.set(el, sizeKey);
      if (untrack(printing)) unmeasured.add(el);
      else queueMeasure(el);
    });
    onCleanup(() => {
      if (!el) return;
      const key = rowKeys.get(el);
      if (key !== undefined && elements.get(key) === el) elements.delete(key);
      pending.delete(el);
      unmeasured.delete(el);
      const sizeKey = rowSizeKeys.get(el);
      if (sizeKey !== undefined) regrown.delete(sizeKey);
    });
    return (next: HTMLElement) => {
      el = next;
      nameRow(next, o.key(item));
    };
  }
  createEffect(
    printing,
    (now) => {
      if (now) return;
      for (const el of unmeasured) queueMeasure(el);
      unmeasured.clear();
    },
    { defer: true },
  );

  const placed = createMemo(() => {
    const { list, keys, byKey } = indexed();
    const top = margin();
    const rows: T[] = [];
    const at = new Map<string, { index: number; top: number; end: number }>();
    for (const item of virtualizer.getVirtualItems() as VirtualItem[]) {
      const sizeKey = String(item.key);
      const index = byKey.get(keyOfSize(sizeKey));
      if (index === undefined || at.has(keys[index]!)) continue;
      rows.push(list[index]!);
      at.set(keys[index]!, { index, top: item.start - top, end: item.end - top });
    }
    return { rows, at };
  });

  const range = createMemo(() => {
    const indexes = [...placed().at.values()].map((p) => p.index).toSorted((a, b) => a - b);
    if (indexes.length === 0) return null;
    const drawn = new Set(indexes);
    let first = virtualizer.range?.startIndex ?? indexes[0]!;
    if (!drawn.has(first)) first = indexes[0]!;
    let last = first;
    while (drawn.has(first - 1)) first -= 1;
    while (drawn.has(last + 1)) last += 1;
    return { first, last, count: indexed().keys.length };
  });

  function scrollBy(delta: number) {
    held = null;
    if (!boxSeen()) {
      window.scrollBy({ top: delta, behavior: "instant" });
      return;
    }
    const target = window.scrollY + delta;
    virtualizer.scrollToOffset(target);
    if (Math.abs(window.scrollY - target) < 1) reportOffset?.(window.scrollY, false);
  }

  let gone = false;
  onCleanup(() => {
    gone = true;
  });

  function land() {
    const waiting = landing > 0;
    landing = LANDING_FRAMES;
    if (waiting) return;
    const step = () => {
      landing -= 1;
      if (landing > 0 && !gone) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function reveal(index: number, offset?: number): void;
  function reveal(
    index: number,
    offset: number,
    wait: RevealWait,
  ): Promise<HTMLElement | undefined>;
  function reveal(
    index: number,
    offset = 0,
    wait?: RevealWait,
  ): Promise<HTMLElement | undefined> | undefined {
    held = null;
    measurePending();
    readMargin();
    pad = footPx + offset;
    virtualizer.setOptions({
      ...virtualizer.options,
      scrollMargin: marginPx,
      getItemKey: itemKeyNow(),
      scrollPaddingStart: pad,
    });
    land();
    virtualizer.scrollToIndex(index, { align: "start" });
    const target = virtualizer.getOffsetForIndex(index, "start")?.[0];
    if (target !== undefined && Math.abs(window.scrollY - target) < 1) {
      reportOffset?.(window.scrollY, false);
    }
    return wait ? settled(indexed().keys[index], wait.signal) : undefined;
  }

  function settled(
    key: string | undefined,
    signal: AbortSignal | undefined,
  ): Promise<HTMLElement | undefined> {
    return new Promise((resolve) => {
      let last = "";
      const step = (left: number) => {
        if (signal?.aborted) {
          resolve(undefined);
          return;
        }
        const el = key === undefined ? undefined : elements.get(key);
        const now = el?.isConnected ? `${window.scrollY}|${el.getBoundingClientRect().top}` : "";
        const still = now !== "" && now === last;
        last = now;
        if (still || left <= 0 || gone) resolve(el?.isConnected ? el : undefined);
        else requestAnimationFrame(() => step(left - 1));
      };
      requestAnimationFrame(() => step(120));
    });
  }

  function layoutAnchor(): { key: string; offset: number } | null {
    const foot = stackFoot();
    if (!boxEl || boxEl.getBoundingClientRect().top >= foot) return null;
    let best: { index: number; key: string; offset: number } | null = null;
    for (const [key, el] of elements) {
      const top = el.getBoundingClientRect().top;
      const index = indexed().byKey.get(key);
      if (index === undefined || top > foot + AT_FOOT_PX) continue;
      if (best === null || index > best.index) best = { index, key, offset: top - foot };
    }
    return (
      best && {
        key: best.key,
        offset: Math.abs(best.offset) <= AT_FOOT_PX ? 0 : best.offset,
      }
    );
  }
  let laidOut = false;
  createEffect(
    () => {
      const layout = o.layout();
      const anchor = laidOut ? untrack(layoutAnchor) : null;
      laidOut = true;
      return { layout, anchor };
    },
    ({ layout, anchor }) => {
      layoutNow = layout;
      footPx = stackFoot();
      virtualizer.measure();
      for (const el of elements.values()) queueMeasure(el);
      const index = anchor ? indexed().byKey.get(anchor.key) : undefined;
      if (anchor && index !== undefined) reveal(index, anchor.offset);
    },
    { defer: true },
  );
  layoutNow = untrack(o.layout);

  function editAnchor(before: Indexed<T>): { key: string; offset: number } | null {
    if (!boxEl) return null;
    const foot = footPx;
    if (boxEl.getBoundingClientRect().top >= foot) return null;
    let best: { index: number; key: string; offset: number } | null = null;
    for (const child of boxEl.children) {
      const key = rowKeys.get(child);
      const index = key === undefined ? undefined : before.byKey.get(key);
      if (key === undefined || index === undefined) continue;
      const top = child.getBoundingClientRect().top;
      if (top > foot + 0.5) continue;
      if (best === null || index > best.index) best = { index, key, offset: top - foot };
    }
    return best && { key: best.key, offset: best.offset };
  }
  if (o.inPlace) {
    createEffect(
      (prev?: { now: Indexed<T>; anchor: { key: string; offset: number } | null }) => {
        const now = indexed();
        const before = prev?.now;
        return { now, anchor: before ? untrack(() => editAnchor(before)) : null };
      },
      ({ now, anchor }) => {
        const index = anchor ? now.byKey.get(anchor.key) : undefined;
        if (!anchor || index === undefined) return;
        const item = virtualizer.measurementsCache[index];
        const top = item ? item.start - window.scrollY : Number.NaN;
        if (Math.abs(top - (footPx + anchor.offset)) > 0.5) reveal(index, anchor.offset);
      },
      { defer: true },
    );
  }

  function stand(place: ListPlace) {
    let laid = "";
    const step = (left: number) => {
      if (gone) return;
      reread();
      remeasure();
      virtualizer.getTotalSize();
      const index = indexed().byKey.get(place.key);
      const at = index === undefined ? undefined : virtualizer.measurementsCache[index];
      if (index === undefined || at === undefined) {
        held = null;
        return;
      }
      const now = `${footPx}|${at.start}|${at.size}`;
      if (now !== laid) {
        laid = now;
        reveal(index, -place.gone * at.size);
        held = place;
      }
      if (left === 0) held = null;
      else requestAnimationFrame(() => held === place && step(left - 1));
    };
    untrack(() => step(LANDING_FRAMES));
  }

  const start = untrack(() => o.start);
  if (start) {
    let taken = false;
    createEffect(
      () => boxSeen() && virtualizer.getTotalSize() > 0,
      (laid) => {
        if (!laid || taken) return;
        taken = true;
        stand(start);
      },
    );
  }

  function where(): ListPlace | null {
    if (held) return held;
    const line = (virtualizer.scrollOffset ?? window.scrollY) + footPx;
    if (!boxEl || marginPx >= line) return null;
    const { keys } = untrack(indexed);
    const at = virtualizer.measurementsCache.findLast((item) => item.start <= line + AT_FOOT_PX);
    const key = at && keys[at.index];
    if (at === undefined || key === undefined) return null;
    return { key, gone: Math.min(1, Math.max(0, (line - at.start) / at.size)) };
  }

  function remeasure() {
    for (const el of elements.values()) pending.add(el);
    measurePending();
  }

  let moved: MutationObserver | undefined;
  onCleanup(() => moved?.disconnect());
  function box(el: HTMLElement) {
    boxEl = el;
    Object.defineProperty(el, "moveBefore", { value: undefined, configurable: true });
    el.addEventListener("focusin", (event) => {
      for (
        let node = event.target as Element | null;
        node && node !== el;
        node = node.parentElement
      ) {
        const key = rowKeys.get(node);
        if (key !== undefined) {
          setActive(key);
          return;
        }
      }
    });
    let blurred: Element | null = null;
    el.addEventListener("focusout", (event) => {
      blurred = event.relatedTarget === null ? (event.target as Element) : null;
    });
    moved?.disconnect();
    moved = new MutationObserver((records) => {
      if (o.onRowAdded) {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node instanceof HTMLElement && node.isConnected && rowKeys.has(node)) {
              o.onRowAdded(node);
            }
          }
        }
      }
      const target = blurred;
      blurred = null;
      if (!(target instanceof HTMLElement) || !target.isConnected) return;
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      const wasMoved = records.some((record) =>
        [...record.removedNodes].some((node) => node.contains(target)),
      );
      if (wasMoved) target.focus({ preventScroll: true });
    });
    moved.observe(el, { childList: true });
  }

  onSettled(() => {
    const el = boxEl;
    if (!el) return;
    reread();
    setBoxSeen(true);
    const root = document.documentElement;
    let rootWidth = -1;
    const observer = new ResizeObserver((entries) => {
      let shifted = false;
      for (const entry of entries) {
        if (entry.target !== root) shifted = true;
        else {
          const width = entry.contentBoxSize[0]?.inlineSize ?? entry.contentRect.width;
          if (width !== rootWidth) shifted = true;
          rootWidth = width;
        }
      }
      if (shifted) reread();
    });
    observer.observe(root);
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
        observer.observe(sib);
      }
    }
    const before = () => setPrinting(true);
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  });

  return {
    box,
    totalSize: () => virtualizer.getTotalSize(),
    rows: () => placed().rows,
    place: (item) => placed().at.get(o.key(item)),
    row,
    reveal,
    scrollBy,
    remeasure,
    where,
    stand,
    range,
    foot: () => footPx,
  };
}
