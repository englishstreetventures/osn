import { clsx } from "clsx";
import { Show, type Component, omit } from "solid-js";

import { controlBoxClass, controlInnerClass, type ControlFill } from "./control";
import { FACE_ATTRIBUTES, type InputProps } from "./input";

/** Availability/validation state of a typed username — mirrors the
 *  register/create-profile handle-check flow this component replaces. */
type UsernameInputStatus = "idle" | "checking" | "available" | "taken" | "invalid" | "error";

/** Extends {@link InputProps} rather than the raw element props, so `size` here
 *  is the shared control size and reaches the box it names. */
interface UsernameInputProps extends Omit<InputProps, "value" | "onInput" | "class"> {
  value: string;
  onInput: (value: string) => void;
  status?: UsernameInputStatus;
  /** Shown when `status` is "invalid" — the format rule is the caller's
   *  (handles vs. some other username-shaped field), so there's no default. */
  invalidMessage?: string;
  /** Class for the field's box, which holds the "@" and the input, not the input itself. */
  class?: string;
}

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
 * A username/handle field: an "@" inside the field's box, right against the
 * typed text, wired to an optional debounced-availability `status`. Used
 * wherever OSN asks someone to type or confirm a handle, so the "@" and the
 * checking/available/taken/invalid states look and behave the same on every
 * form that asks for one.
 *
 * The "@" is `aria-hidden` and never part of the value. It takes the
 * placeholder's colour while the field is empty and the text's once it holds a
 * character, read from the input's `:placeholder-shown` in CSS, so a value the
 * browser fills in turns it too; the input gets a one-space placeholder when
 * the caller passes none. A press on the box outside the input focuses the
 * input. Every prop but `class`, `size`, `fill` and `face`, which reach the
 * box, lands on the `<input>`, the caller's `ref` included.
 */
const UsernameInput: Component<UsernameInputProps> = (props) => {
  const others = omit(
    props,
    "value",
    "onInput",
    "status",
    "invalidMessage",
    "class",
    "size",
    "face",
    "fill",
    "placeholder",
  );
  const status = () => props.status ?? "idle";

  return (
    <div class="base:flex base:flex-col base:gap-1">
      <div
        class={`group/handle base:cursor-text ${controlBoxClass(props.size, clsx(props.class), props.face, props.fill)}`}
        onMouseDown={pressBox}
      >
        <span class={`${AT} ${MUTED[props.fill ?? "ground"]}`} aria-hidden="true">
          @
        </span>
        <input
          {...FACE_ATTRIBUTES[props.face ?? "text"]}
          type="text"
          autocomplete="username"
          class={controlInnerClass(props.fill, props.face)}
          placeholder={props.placeholder || " "}
          value={props.value}
          onInput={(e) => props.onInput(e.currentTarget.value)}
          {...others}
        />
      </div>
      <Show when={status() === "checking"}>
        <span class="base:text-ui-ink-secondary base:text-ui-sm">Checking…</span>
      </Show>
      <Show when={status() === "available"}>
        <span class="base:text-ui-success base:text-ui-sm">@{props.value} is available</span>
      </Show>
      <Show when={status() === "taken"}>
        <span class="base:text-ui-danger base:text-ui-sm">@{props.value} is taken</span>
      </Show>
      <Show when={status() === "invalid" && props.invalidMessage}>
        <span class="base:text-ui-danger base:text-ui-sm">{props.invalidMessage}</span>
      </Show>
      <Show when={status() === "error"}>
        <span class="base:text-ui-danger base:text-ui-sm">
          Couldn&apos;t check availability — try again
        </span>
      </Show>
    </div>
  );
};

export { UsernameInput };
export type { UsernameInputProps, UsernameInputStatus };
