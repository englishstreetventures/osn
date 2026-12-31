import { Show } from "solid-js";

import { Dot } from "./unread-dot";

/**
 * The unread mark on the edge of an account menu's avatar, on a ring of the
 * page's own ground so it stands apart from the picture. It draws nothing at
 * zero. The button around it must stand `relative` and say the count in its own
 * name (`accountMenuName`), since that name hides whatever is inside it.
 */
export default function AvatarDot(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class="base:absolute base:-top-0.5 base:-right-0.5 base:flex base:rounded-full base:bg-ui-ground base:p-0.5">
        <Dot />
      </span>
    </Show>
  );
}
