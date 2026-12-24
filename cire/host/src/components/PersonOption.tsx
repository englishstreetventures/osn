import PersonAvatar from "@cire/ui/person-avatar";
import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";

import { type HostSeat, seatName } from "../lib/hosts-store";

/** No row is lit: nobody has been aimed at yet. */
export const NOBODY = -1;

/**
 * Which row of a people list is lit, and what lit it: the keyboard (typing
 * included) or the pointer. Only the pointer fades the light from row to row
 * (`DESIGN.md` §4, The small steps): under the keys it is on the row Enter
 * picks at the moment the key goes down.
 */
export function createLitRow() {
  const [active, setActive] = createSignal(NOBODY);
  const [pointed, setPointed] = createSignal(false);
  return {
    active,
    pointed,
    byKeys: (next: number | ((index: number) => number)) => {
      setPointed(false);
      setActive(next);
    },
    byPointer: (index: number) => {
      setPointed(true);
      setActive(index);
    },
  };
}

/** Bring an option into its own list's view, and never move the page. */
export function showOption(list: HTMLElement | undefined, optionId: string | undefined) {
  const option = optionId && list?.querySelector<HTMLElement>(`[id="${optionId}"]`);
  if (!list || !option) return;
  const top = option.offsetTop;
  const bottom = top + option.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom - list.clientHeight;
  }
}

/**
 * One person in a checklist row's listbox: their face, their name and a line
 * under it, on the assign popover and on the notes editor's `@` list alike.
 * `children` goes before the face. A press keeps the focus where it is, on the
 * field or list that drives the light.
 */
export default function PersonOption(props: {
  id: string;
  seat: HostSeat;
  /** The line under the name. */
  meta: string;
  selected: boolean;
  /** The row Enter picks. */
  lit: boolean;
  /** The pointer lit it, so the light fades. */
  fades: boolean;
  onPoint: () => void;
  onPick: () => void;
  children?: JSX.Element;
}) {
  return (
    <li
      id={props.id}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
      role="option"
      aria-selected={props.selected ? "true" : "false"}
      onMouseDown={(e) => e.preventDefault()}
      onPointerMove={() => props.onPoint()}
      onClick={() => props.onPick()}
      class={[
        "font-body relative flex shrink-0 cursor-pointer items-center gap-3 rounded-sm px-3 py-2 before:absolute before:inset-y-2 before:start-0 before:w-0.75 before:rounded-full",
        {
          "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)": props.fades,
          "bg-gold/10 before:bg-focus forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid forced-colors:before:hidden":
            props.lit,
        },
      ]}
    >
      {props.children}
      <span data-skeleton="block" class="flex shrink-0 rounded-full">
        <PersonAvatar fallback="blank" url={props.seat.avatarUrl} class="size-8" />
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span
          data-name
          class={["text-ui-sm truncate", { "text-gold-ink": props.lit, "text-text": !props.lit }]}
        >
          {seatName(props.seat)}
        </span>
        <span class="text-text-muted text-ui-xs truncate">{props.meta}</span>
      </span>
    </li>
  );
}
