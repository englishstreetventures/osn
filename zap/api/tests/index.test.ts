import { Compiled } from "elysia";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { REQUIRED_ZAP_RATE_LIMIT_TIERS } from "../src/lib/native-rate-limiters";
import type { Env } from "../src/worker-app";

const KEPT_APP = "zap-api kept its precompiled app across a changed binding";
const SPENT_MANIFEST = 'App "" has no AOT manifest';

const fakeRateLimiter = { limit: async () => ({ success: true }) };

const deployed = (tier: string): Env => ({
  DB: {} as NonNullable<Env["DB"]>,
  OSN_ENV: "production",
  ZAP_ENV: tier,
  OSN_JWKS_URL: "https://id.zap.test/.well-known/jwks.json",
  OSN_ISSUER_URL: "https://id.zap.test",
  ZAP_CORS_ORIGIN: "https://zap.test",
  RL_ZAP_IP_20_60: fakeRateLimiter,
  RL_ZAP_IP_30_60: fakeRateLimiter,
  RL_ZAP_IP_60_60: fakeRateLimiter,
  RL_ZAP_USER_20_60: fakeRateLimiter,
  RL_ZAP_USER_30_60: fakeRateLimiter,
  RL_ZAP_USER_60_60: fakeRateLimiter,
});

const local = (): Env => ({ DB: {} as NonNullable<Env["DB"]> });

async function freshEntry() {
  vi.resetModules();
  const workerApp = await import("../src/worker-app");
  const buildApp = workerApp.buildApp;
  let claimed = false;
  const builds = vi.spyOn(workerApp, "buildApp").mockImplementation((env) => {
    if (claimed) throw new Error(SPENT_MANIFEST);
    claimed = true;
    return buildApp(env);
  });
  const { default: entry } = await import("../src/index");
  return {
    fetch: (env: Env) => entry.fetch(new Request("https://api.zap.test/"), env),
    builds,
  };
}

async function captureLogs(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const c = globalThis.console;
  const original = { log: c.log, info: c.info, warn: c.warn, error: c.error, debug: c.debug };
  Object.assign(c, { log: sink, info: sink, warn: sink, error: sink, debug: sink });
  try {
    await run();
  } finally {
    Object.assign(c, original);
  }
  return lines.join("\n");
}

beforeAll(async () => {
  await import("../src/index");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("zap-api's Worker entry claims its one-shot app build last", () => {
  it("leaves the app unbuilt when the logger cannot be built, so the next request builds and answers", async () => {
    const { fetch, builds } = await freshEntry();
    vi.stubEnv("OSN_ENV", "production");
    await expect(fetch(deployed("dev"))).rejects.toThrow(/Refusing to boot/);
    expect(builds).not.toHaveBeenCalled();

    const answered = await fetch(deployed("production"));
    expect(answered.status).toBe(200);
    expect(builds).toHaveBeenCalledTimes(1);
  });

  it("keeps an app that holds a precompiled program across a changed binding, building once and saying so once", async () => {
    const { fetch, builds } = await freshEntry();
    expect((await fetch(local())).status).toBe(200);
    const program = builds.mock.results[0]?.value["~programId"];
    vi.spyOn(Compiled, "hasProgram").mockImplementation((id) => id === program);
    const moved = local();
    let statuses: number[] = [];
    const logs = await captureLogs(async () => {
      statuses = [(await fetch(moved)).status, (await fetch(moved)).status];
    });
    expect(statuses).toEqual([200, 200]);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(logs.split(KEPT_APP).length - 1).toBe(1);
    expect(logs).toContain('"binding":"DB"');
  });

  it.each(REQUIRED_ZAP_RATE_LIMIT_TIERS)(
    "fail-closes 503 on a deployed tier when %s is absent",
    async (binding) => {
      const { fetch, builds } = await freshEntry();
      const env = deployed("production");
      delete env[binding];
      const res = await fetch(env);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: `Worker misconfigured: missing ${binding} binding`,
      });
      expect(builds).not.toHaveBeenCalled();
    },
  );

  it("boots with in-memory fallback on a local tier without native rate-limit bindings", async () => {
    const { fetch } = await freshEntry();
    const res = await fetch(local());
    expect(res.status).toBe(200);
  });
});
