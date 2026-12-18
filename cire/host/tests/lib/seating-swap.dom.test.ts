import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SEATING_SWAP_CLASS, swapSeatingView } from "../../src/lib/seating-swap";

type Run = {
  classOnAtStart: boolean;
  finish: () => void;
  fail: () => void;
  refuse: () => void;
};

const runs: Run[] = [];
const root = () => document.documentElement;
const swapping = () => root().classList.contains(SEATING_SWAP_CLASS);

function reducedMotion(reduce: boolean) {
  const matchMedia = vi.fn((media: string) => ({
    matches: reduce && media === "(prefers-reduced-motion: reduce)",
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("matchMedia", matchMedia);
  (window as unknown as { matchMedia: unknown }).matchMedia = matchMedia;
}

function fakeTransitions() {
  const start = vi.fn((update?: () => void) => {
    const classOnAtStart = swapping();
    let finish = () => {};
    let fail = () => {};
    let refuse = () => {};
    const finished = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = () => reject(new Error("update failed"));
    });
    const ready = new Promise<void>((_, reject) => {
      refuse = () => reject(new DOMException("Skipped", "AbortError"));
    });
    update?.();
    runs.push({ classOnAtStart, finish, fail, refuse });
    return { ready, finished, updateCallbackDone: Promise.resolve(), skipTransition() {} };
  });
  Object.defineProperty(document, "startViewTransition", {
    value: start,
    configurable: true,
    writable: true,
  });
  return start;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  runs.length = 0;
  root().classList.remove(SEATING_SWAP_CLASS);
  reducedMotion(false);
});

afterEach(async () => {
  for (const run of runs) run.finish();
  await settle();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  root().classList.remove(SEATING_SWAP_CLASS);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("swapSeatingView", () => {
  it("V1: applies the change at once, with no transition, under reduced motion", () => {
    reducedMotion(true);
    const start = fakeTransitions();
    const update = vi.fn();
    swapSeatingView(update);
    expect(update).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    expect(swapping()).toBe(false);
  });

  it("V2: applies the change at once, and throws nothing, with no startViewTransition", () => {
    const update = vi.fn();
    expect(() => swapSeatingView(update)).not.toThrow();
    expect(update).toHaveBeenCalledOnce();
    expect(swapping()).toBe(false);
  });

  it("V3: sets the class on <html> before the transition starts, and runs the change in it", () => {
    const start = fakeTransitions();
    const update = vi.fn();
    swapSeatingView(update);
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith(update);
    expect(runs[0]!.classOnAtStart).toBe(true);
    expect(update).toHaveBeenCalledOnce();
  });

  it("V4: keeps the class while a second swap runs past the first one's end", async () => {
    fakeTransitions();
    swapSeatingView(() => {});
    swapSeatingView(() => {});
    runs[0]!.finish();
    await settle();
    expect(swapping()).toBe(true);
    runs[1]!.finish();
    await settle();
    expect(swapping()).toBe(false);
  });

  it("V5: takes the class off when the transition ends, or when its change fails", async () => {
    fakeTransitions();
    swapSeatingView(() => {});
    expect(swapping()).toBe(true);
    runs[0]!.finish();
    await settle();
    expect(swapping()).toBe(false);

    swapSeatingView(() => {});
    expect(swapping()).toBe(true);
    runs[1]!.fail();
    await settle();
    expect(swapping()).toBe(false);
  });

  it("V6: a skipped transition's refused `ready` raises nothing", async () => {
    fakeTransitions();
    const caught: unknown[] = [];
    const onRejection = (reason: unknown) => caught.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      swapSeatingView(() => {});
      runs[0]!.refuse();
      runs[0]!.finish();
      await settle();
      await settle();
    } finally {
      process.off("unhandledRejection", onRejection);
    }
    expect(caught).toEqual([]);
    expect(swapping()).toBe(false);
  });
});
