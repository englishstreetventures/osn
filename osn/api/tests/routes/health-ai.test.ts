import type { WorkersRateLimitBinding } from "@shared/rate-limit";
import { Logger } from "effect";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps, type BuildParts, type EnvVars } from "../../src/build-deps";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import { osnLoggerLayer } from "../../src/observability";
import type { AiAccountBinding } from "../../src/services/ai-account";
import { createTestLayer } from "../helpers/db";

const SECRET = "internal-service-secret-0123456789";
const IP = "203.0.113.7";

const answering = (answer: unknown) => ({
  health: vi.fn(async () => answer as Awaited<ReturnType<AiAccountBinding["health"]>>),
});

interface Line {
  readonly level: string;
  readonly message: unknown;
  readonly annotations: Record<string, unknown>;
}

const capturing = () => {
  const lines: Line[] = [];
  const layer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      lines.push(line);
    }),
  ]);
  return { lines, layer };
};

const HEALTHY = { ok: true, on: false, keyed: false };

type Parts = Omit<Partial<BuildParts>, "ai"> & {
  readonly ai?: Pick<AiAccountBinding, "health"> | null;
};

async function appWith({ ai, ...over }: Parts, vars: Partial<EnvVars> = {}) {
  const built = await buildAppDeps(
    { OSN_ENV: "local", TRUSTED_PROXY_COUNT: "1", INTERNAL_SERVICE_SECRET: SECRET, ...vars },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer: createTestLayer(),
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
      ...over,
      ai: ai as AiAccountBinding | null | undefined,
    },
  );
  return createApp(built.deps);
}

const ask = (
  app: Awaited<ReturnType<typeof appWith>>,
  {
    path = "/health/ai",
    ip = IP,
    authorization = `Bearer ${SECRET}`,
  }: {
    readonly path?: string;
    readonly ip?: string | null;
    readonly authorization?: string | null;
  } = {},
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: {
        ...(ip === null ? {} : { "x-forwarded-for": ip }),
        ...(authorization === null ? {} : { authorization }),
      },
    }),
  );

describe("GET /health/ai", () => {
  it.each([
    ["off and with no key", HEALTHY],
    ["on and keyed", { ok: true, on: true, keyed: true }],
  ])("answers 200 { ok: true } alone for a Worker that is %s", async (_state, answer) => {
    const ai = answering(answer);
    const { lines, layer } = capturing();
    const res = await ask(await appWith({ ai, observabilityLayer: layer }));
    expect(lines).toEqual([]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(ai.health).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no bearer", null],
    ["a wrong bearer", "Bearer not-the-secret"],
    ["the secret without the scheme", SECRET],
  ])(
    "refuses %s with 401, before the limiter and without asking the Worker",
    async (_what, authorization) => {
      const keys: string[] = [];
      const counting: WorkersRateLimitBinding = {
        limit: async ({ key }) => {
          keys.push(key);
          return { success: true };
        },
      };
      const ai = answering(HEALTHY);
      const app = await appWith({ ai, rateLimitBindings: { RL_AUTH_IP_10_60: counting } });
      const res = await ask(app, { authorization });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
      expect(keys).toEqual([]);
      expect(ai.health).not.toHaveBeenCalled();
    },
  );

  it("is disabled (501) where INTERNAL_SERVICE_SECRET is unset, without asking the Worker", async () => {
    const ai = answering(HEALTHY);
    const app = await appWith({ ai }, { INTERNAL_SERVICE_SECRET: undefined });
    expect((await ask(app)).status).toBe(501);
    expect((await ask(app, { authorization: "Bearer undefined" })).status).toBe(501);
    expect(ai.health).not.toHaveBeenCalled();
  });

  it.each([
    ["no Worker is bound", "not_bound", null],
    [
      "the Worker throws",
      "threw",
      { health: () => Promise.reject(new Error("wal_secret_id gone")) },
    ],
    [
      "the call throws before it is sent",
      "threw",
      {
        health: () => {
          throw new Error("wal_secret_id gone");
        },
      },
    ],
    ["the Worker refuses", "refused", answering({ ok: false, error: "unavailable" })],
    ["the Worker answers nothing", "answer_outside_contract", answering(undefined)],
    [
      "reading the answer throws",
      "defect",
      answering({
        get ok() {
          throw new Error("wal_secret_id gone");
        },
      }),
    ],
    [
      "the Worker answers outside its contract",
      "answer_outside_contract",
      answering({ ok: "yes" }),
    ],
  ])(
    "answers 503 { ok: false } alone when %s, and logs one error whose reason is %s",
    async (_what, reason, ai) => {
      const { lines, layer } = capturing();
      const res = await ask(await appWith({ ai, observabilityLayer: layer }));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false });
      expect(
        lines.map(({ level, message, annotations }) => ({ level, message, annotations })),
      ).toEqual([
        { level: "ERROR", message: ["Musubi AI health check failed", { reason }], annotations: {} },
      ]);
      expect(JSON.stringify(lines)).not.toContain("wal_secret_id");
      expect(JSON.stringify(lines)).not.toContain(IP);
    },
  );

  it("answers 503 { ok: false } after five seconds when the Worker never answers, and logs that it timed out", async () => {
    const { lines, layer } = capturing();
    const app = await appWith({
      ai: { health: () => new Promise(() => {}) },
      observabilityLayer: layer,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let answered: Response | undefined;
      const asking = (async () => {
        answered = await ask(app);
      })();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(answered).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await asking;
      expect(answered?.status).toBe(503);
      expect(await answered?.json()).toEqual({ ok: false });
      expect(lines.map(({ level, message }) => ({ level, message }))).toEqual([
        { level: "ERROR", message: ["Musubi AI health check failed", { reason: "timed_out" }] },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses the eleventh call in a minute from one IP without asking the Worker, on a count of its own", async () => {
    const ai = answering(HEALTHY);
    const app = await appWith({ ai });
    for (let i = 0; i < 10; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      expect((await ask(app, { path: "/health/coordination" })).status).toBe(200);
    }
    for (let i = 0; i < 10; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      expect((await ask(app)).status).toBe(200);
    }
    const refused = await ask(app);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "rate_limited" });
    expect(ai.health).toHaveBeenCalledTimes(10);
    expect((await ask(app, { ip: "203.0.113.8" })).status).toBe(200);
  });

  it("refuses a caller whose IP cannot be resolved, or while the limiter fails, without asking the Worker", async () => {
    const ai = answering(HEALTHY);
    expect((await ask(await appWith({ ai }), { ip: null })).status).toBe(429);
    const failing: WorkersRateLimitBinding = {
      limit: () => Promise.reject(new Error("limiter down")),
    };
    const app = await appWith({ ai, rateLimitBindings: { RL_AUTH_IP_10_60: failing } });
    expect((await ask(app)).status).toBe(429);
    expect(ai.health).not.toHaveBeenCalled();
  });
});
