import { clsx } from "clsx";
import { omit } from "solid-js";

import {
  controlBoxClass,
  controlInnerClass,
  controlSearchClearClass,
  type ControlFill,
} from "./control";
import { FACE_ATTRIBUTES, type InputProps } from "./input";

const MUTED = {
  ground: "base:group-has-[input:placeholder-shown]/handle:text-ui-ink-secondary",
  ink: "base:group-has-[input:placeholder-shown]/handle:text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-ink)_15%)]",
} satisfies Readonly<Record<ControlFill, string>>;

const AT_FADE =
  "base:shrink-0 base:transition-[color] " +
  "base:duration-[var(--dur-fast,var(--ui-dur-fast))] base:ease-(--ui-ease-out) " +
  "base:motion-reduce:transition-none";

function pressBox(event: MouseEvent & { currentTarget: HTMLDivElement }) {
  const input = event.currentTarget.querySelector("input");
  if (!input || event.target === input || event.button !== 0 || input.disabled) return;
  event.preventDefault();
  const atStart = event.clientX < input.getBoundingClientRect().left;
  input.focus();
  if (input.selectionStart === null) return;
  const caret = atStart ? 0 : input.value.length;
  input.setSelectionRange(caret, caret);
}

/** The props of {@link ProfileHandleInput}: those of `Input`. */
export type ProfileHandleInputProps = InputProps;

/**
 * A text field for an OSN handle, or a search that takes one, with an "@"
 * inside the field's box, right against the typed text — so a handle looks the
 * same wherever someone types one across the platform.
 *
 * The "@" takes the placeholder's colour while the field is empty and the
 * text's once it holds a character, read from the input's `:placeholder-shown`
 * in CSS, so a value the browser fills in turns it too; the colour fades on the
 * fast duration, and not under reduced motion. The input gets a one-space
 * placeholder when the caller passes none, and a caller's own placeholder shows
 * beside the muted "@". A press on the box outside the input focuses the input,
 * with the caret at the end nearest the press.
 *
 * `class`, `size`, `fill` and `face` reach the box; every other prop lands on
 * the `<input>` — the caller's `ref`, `role` and `aria-*` included, so the input
 * can be a combobox. The value never carries the "@": it is `aria-hidden`
 * decoration that cannot be deleted or pasted over.
 *
 * The `claim` and `amount` faces centre the text, so the "@" no longer sits
 * against it; handle fields use `text` or `code`.
 */
export function ProfileHandleInput(props: ProfileHandleInputProps) {
  const rest = omit(props, "class", "size", "face", "fill", "placeholder");
  return (
    <div
      class={`group/handle base:cursor-text ${controlBoxClass(props.size, clsx(props.class), props.face, props.fill)}`}
      onMouseDown={pressBox}
    >
      <span class={`${AT_FADE} ${MUTED[props.fill ?? "ground"]}`} aria-hidden="true">
        @
      </span>
      <input
        {...FACE_ATTRIBUTES[props.face ?? "text"]}
        class={clsx(
          controlInnerClass(props.fill, props.face),
          props.type === "search" && controlSearchClearClass(props.fill),
        )}
        placeholder={props.placeholder || " "}
        {...rest}
      />
    </div>
  );
}
