import { afterAll, beforeAll, expect, it, setDefaultTimeout, spyOn } from "bun:test";
import workerThreads, { type Worker, type WorkerOptions } from "node:worker_threads";

import { Miniflare } from "./miniflare";

const MF_TIMEOUT_MS = 30_000;
setDefaultTimeout(MF_TIMEOUT_MS);
const NOTIFY = "Atomics.notify(notifyHandle,";
const STALL = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);";
const REPLY_WITHIN_MS = 10_000;

function stallBetweenStoreAndNotify() {
  let handle: Int32Array | undefined;
  let hold = false;
  const RealWorker = workerThreads.Worker;
  const post = workerThreads.MessagePort.prototype.postMessage;

  const worker = spyOn(workerThreads, "Worker").mockImplementation(function stalled(
    script: string,
    options?: WorkerOptions,
  ): Worker {
    if (!script.includes(NOTIFY)) return new RealWorker(script, options);
    handle = options?.workerData.notifyHandle;
    return new RealWorker(script.replace(NOTIFY, `${STALL} ${NOTIFY}`), options);
  } as never);
  const posted = spyOn(workerThreads.MessagePort.prototype, "postMessage").mockImplementation(
    function held(
      this: typeof workerThreads.MessagePort.prototype,
      message: unknown,
      options?: StructuredSerializeOptions,
    ) {
      const before = handle && Atomics.load(handle, 0);
      post.call(this, message, options);
      if (!hold || !handle) return;
      hold = false;
      const deadline = performance.now() + REPLY_WITHIN_MS;
      while (Atomics.load(handle, 0) === before) {
        if (performance.now() > deadline) throw new Error("Miniflare's worker sent no reply");
      }
    } as never,
  );

  return {
    injected: () => handle !== undefined,
    holdNextCall: () => {
      hold = true;
    },
    restore: () => {
      worker.mockRestore();
      posted.mockRestore();
    },
  };
}

let stall: ReturnType<typeof stallBetweenStoreAndNotify>;
let mf: Miniflare;
let d1: Awaited<ReturnType<Miniflare["getD1Database"]>>;

beforeAll(async () => {
  stall = stallBetweenStoreAndNotify();
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } };",
    d1Databases: { DB: ":memory:" },
  });
  d1 = await mf.getD1Database("DB");
  await d1.prepare("SELECT 0").all();
}, MF_TIMEOUT_MS);

afterAll(async () => {
  stall.restore();
  await mf?.dispose();
}, MF_TIMEOUT_MS);

it("a late notify for one D1 call does not wake the next one before its reply", async () => {
  expect(stall.injected()).toBe(true);
  for (const n of [1, 2, 3]) {
    stall.holdNextCall();
    const held = d1.prepare(`SELECT ${n} AS n`);
    const next = d1.prepare(`SELECT ${n * 10} AS n`);
    expect((await held.all()).results).toEqual([{ n }]);
    expect((await next.all()).results).toEqual([{ n: n * 10 }]);
  }
});

it("a timed wait still ends at its timeout", () => {
  expect(Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)).toBe("timed-out");
});
