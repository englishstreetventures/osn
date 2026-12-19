import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { Miniflare } from "miniflare";

import { now } from "../../src/lib/clock";

const WORK_MS = 250;

const DEADLINE_MS = 2_000;

let mf: Miniflare;

async function call(path: string): Promise<Record<string, unknown>> {
  const res = await mf.dispatchFetch(`http://example.com${path}`);
  return (await res.json()) as Record<string, unknown>;
}

async function sendCompletesWithin(deadlineMs: number): Promise<boolean> {
  const end = now().epochMilliseconds + deadlineMs;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- each read follows the last
    if ((await call("/state"))["sendCompleted"] === true) return true;
    if (now().epochMilliseconds > end) return false;
    // eslint-disable-next-line no-await-in-loop -- the work runs in workerd, beyond any test clock
    await new Promise((r) => setTimeout(r, 10));
  }
}

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [`${import.meta.dirname}/fixtures/waituntil-worker.ts`],
    format: "esm",
    target: "node",
  });
  if (!built.success) throw new AggregateError(built.logs, "fixture build failed");
  const script = await built.outputs[0]!.text();

  mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: "2025-03-01",
    compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env", "temporal"],
  });
});

afterAll(async () => {
  await mf?.dispose();
});

describe("background work on workerd", () => {
  it("hands the work to waitUntil and completes it after the response", async () => {
    const response = await call("/?mode=sink");

    expect(response["completedAtResponse"]).toBe(false);
    expect(response["handedToWaitUntil"]).toBe(1);

    expect(await sendCompletesWithin(DEADLINE_MS)).toBe(true);
  });

  it("drops the work when it bypasses the sink", async () => {
    const response = await call("/?mode=bypass");

    expect(response["completedAtResponse"]).toBe(false);
    expect(response["handedToWaitUntil"]).toBe(0);

    await new Promise((r) => setTimeout(r, WORK_MS * 3));
    expect((await call("/state"))["sendCompleted"]).toBe(false);
  });
});
