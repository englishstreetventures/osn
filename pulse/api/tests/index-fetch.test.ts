import type { ExecutionContext } from "@cloudflare/workers-types";
import { Compiled } from "elysia";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Env } from "../src/worker-app";

const KEPT_APP = "pulse-api kept its precompiled app across a changed binding";

const ctx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

const local = (): Env => ({ DB: {} as NonNullable<Env["DB"]> });

async function freshEntry() {
  vi.resetModules();
  const workerApp = await import("../src/worker-app");
  const builds = vi.spyOn(workerApp, "buildApp");
  const { default: entry } = await import("../src/index");
  return {
    fetch: (env: Env) => entry.fetch(new Request("https://api.pulse.test/"), env, ctx),
    builds,
  };
}

async function captureLogs(run: (lines: readonly string[]) => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const c = globalThis.console;
  const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
  Object.assign(c, { log: sink, info: sink, warn: sink, error: sink, debug: sink });
  try {
    await run(lines);
  } finally {
    Object.assign(c, original);
  }
  return lines.join("\n");
}

const keptAppLines = (logs: string) => logs.split(KEPT_APP).length - 1;

beforeAll(async () => {
  await import("../src/index");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pulse-api's Worker entry across a changed binding", () => {
  it("keeps an app that holds a precompiled program, building once and saying so once", async () => {
    const { fetch, builds } = await freshEntry();
    expect((await fetch(local())).status).toBe(200);
    const program = builds.mock.results[0]?.value["~programId"];
    vi.spyOn(Compiled, "hasProgram").mockImplementation((id) => id === program);
    const moved = local();
    let statuses: number[] = [];
    const logs = await captureLogs(async (lines) => {
      statuses = [(await fetch(moved)).status, (await fetch(moved)).status];
      await vi.waitFor(() => expect(keptAppLines(lines.join("\n"))).toBeGreaterThan(0));
    });
    expect(statuses).toEqual([200, 200]);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(keptAppLines(logs)).toBe(1);
    expect(logs).toContain('"binding":"DB"');
  });
});
