import { describe, it, expect } from "vitest";

import {
  createFeatureFlags,
  createStaticFlags,
  DEFAULT_API_HOST,
  FLAGS,
  type FetchLike,
  type FlagsKV,
} from "../src/index";

const FLAG = "cire.account-linking" as const;

function stubFetch(
  payload: unknown,
  init: { ok?: boolean; status?: number } = {},
): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(String(url));
    return {
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: async () => payload,
    } as Response;
  };
  return { fetch, calls };
}

const vipOnlyPayload = {
  features: {
    [FLAG]: {
      defaultValue: false,
      rules: [{ condition: { role: "vip" }, force: true }],
    },
  },
};

function memoryKv(): FlagsKV & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

describe("createFeatureFlags — key-optional (no client key)", () => {
  it("never calls the network and serves registry defaults", async () => {
    const { fetch, calls } = stubFetch(vipOnlyPayload);
    const flags = createFeatureFlags({ clientKey: undefined, fetchImpl: fetch });
    const evaluator = await flags.forRequest({ id: "u1", role: "vip" });

    expect(evaluator.isOn(FLAG)).toBe(FLAGS[FLAG]);
    expect(evaluator.isOn(FLAG)).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("treats an empty / whitespace key as unconfigured", async () => {
    const { fetch, calls } = stubFetch(vipOnlyPayload);
    const flags = createFeatureFlags({ clientKey: "   ", fetchImpl: fetch });
    await flags.forRequest({ id: "u1", role: "vip" });
    expect(calls).toHaveLength(0);
  });
});

describe("createFeatureFlags — configured", () => {
  it("fetches the payload from the CDN and evaluates attribute-targeted rules", async () => {
    const { fetch, calls } = stubFetch(vipOnlyPayload);
    const flags = createFeatureFlags({ clientKey: "sdk-123", fetchImpl: fetch });

    const vip = await flags.forRequest({ id: "u1", role: "vip" });
    expect(vip.isOn(FLAG)).toBe(true);

    const guest = await flags.forRequest({ id: "u2", role: "guest" });
    expect(guest.isOn(FLAG)).toBe(false);

    expect(calls[0]).toBe(`${DEFAULT_API_HOST}/api/features/sdk-123`);
  });

  it("getValue returns the evaluated value, typed to the registry default", async () => {
    const { fetch } = stubFetch({ features: { [FLAG]: { defaultValue: true } } });
    const flags = createFeatureFlags({ clientKey: "sdk-123", fetchImpl: fetch });
    const evaluator = await flags.forRequest({ id: "u1" });
    const value: boolean = evaluator.getValue(FLAG);
    expect(value).toBe(true);
  });
});

describe("payload cache", () => {
  it("reuses the in-isolate memo within the TTL (one fetch for many requests)", async () => {
    const { fetch, calls } = stubFetch(vipOnlyPayload);
    let clock = 1_000;
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      ttlSeconds: 60,
      now: () => clock,
    });

    await flags.forRequest({ id: "a" });
    clock += 30_000;
    await flags.forRequest({ id: "b" });
    await flags.forRequest({ id: "c" });

    expect(calls).toHaveLength(1);
  });
});

describe("fail-safe ladder", () => {
  it("falls back to the last good payload when a refresh fails", async () => {
    let ok = true;
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      calls.push(String(url));
      return {
        ok,
        status: ok ? 200 : 500,
        json: async () => vipOnlyPayload,
      } as Response;
    };
    let clock = 1_000;
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      ttlSeconds: 60,
      now: () => clock,
    });

    const first = await flags.forRequest({ id: "u", role: "vip" });
    expect(first.isOn(FLAG)).toBe(true);

    ok = false;
    clock += 61_000;
    const second = await flags.forRequest({ id: "u", role: "vip" });
    expect(second.isOn(FLAG)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("serves registry defaults when the very first fetch fails (no payload yet)", async () => {
    const { fetch } = stubFetch(vipOnlyPayload, { ok: false, status: 503 });
    const flags = createFeatureFlags({ clientKey: "sdk-123", fetchImpl: fetch });
    const evaluator = await flags.forRequest({ id: "u", role: "vip" });
    expect(evaluator.isOn(FLAG)).toBe(false);
  });
});

describe("createStaticFlags", () => {
  it("returns overridden values and falls back to registry defaults", async () => {
    const on = await createStaticFlags({ [FLAG]: true }).forRequest();
    expect(on.isOn(FLAG)).toBe(true);
    expect(on.getValue(FLAG)).toBe(true);

    const off = await createStaticFlags().forRequest();
    expect(off.isOn(FLAG)).toBe(FLAGS[FLAG]);
    expect(off.isOn(FLAG)).toBe(false);
  });
});

describe("KV cross-isolate cache", () => {
  it("writes the fetched payload to KV", async () => {
    const kv = memoryKv();
    const { fetch } = stubFetch(vipOnlyPayload);
    const flags = createFeatureFlags({ clientKey: "sdk-123", fetchImpl: fetch, kv });
    await flags.forRequest({ id: "u" });
    expect(kv.store.size).toBe(1);
  });

  it("serves a fresh payload from KV without hitting the CDN", async () => {
    const kv = memoryKv();
    kv.store.set("gb:payload", JSON.stringify({ payload: vipOnlyPayload, fetchedAt: 1_000 }));
    const { fetch, calls } = stubFetch({ features: {} });
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      kv,
      ttlSeconds: 60,
      now: () => 5_000,
    });

    const evaluator = await flags.forRequest({ id: "u", role: "vip" });
    expect(evaluator.isOn(FLAG)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("stale payload with a waitUntil", () => {
  function gatedFetch() {
    const calls: string[] = [];
    const release: ((payload: unknown) => void)[] = [];
    const fetch: FetchLike = (url) => {
      calls.push(String(url));
      return new Promise<Response>((resolve) => {
        release.push((payload) =>
          resolve({ ok: true, status: 200, json: async () => payload } as Response),
        );
      });
    };
    return { fetch, calls, release };
  }

  const offPayload = { features: { [FLAG]: { defaultValue: false } } };

  it("serves the stale payload at once and refreshes in the background", async () => {
    const { fetch, calls, release } = gatedFetch();
    let clock = 1_000;
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      ttlSeconds: 60,
      now: () => clock,
    });

    const cold = flags.forRequest({ id: "u", role: "vip" });
    release[0]?.(vipOnlyPayload);
    expect((await cold).isOn(FLAG)).toBe(true);

    clock += 61_000;
    const held: Promise<unknown>[] = [];
    const stale = await flags.forRequest(
      { id: "u", role: "vip" },
      { waitUntil: (promise) => held.push(promise) },
    );
    expect(stale.isOn(FLAG)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(held).toHaveLength(1);

    release[1]?.(offPayload);
    await Promise.all(held);

    const fresh = await flags.forRequest({ id: "u", role: "vip" }, { waitUntil: () => {} });
    expect(fresh.isOn(FLAG)).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("joins a refresh already running rather than starting a second", async () => {
    const { fetch, calls, release } = gatedFetch();
    let clock = 1_000;
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      ttlSeconds: 60,
      now: () => clock,
    });
    const cold = flags.forRequest({ id: "u" });
    release[0]?.(vipOnlyPayload);
    await cold;

    clock += 61_000;
    const held: Promise<unknown>[] = [];
    const waitUntil = (promise: Promise<unknown>) => held.push(promise);
    await flags.forRequest({ id: "a" }, { waitUntil });
    await flags.forRequest({ id: "b" }, { waitUntil });

    expect(calls).toHaveLength(2);
    release[1]?.(vipOnlyPayload);
    await Promise.all(held);
  });

  it("still waits for the CDN on a cold cache, waitUntil or not", async () => {
    const { fetch, release } = gatedFetch();
    const flags = createFeatureFlags({ clientKey: "sdk-123", fetchImpl: fetch });
    let settled = false;
    const pending = flags
      .forRequest({ id: "u", role: "vip" }, { waitUntil: () => {} })
      .then((evaluator) => {
        settled = true;
        return evaluator;
      });

    await Promise.resolve();
    expect(settled).toBe(false);
    release[0]?.(vipOnlyPayload);
    expect((await pending).isOn(FLAG)).toBe(true);
  });

  it("serves a stale KV entry at once on a cold isolate and refreshes behind it", async () => {
    const kv = memoryKv();
    kv.store.set("gb:payload", JSON.stringify({ payload: vipOnlyPayload, fetchedAt: 1_000 }));
    const { fetch, calls, release } = gatedFetch();
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      kv,
      ttlSeconds: 60,
      now: () => 120_000,
    });
    const held: Promise<unknown>[] = [];

    const evaluator = await flags.forRequest(
      { id: "u", role: "vip" },
      { waitUntil: (promise) => held.push(promise) },
    );
    expect(evaluator.isOn(FLAG)).toBe(true);
    expect(calls).toHaveLength(1);

    release[0]?.(offPayload);
    await Promise.all(held);
    await Promise.all(held);
    expect(held).toHaveLength(2);
    expect(JSON.parse(kv.store.get("gb:payload") ?? "{}").payload).toEqual({
      ...offPayload,
      savedGroups: {},
    });

    const next = await flags.forRequest({ id: "u", role: "vip" }, { waitUntil: () => {} });
    expect(next.isOn(FLAG)).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("refreshes in line once the payload is more than two TTLs old", async () => {
    const { fetch, calls, release } = gatedFetch();
    let clock = 1_000;
    const flags = createFeatureFlags({
      clientKey: "sdk-123",
      fetchImpl: fetch,
      ttlSeconds: 60,
      now: () => clock,
    });
    const cold = flags.forRequest({ id: "u", role: "vip" });
    release[0]?.(vipOnlyPayload);
    await cold;

    clock += 121_000;
    const held: Promise<unknown>[] = [];
    let settled = false;
    const pending = flags
      .forRequest({ id: "u", role: "vip" }, { waitUntil: (promise) => held.push(promise) })
      .then((evaluator) => {
        settled = true;
        return evaluator;
      });
    await Promise.resolve();
    expect(settled).toBe(false);
    release[1]?.(offPayload);
    expect((await pending).isOn(FLAG)).toBe(false);
    expect(calls).toHaveLength(2);
  });

  for (const failure of ["answers !ok", "rejects"] as const) {
    it(`keeps serving the stale payload when the background fetch ${failure}`, async () => {
      let mode: "ok" | "fail" = "ok";
      const calls: string[] = [];
      const fetch: FetchLike = async (url) => {
        calls.push(String(url));
        if (mode === "fail" && failure === "rejects") throw new Error("CDN down");
        return {
          ok: mode === "ok",
          status: mode === "ok" ? 200 : 503,
          json: async () => vipOnlyPayload,
        } as Response;
      };
      let clock = 1_000;
      const flags = createFeatureFlags({
        clientKey: "sdk-123",
        fetchImpl: fetch,
        ttlSeconds: 60,
        now: () => clock,
      });
      await flags.forRequest({ id: "u", role: "vip" });

      mode = "fail";
      clock += 61_000;
      const held: Promise<unknown>[] = [];
      const waitUntil = (promise: Promise<unknown>) => held.push(promise);
      const stale = await flags.forRequest({ id: "u", role: "vip" }, { waitUntil });
      expect(stale.isOn(FLAG)).toBe(true);
      expect(await held[0]).toBeNull();

      const again = await flags.forRequest({ id: "u", role: "vip" }, { waitUntil });
      expect(again.isOn(FLAG)).toBe(true);
      expect(calls).toHaveLength(3);
      await Promise.all(held);
    });
  }
});
