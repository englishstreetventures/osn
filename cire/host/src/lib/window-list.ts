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
 *   difference, before the frame is painted, so that row stays put. A change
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
  /**
   * The px size of an item that is not a row like the others — an editor
   * opened in the list — until it is measured, or undefined for a row. Such
   * an item never fits the estimate the rows share.
   */
  guessItem?: (item: T, layout: string) => number | undefined;
  /** Keys whose rows stay drawn wherever the page is. */
  pins: Accessor<readonly string[]>;
  /** The stuck stack above the rows, as a CSS length read in the box's scope. */
  stack: string;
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
  /** The run of rows drawn around the screen, 0-based, and how many there are. */
  range: Accessor<{ first: number; last: number; count: number } | null>;
  /**
   * The stuck stack's foot, in px from the window's top, as last read (on
   * mount, a change of width or of what sits above the box, and a change of
   * layout): no layout is forced to read it.
   */
  foot: () => number;
}

/**
 * How near the stuck stack's foot a row's edge counts as at it. The page
 * scrolls to whole pixels and rows are fractional heights, so a row put at
 * the foot sits a fraction of a pixel to one side of it, and each correction
 * that keeps it there rounds again, which can carry it past a pixel. Either
 * side, the row at the foot is the one the reader is on, and the row before
 * it ends above them.
 */
const AT_FOOT_PX = 2;

/** A px length from CSS, measured with a probe in `scope`. */
export function cssPx(value: string, scope: Element): number {
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;height:${value}`;
  scope.append(probe);
  const px = probe.getBoundingClientRect().height;
  probe.remove();
  return px;
}

/** `fixed + perPart × parts`, fitted by least squares to measured rows. */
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

export function createWindowList<T>(o: WindowListOptions<T>): WindowList<T> {
  let boxEl: HTMLElement | undefined;
  const [boxSeen, setBoxSeen] = createSignal(false);
  const [active, setActive] = createSignal<string | null>(null);
  const [printing, setPrinting] = createSignal(false);
  // Bumped when a layout's estimate is fitted, to lay every row out again
  // with it at once (see `learn`); `fitCount` counts the same, plainly.
  const [fitted, setFitted] = createSignal(0);
  let fitCount = 0;

  // The box's top in the page, which the library counts rows from. Held
  // plainly, with a signal bumped beside it for what tracks it: a signal
  // shows a write only once the update in hand is done, and `reveal` reads
  // the top it has just measured, in the same turn.
  let marginPx = 0;
  const [marginMoved, setMarginMoved] = createSignal(0);
  const margin = () => {
    marginMoved();
    return marginPx;
  };

  // Plain values the library reads while it lays rows out: a signal read
  // there would make every measurement re-run its options.
  let partsByIndex: number[] = [];
  let listNow: readonly T[] = [];
  let layoutNow = "";
  let pad = 0;
  const fits = new Map<string, { fixed: number; perPart: number }>();
  const samples = new Map<string, [number, number][]>();

  // Keys, and the key each row's size is cached under. Equal while the keys,
  // the part counts and the items themselves are. A reload that hands back
  // new items under the same keys and counts lays every row out again at the
  // sizes it had, so nothing moves, and draws the new items.
  const indexed = createMemo(
    (): Indexed<T> => {
      const list = [...o.items()];
      const keys = list.map(o.key);
      const parts = list.map(o.parts);
      const sizeKeys = keys.map((key, i) => `${key}:${parts[i]}`);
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

  // A new function whenever the keys change or a layout's estimate is
  // fitted, which is what makes the library lay every row out again. Sizes
  // cached under keys still in the list stay. Made when it is first asked
  // for, so a `reveal` in the turn a fit lands lays the rows out with the
  // fit, and the memo, updated after, hands back the same function.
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
  /** The key function as of now, the update in hand included. */
  const itemKeyNow = () => keyFunction(untrack(indexed).sizeKeys);

  // The focused row leaves the list (a search hid it): it no longer holds
  // anything drawn. Until this clears it, the range extractor finds no index
  // for it, so keeps nothing drawn for it.
  createEffect(
    () => {
      const key = active();
      return key !== null && !indexed().byKey.has(key);
    },
    (gone) => {
      if (gone) setActive(null);
    },
  );

  // The size keys of the pinned rows, read where the library decides whether
  // a measurement moves the page.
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

  // Where the library hears the page's scroll from: the callback its window
  // observer reports each scroll event to. `reveal` reports through it too.
  let reportOffset: ((offset: number, isScrolling: boolean) => void) | undefined;

  const estimate = (index: number) => {
    const item = listNow[index];
    const own = item === undefined ? undefined : o.guessItem?.(item, layoutNow);
    if (own !== undefined) return own;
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
    // The size as laid out, unrounded, so rows meet to the pixel.
    measureElement: (el, entry) =>
      entry?.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height,
    onChange: () => readMargin(),
  });

  // When a row's measured size moves the page, so the row the reader is on —
  // the one across the foot of the stuck stack — stays where it is. A first
  // measurement does for a row that starts above that line, or for any row
  // while the page scrolls up: it came in above what the reader was looking
  // at. A row measured again does when it ends above the line (a narrower
  // panel wraps every row taller) and the page is not scrolling up; one that
  // ends within `AT_FOOT_PX` below the line ends at it, above the reader's row.
  // So does a row on screen that gained or lost a part (`regrown`): its size
  // is cached under its new part count as if never measured, but it grows or
  // shrinks at its foot, where the host is working, like any row measured again.
  // A pinned row first measured below the line was opened there by the host
  // (an editor under its guest): it grows at its foot, whichever way the page
  // was going.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    const line = (instance.scrollOffset ?? 0) + footPx;
    if (!instance.itemSizeCache.has(item.key) && !regrown.has(String(item.key))) {
      if (item.start >= line && pinnedNow.has(String(item.key))) return false;
      return item.start < line || instance.scrollDirection === "backward";
    }
    return item.end <= line + AT_FOOT_PX && instance.scrollDirection !== "backward";
  };

  /** The box's top in the page, which the library counts rows from. */
  function readMargin() {
    if (!boxEl?.isConnected) return;
    // Inside the box's border, where its first row starts.
    const top = boxEl.getBoundingClientRect().top + boxEl.clientTop + window.scrollY;
    if (Math.abs(top - marginPx) > 0.5) {
      marginPx = top;
      setMarginMoved((n) => n + 1);
    }
  }

  const stackFoot = () => (boxEl?.parentElement ? cssPx(o.stack, boxEl.parentElement) : 0);
  // The stack's foot in px, read again whenever the page's width or what
  // sits above the box changes size, and on each change of layout: a probe
  // per scroll event, or per `reveal`, would cost a layout each.
  let footPx = 0;

  // ── Measuring rows ───────────────────────────────────────────────────────
  const elements = new Map<string, HTMLElement>();
  const rowKeys = new WeakMap<Element, string>();
  const pending = new Set<HTMLElement>();
  // Rows drawn while the page prints, measured once it has printed.
  const unmeasured = new Set<HTMLElement>();
  // The size key each drawn row's element is cached under now.
  const rowSizeKeys = new WeakMap<Element, string>();
  // In a list edited in place, the size keys of rows on screen whose part
  // count changed while they stayed drawn, for as long as the row is drawn.
  // Once the new size is cached the adjust rule reads the cache first, so a
  // key left here changes nothing until a change of layout empties the
  // cache; the row's first measurement in the new layout then follows the
  // measured-again rule, and the layout change puts the reader's row back
  // with `reveal` whichever rule moved the page.
  const regrown = new Set<string>();
  let queued = false;

  function queueMeasure(el: HTMLElement) {
    pending.add(el);
    if (queued) return;
    queued = true;
    queueMicrotask(measurePending);
  }

  // Every row drawn this turn, handed to the library once it is in the page:
  // it watches each for size changes, and is measured now. While the page
  // scrolls the library leaves a new row to its observer, which reports
  // after the frame's animation callbacks have read the page; a row it has
  // no size for is measured here, in the turn that drew it, so its size and
  // any move of the page it makes land before anything reads the frame.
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
      // The library caches a size only when it differs from the estimate:
      // a row exactly its estimate would stay unmeasured, and move when a
      // fitted estimate replaced the guess.
      if (!virtualizer.itemSizeCache.has(key)) virtualizer.itemSizeCache.set(key, size);
    }
    learn(els);
  }

  // The first rows measured in a layout fit its estimate, once, and every
  // row is laid out again with it straight away. A row laid out with the
  // old estimate and left so would take the new one at whatever later
  // measurement next laid it out, and move the rows after it then, with
  // nothing to say the page should move with them. A pinned row (an open
  // editor, an open menu) or an item with a guess of its own is no typical
  // row, and fits nothing.
  function learn(els: readonly HTMLElement[]) {
    if (fits.has(layoutNow)) return;
    const seen = samples.get(layoutNow) ?? [];
    const keyOf = itemKeyNow();
    const pinned = new Set(o.pins());
    for (const el of els) {
      const index = Number(el.getAttribute("data-index") ?? Number.NaN);
      if (!Number.isInteger(index) || index < 0) continue;
      const item = listNow[index];
      if (item === undefined || pinned.has(o.key(item))) continue;
      if (o.guessItem?.(item, layoutNow) !== undefined) continue;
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

  function row(item: T) {
    const key = o.key(item);
    let el: HTMLElement | undefined;
    const ident = createMemo(() => {
      const { byKey, sizeKeys } = indexed();
      const index = byKey.get(key);
      return index === undefined ? "" : `${index}|${sizeKeys[index]}`;
    });
    // Print draws every row in the page's flow and reads no place from the
    // library, so a row drawn for it is not measured: each measurement would
    // lay every row after it out again, in a screen layout the printed page
    // does not use. One still drawn after the print is measured then.
    createEffect(ident, (now) => {
      if (!el) return;
      const sizeKey = now.slice(now.indexOf("|") + 1);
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
      if (elements.get(key) === el) elements.delete(key);
      pending.delete(el);
      unmeasured.delete(el);
      const sizeKey = rowSizeKeys.get(el);
      if (sizeKey !== undefined) regrown.delete(sizeKey);
    });
    return (next: HTMLElement) => {
      el = next;
      rowKeys.set(next, key);
      elements.set(key, next);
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

  // ── Where rows are ───────────────────────────────────────────────────────
  // Each drawn item, back to the list's own object by its key: the part of
  // the size key before the last ":". Not by the whole size key: a row whose
  // part count just changed would miss for the moment before the library
  // re-keys its items, drop out, and be drawn afresh, losing focus. Not by
  // the item's index either, which can still be the old list's.
  const placed = createMemo(() => {
    const { list, keys, byKey } = indexed();
    const top = margin();
    const rows: T[] = [];
    const at = new Map<string, { index: number; top: number; end: number }>();
    for (const item of virtualizer.getVirtualItems() as VirtualItem[]) {
      const sizeKey = String(item.key);
      const index = byKey.get(sizeKey.slice(0, sizeKey.lastIndexOf(":")));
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
    if (!boxSeen()) {
      window.scrollBy({ top: delta, behavior: "instant" });
      return;
    }
    const target = window.scrollY + delta;
    virtualizer.scrollToOffset(target);
    // Told where the page is now, not at the scroll event a frame later: a
    // row measured before then would be placed against the old scroll.
    if (Math.abs(window.scrollY - target) < 1) reportOffset?.(window.scrollY, false);
  }

  let gone = false;
  onCleanup(() => {
    gone = true;
  });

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
    // Aimed from where the rows are drawn. A size the library learns once
    // its scroll is written moves the rows but not the page, and the frame
    // is painted so. So the rows queued to measure are measured now, not in
    // the microtask their refs queued, and what the library lays rows out
    // from — the box's top, which a change of layout can move, and the key
    // function a layout's first fit renews — goes to it now, not once the
    // update in hand is done and its options are read again.
    measurePending();
    readMargin();
    pad = footPx + offset;
    virtualizer.setOptions({
      ...virtualizer.options,
      scrollMargin: marginPx,
      getItemKey: itemKeyNow(),
      scrollPaddingStart: pad,
    });
    virtualizer.scrollToIndex(index, { align: "start" });
    // The library reads where the page is from the scroll event, a frame
    // later. Until then it draws the rows around where the page was — after
    // a change of layout, rows far from the reader's — and measures them
    // with its own scroll unread, so their errors move the reader's row.
    // Told at once, it draws the rows where the page is, and a row first
    // measured above the reader moves the page with it. Only when the page
    // is where the write aimed it: the library can hold a write back while
    // a touch fling runs on, and then the scroll event says where it went.
    const target = virtualizer.getOffsetForIndex(index, "start")?.[0];
    if (target !== undefined && Math.abs(window.scrollY - target) < 1) {
      reportOffset?.(window.scrollY, false);
    }
    return wait ? settled(indexed().keys[index], wait.signal) : undefined;
  }

  // Row `key`'s element once it is drawn and a frame finds it, and the page's
  // scroll, where the frame before did: the page has stopped moving to it.
  // Gives up after two seconds' worth of frames, or once `signal` aborts.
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

  // ── A change of layout keeps the reader's place ─────────────────────────
  // Before the rows redraw: the row across the foot of the stuck stack, and
  // how far its top is from the foot. After: every size measured again, and
  // that row put back as far from the new foot, or at it when its top was
  // within `AT_FOOT_PX` of the old one. Read from the rows' tops,
  // which are still where the reader saw them: a panel narrowing has already
  // made the rows taller, so their feet run into the rows below. Only once
  // the reader has scrolled into the list: a list whose top is still below
  // the stack has no place to keep.
  //
  // The row is read in the effect's first half, which runs before the DOM is
  // written for the change; the second half runs after.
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

  // ── An edit keeps the reader's place ────────────────────────────────────
  // In a list edited in place, any change to which rows there are or how
  // many parts each draws. Before the rows redraw: the row across the foot of
  // the stuck stack, read from the rows in the box, which are still the old
  // list's and where the reader saw them, and how far its top is from the
  // foot. After: if that row is still in the list and the change moved it,
  // the page moves so it is back as far from the foot. A row that left the
  // list holds nothing, and the rows after it close up. The row is read in
  // the effect's first half, before the DOM is written for the change, from
  // the list the half before last returned; the second half runs after.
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

  // ── The box ──────────────────────────────────────────────────────────────
  let moved: MutationObserver | undefined;
  onCleanup(() => moved?.disconnect());
  function box(el: HTMLElement) {
    boxEl = el;
    // Solid moves a row with `moveBefore` where the parent has it, and
    // Chromium scrolls a moved row that holds focus into view: a row kept
    // drawn off screen for its focus would carry the page to it. The box
    // hides the method, so its rows move with `insertBefore`, and a row
    // taken out loses focus and gets it back below, without a scroll.
    Object.defineProperty(el, "moveBefore", { value: undefined, configurable: true });
    // The row holding focus, by key: it and its neighbours stay drawn.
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
    // Solid's `<For>` can take a row out of the document and put it back to
    // reorder the rows around it as the set drawn changes, and a control
    // taken out loses focus. When focus went nowhere and the control's row
    // was among the rows moved, focus goes back to it. Each row put in is
    // handed to `onRowAdded`.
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
    const reread = () => {
      footPx = stackFoot();
      readMargin();
    };
    reread();
    setBoxSeen(true);
    // What sits above the box can change height without the window
    // changing size: watch it, and the page's width, which a resized window
    // or a scrollbar coming or going changes. The page's height alone
    // follows the rows inside the box, which move neither the stack's foot
    // nor the box's top, so a change of it alone reads nothing; the box's
    // top is read again whenever the library lays the rows out (`onChange`).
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
    range,
    foot: () => footPx,
  };
}
