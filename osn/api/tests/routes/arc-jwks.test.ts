import { arcOutboundKeys } from "@osn/db/schema";
import { Layer, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app";
import { buildAppDeps } from "../../src/build-deps";
import { now as clockNow, toEpochSeconds } from "../../src/lib/clock";
import { createInMemoryCoordination } from "../../src/lib/coordination/memory";
import { _resetOutboundKeyForTests } from "../../src/lib/outbound-arc";
import { createArcJwksRoutes as createArcJwksRoutesRaw } from "../../src/routes/arc-jwks";
import { memoryLimiter, OSN_RATE_LIMITS } from "../../src/routes/auth/limiters";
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

const validKid = () => `${crypto.randomUUID()}.${toEpochSeconds(clockNow()) + 3600}`;

const urlFor = (kid: string) =>
  `http://localhost/.well-known/arc-jwks.json?kid=${encodeURIComponent(kid)}`;

describe("GET /.well-known/arc-jwks.json", () => {
  it("rejects requests without ?kid= with 422 (whole-list fallback retired)", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = createArcJwksRoutes(layer);
    const res = await app.handle(new Request("http://localhost/.well-known/arc-jwks.json"));
    expect(res.status).toBe(422);
  });

  it("answers a live key by kid with no private members and no-store, and ignores expired or broken rows", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const now = toEpochSeconds(clockNow());
    const liveKid = `${crypto.randomUUID()}.${now + 3600}`;
    const goneKid = `${crypto.randomUUID()}.${now + 3600}`;
    const brokenKid = `${crypto.randomUUID()}.${now + 3600}`;
    const jwk = JSON.stringify({ kty: "EC", crv: "P-256", x: "xx", y: "yy", d: "secret" });
    await db.insert(arcOutboundKeys).values([
      { keyId: liveKid, publicKeyJwk: jwk, createdAt: now, expiresAt: now + 3600 },
      { keyId: goneKid, publicKeyJwk: jwk, createdAt: now - 90_000, expiresAt: now - 1 },
      { keyId: brokenKid, publicKeyJwk: "{not json", createdAt: now, expiresAt: now + 3600 },
    ]);
    const app = createArcJwksRoutes(layer);

    const res = await app.handle(new Request(urlFor(liveKid)));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { keys: Record<string, unknown>[] };
    expect(body.keys).toEqual([
      { kty: "EC", crv: "P-256", x: "xx", y: "yy", kid: liveKid, alg: "ES256", use: "sig" },
    ]);

    const gone = (await (await app.handle(new Request(urlFor(goneKid)))).json()) as {
      keys: unknown[];
    };
    expect(gone.keys).toEqual([]);

    const broken = (await (await app.handle(new Request(urlFor(brokenKid)))).json()) as {
      keys: unknown[];
    };
    expect(broken.keys).toEqual([]);
  });

  it("answers 500 when the read fails", async () => {
    const { layer, db } = createTestLayerWithSqlite();
    const app = createArcJwksRoutes(layer);
    vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("D1 is down");
    });
    const res = await app.handle(new Request(urlFor(validKid())));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
  });
});

describe("GET /.well-known/arc-jwks.json — caller budgets and lanes", () => {
  const WORKER_ADDRESS = "2a06:98c0:3600::103";

  const limited = (
    layer: Parameters<typeof createArcJwksRoutesRaw>[0],
    appHosts: string[] = ["api.cire.example", "zap.example"],
    trustCloudflare = true,
    lines: { message: unknown }[] = [],
    minute = memoryLimiter(OSN_RATE_LIMITS.arcJwksIp),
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
      { minute, hour: memoryLimiter(OSN_RATE_LIMITS.arcJwksIpHour) },
      { trustCloudflare },
      appHosts,
    );

  const get = (
    app: { handle: (request: Request) => Promise<Response> | Response },
    headers: Record<string, string> = {},
    kid = validKid(),
  ) => Promise.resolve(app.handle(new Request(urlFor(kid), { headers })));

  const keyReads = (captured: ReadonlyArray<{ sql: string }>) =>
    captured.filter((statement) => statement.sql.startsWith("select")).length;

  it("refuses a direct address past 30 a minute without reading, serves another address, and refuses unresolved addresses", async () => {
    const { layer, captured } = createCapturingTestLayer();
    const app = limited(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      expect((await get(app, { "cf-connecting-ip": "203.0.113.7" })).status).toBe(200);
    }
    const reads = keyReads(captured);
    const over = await get(app, { "cf-connecting-ip": "203.0.113.7" });
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "rate_limited" });
    expect(keyReads(captured)).toBe(reads);
    expect((await get(app, { "cf-connecting-ip": "203.0.113.8" })).status).toBe(200);
    expect((await get(app, {})).status).toBe(429);
  });

  it("counts every address in one IPv6 /64 against one budget", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = limited(layer);
    vi.setSystemTime(clockNow().epochMilliseconds);
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await get(app, { "cf-connecting-ip": `2001:db8:1:2::${(i + 1).toString(16)}` });
    }
    expect((await get(app, { "cf-connecting-ip": "2001:db8:1:2::ffff" })).status).toBe(429);
    expect((await get(app, { "cf-connecting-ip": "2001:db8:1:3::1" })).status).toBe(200);
  });

  it("gives configured app zones their own lane apart from other Workers, direct callers, and platform zones", async () => {
    const { layer } = createTestLayerWithSqlite();
    const app = limited(layer, ["api.cire.example", "zap.example"]);
    vi.setSystemTime(clockNow().epochMilliseconds);
    const stranger = { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "stranger.example" };
    for (let i = 0; i < OSN_RATE_LIMITS.arcJwksIp.maxRequests; i++) {
      // eslint-disable-next-line no-await-in-loop -- a window counts hits in order
      await get(app, stranger);
    }
    expect((await get(app, stranger)).status).toBe(429);
    expect(
      (await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "ire.example" })).status,
    ).toBe(429);
    expect(
      (await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "pages.dev" })).status,
    ).toBe(429);
    expect(
      (await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": " CIRE.Example " }))
        .status,
    ).toBe(200);
    expect(
      (await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "zap.example" })).status,
    ).toBe(200);
    expect((await get(app, { "cf-worker": "cire.example" })).status).toBe(200);
    expect(
      (await get(limited(layer, ["api.cire.example"], false), { "cf-worker": "cire.example" }))
        .status,
    ).toBe(429);
  });

  it("logs the first refusal in a minute per lane and refuses when the limiter throws", async () => {
    const { layer } = createTestLayerWithSqlite();
    const lines: { message: unknown }[] = [];
    const failing = {
      check: () => {
        throw new Error("store down");
      },
    };
    const app = limited(layer, ["api.cire.example"], true, lines, failing);
    expect((await get(app, { "cf-connecting-ip": "203.0.113.31" })).status).toBe(429);
    await vi.waitFor(() =>
      expect(
        lines.filter((line) => JSON.stringify(line.message).includes("refused a caller")),
      ).toHaveLength(1),
    );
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
      await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "stranger.example" });
    }
    expect(
      (await get(app, { "cf-connecting-ip": WORKER_ADDRESS, "cf-worker": "cire.example" })).status,
    ).toBe(200);
  });
});
