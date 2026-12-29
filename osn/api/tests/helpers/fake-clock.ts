import { vi } from "vitest";

const realSetTimeout = globalThis.setTimeout;

/** A millisecond of real time, which moves no faked timer. */
export const realTick = (): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, 1));

/**
 * Waits for `work` while `setTimeout` is faked, half a second of the fake
 * clock at a time. A millisecond of real time passes between the steps, so
 * work that is not on a timer (a key pair, a signature) finishes in its own
 * step and never runs into a deadline only the fake clock reached.
 */
export async function settleOnFakeClock(work: readonly Promise<unknown>[]): Promise<void> {
  const state = { done: false };
  const all = Promise.all(work).finally(() => {
    state.done = true;
  });
  while (!state.done) {
    // oxlint-disable-next-line no-await-in-loop -- one step of the clock after the other
    await vi.advanceTimersByTimeAsync(500);
    // oxlint-disable-next-line no-await-in-loop -- one step of the clock after the other
    await realTick();
  }
  await all;
}
