import { flush } from "solid-js";
import { onTestFinished } from "vitest";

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
 * Presses, then reads a bar fixed to the window's foot on every frame from the
 * first: how far its foot is below the window's (`drops`), the frame its
 * transition ended on, and how long that transition was.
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
  const drops: number[] = [];
  let ended = -1;
  while (ended < 0 || drops.length < ended + AFTER_END) {
    if (drops.length >= MOST_FRAMES) throw new Error("the bar's transition never ended");
    // oxlint-disable-next-line no-await-in-loop -- one frame at a time
    await nextFrame();
    if (ended < 0 && bar.getAnimations().length === 0) ended = drops.length;
    drops.push(bar.getBoundingClientRect().bottom - window.innerHeight);
  }
  return { bar, height, drops, ended, span };
}
