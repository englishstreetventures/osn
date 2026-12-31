import { flush } from "solid-js";
import { onTestFinished } from "vitest";

import { readHeld } from "./movement";

const AFTER_END = 6;
const MOST_FRAMES = 600;

/** Resolves on the next animation frame. */
export const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

/** Runs every duration at three times its length until the test ends. */
export function slowMotion(): void {
  const root = document.documentElement.style;
  root.setProperty("--motion-scale", "3");
  onTestFinished(() => {
    root.removeProperty("--motion-scale");
  });
}

/**
 * Presses, then reads how far the foot of a bar fixed to the window's foot is
 * below the window's: at set points of its transition, held (`passed`), and,
 * as the transition then runs, on every frame from the first (`drops`). Also
 * the frame the transition ended on, and how long it was.
 */
export async function watchArrival(press: () => void, find: () => HTMLElement) {
  press();
  flush();
  const bar = find();
  const height = bar.getBoundingClientRect().height;
  const span = Math.max(
    0,
    ...bar.getAnimations().map((a) => Number(a.effect?.getComputedTiming().endTime)),
  );
  const drop = () => bar.getBoundingClientRect().bottom - window.innerHeight;
  const passed = readHeld(bar.getAnimations(), drop);
  const drops: number[] = [];
  let ended = -1;
  while (ended < 0 || drops.length < ended + AFTER_END) {
    if (drops.length >= MOST_FRAMES) throw new Error("the bar's transition never ended");
    // oxlint-disable-next-line no-await-in-loop -- one frame at a time
    await nextFrame();
    if (ended < 0 && bar.getAnimations().length === 0) ended = drops.length;
    drops.push(drop());
  }
  return { bar, height, passed, drops, ended, span };
}
