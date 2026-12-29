import type { Miniflare } from "../test-helpers/miniflare";

const SAMPLE_US = 100;
const LONGEST_RUNNING_GAP_US = 1000;

interface CpuProfile {
  readonly nodes: readonly {
    readonly id: number;
    readonly callFrame: { readonly functionName: string };
  }[];
  readonly samples: readonly number[];
  readonly timeDeltas: readonly number[];
}

async function inspector(url: string) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  const waiting = new Map<number, (result: unknown) => void>();
  socket.addEventListener("message", ({ data }) => {
    const { id, result } = JSON.parse(String(data)) as { id?: number; result: unknown };
    if (id !== undefined) waiting.get(id)?.(result);
  });
  let last = 0;
  return {
    call: <T>(method: string, params: object = {}) =>
      new Promise<T>((resolve) => {
        last += 1;
        waiting.set(last, (result) => resolve(result as T));
        socket.send(JSON.stringify({ id: last, method, params }));
      }),
    close: () => socket.close(),
  };
}

function cpuMs(profile: CpuProfile): number {
  const idle = new Set(
    profile.nodes.filter((n) => n.callFrame.functionName === "(idle)").map((n) => n.id),
  );
  const us = profile.samples.reduce((sum, id, i) => {
    const gap = profile.timeDeltas[i] ?? 0;
    return idle.has(id) ? sum : sum + (gap > LONGEST_RUNNING_GAP_US ? SAMPLE_US : gap);
  }, 0);
  return us / 1000;
}

/**
 * A V8 CPU profiler on one Worker of a Miniflare started with `inspectorPort`:
 * `profile` runs a job and answers the milliseconds the Worker's isolate spent
 * running, as V8 sampled it, with the waits left out. `worker` names the
 * Worker where there are several.
 */
export async function cpuProfiler(mf: Miniflare, worker?: string) {
  const base = await mf.getInspectorURL();
  const targets = (await (await fetch(`http://${base.host}/json`)).json()) as readonly {
    readonly id: string;
    readonly webSocketDebuggerUrl: string;
  }[];
  const target = targets.find(({ id }) => worker === undefined || id.endsWith(`:${worker}`));
  if (target === undefined) {
    throw new Error(`no inspector for ${worker}: ${targets.map(({ id }) => id).join(", ")}`);
  }
  const cdp = await inspector(target.webSocketDebuggerUrl);
  await cdp.call("Profiler.enable");
  await cdp.call("Profiler.setSamplingInterval", { interval: SAMPLE_US });
  return {
    profile: async (job: () => Promise<void>): Promise<number> => {
      await cdp.call("Profiler.start");
      await job();
      return cpuMs((await cdp.call<{ profile: CpuProfile }>("Profiler.stop")).profile);
    },
    close: cdp.close,
  };
}

/** The middle of `values`, the higher of two. */
export const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Milliseconds to one decimal place. */
export const ms = (value: number): number => Math.round(value * 10) / 10;
