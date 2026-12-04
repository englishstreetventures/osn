import { describe, expect, test } from "bun:test";

import { inputToPaint, median, type TraceEvent } from "./perf/paint-timing";

// A Chrome trace, cut down to the events the parser reads: the renderer's
// main thread (pid 7, tid 1), its compositor (tid 2), and another process
// (pid 9) whose events must never count. Times are in microseconds, as the
// trace writes them.
const MAIN = { pid: 7, tid: 1 };
const COMPOSITOR = { pid: 7, tid: 2 };
const OTHER = { pid: 9, tid: 1 };

const task = (ts: number, dur: number, at = MAIN): TraceEvent => ({
  name: "RunTask",
  cat: "disabled-by-default-devtools.timeline",
  ph: "X",
  ts,
  dur,
  ...at,
});
const dispatch = (type: string, ts: number, dur = 100, at = MAIN): TraceEvent => ({
  name: "EventDispatch",
  cat: "devtools.timeline",
  ph: "X",
  ts,
  dur,
  args: { data: { type } },
  ...at,
});
const paint = (ts: number, dur: number, at = MAIN): TraceEvent => ({
  name: "Paint",
  cat: "devtools.timeline,rail",
  ph: "X",
  ts,
  dur,
  ...at,
});
const commit = (ts: number, dur: number, at = COMPOSITOR): TraceEvent => ({
  name: "Commit",
  cat: "disabled-by-default-devtools.timeline",
  ph: "X",
  ts,
  dur,
  ...at,
});
/** The browser's note of which process draws the page's main frame. */
const started = (pid: number): TraceEvent => ({
  name: "TracingStartedInBrowser",
  cat: "disabled-by-default-devtools.timeline",
  ph: "I",
  ts: 0,
  pid: 1,
  tid: 1,
  args: {
    data: {
      frames: [
        { frame: "F1", processId: pid },
        { frame: "F2", parent: "F1", processId: 9 },
      ],
    },
  },
});
const mark = (name: string, ts: number): TraceEvent => ({
  name,
  cat: "blink.user_timing",
  ph: "R",
  ts,
  ...MAIN,
});

/** A click: pointerdown in one task, the click handler's work in a later one. */
const click = (): TraceEvent[] => [
  task(1_000, 300),
  dispatch("pointerdown", 1_000),
  dispatch("mousedown", 1_150),
  // The pressed look painted between the two tasks: not the click's paint.
  paint(1_500, 200),
  task(2_000, 40_000),
  dispatch("pointerup", 2_000),
  dispatch("mouseup", 2_200),
  dispatch("click", 2_400, 39_000),
];

describe("inputToPaint", () => {
  test("a click runs from its pointerdown to the end of the first paint after the click's task", () => {
    const trace = { traceEvents: [...click(), paint(45_000, 2_000), paint(80_000, 1_000)] };
    const timing = inputToPaint(trace, { step: "rsvps from households", input: "pointerdown" });
    expect(timing.ms).toBe(46);
  });

  test("a commit that ends the frame first counts, on the compositor's thread too", () => {
    const trace = { traceEvents: [...click(), commit(43_000, 500), paint(45_000, 2_000)] };
    expect(inputToPaint(trace, { step: "edit", input: "pointerdown" }).ms).toBe(42.5);
  });

  test("a key press runs from its keydown, across the keyup's task", () => {
    const trace = [
      task(10_000, 5_000),
      dispatch("keydown", 10_000),
      dispatch("keypress", 10_200),
      dispatch("input", 10_300, 4_000),
      paint(16_000, 1_000),
      task(20_000, 500),
      dispatch("keyup", 20_000),
      paint(33_000, 1_000),
    ];
    // The paint at 16ms lands before the keyup's task ends; the key is not
    // done until that task is.
    expect(inputToPaint(trace, { step: "edit first key", input: "keydown" }).ms).toBe(24);
  });

  test("with an end mark, the paint after the last such mark ends it", () => {
    const trace = [
      ...click(),
      paint(45_000, 2_000),
      mark("perf:list-changed", 60_000),
      paint(62_000, 1_000),
      mark("perf:list-changed", 70_000),
      paint(71_000, 2_000),
    ];
    const timing = inputToPaint(trace, {
      step: "households search",
      input: "pointerdown",
      after: "perf:list-changed",
    });
    expect(timing.ms).toBe(72);
  });

  test("with an end mark, a commit inside the mark's own task does not end it", () => {
    const trace = [
      ...click(),
      paint(45_000, 2_000),
      // The mark's task runs 60–66ms; the compositor commits the frame before
      // it while that task is still running.
      task(60_000, 6_000),
      mark("perf:view-ready", 61_000),
      commit(62_000, 500),
      paint(70_000, 1_000),
    ];
    const timing = inputToPaint(trace, {
      step: "households to rsvps",
      input: "pointerdown",
      after: "perf:view-ready",
    });
    expect(timing.ms).toBe(70);
  });

  test("another process's paints and inputs never count", () => {
    const trace = [
      started(MAIN.pid),
      dispatch("pointerdown", 500, 100, OTHER),
      ...click(),
      paint(43_000, 1_000, OTHER),
      paint(50_000, 1_000),
    ];
    expect(inputToPaint(trace, { step: "rsvps", input: "pointerdown" }).ms).toBe(50);
  });

  test("a trace with no paint after the act fails, naming the step", () => {
    const trace = [...click()];
    expect(() => inputToPaint(trace, { step: "save reply", input: "pointerdown" })).toThrow(
      "no paint after save reply",
    );
  });

  test("refuses what is not a trace, rather than finding no input in it", () => {
    for (const trace of [{}, null]) {
      expect(() => inputToPaint(trace, { step: "x", input: "pointerdown" })).toThrow("not a trace");
    }
  });

  test("a trace with no such input fails, naming the input and the step", () => {
    expect(() => inputToPaint(click(), { step: "edit first key", input: "keydown" })).toThrow(
      "no keydown in the trace of edit first key",
    );
  });

  test("an end mark that never came fails, naming it", () => {
    const trace = [...click(), paint(45_000, 2_000)];
    expect(() =>
      inputToPaint(trace, { step: "save reply", input: "pointerdown", after: "perf:row-saved" }),
    ).toThrow("no perf:row-saved mark in the trace of save reply");
  });

  test("an end mark from before the input does not count", () => {
    const trace = [mark("perf:row-saved", 200), ...click(), paint(45_000, 2_000)];
    expect(() =>
      inputToPaint(trace, { step: "save reply", input: "pointerdown", after: "perf:row-saved" }),
    ).toThrow("no perf:row-saved mark in the trace of save reply");
  });
});

describe("median", () => {
  test("the middle run of an odd count, the mean of the middle two of an even one", () => {
    expect(median([30, 10, 50, 20, 40])).toBe(30);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  test("refuses an empty list", () => {
    expect(() => median([])).toThrow("median of no runs");
  });
});
