import { clsx } from "clsx";
import { createMemo, onSettled, Show, type Component, omit } from "solid-js";

import { FIRST_LINE } from "./choice";
import type { SafeProps } from "./props";
import { SWITCH_THUMB_CLASS, SWITCH_TRACK_CLASS } from "./switch-classes";

type SwitchProps = Omit<SafeProps<"label">, "onChange"> & {
  /** On or off. Controlled: the switch shows this value and nothing else, so a
   *  change the caller refuses, or has not saved yet, never shows as made. */
  checked: boolean;
  /** Asked for the new value. The switch moves only when `checked` does. */
  onChange?: (checked: boolean) => void;
  /** The accessible name. Required: a switch with no name is announced as just
   *  "switch", which says nothing about what it turns on. */
  label: string;
  /** Keep the label for assistive technology only, for a switch whose column
   *  heading or row already names it on screen. */
  labelHidden?: boolean;
  /**
   * Shows its state and cannot be changed, and stays in the tab order.
   *
   * The choice for someone who may read a setting but not change it. A
   * `disabled` control leaves the tab order, so a keyboard or screen-reader
   * user could not reach the state they are allowed to read; read-only keeps it
   * reachable and announced as read-only. It keeps full contrast for the same
   * reason: the state is the content.
   */
  readOnly?: boolean;
  /** A change is being saved. Read-only until it lands, and announced as busy,
   *  so the control keeps focus rather than dropping it to the page. */
  busy?: boolean;
  /** Unavailable altogether: out of the tab order and dimmed. Prefer
   *  `readOnly` whenever the state itself is worth reading. */
  disabled?: boolean;
  /** `id` of an element that describes the switch further. */
  describedBy?: string;
  name?: string;
};

/**
 * An on/off control whose change takes effect at once.
 *
 * Use it where flipping it IS the action; a choice collected into a form and
 * saved later is a `Checkbox`. It is a native `<input type="checkbox"
 * role="switch">`, visually hidden inside its label, so Space toggles it, a
 * click anywhere on the label does, and a screen reader announces a switch; the
 * track and thumb beside it are what paints.
 *
 * Native rather than UI SDK's switch: the element already carries every
 * behaviour a switch needs, and this renders on cire's organiser portal, whose
 * bundle budget has no room for a form-control layer it would not use.
 */
const Switch: Component<SwitchProps> = (props) => {
  const others = omit(
    props,
    "class",
    "checked",
    "onChange",
    "label",
    "labelHidden",
    "readOnly",
    "busy",
    "disabled",
    "describedBy",
    "name",
  );
  const inert = () => props.readOnly === true || props.busy === true;
  const flag = (on: boolean | undefined) => (on ? "" : undefined);
  const checked = createMemo(() => props.checked);
  let input!: HTMLInputElement;
  onSettled(() => {
    input.checked = checked();
  });
  const element = (
    <input
      ref={input}
      type="checkbox"
      role="switch"
      class="peer base:sr-only"
      name={props.name}
      checked={checked()}
      aria-checked={checked() ? "true" : "false"}
      disabled={props.disabled}
      aria-readonly={inert() ? "true" : undefined}
      aria-busy={props.busy ? "true" : undefined}
      aria-describedby={props.describedBy}
      onClick={(event) => {
        if (inert()) {
          event.preventDefault();
          return;
        }
        event.currentTarget.focus();
      }}
      onChange={(event) => {
        const next = event.currentTarget.checked;
        event.currentTarget.checked = checked();
        props.onChange?.(next);
      }}
    />
  );
  const track = (
    <span
      aria-hidden="true"
      data-checked={flag(checked())}
      data-readonly={flag(inert())}
      data-disabled={flag(props.disabled)}
      class={SWITCH_TRACK_CLASS}
    >
      <span data-checked={flag(checked())} class={SWITCH_THUMB_CLASS} />
    </span>
  );
  return (
    <label
      class={clsx(
        "base:text-ui-base base:leading-ui-normal base:text-ui-ink base:inline-flex base:items-start base:gap-2",
        props.class,
      )}
      {...others}
    >
      <Show when={!props.labelHidden} fallback={[element, track]}>
        <span class={FIRST_LINE}>{[element, track]}</span>
      </Show>
      <span class={props.labelHidden ? "base:sr-only" : "base:min-w-0"}>{props.label}</span>
    </label>
  );
};

export { Switch };
export type { SwitchProps };
