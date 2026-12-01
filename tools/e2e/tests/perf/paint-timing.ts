/**
 * Input to next paint, read from a Chrome trace (`browser.startTracing` with
 * the `devtools.timeline` categories): the one timing the guests-speed run
 * (`guests-speed.flow.ts`) measures every move and interaction with.
 *
 * A step runs from the renderer's dispatch of its first input event — the
 * `pointerdown` of a click, the `keydown` of a key — to the end of the first
 * `Paint` or `Commit` the page's process starts once the act's own work is
 * done: the task that dispatched the act's last input event (the click, the
 * keyup), and, for a step whose work lands later than that (a debounced
 * search, a save waiting on its answer), the last `performance.mark` of the
 * name the step gives, which the page puts when the list on screen changes.
 * A paint between the pointerdown and the click — the button's pressed look —
 * is not the act's.
 *
 * Event Timing would say this more directly, but the headless Chromium the
 * suite drives reports no `event` entries, so the trace is the source.
 *
 * A step with no such input, no such mark or no paint after them fails, naming
 * the step: a timing of 0 must never stand in for one that was not taken.
 */

export interface TraceEvent {
  readonly name: string;
  readonly cat: string;
  readonly ph: string;
  /** Microseconds, on the trace's own clock. */
  readonly ts: number;
  readonly dur?: number;
  readonly pid: number;
  readonly tid: number;
  readonly args?: {
    readonly data?: {
      readonly type?: string;
      readonly frames?: readonly { frame: string; parent?: string; processId?: number }[];
    };
  };
}

export interface PaintTiming {
  /** Input to the end of the paint, in milliseconds. */
  readonly ms: number;
  /** When the input was dispatched, in trace microseconds. */
  readonly input: number;
  /** When the act's work was done: its last input's task, or the last end mark. */
  readonly done: number;
  /** When the paint that ends the step ended. */
  readonly paint: number;
}

export interface PaintTimingOptions {
  /** The step's name, for the errors. */
  readonly step: string;
  /** The input event the step starts with. */
  readonly input: "pointerdown" | "keydown";
  /** A `performance.mark` name: the step ends at the first paint after the last one. */
  readonly after?: string;
}

/** The input events one act dispatches, by the event it starts with. */
const ACT_EVENTS = {
  pointerdown: new Set(["pointerdown", "mousedown", "pointerup", "mouseup", "click"]),
  keydown: new Set(["keydown", "keypress", "beforeinput", "input", "keyup"]),
} as const;

const isEvent = (value: unknown): value is TraceEvent =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as TraceEvent).name === "string" &&
  typeof (value as TraceEvent).ts === "number";

/** The trace's events, from the object `stopTracing` writes or a bare list. */
function eventsOf(trace: unknown): TraceEvent[] {
  const list = Array.isArray(trace)
    ? trace
    : typeof trace === "object" && trace !== null
      ? (trace as { traceEvents?: unknown }).traceEvents
      : undefined;
  if (!Array.isArray(list)) throw new Error("not a trace: no traceEvents");
  return list.filter(isEvent);
}

/** The process that draws the page's main frame, when the trace names it. */
function pageProcess(events: readonly TraceEvent[]): number | undefined {
  for (const event of events) {
    if (event.name !== "TracingStartedInBrowser") continue;
    const main = event.args?.data?.frames?.find((frame) => frame.parent === undefined);
    if (main?.processId !== undefined) return main.processId;
  }
  return undefined;
}

const end = (event: TraceEvent) => event.ts + (event.dur ?? 0);

const isTask = (event: TraceEvent) => event.ph === "X" && event.name.endsWith("RunTask");

export function inputToPaint(trace: unknown, opts: PaintTimingOptions): PaintTiming {
  const all = eventsOf(trace);
  const pid = pageProcess(all);
  const events = (pid === undefined ? all : all.filter((e) => e.pid === pid)).toSorted(
    (a, b) => a.ts - b.ts,
  );
  const dispatches = events.filter((e) => e.name === "EventDispatch");
  const input = dispatches.find((e) => e.args?.data?.type === opts.input);
  if (!input) throw new Error(`no ${opts.input} in the trace of ${opts.step}`);

  // The act's last input event on the input's own thread, and the task it ran in.
  const sameThread = (e: TraceEvent) => e.pid === input.pid && e.tid === input.tid;
  const acts = ACT_EVENTS[opts.input];
  const last = dispatches.findLast(
    (e) => sameThread(e) && e.ts >= input.ts && acts.has(e.args?.data?.type ?? ""),
  )!;
  const task = events
    .filter((e) => sameThread(e) && isTask(e) && e.ts <= last.ts && end(e) >= end(last))
    .reduce<TraceEvent | undefined>(
      (outer, e) => (outer === undefined || (e.dur ?? 0) > (outer.dur ?? 0) ? e : outer),
      undefined,
    );
  let done = end(task ?? last);

  if (opts.after !== undefined) {
    const marks = events.filter(
      (e) => e.name === opts.after && e.cat.includes("blink.user_timing") && e.ts >= input.ts,
    );
    const lastMark = marks.at(-1);
    if (!lastMark) throw new Error(`no ${opts.after} mark in the trace of ${opts.step}`);
    // From the end of the task the mark was put in, as for the act's own
    // task: a frame committed while that task still runs shows none of it.
    const markTask = events
      .filter(
        (e) =>
          isTask(e) &&
          e.pid === lastMark.pid &&
          e.tid === lastMark.tid &&
          e.ts <= lastMark.ts &&
          end(e) >= lastMark.ts,
      )
      .reduce<TraceEvent | undefined>(
        (outer, e) => (outer === undefined || (e.dur ?? 0) > (outer.dur ?? 0) ? e : outer),
        undefined,
      );
    done = Math.max(done, markTask ? end(markTask) : lastMark.ts);
  }

  const painted = events.find((e) => (e.name === "Paint" || e.name === "Commit") && e.ts >= done);
  if (!painted) throw new Error(`no paint after ${opts.step}`);
  return { ms: (end(painted) - input.ts) / 1000, input: input.ts, done, paint: end(painted) };
}

/** The middle run, or the mean of the middle two. */
export function median(runs: readonly number[]): number {
  if (runs.length === 0) throw new Error("median of no runs");
  const sorted = runs.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
