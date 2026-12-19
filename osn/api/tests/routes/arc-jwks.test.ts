import { arcOutboundKeys } from "@osn/db/schema";
import { Layer, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps } from "../../src/build-deps";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import { createArcJwksRoutes as createArcJwksRoutesRaw } from "../../src/routes/arc-jwks";
import { memoryLimiter, MINUTE, OSN_RATE_LIMITS } from "../../src/routes/auth/limiters";
import {
  createCapturingTestLayer,
  createTestLayer,
  createTestLayerWithSqlite,
} from "../helpers/db";
import { createArcJwksRoutes } from "../helpers/routes";

afterEach(() => {
  _resetOutboundKeyForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GET /.well-known/arc-jwks.json", () => {
  it("lists unexpired keys with kid, alg and use, never a private member or a row that is no EC key, and is never cached", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const now = toEpochSeconds(clockNow());
    const jwk = JSON.stringify({ kty: "EC", crv: "P-256", x: "xx", y: "yy", d: "secret" });
    await db.insert(arcOutboundKeys).values([
      { keyId: "live", publicKeyJwk: jwk, createdAt: now, expiresAt: now + 3600 },
      { keyId: "gone", publicKeyJwk: jwk, createdAt: now - 90_000, expiresAt: now - 1 },
      { keyId: "broken", publicKeyJwk: "{not json", createdAt: now, expiresAt: now + 3600 },
    ]);
    const app = createArcJwksRoutes(layer);

    const res = await app.handle(new Request("http://localhost/.well-known/arc-jwks.json"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { keys: Record<string, unknown>[] };
    expect(body.keys).toEqual([
      { kty: "EC", crv: "P-256", x: "xx", y: "yy", kid: "live", alg: "ES256", use: "sig" },
    ]);
  });

  it("answers 500 when the read fails", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const app = createArcJwksRoutes(layer);
    vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("D1 is down");
    });
    const res = await app.handle(new Request("http://localhost/.well-known/arc-jwks.json"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
  });

  it("shows a key written a moment ago on the next request", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const app = createArcJwksRoutes(layer);
    const get = async () =>
      (
        (await (
          await app.handle(new Request("http://localhost/.well-known/arc-jwks.json"))
        ).json()) as {
          keys: unknown[];
        }
      ).keys;
    expect(await get()).toEqual([]);
    const now = toEpochSeconds(clockNow());
    await db.insert(arcOutboundKeys).values({
      keyId: "new",
      publicKeyJwk: JSON.stringify({ kty: "EC", crv: "P-256", x: "xx", y: "yy" }),
      createdAt: now,
      expiresAt: now + 3600,
    });
    expect(await get()).toHaveLength(1);
  });
});

describe("GET /.well-known/arc-jwks.json — the caller's budgets", () => {
  const WORKER_ADDRESS = "2a06:98c0:3600::103";

  const limited = (layer: Parameters<typeof createArcJwksRoutesRaw>[0]) =>
    createArcJwksRoutesRaw(
      layer,
      undefined,
      undefined,
      {
        minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
        hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
      },
      { trustCloudflare: true },
    );

  const get = (app: ReturnType<typeof limited>, address?: string) =>
    app.handle(
      new Request("http://localhost/.well-known/arc-jwks.json", {
        headers: address === undefined ? {} : { "cf-connecting-ip": address },
      }),
    );

  const keyReads = (captured: ReadonlyArray<{ sql: string }>) =>
    captured.filter((statement) => statement.sql.startsWith("select")).length;

  it("never refuses the apps' pattern: a cold start, a fetch every five minutes, a fan-out wave", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = limited(layer);
    const start = clockNow().epochMilliseconds;
    vi.setSystemTime(start);
    const statuses: number[] = [];
    const burst = async (count: number) => {
      for (let i = 0; i < count; i++) {
        // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
        statuses.push((await get(app, WORKER_ADDRESS)).status);
      }
    };
    await burst(8);
    for (let minute = 5; minute <= 55; minute += 5) {
      vi.setSystemTime(start + minute * MINUTE.total("milliseconds"));
      // eslint-disable-next-line no-await-in-loop -- one fetch at a time
      await burst(minute === 30 ? 9 : 1);
    }
    expect(statuses).toHaveLength(8 + 10 + 9);
    expect(statuses.every((status) => status === 200)).toBe(true);
  });

  it("refuses the request past 30 in a minute without reading a key, and serves another address", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const app = limited(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      expect((await get(app, "203.0.113.7")).status).toBe(200);
    }
    const reads = keyReads(captured);
    const over = await get(app, "203.0.113.7");
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "rate_limited" });
    expect(keyReads(captured)).toBe(reads);
    expect((await get(app, "203.0.113.8")).status).toBe(200);
  });

  it("refuses the request past 60 in an hour, though no minute passed 30", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = limited(layer);
    const start = clockNow().epochMilliseconds;
    vi.setSystemTime(start);
    const minute = MINUTE.total("milliseconds") + 1_000;
    for (let m = 0; m < 3; m++) {
      vi.setSystemTime(start + m * minute);
      for (let i = 0; i < 20; i++) {
        // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
        expect((await get(app, "203.0.113.9")).status).toBe(200);
      }
    }
    vi.setSystemTime(start + 3 * minute);
    expect((await get(app, "203.0.113.9")).status).toBe(429);
  });

  it("refuses a request whose address cannot be resolved", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = createArcJwksRoutesRaw(layer);
    expect((await get(app)).status).toBe(429);
  });
});

describe("GET /.well-known/arc-jwks.json — the apps' own budget", () => {
  const WORKER_ADDRESS = "2a06:98c0:3600::103";
  const APP_HOSTS = ["api.cire.example", "zap.cire.example"];

  const app = (layer: Parameters<typeof createArcJwksRoutesRaw>[0], trustCloudflare = true) =>
    createArcJwksRoutesRaw(
      layer,
      undefined,
      undefined,
      {
        minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
        hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
      },
      { trustCloudflare },
      APP_HOSTS,
    );

  const get = (routes: ReturnType<typeof app>, headers: Record<string, string>): Promise<number> =>
    routes
      .handle(new Request("http://localhost/.well-known/arc-jwks.json", { headers }))
      .then((res) => res.status);

  const spend = async (routes: ReturnType<typeof app>, headers: Record<string, string>) => {
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await get(routes, headers);
    }
  };

  it("serves an app after another tenant's Worker spent the shared address's budget", async () => {
    const { layer } = createTestLayerWithSqlite();
    const routes = app(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    const stranger = { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "stranger.example" };
    await spend(routes, stranger);
    expect(await get(routes, stranger)).toBe(429);
    expect(
      await get(routes, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" }),
    ).toBe(200);
  });

  it("refuses the apps past their own minute budget", async () => {
    const { layer } = createTestLayerWithSqlite();
    const routes = app(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    const apps = { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" };
    await spend(routes, apps);
    expect(await get(routes, apps)).toBe(429);
  });

  it("budgets a direct caller naming an app's zone by its own address", async () => {
    const { layer } = createTestLayerWithSqlite();
    const routes = app(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    const direct = { "cf-connecting-ip": "203.0.113.20", "cf-worker": "cire.example" };
    await spend(routes, direct);
    expect(await get(routes, direct)).toBe(429);
    expect(
      await get(routes, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" }),
    ).toBe(200);
  });

  it("gives no lane to a shared platform zone or a zone no app is under", async () => {
    const { layer } = createTestLayerWithSqlite();
    const routes = createArcJwksRoutesRaw(
      layer,
      undefined,
      undefined,
      {
        minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
        hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
      },
      { trustCloudflare: true },
      ["cire-api.tenant.workers.dev"],
    );
    vi.setSystemTime(clockNow().epochMilliseconds);
    const platform = { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "workers.dev" };
    await spend(routes, platform);
    expect(await get(routes, platform)).toBe(429);
    expect(
      await get(routes, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "other.example" }),
    ).toBe(429);
  });

  it("serves an app's fetch that carries no client address, and gives no lane off Cloudflare", async () => {
    const { layer } = createTestLayerWithSqlite();
    expect(await get(app(layer), { "cf-worker": "cire.example" })).toBe(200);
    expect(await get(app(layer, false), { "cf-worker": "cire.example" })).toBe(429);
  });
});

describe("GET /.well-known/arc-jwks.json — counting and seeing refusals", () => {
  type Line = { message: unknown; annotations?: unknown };
  const keep = (lines: Line[]) =>
    Logger.layer([Logger.map(Logger.formatStructured, (line) => void lines.push(line as Line))]);

  const routes = (
    layer: Parameters<typeof createArcJwksRoutesRaw>[0],
    lines: Line[] = [],
    limiters = {
      minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
      hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
    },
  ) =>
    createArcJwksRoutesRaw(layer, keep(lines), undefined, limiters, { trustCloudflare: true }, [
      "api.cire.example",
    ]);

  const status = (app: ReturnType<typeof routes>, headers: Record<string, string>) =>
    app
      .handle(new Request("http://localhost/.well-known/arc-jwks.json", { headers }))
      .then((res) => res.status);

  const refusals = (lines: Line[]) =>
    lines.filter((line) => JSON.stringify(line.message).includes("refused a caller"));

  it("counts every address in one IPv6 /64 against one budget", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = routes(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, { "cf-connecting-ip": `2001:db8:1:2::${(i + 1).toString(16)}` });
    }
    expect(await status(app, { "cf-connecting-ip": "2001:db8:1:2::ffff" })).toBe(429);
    expect(await status(app, { "cf-connecting-ip": "2001:db8:1:3::1" })).toBe(200);
  });

  it("logs the first refusal in a minute per lane, with the budget that refused it", async () => {
    const { layer } = createTestLayerWithSqlite();
    const lines: Line[] = [];
    const app = routes(layer, lines);
    vi.setSystemTime(clockNow().epochMilliseconds);
    const direct = { "cf-connecting-ip": "203.0.113.30" };
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests + 2; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, direct);
    }
    await vi.waitFor(() => expect(refusals(lines)).toHaveLength(1));
    expect(JSON.stringify(refusals(lines)[0])).toContain("address");
    expect(JSON.stringify(refusals(lines)[0])).toContain("minute");
  });

  it("refuses, and says so, when a limiter fails", async () => {
    const { layer } = createTestLayerWithSqlite();
    const lines: Line[] = [];
    const failing = {
      check: () => {
        throw new Error("store down");
      },
    };
    const app = routes(layer, lines, { minute: failing, hour: failing });
    expect(await status(app, { "cf-connecting-ip": "203.0.113.31" })).toBe(429);
    await vi.waitFor(() => expect(refusals(lines)).toHaveLength(1));
    expect(JSON.stringify(refusals(lines)[0])).toContain("minute");
  });
});

describe("GET /.well-known/arc-jwks.json — lanes and budgets at their edges", () => {
  const WORKER_ADDRESS = "2a06:98c0:3600::103";

  const counted = (budget: Parameters<typeof memoryLimiter>[0]) => {
    const inner = memoryLimiter(budget);
    const counter = { checks: 0 };
    return { counter, limiter: { check: (key: string) => (counter.checks++, inner.check(key)) } };
  };

  const build = (
    layer: Parameters<typeof createArcJwksRoutesRaw>[0],
    appHosts: string[],
    limiters = {
      minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
      hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour),
    },
    lines: { message: unknown }[] = [],
  ) =>
    createArcJwksRoutesRaw(
      layer,
      Logger.layer([
        Logger.map(
          Logger.formatStructured,
          (line) => void lines.push(line as { message: unknown }),
        ),
      ]),
      undefined,
      limiters,
      { trustCloudflare: true },
      appHosts,
    );

  const status = (
    app: { handle: (request: Request) => Promise<Response> | Response },
    headers: Record<string, string>,
  ) =>
    Promise.resolve(
      app.handle(new Request("http://localhost/.well-known/arc-jwks.json", { headers })),
    ).then((res) => res.status);

  const spendWorkerAddress = async (app: ReturnType<typeof build>) => {
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "stranger.example" });
    }
  };

  it("takes a zone as an app's only on a label boundary, and reads the header loosely", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = build(layer, ["api.cire.example", "zap.example"]);
    vi.setSystemTime(clockNow().epochMilliseconds);
    await spendWorkerAddress(app);
    const from = (zone: string) =>
      status(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": zone });
    expect(await from("ire.example")).toBe(429);
    expect(await from("example")).toBe(429);
    expect(await from("pages.dev")).toBe(429);
    expect(await from(" CIRE.Example ")).toBe(200);
    expect(await from("zap.example")).toBe(200);
  });

  it("asks the minute budget first, so a refused flood never reaches the hour one", async () => {
    const { layer } = createTestLayerWithSqlite();
    const hour = counted(OSN_RATE_LIMITS.arcJwksIpHour);
    const app = build(layer, [], {
      minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
      hour: hour.limiter,
    });
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests + 10; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, { "cf-connecting-ip": "203.0.113.40" });
    }
    expect(hour.counter.checks).toBe(OSN_RATE_LIMITS.arcJwksIp.maxRequests);
  });

  it("remembers an hour refusal for a minute instead of asking the store again", async () => {
    const { layer } = createTestLayerWithSqlite();
    const hour = counted(OSN_RATE_LIMITS.arcJwksIpHour);
    const app = build(layer, [], {
      minute: memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
      hour: hour.limiter,
    });
    const start = clockNow().epochMilliseconds;
    vi.setSystemTime(start);
    const minute = MINUTE.total("milliseconds") + 1_000;
    const caller = { "cf-connecting-ip": "203.0.113.41" };
    for (let m = 0; m < 3; m++) {
      vi.setSystemTime(start + m * minute);
      for (let i = 0; i < 20; i++) {
        // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
        await status(app, caller);
      }
    }
    const refusedAt = start + 3 * minute;
    vi.setSystemTime(refusedAt);
    expect(await status(app, caller)).toBe(429);
    const asked = hour.counter.checks;
    expect(await status(app, caller)).toBe(429);
    expect(hour.counter.checks).toBe(asked);
    vi.setSystemTime(refusedAt + 59_999);
    expect(await status(app, caller)).toBe(429);
    expect(hour.counter.checks).toBe(asked);
    vi.setSystemTime(refusedAt + 60_000);
    expect(await status(app, caller)).toBe(429);
    expect(hour.counter.checks).toBe(asked + 1);
  });

  it("logs each lane's first refusal in a minute, and again from exactly a minute after it", async () => {
    const { layer } = createTestLayerWithSqlite();
    const lines: { message: unknown }[] = [];
    const app = build(layer, ["api.cire.example"], undefined, lines);
    const start = clockNow().epochMilliseconds;
    vi.setSystemTime(start);
    const refusals = () =>
      lines.filter((line) => JSON.stringify(line.message).includes("refused a caller"));
    const appFetch = { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" };
    const direct = { "cf-connecting-ip": "203.0.113.42" };
    for (let i = 0; i <= OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, appFetch);
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, direct);
    }
    await vi.waitFor(() => expect(refusals()).toHaveLength(2));
    vi.setSystemTime(start + 59_999);
    expect(await status(app, direct)).toBe(429);
    expect(refusals()).toHaveLength(2);
    vi.setSystemTime(start + 60_000);
    for (let i = 0; i <= OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, direct);
    }
    await vi.waitFor(() => expect(refusals()).toHaveLength(3));
  });

  it("gets the app hosts from the deletion app URLs when the app is built", async () => {
    const built = await buildAppDeps(
      { OSN_ISSUER_URL: "http://localhost:4000", CIRE_API_URL: "https://api.cire.example" },
      {
        coordination: () => createInMemoryCoordination(),
        dbAndEmailLayer: createTestLayer(),
        observabilityLayer: Layer.empty,
        includeObservabilityPlugin: false,
        trustCloudflare: true,
      },
    );
    const app = createApp(built.deps);
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await status(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "stranger.example" });
    }
    expect(
      await status(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" }),
    ).toBe(200);
  });
});
