import { clsx } from "clsx";
import { type Component, omit } from "solid-js";

import {
  controlClass,
  CONTROL_HEIGHT,
  controlSearchClearClass,
  type ControlFace,
  type ControlFill,
  type ControlSize,
} from "./control";
import type { SafeProps } from "./props";

/**
 * A single-line text box.
 *
 * `type` is not defaulted here: an `<input>` with no `type` already behaves as
 * `text`, and writing the default in would mean a caller's `type="email"` has to
 * win a spread order rather than simply being the only value.
 */
type InputProps = Omit<SafeProps<"input">, "size"> & {
  /** {@link ControlSize} — the shared control box, not the native character count. */
  size?: ControlSize;
  /** {@link ControlFace} — how the value is set: `code`, `claim` or `amount`. */
  face?: ControlFace;
  /** {@link ControlFill} — `ink` for a field on a surface the page does not choose. */
  fill?: ControlFill;
};

const FILE =
  "base:file:border-0 base:file:bg-transparent base:file:text-ui-base base:file:font-medium";

/**
 * The markup a face adds to the `<input>` it sets: the claim code turns off
 * spelling help and asks a phone for capitals. A caller's own attribute wins.
 */
const FACE_ATTRIBUTES = {
  text: {},
  code: {},
  claim: { spellcheck: "false", autocorrect: "off", autocapitalize: "characters" },
  amount: {},
} as const satisfies Readonly<Record<ControlFace, Readonly<Record<string, string | boolean>>>>;

const Input: Component<InputProps> = (props) => {
  const others = omit(props, "class", "size", "face", "fill");
  return (
    <input
      {...FACE_ATTRIBUTES[props.face ?? "text"]}
      class={`base:flex ${CONTROL_HEIGHT[props.size ?? "md"]} ${FILE} ${controlClass(props.size, clsx(props.type === "search" && controlSearchClearClass(props.fill), props.class), props.face, props.fill)}`}
      {...others}
    />
  );
};

export { FACE_ATTRIBUTES, Input };
export type { InputProps };
