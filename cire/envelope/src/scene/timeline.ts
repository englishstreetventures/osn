/**
 * The opening's phases and their lengths in animation seconds, at playback
 * rate 1. The scene advances animation time by real time times the rate, so a
 * tap that raises the rate shortens whatever is left.
 *
 * `sealed` waits for the first tap. `breaking` runs the seal's break and lasts
 * at least {@link BREAK_S}, longer only if the seal has not let go of the flap.
 * `flap` throws the flap open, `slide` shoots the card out of the pocket,
 * `fill` flies it round and forward until it is the viewport at 1:1 while the
 * envelope sinks away, and `done` is that frame. A movement may run on into the
 * next phase: the flap is still swinging as the card starts to rise.
 */
export type Phase = "sealed" | "breaking" | "flap" | "slide" | "fill" | "done";

export const BREAK_S = 0.4;
export const FLAP_S = 0.4;
export const SLIDE_S = 0.45;
export const FILL_S = 1.15;

/** When the card is clear of the envelope and flies on its own, from the first tap. */
export const RELEASE_S = BREAK_S + FLAP_S + SLIDE_S;

/** Idle time after the envelope is armed before the prompt words show. */
export const PROMPT_DELAY_MS = 3000;

/** The longest `done` waits for the live hero's last upload before landing on what it has. */
export const LAND_WAIT_MS = 300;

/**
 * How long, from the first tap, the opening may take before it is abandoned
 * and the page shown as it is. Well past the 2.4 s it takes at rate 1.
 */
export const OPENING_DEADLINE_MS = 6000;

/** The longest one frame may advance the opening, so a stall resumes rather than skips. */
export const MAX_FRAME_S = 0.1;

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Goes from 0 to 1 with no corner at either end. */
export function smooth(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Goes from 0 past 1 and back, as something thrown open on a hinge does. */
export function thrown(t: number): number {
  if (t <= 0) return 0;
  return 1 - Math.exp(-4.8 * t) * (Math.cos(5.6 * t) + (4.8 / 5.6) * Math.sin(5.6 * t));
}

/** Rises from 0 at `from` to 1 midway and back to 0 at `to`, with no corner at either end. */
export function swell(t: number, from: number, to: number): number {
  return Math.sin(Math.PI * clamp01((t - from) / (to - from))) ** 2;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
