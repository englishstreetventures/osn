import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { joinWait } from "../../src/lib/one-wait";

let frames: FrameRequestCallback[] = [];
const paint = () => {
  const due = frames;
  frames = [];
  for (const run of due) run(performance.now());
};

let ends: Array<() => void> = [];
function placeholder(since?: number) {
  return createRoot((dispose) => {
    ends.push(dispose);
    return { waited: joinWait(since), leave: dispose };
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
});

afterEach(() => {
  for (const end of ends) end();
  ends = [];
  paint();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("joinWait", () => {
  it("starts a wait at nothing", () => {
    expect(placeholder().waited).toBe(0);
  });

  it("counts a placeholder drawn beside another from the first one's start", () => {
    placeholder();
    vi.advanceTimersByTime(120);
    expect(placeholder().waited).toBe(120);
  });

  it("counts on in the frame the last one left, and while any still stands", () => {
    const first = placeholder();
    vi.advanceTimersByTime(80);
    first.leave();
    const second = placeholder();
    expect(second.waited).toBe(80);
    paint();
    vi.advanceTimersByTime(40);
    expect(placeholder().waited).toBe(120);
  });

  it("starts afresh once a frame is painted with none", () => {
    const first = placeholder();
    vi.advanceTimersByTime(500);
    first.leave();
    paint();
    expect(placeholder().waited).toBe(0);
  });

  it("takes a start the caller knows", () => {
    vi.advanceTimersByTime(1000);
    expect(placeholder(performance.now() - 250).waited).toBe(250);
    expect(placeholder().waited).toBe(250);
  });
});
