import type { Component } from "solid-js";

/**
 * The nine animations upstream ships, each tuned by hand:
 * `working` (particles on tilted orbits), `searching` (a meridian sweeps a
 * dotted globe), `solving` (bands turn and click back), `listening` (a wave
 * rolls through rings), `connecting` (a constellation wires itself),
 * `weaving` (three strands plait), `composing` (a multi-band sash),
 * `breathing` (a face-on ring) and `shaping` (an outline morphs between a
 * circle, a triangle and a square).
 */
export type OrbState =
  | "working"
  | "searching"
  | "solving"
  | "listening"
  | "connecting"
  | "weaving"
  | "composing"
  | "breathing"
  | "shaping";

export interface OrbProps {
  /** Which animation to draw. Defaults to `"working"`. */
  state?: OrbState;
  /**
   * The design to draw, in CSS pixels at the default root font size: 20 sits
   * inline with text, 64 stands alone. They are two designs tuned by hand,
   * each with its own dot count, dot size and speed, not one design scaled.
   */
  size: 20 | 64;
  class?: string;
}

/**
 * A dotted sphere that moves while something is in progress.
 *
 * Decoration only: the canvas is `aria-hidden` and has no name, so put it
 * beside words, such as a control's label, that say what is happening. Its ink
 * is the text colour it inherits, so it reads on whatever ground that text is
 * set for: the near dots take the colour, and the far ones fade toward white, or
 * toward black when the colour is a light one. It moves for at most five
 * seconds, then holds a still frame; it holds that frame from the start under
 * `prefers-reduced-motion: reduce`, and stops drawing while it is off screen
 * or the tab is hidden.
 */
export declare const Orb: Component<OrbProps>;
