import { Show, type Component, omit } from "solid-js";

import type { InputProps } from "./input";
import { ProfileHandleInput } from "./profile-handle-input";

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

/**
 * A username/handle field: {@link ProfileHandleInput} — the "@" inside the
 * field's box, muted until a character is typed — wired to a controlled
 * `value` and `onInput(value)` and an optional debounced-availability
 * `status`. Used wherever OSN asks someone to type or confirm a handle, so the
 * "@" and the checking/available/taken/invalid states look and behave the same
 * on every form that asks for one.
 *
 * The "@" is `aria-hidden` and never part of the value. `class`, `size`,
 * `fill` and `face` reach the box; `value` sets the input's value, `onInput`
 * receives its new value, and `status` and `invalidMessage` draw the lines
 * under the box. Every other prop lands on the `<input>`, the caller's `ref`
 * included.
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
      <ProfileHandleInput
        type="text"
        autocomplete="username"
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        size={props.size}
        face={props.face}
        fill={props.fill}
        class={props.class}
        placeholder={props.placeholder}
        {...others}
      />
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
