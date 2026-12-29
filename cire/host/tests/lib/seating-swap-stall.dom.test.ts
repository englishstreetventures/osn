import { STALL_MS } from "@cire/ui/lib/view-transition";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SEATING_SWAP_CLASS, swapSeatingView } from "../../src/lib/seating-swap";
import { deferred } from "../test-support/deferred";

const turn = () => new Promise((resolve) => setImmediate(resolve));
const swapping = () => document.documentElement.classList.contains(SEATING_SWAP_CLASS);

beforeEach(() => {
  const matchMedia = (media: string) => ({ matches: false, media });
  vi.stubGlobal("matchMedia", matchMedia);
  (window as unknown as { matchMedia: unknown }).matchMedia = matchMedia;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

it("V7: a switch that stalls is skipped, and its class goes with it", async () => {
  const finished = deferred<void>();
  const skipTransition = vi.fn(() => finished.resolve());
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => void) => {
      update();
      return {
        updateCallbackDone: Promise.resolve(),
        ready: new Promise<void>(() => {}),
        finished: finished.promise,
        skipTransition,
      };
    },
  });
  const change = vi.fn();
  swapSeatingView(change);
  await turn();
  expect(change).toHaveBeenCalledOnce();
  expect(swapping()).toBe(true);

  vi.advanceTimersByTime(STALL_MS);
  expect(skipTransition).toHaveBeenCalledOnce();
  await turn();
  expect(swapping()).toBe(false);
});
