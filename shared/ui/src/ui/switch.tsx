import { clsx } from "clsx";
import { onSettled, Show, type Component, omit } from "solid-js";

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
 * Native rather than Kobalte's switch: the element already carries every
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
  let input!: HTMLInputElement;
  // A server-rendered page that the browser restores — a reload, a back
  // navigation the cache missed — can flip the input before it hydrates, and
  // hydration writes no property. Put the caller's value back once mounted.
  onSettled(() => {
    input.checked = props.checked;
  });
  // `peer` is a marker for the track's focus outline, not a utility.
  const element = (
    <input
      ref={input}
      type="checkbox"
      role="switch"
      class="peer base:sr-only"
      name={props.name}
      checked={props.checked}
      // Always equal to `checked`: the element is put back to the given value
      // on every change, so the two cannot disagree.
      aria-checked={props.checked ? "true" : "false"}
      disabled={props.disabled}
      aria-readonly={inert() ? "true" : undefined}
      aria-busy={props.busy ? "true" : undefined}
      aria-describedby={props.describedBy}
      onClick={(event) => {
        // A read-only checkbox is not a thing the platform has: cancelling
        // the click is what stops it toggling, from a pointer or from Space.
        if (inert()) {
          event.preventDefault();
          return;
        }
        // A click on the label reaches the input without focusing it in
        // every engine; focus it, so whatever the change opens hands focus
        // back here.
        event.currentTarget.focus();
      }}
      onChange={(event) => {
        const next = event.currentTarget.checked;
        // Controlled: put the element back to the value it was given, and let
        // `checked` move it if the caller agrees.
        event.currentTarget.checked = props.checked;
        props.onChange?.(next);
      }}
    />
  );
  // A contrast theme repaints both the track and the thumb in the ground's
  // system colour, so there the thumb keeps the theme's text colour (its
  // `currentColor`) and its place still says on or off.
  const track = (
    <span
      aria-hidden="true"
      data-checked={flag(props.checked)}
      data-readonly={flag(inert())}
      data-disabled={flag(props.disabled)}
      class={SWITCH_TRACK_CLASS}
    >
      <span data-checked={flag(props.checked)} class={SWITCH_THUMB_CLASS} />
    </span>
  );
  return (
    // The row's type, at prose leading, so the track sits on the words' first
    // line (`FIRST_LINE`) 8px from them, as a box or a radio does. A hidden
    // label leaves the track alone in the row.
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
