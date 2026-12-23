/**
 * The opening's phases and their lengths in animation seconds, at playback
 * rate 1. The scene advances animation time by real time times the rate, so a
 * tap that raises the rate shortens whatever is left.
 *
 * `sealed` waits for the first tap. `breaking` runs the seal's break and lasts
 * at least {@link BREAK_S}, longer only if the seal has not let go of the flap.
 * `flap` lifts the flap, `slide` draws the card out as the envelope drops away,
 * `fill` brings the card forward until it is the viewport at 1:1, and `done` is
 * that frame. A movement may run on into the next phase: the flap settles while
 * the card starts to rise ({@link FLAP_MOVE_S}), and the card is still clearing
 * the envelope as it starts to grow ({@link SLIDE_MOVE_S}).
 */
export type Phase = "sealed" | "breaking" | "flap" | "slide" | "fill" | "done";

export const BREAK_S = 0.4;
export const FLAP_S = 0.5;
export const SLIDE_S = 0.6;
export const FILL_S = 0.85;

/** How long the flap takes to open and settle, from the start of `flap`. */
export const FLAP_MOVE_S = 0.8;
/** How long the card takes to leave the envelope, from the start of `slide`. */
export const SLIDE_MOVE_S = 0.78;

/** Idle time after the envelope is armed before the prompt words show. */
export const PROMPT_DELAY_MS = 3000;

/** The longest `done` waits for the live hero's last upload before landing on what it has. */
export const LAND_WAIT_MS = 300;

/**
 * How long, from the first tap, the opening may take before it is abandoned
 * and the page shown as it is. Well past the 2.35 s it takes at rate 1.
 */
export const OPENING_DEADLINE_MS = 6000;

/** The longest one frame may advance the opening, so a stall resumes rather than skips. */
export const MAX_FRAME_S = 0.1;

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Sets off quickly and takes its time to stop, as a hand moves paper. */
export function easeHand(t: number): number {
  return easeInOutCubic(clamp01(t) ** 0.78);
}

/** Rises from 0 at `from` to 1 midway and back to 0 at `to`, with no corner at either end. */
export function swell(t: number, from: number, to: number): number {
  return Math.sin(Math.PI * clamp01((t - from) / (to - from))) ** 2;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
