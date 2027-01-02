import type { ExecutionContext, ScheduledController } from "@cloudflare/workers-types";
import { Compiled } from "elysia";
import { afterEach, describe, it, expect, vi } from "vitest";

import { handler, type Env } from "../src/index";
import { now } from "../src/lib/clock";
import { _resetOutboundKeyForTests } from "../src/lib/outbound-arc";
import { captureLogs } from "./helpers/capture-logs";
import { createFakeNamespace } from "./helpers/coordination-namespace";
import { userTierBindings } from "./helpers/rate-limit-bindings";

const req = (url = "https://api.osn.test/"): Request => new Request(url);

async function read503(res: Response): Promise<{ status: number; error: string }> {
  expect(res.status).toBe(503);
  expect(res.headers.get("Content-Type")).toBe("application/json");
  const json = (await res.json()) as { error: string };
  return { status: res.status, error: json.error };
}

describe("handler.fetch — fail-closed", () => {
  it("returns 503 with the misconfigured JSON body when env.DB is missing (local)", async () => {
    const env = {} as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("DB");
  });

  it("returns 503 in a non-local tier when the required vars are missing", async () => {
    const env = {
      OSN_ENV: "production",
      DB: {} as Env["DB"],
    } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("OSN_ISSUER_URL");
    expect(error).toContain("OSN_CORS_ORIGIN");
    expect(error).toContain("OSN_RP_ID");
  });

  it("reports DB first when both DB and the non-local vars are missing", async () => {
    const env = { OSN_ENV: "production" } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("DB");
    expect(error.startsWith("Worker misconfigured: missing DB,")).toBe(true);
  });

  it("returns 503 naming RESEND_API_URL when a deployed tier carries the emulator override", async () => {
    const env = {
      OSN_ENV: "production",
      DB: {} as Env["DB"],
      OSN_ISSUER_URL: "https://id.osn.test",
      OSN_CORS_ORIGIN: "https://osn.test",
      OSN_RP_ID: "osn.test",
      COORDINATION: createFakeNamespace().ns,
      ...userTierBindings(),
      RESEND_API_KEY: "re_live",
      RESEND_API_URL: "http://localhost:4008",
    } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toContain("Worker misconfigured");
    expect(error).toContain("RESEND_API_URL");
    expect(error).not.toContain("localhost:4008");
  });

  it("does NOT require the issuer/CORS/RP vars in a local tier", async () => {
    const env = {} as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).not.toContain("OSN_ISSUER_URL");
    expect(error).not.toContain("OSN_CORS_ORIGIN");
    expect(error).not.toContain("OSN_RP_ID");
  });

  it.each(["dev", "staging", "production"])(
    "returns 503 naming the per-user rate-limit bindings when %s lacks them",
    async (tier) => {
      const env = {
        OSN_ENV: tier,
        DB: {} as Env["DB"],
        COORDINATION: createFakeNamespace().ns,
        OSN_ISSUER_URL: "https://id.osn.test",
        OSN_CORS_ORIGIN: "https://osn.test",
        OSN_RP_ID: "osn.test",
      } as Env;
      const { error } = await read503(await handler.fetch(req(), env));
      expect(error).toBe("Worker misconfigured: missing RL_USER_20_60, RL_USER_60_60");
    },
  );

  it("does NOT require the per-user rate-limit bindings in a local tier", async () => {
    const env = { DB: {} as Env["DB"] } as Env;
    const { error } = await read503(await handler.fetch(req(), env));
    expect(error).toBe("Worker misconfigured: missing COORDINATION");
  });
});

describe("handler.scheduled", () => {
  const collectWaitUntil = (): { ctx: ExecutionContext; settled: () => Promise<void> } => {
    const promises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => promises.push(p.catch(() => undefined)),
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;
    return { ctx, settled: async () => void (await Promise.all(promises)) };
  };

  const scheduledEvent = {
    scheduledTime: now().epochMilliseconds,
    cron: "0 */6 * * *",
    noRetry: () => {},
  } as unknown as ScheduledController;

  it("does not throw when env.DB is absent (early return)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { ctx, settled } = collectWaitUntil();
    await expect(handler.scheduled(scheduledEvent, {} as Env, ctx)).resolves.toBeUndefined();
    await settled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  describe.each([
    ["Musubi AI", "AI"],
    ["Musubi support", "SUPPORT"],
  ] as const)("%s's tidy", (service, binding) => {
    const FAILED = `scheduled ${service} tidy failed`;
    const LAST_SWEEP = "scheduled organisation-invite sweep failed";

    const bound = (tidy: () => Promise<unknown>) => {
      const spy = vi.fn(tidy);
      return { spy, bindings: { [binding]: { tidy: spy, health: vi.fn() } } as Partial<Env> };
    };

    const failuresIn = (lines: readonly string[]) =>
      lines.flatMap((line, at) =>
        line.endsWith(FAILED) ? [[line.includes(" ERROR "), lines[at + 1]]] : [],
      );

    const cron = async (env: Partial<Env>): Promise<string> =>
      captureLogs(async () => {
        const { ctx, settled } = collectWaitUntil();
        await handler.scheduled(scheduledEvent, env as Env, ctx);
        await settled();
      });

    const DB = {} as Env["DB"];

    it("runs once a cron where it is bound, beside the other sweeps, and logs nothing when it succeeds", async () => {
      const { spy, bindings } = bound(async () => ({ ok: true }));
      const logs = await cron({ DB, ...bindings });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith();
      expect(logs).toContain(LAST_SWEEP);
      expect(logs).not.toContain(FAILED);
    });

    it("is skipped, and logged as nothing, where it is not bound", async () => {
      const logs = await cron({ DB });
      expect(logs).toContain(LAST_SWEEP);
      expect(logs).not.toContain(FAILED);
    });

    it.each([
      ["refuses", async () => ({ ok: false, error: "unavailable" }), "unavailable"],
      ["rejects", () => Promise.reject(new Error("wal_secret_id")), "threw"],
      [
        "throws before it is sent",
        () => {
          throw new Error("wal_secret_id");
        },
        "threw",
      ],
      [
        "answers outside its contract",
        async () => ({ ok: false, error: "wal_secret_id 7" }),
        "answer_outside_contract",
      ],
      ["answers nothing", async () => undefined, "answer_outside_contract"],
    ])(
      "logs one error, with a fixed reason or the Worker's own error code and never other text, when it %s; every other sweep still runs",
      async (_what, tidy, reason) => {
        const { bindings } = bound(tidy);
        const logs = await cron({ DB, ...bindings });
        expect(failuresIn(logs.split("\n"))).toEqual([[true, JSON.stringify({ reason })]]);
        expect(logs).not.toContain("wal_secret_id");
        expect(logs).toContain(LAST_SWEEP);
      },
    );

    it("never holds back the sweep that waits for the others, and is logged as timed out after ten seconds, when the Worker never answers", async () => {
      const { bindings } = bound(() => new Promise(() => {}));
      await captureLogs(async (lines) => {
        const text = () => lines.join("\n").split("\n");
        const { ctx, settled } = collectWaitUntil();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
          await handler.scheduled(scheduledEvent, { DB, ...bindings } as Env, ctx);
          await vi.advanceTimersByTimeAsync(9_999);
          expect(lines.join("\n")).toContain(LAST_SWEEP);
          expect(failuresIn(text())).toEqual([]);
          await vi.advanceTimersByTimeAsync(1);
          expect(failuresIn(text())).toEqual([[true, JSON.stringify({ reason: "timed_out" })]]);
          await settled();
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it("runs even where osn-api's own database is missing and every other sweep is skipped", async () => {
      const { spy, bindings } = bound(async () => ({ ok: true }));
      const logs = await cron(bindings);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(logs).not.toContain(LAST_SWEEP);
    });
  });
});

describe("handler.fetch builds one app per isolate, however requests arrive", () => {
  const KEPT_APP = "osn-api kept its precompiled app across a changed binding";

  const coordination = createFakeNamespace().ns;
  const envOn = (db: Env["DB"] = {} as Env["DB"]): Env => ({ DB: db, COORDINATION: coordination });

  async function freshEntry() {
    vi.resetModules();
    const workerApp = await import("../src/worker-app");
    const builds = vi.spyOn(workerApp, "buildAll");
    const { handler: fresh } = await import("../src/index");
    return { fetch: (env: Env) => fresh.fetch(req(), env), builds };
  }

  const keptAppLines = (logs: string) => logs.split(KEPT_APP).length - 1;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds once for twenty first requests at once, keeping nothing across a binding", async () => {
    const { fetch, builds } = await freshEntry();
    const env = envOn();
    let statuses: number[] = [];
    const logs = await captureLogs(async () => {
      const responses = await Promise.all(Array.from({ length: 20 }, () => fetch(env)));
      statuses = responses.map((response) => response.status);
    });
    expect(statuses).toEqual(Array.from({ length: 20 }, () => 200));
    expect(builds).toHaveBeenCalledTimes(1);
    expect(keptAppLines(logs)).toBe(0);
  });

  it("serves a request on a new binding from the build already running, and says so once", async () => {
    const { fetch, builds } = await freshEntry();
    let statuses: number[] = [];
    const logs = await captureLogs(async (lines) => {
      const responses = await Promise.all([envOn(), envOn(), envOn()].map((env) => fetch(env)));
      statuses = responses.map((response) => response.status);
      await vi.waitFor(() => expect(keptAppLines(lines.join("\n"))).toBeGreaterThan(0));
    });
    expect(statuses).toEqual([200, 200, 200]);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(keptAppLines(logs)).toBe(1);
    expect(logs).toContain('"binding":"DB"');
  });

  it("builds again on the next request after a build fails", async () => {
    const { fetch, builds } = await freshEntry();
    let reads = 0;
    const env = envOn();
    Object.defineProperty(env, "OSN_SESSION_IP_PEPPER", {
      get: () => {
        reads += 1;
        if (reads === 1) throw new Error("the first build fails");
        return undefined;
      },
    });
    const first = await fetch(env);
    expect(first.status).toBe(503);
    expect(((await first.json()) as { error: string }).error).toBe(
      "Worker misconfigured: the first build fails",
    );
    expect((await fetch(env)).status).toBe(200);
    expect(builds).toHaveBeenCalledTimes(2);
  });

  it("keeps an app that holds a precompiled program across a changed binding, building once and saying so once", async () => {
    const { fetch, builds } = await freshEntry();
    expect((await fetch(envOn())).status).toBe(200);
    const program = (await builds.mock.results[0]?.value)?.app["~programId"];
    vi.spyOn(Compiled, "hasProgram").mockImplementation((id) => id === program);
    const moved = envOn();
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
