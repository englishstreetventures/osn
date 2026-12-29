import { dynamic, type JSX } from "@solidjs/web";
import { onCleanup, onSettled, untrack } from "solid-js";

import { isOpening, isReturning, returned } from "../lib/undo-delete";

/**
 * A row of a list, or a group of them, that comes in: one just added opens a
 * gap and is uncovered in it, and one that came back by Undo fades in whole.
 * `rowKey` is its name in `undo-delete`, which says which of the two it does,
 * if either. Each draws the line above it, but for the first.
 */
export default function RowEnter(props: {
  as: "li" | "section";
  rowKey?: string;
  /** Lays out what the row holds. */
  class?: string;
  children: JSX.Element;
}) {
  const Tag = dynamic(() => props.as);
  let row!: HTMLElement;
  const opening = () => props.rowKey !== undefined && isOpening(props.rowKey);
  const returning = () => props.rowKey !== undefined && isReturning(props.rowKey);
  const done = () => {
    if (props.rowKey !== undefined) returned(props.rowKey);
  };
  onSettled(() => {
    if (untrack(opening) && !row.getAnimations?.().length) done();
  });
  onCleanup(() => {
    if (untrack(() => opening() || returning())) queueMicrotask(done);
  });
  return (
    <Tag
      ref={(el: HTMLElement) => (row = el)}
      class={[
        "*:*:border-border/60 *:*:border-t first:*:*:border-t-0",
        { "row-open": opening(), "row-return": returning() },
      ]}
      onAnimationEnd={(e: AnimationEvent) => {
        if (e.target === e.currentTarget) done();
      }}
    >
      <div>
        <div class={props.class}>{props.children}</div>
      </div>
    </Tag>
  );
}
