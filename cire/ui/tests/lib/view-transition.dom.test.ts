import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { endIfStalled, STALL_MS } from "../../src/lib/view-transition";
import { deferred } from "../test-support/deferred";

function fakeTransition() {
  const change = deferred<void>();
  const ready = deferred<void>();
  const finished = deferred<void>();
  const skip = vi.fn();
  const transition = {
    updateCallbackDone: change.promise,
    ready: ready.promise,
    finished: finished.promise,
    skipTransition: skip,
    types: new Set<string>(),
  } as unknown as ViewTransition;
  return { transition, change, ready, finished, skip };
}

const caught: unknown[] = [];
const onRejection = (reason: unknown) => caught.push(reason);
const turn = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  caught.length = 0;
  process.on("unhandledRejection", onRejection);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  process.off("unhandledRejection", onRejection);
  vi.useRealTimers();
});

describe("endIfStalled", () => {
  it("S1: skips a transition that has changed the page and shows no frame, once, at the bound", async () => {
    const { transition, change, skip } = fakeTransition();
    endIfStalled(transition);
    change.resolve();
    await turn();
    vi.advanceTimersByTime(STALL_MS - 1);
    expect(skip).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(skip).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(STALL_MS * 10);
    expect(skip).toHaveBeenCalledOnce();
  });

  it("S2: leaves a transition alone once its frames have begun", async () => {
    const { transition, change, ready, skip } = fakeTransition();
    endIfStalled(transition);
    change.resolve();
    await turn();
    vi.advanceTimersByTime(STALL_MS - 1);
    ready.resolve();
    await turn();
    vi.advanceTimersByTime(STALL_MS * 10);
    expect(skip).not.toHaveBeenCalled();
  });

  it("S3: counts from the change, so a slow picture of the old page is not cut", async () => {
    const { transition, change, skip } = fakeTransition();
    endIfStalled(transition);
    vi.advanceTimersByTime(STALL_MS * 10);
    change.resolve();
    await turn();
    vi.advanceTimersByTime(STALL_MS - 1);
    expect(skip).not.toHaveBeenCalled();
  });

  it("S4: raises nothing, and skips nothing later, when another transition skips it before its change", async () => {
    const { transition, change, ready, finished, skip } = fakeTransition();
    endIfStalled(transition);
    ready.reject(new DOMException("Skipped", "AbortError"));
    await turn();
    change.resolve();
    finished.resolve();
    await turn();
    vi.advanceTimersByTime(STALL_MS * 10);
    expect(skip).not.toHaveBeenCalled();
    expect(caught).toEqual([]);
  });

  it("S5: still reports a change that throws, once, and skips nothing later", async () => {
    const { transition, change, ready, finished, skip } = fakeTransition();
    const failure = new Error("the change failed");
    finished.promise.catch(() => {});
    endIfStalled(transition);
    change.reject(failure);
    ready.reject(failure);
    finished.reject(failure);
    await turn();
    vi.advanceTimersByTime(STALL_MS * 10);
    expect(caught).toEqual([failure]);
    expect(skip).not.toHaveBeenCalled();
  });
});
