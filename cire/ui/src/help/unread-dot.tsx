import { Show } from "solid-js";

/** The mark alone, for a row that says it in words of its own. */
export function Dot() {
  return (
    <span
      aria-hidden="true"
      class="base:inline-block base:size-2 base:shrink-0 base:rounded-full base:bg-ui-accent-mark base:forced-colors:bg-current base:forced-colors:forced-color-adjust-none"
    />
  );
}

/**
 * The dot beside "Help" while an answer is unread. It draws nothing at zero, and
 * reads as "2 unread answers", which joins the name of the control it sits in.
 */
export default function UnreadDot(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class="base:relative base:inline-flex">
        <Dot />
        <span class="base:sr-only">
          {props.count === 1 ? "1 unread answer" : `${props.count} unread answers`}
        </span>
      </span>
    </Show>
  );
}
