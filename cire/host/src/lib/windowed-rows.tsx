import { type Accessor, createMemo, For, type JSX, splitProps } from "solid-js";

import type { WindowList } from "./window-list";

/**
 * Where each row of a `WindowedRows` box sits: across the box, at the top its
 * list gives it (`style.top` from `place`), or, in print, in the page's flow.
 * A row adds its own classes after it, for the edge it draws between it and
 * the next.
 */
export const WINDOW_ROW = "absolute inset-x-0 print:static! print:top-auto!";

/**
 * The line a screen reader reads in place of the rows a list drawn near the
 * screen leaves out: which are drawn and how many there are, read where it
 * stands rather than announced as the page scrolls. `toRow` turns an index in
 * the list into the row number the line names, for a list holding an item
 * that is no row of its own (an editor); `count` is how many rows there are.
 */
export function RangeLine(p: {
  range: Accessor<{ first: number; last: number; count: number } | null>;
  /** What the rows are, plural, as the line names them: "households". */
  noun: string;
  toRow?: (index: number) => number;
  count?: () => number;
}) {
  const text = () => {
    const range = p.range();
    if (!range) return "";
    const to = p.toRow ?? ((index: number) => index);
    const first = to(range.first);
    const last = to(range.last);
    const count = p.count?.() ?? range.count;
    const whole = first === 0 && last === count - 1;
    return `Showing ${p.noun} ${first + 1}–${last + 1} of ${count}${
      whole ? "" : "; scroll or Tab for more"
    }`;
  };
  return <p class="sr-only">{text()}</p>;
}

/**
 * The markup a list drawn near the screen (`window-list.ts`) shares, so every
 * such list says and prints the same: its `RangeLine`; and the box the rows
 * sit in, as tall as every row, with the page's own scroll anchoring off (the
 * list corrects the scroll itself), flowing whole in print. Each row draws its
 * own element, placed with `WINDOW_ROW`, `data-index` and `style.top` from
 * `place`, its ref passed to `row`. `frame` wraps the box, not the line; other
 * attributes go on the box.
 */
export function WindowedRows<T>(
  p: {
    list: WindowList<T>;
    /** What the rows are, plural, as the line names them: "households". */
    noun: string;
    frame?: (box: JSX.Element) => JSX.Element;
    ref?: (el: HTMLDivElement) => void;
    children: (item: T) => JSX.Element;
  } & Omit<JSX.HTMLAttributes<HTMLDivElement>, "ref" | "children" | "class" | "style">,
) {
  const [own, attrs] = splitProps(p, ["list", "noun", "frame", "ref", "children"]);
  const box = (
    <div
      {...attrs}
      ref={(el) => {
        own.list.box(el);
        own.ref?.(el);
      }}
      class="relative [overflow-anchor:none] print:h-auto!"
      style={{ height: `${own.list.totalSize()}px` }}
    >
      <For each={own.list.rows()}>{(item) => own.children(item)}</For>
    </div>
  );
  return (
    <>
      <RangeLine range={own.list.range} noun={own.noun} />
      {own.frame ? own.frame(box) : box}
    </>
  );
}

/**
 * A spacer shorter than this is not drawn: the browser lays a box out in
 * 1/64 px steps, and one this thin rounds to half a pixel or to nothing.
 */
const SPACER_MIN_PX = 0.5;

/**
 * For rows drawn in flow, which a table's rows must be: how tall the spacer
 * before each drawn row is — the rows not drawn between it and the row drawn
 * before it, or the list's top — and the spacer after the last, so the rows
 * sit where the list places them and the box is as tall as every row. Zero
 * where no spacer is to be drawn (`SPACER_MIN_PX`). Each spacer is drawn by
 * the caller with `data-spacer`, `aria-hidden`, and hidden in print, where
 * every row is drawn and none is needed.
 */
export function flowSpacing<T>(list: WindowList<T>, key: (item: T) => string) {
  const gaps = createMemo(() => {
    const before = new Map<string, number>();
    let end = 0;
    for (const item of list.rows()) {
      const at = list.place(item);
      if (!at) continue;
      before.set(key(item), at.top - end);
      end = at.end;
    }
    return { before, after: list.totalSize() - end };
  });
  const drawn = (px: number) => (px > SPACER_MIN_PX ? px : 0);
  return {
    before: (item: T) => drawn(gaps().before.get(key(item)) ?? 0),
    after: () => drawn(gaps().after),
  };
}
