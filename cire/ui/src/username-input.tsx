import { controlBoxClass, controlInnerClass, type ControlFill } from "@shared/ui/ui/control";
import { FACE_ATTRIBUTES, type InputProps } from "@shared/ui/ui/input";
import { omit } from "solid-js";

const MUTED = {
  ground: "base:group-has-[input:placeholder-shown]/handle:text-ui-ink-secondary",
  ink: "base:group-has-[input:placeholder-shown]/handle:text-[color:color-mix(in_oklab,var(--ui-ink-secondary),var(--ui-ink)_15%)]",
} satisfies Readonly<Record<ControlFill, string>>;

const AT =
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

/**
 * A text input for an OSN handle, with an "@" inside the field's box, right
 * against the typed text — the same look `@shared/ui`'s own `UsernameInput`
 * gives the identity app, so a handle looks the same wherever someone types one
 * across the platform.
 *
 * The "@" takes the placeholder's colour while the field is empty and the
 * text's once it holds a character, read from the input's `:placeholder-shown`
 * in CSS, so a value the browser fills in turns it too; the input gets a
 * one-space placeholder when the caller passes none, and a caller's own
 * placeholder shows beside the muted "@". A press on the box outside the input
 * focuses the input. `class`, `size`, `fill` and `face` reach the box; every
 * other prop lands on the `<input>`, the caller's `ref` included.
 *
 * ## Why this is not that component
 *
 * Not the token vocabulary — both read the contract. The API. `@shared/ui`'s is
 * controlled — `value: string` plus `onInput: (value: string) => void`, with a
 * debounced availability `status` it renders itself. This one takes raw input
 * props, because its one call site is a combobox: it spreads `role`,
 * `aria-expanded`, `aria-controls`, `aria-autocomplete` and a live
 * `aria-activedescendant` onto the input, and drives its own suggestion list.
 *
 * Two shapes for one idea is worth one of them being this short. Collapsing
 * them means giving the shared component a combobox mode, which is a larger
 * change than the duplication costs.
 *
 * The typed value never carries the "@" itself — callers get back the bare
 * handle, and the "@" is `aria-hidden` decoration that can't be deleted or
 * pasted over.
 */
export type UsernameInputProps = InputProps;

export function UsernameInput(props: UsernameInputProps) {
  const rest = omit(props, "class", "size", "face", "fill", "placeholder");
  return (
    <div
      class={`group/handle base:cursor-text ${controlBoxClass(props.size, undefined, props.face, props.fill)}${props.class ? ` ${props.class}` : ""}`}
      onMouseDown={pressBox}
    >
      <span class={`${AT} ${MUTED[props.fill ?? "ground"]}`} aria-hidden="true">
        @
      </span>
      <input
        {...FACE_ATTRIBUTES[props.face ?? "text"]}
        class={controlInnerClass(props.fill, props.face)}
        placeholder={props.placeholder || " "}
        {...rest}
      />
    </div>
  );
}
