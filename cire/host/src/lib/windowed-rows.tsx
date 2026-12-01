import { For, type JSX, splitProps } from "solid-js";

import type { WindowList } from "./window-list";

/**
 * Where each row of a `WindowedRows` box sits: across the box, at the top its
 * list gives it (`style.top` from `place`), or, in print, in the page's flow.
 * A row adds its own classes after it, for the edge it draws between it and
 * the next.
 */
export const WINDOW_ROW = "absolute inset-x-0 print:static! print:top-auto!";

/**
 * The markup a list drawn near the screen (`window-list.ts`) shares, so every
 * such list says and prints the same: a line for a screen reader naming the
 * rows drawn and how many there are, read in place rather than announced as
 * the page scrolls; and the box the rows sit in, as tall as every row, with
 * the page's own scroll anchoring off (the list corrects the scroll itself),
 * flowing whole in print. Each row draws its own element, placed with
 * `WINDOW_ROW`, `data-index` and `style.top` from `place`, its ref passed to
 * `row`. `frame` wraps the box, not the line; other attributes go on the box.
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
  const rangeLine = () => {
    const range = own.list.range();
    if (!range) return "";
    const whole = range.first === 0 && range.last === range.count - 1;
    return `Showing ${own.noun} ${range.first + 1}–${range.last + 1} of ${range.count}${
      whole ? "" : "; scroll or Tab for more"
    }`;
  };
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
      <p class="sr-only">{rangeLine()}</p>
      {own.frame ? own.frame(box) : box}
    </>
  );
}
