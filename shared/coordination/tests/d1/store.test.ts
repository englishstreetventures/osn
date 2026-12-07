import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Miniflare } from "miniflare";

import { MAX_TTL_MS } from "../../src/client";
import type { StoreDump } from "./fixtures/store-worker";

/**
 * CoordinationStore on real workerd. Atomicity under concurrent calls, alarms
 * and SQLite-backed storage exist only in the runtime, so a stand-in would
 * test the stand-in. Same tier and build recipe as
 * `shared/realtime/tests/d1/hub.test.ts`.
 *
 * Expiry is real wall-clock time: every wait ends at least 300 ms past the
 * expiry it waits for, and a wait that must land inside a TTL leaves at least
 * 300 ms before that TTL ends. The times in the comments count the waits
 * only: call latency adds to each, so it widens a margin past an edge and
 * narrows one before an edge.
 */

const HOOK_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 15_000;
const NAN = "__NaN__";

let script: string;
let mf: Miniflare;
const persistDirs: string[] = [];

async function boot(persist?: string): Promise<Miniflare> {
  return new Miniflare({
    modules: true,
    script,
    // osn-api's date and flags (`osn/api/wrangler.toml`).
    compatibilityDate: "2025-03-01",
    compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
    durableObjects: { STORE: { className: "ObservedStore", useSQLite: true } },
    ...(persist === undefined ? {} : { durableObjectsPersist: persist }),
  });
}

beforeAll(async () => {
  const built = await Bun.build({
    entrypoints: [`${import.meta.dirname}/fixtures/store-worker.ts`],
    format: "esm",
    target: "node",
    // Provided by workerd itself: there is nothing to bundle.
    external: ["cloudflare:workers"],
  });
  if (!built.success) throw new AggregateError(built.logs, "fixture build failed");
  script = await built.outputs[0]!.text();
  mf = await boot();
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await mf?.dispose();
  await Promise.all(persistDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Lets wall-clock time pass. */
const elapse = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Outcome = { ok: true; result: unknown } | { ok: false; name: string; message: string };

async function send(target: Miniflare, body: Record<string, unknown>): Promise<Outcome> {
  const res = await target.dispatchFetch("http://store.example.test/", {
    method: "POST",
    body: JSON.stringify(body, (_key, value: unknown) =>
      typeof value === "number" && Number.isNaN(value) ? NAN : value,
    ),
  });
  return (await res.json()) as Outcome;
}

/** Calls `op` on the object called `name`; throws if the object refused. */
async function call<T>(name: string, op: string, ...args: unknown[]): Promise<T> {
  const outcome = await send(mf, { name, op, args });
  if (!outcome.ok) throw new Error(`${op} refused: ${outcome.message}`);
  return outcome.result as T;
}

/** Calls `op` and returns the refusal; fails if the object accepted. */
async function refusal(name: string, op: string, ...args: unknown[]) {
  const outcome = await send(mf, { name, op, args });
  if (outcome.ok) throw new Error(`${op}(${String(args)}) was accepted`);
  return outcome;
}

const dump = (name: string) => call<StoreDump>(name, "dump");
const guess = (name: string) => call<{ value: string | null; n: number }>(name, "guess");
const EMPTY: StoreDump = { keys: [], alarm: null };

/** Poll in short steps until `check` holds, or fail after `timeoutMs`. */
async function until(check: () => Promise<boolean>, what: string, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await elapse(25);
  }
}

describe("CoordinationStore", () => {
  // F-DO1
  it(
    "counts 1..n within a window anchored at the first hit, then starts again at 1",
    async () => {
      const name = "do1";
      expect(await call<number>(name, "increment", 1_200)).toBe(1);
      expect(await call<number>(name, "increment", 1_200)).toBe(2);
      expect(await call<number>(name, "increment", 1_200)).toBe(3);
      await elapse(800);
      // A hit inside the window does not move its end: the window ends 1,200 ms
      // after the first hit, and a moved end would be 2,000 ms. This hit has
      // 400 ms left.
      expect(await call<number>(name, "increment", 1_200)).toBe(4);
      // The next hit lands 1,600 ms in: 400 ms past the first hit's window and
      // 400 ms before a window that restarted at the fourth hit.
      await elapse(800);
      expect(await call<number>(name, "increment", 1_200)).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO2
  it(
    "answers N concurrent increments with exactly 1..N",
    async () => {
      const n = 25;
      const results = await Promise.all(
        Array.from({ length: n }, () => call<number>("do2", "increment", 60_000)),
      );
      expect(results.toSorted((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO3
  it(
    "reads a value before its TTL and null after, even while the entry is still stored",
    async () => {
      const name = "do3";
      // The read and the alarm's cancel must both land inside the TTL, and a
      // first call to a new object on a fresh CI runner has taken over 300 ms,
      // so this TTL leaves a second for them. The wait past it needs no such
      // room: a slow call only lands later still.
      await call(name, "write", "v1", 1_000);
      expect(await call<string | null>(name, "read")).toBe("v1");
      await call(name, "cancelAlarm");
      await elapse(1_300);
      expect(await call<string | null>(name, "read")).toBeNull();
      // Nothing removed it: the read itself honoured the TTL.
      expect((await dump(name)).keys).toEqual(["entry"]);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO4
  it(
    "overwrites on write and restarts the TTL",
    async () => {
      const name = "do4";
      await call(name, "write", "first", 1_200);
      await elapse(750);
      await call(name, "write", "second", 1_200);
      // 1,500 ms in: `first` ended 300 ms ago, `second` has 450 ms left.
      await elapse(750);
      expect(await call<string | null>(name, "read")).toBe("second");
      // 2,250 ms in: `second` ended at 1,950 ms, 300 ms ago.
      await elapse(750);
      expect(await call<string | null>(name, "read")).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO5
  it(
    "removes: true for a live entry, false when absent or expired, empty after",
    async () => {
      await call("do5-live", "write", "v", 60_000);
      expect(await call<boolean>("do5-live", "remove")).toBe(true);
      expect(await call<string | null>("do5-live", "read")).toBeNull();
      expect(await dump("do5-live")).toEqual(EMPTY);

      expect(await call<boolean>("do5-absent", "remove")).toBe(false);

      await call("do5-expired", "write", "v", 200);
      await call("do5-expired", "cancelAlarm");
      await elapse(500);
      expect(await call<boolean>("do5-expired", "remove")).toBe(false);
      expect(await dump("do5-expired")).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO5
  it(
    "lets exactly one of two concurrent removes see the entry",
    async () => {
      await call("do5-race", "write", "v", 60_000);
      const results = await Promise.all([
        call<boolean>("do5-race", "remove"),
        call<boolean>("do5-race", "remove"),
      ]);
      expect(results.toSorted()).toEqual([false, true]);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO6
  it(
    "claims once per TTL, and again after it",
    async () => {
      const name = "do6";
      expect(await call<boolean>(name, "claim", 1_000)).toBe(true);
      expect(await call<boolean>(name, "claim", 1_000)).toBe(false);
      await elapse(1_300);
      expect(await call<boolean>(name, "claim", 1_000)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO6
  it(
    "lets exactly one of ten concurrent claims win",
    async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => call<boolean>("do6-race", "claim", 60_000)),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO7
  it(
    "empties the object once its entry has expired and the alarm has run",
    async () => {
      // Three first calls to new objects, then three dumps, all inside the TTL
      // while each alarm is still set: a second leaves room for them on a
      // fresh CI runner.
      await call("do7-value", "write", "v", 1_000);
      await call("do7-count", "increment", 1_000);
      await call("do7-claim", "claim", 1_000);
      for (const name of ["do7-value", "do7-count", "do7-claim"]) {
        expect((await dump(name)).alarm).not.toBeNull();
      }
      for (const name of ["do7-value", "do7-count", "do7-claim"]) {
        await until(
          async () => JSON.stringify(await dump(name)) === JSON.stringify(EMPTY),
          `${name} to empty`,
        );
      }
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO8
  it(
    "keeps an entry rewritten with a later TTL when an older alarm runs",
    async () => {
      const name = "do8";
      await call(name, "write", "old", 200);
      await call(name, "write", "new", 60_000);
      await elapse(500);
      expect(await call<string | null>(name, "read")).toBe("new");
      // The older alarm delivered anyway, after its own deadline.
      await call(name, "fireAlarm");
      expect(await call<string | null>(name, "read")).toBe("new");
      const { keys, alarm } = await dump(name);
      expect(keys).toEqual(["entry"]);
      expect(alarm).toBeGreaterThan(Date.now() + 50_000);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO9
  describe.each(["increment", "claim"])("%s refuses a bad duration", (op) => {
    it.each([0, -1, Number.NaN, 1.5, MAX_TTL_MS + 1])(
      "%p, and writes nothing",
      async (ms) => {
        const name = `do9-${op}-${String(ms)}`;
        const refused = await refusal(name, op, ms);
        expect(refused.name).toBe("RangeError");
        expect(refused.message).not.toContain(name);
        expect(await dump(name)).toEqual(EMPTY);
      },
      TEST_TIMEOUT_MS,
    );
  });

  // F-DO9
  it.each([Number.NaN, 1.5, MAX_TTL_MS + 1])(
    "write refuses TTL %p and writes nothing",
    async (ms) => {
      const name = `do9-write-${String(ms)}`;
      const refused = await refusal(name, "write", "v", ms);
      expect(refused.name).toBe("RangeError");
      expect(refused.message).not.toContain(name);
      expect(await dump(name)).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "write refuses a value that is not a string",
    async () => {
      const refused = await refusal("do9-write-value", "write", 42, 60_000);
      expect(refused.name).toBe("TypeError");
      expect(await dump("do9-write-value")).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  it.each([0, -1])(
    "write with TTL %p removes the entry without an error",
    async (ms) => {
      const name = `write-remove-${ms}`;
      await call(name, "write", "v", 60_000);
      await call(name, "write", "w", ms);
      expect(await call<string | null>(name, "read")).toBeNull();
      expect(await dump(name)).toEqual(EMPTY);
      // On an absent entry it is a no-op.
      await call(name, "write", "w", ms);
      expect(await dump(name)).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO10
  it(
    "counts live hits, and 0 when absent or expired",
    async () => {
      expect(await call<number>("do10-absent", "count")).toBe(0);
      await call("do10-live", "increment", 60_000);
      await call("do10-live", "increment", 60_000);
      expect(await call<number>("do10-live", "count")).toBe(2);
      await call("do10-expired", "increment", 200);
      await call("do10-expired", "cancelAlarm");
      await elapse(500);
      expect(await call<number>("do10-expired", "count")).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO12
  it(
    "guess on no live entry stores nothing and counts nothing, also once it has expired",
    async () => {
      expect(await guess("do12-absent")).toEqual({ value: null, n: 0 });
      expect(await dump("do12-absent")).toEqual(EMPTY);

      await call("do12-expired", "write", "v", 200);
      await call("do12-expired", "cancelAlarm");
      await elapse(500);
      expect(await guess("do12-expired")).toEqual({ value: null, n: 0 });
      expect(await call<number>("do12-expired", "count")).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO13
  it(
    "guess on a live entry counts on it and keeps its value and expiry",
    async () => {
      const name = "do13";
      await call(name, "write", "code", 1_000);
      const before = (await dump(name)).alarm;
      expect(await guess(name)).toEqual({ value: "code", n: 1 });
      expect(await guess(name)).toEqual({ value: "code", n: 2 });
      expect(await call<number>(name, "count")).toBe(2);
      expect(await call<string | null>(name, "read")).toBe("code");
      expect((await dump(name)).alarm).toBe(before);
      await elapse(1_300);
      expect(await guess(name)).toEqual({ value: null, n: 0 });
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO14
  it(
    "answers N concurrent guesses with exactly 1..N",
    async () => {
      await call("do14", "write", "code", 60_000);
      const n = 25;
      const results = await Promise.all(
        Array.from({ length: n }, () => call<{ value: string; n: number }>("do14", "guess")),
      );
      expect(results.every((r) => r.value === "code")).toBe(true);
      expect(results.map((r) => r.n).toSorted((a, b) => a - b)).toEqual(
        Array.from({ length: n }, (_, i) => i + 1),
      );
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO15
  it(
    "write restarts the count; remove clears the value and the count together",
    async () => {
      const name = "do15";
      await call(name, "write", "first", 60_000);
      await guess(name);
      await guess(name);
      await call(name, "write", "second", 60_000);
      expect(await guess(name)).toEqual({ value: "second", n: 1 });
      expect(await call<boolean>(name, "remove")).toBe(true);
      expect(await dump(name)).toEqual(EMPTY);
      expect(await guess(name)).toEqual({ value: null, n: 0 });
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO16
  it(
    "take answers the live value once and leaves the object empty",
    async () => {
      await call("do16", "write", "challenge", 60_000);
      expect(await call<string | null>("do16", "take")).toBe("challenge");
      expect(await dump("do16")).toEqual(EMPTY);
      expect(await call<string | null>("do16", "take")).toBeNull();

      expect(await call<string | null>("do16-absent", "take")).toBeNull();
      expect(await dump("do16-absent")).toEqual(EMPTY);

      await call("do16-expired", "write", "v", 200);
      await call("do16-expired", "cancelAlarm");
      await elapse(500);
      expect(await call<string | null>("do16-expired", "take")).toBeNull();
      expect(await dump("do16-expired")).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO17
  it(
    "lets exactly one of two concurrent takes have the value",
    async () => {
      await call("do17", "write", "challenge", 60_000);
      const results = await Promise.all([
        call<string | null>("do17", "take"),
        call<string | null>("do17", "take"),
      ]);
      expect(results.filter((r) => r === "challenge")).toHaveLength(1);
      expect(results.filter((r) => r === null)).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO18
  it(
    "swap from null writes the value with its TTL when no live entry is there, also once one has expired",
    async () => {
      expect(await call<boolean>("do18", "swap", null, "v", 1_000)).toBe(true);
      expect(await call<string | null>("do18", "read")).toBe("v");
      expect((await dump("do18")).alarm).not.toBeNull();
      await elapse(1_300);
      expect(await call<string | null>("do18", "read")).toBeNull();

      await call("do18-expired", "write", "old", 200);
      await call("do18-expired", "cancelAlarm");
      await elapse(500);
      expect(await call<boolean>("do18-expired", "swap", null, "new", 60_000)).toBe(true);
      expect(await guess("do18-expired")).toEqual({ value: "new", n: 1 });
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO19
  it(
    "swap from null on a live entry answers false and keeps its value, count and expiry",
    async () => {
      const name = "do19";
      await call(name, "write", "held", 1_000);
      await guess(name);
      const before = (await dump(name)).alarm;
      expect(await call<boolean>(name, "swap", null, "other", 60_000)).toBe(false);
      expect(await guess(name)).toEqual({ value: "held", n: 2 });
      expect((await dump(name)).alarm).toBe(before);
      await elapse(1_300);
      expect(await call<string | null>(name, "read")).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO20
  it(
    "swap from a value replaces only that value, restarts the count, and leaves an empty object empty",
    async () => {
      const name = "do20";
      await call(name, "write", "pending", 60_000);
      await guess(name);
      expect(await call<boolean>(name, "swap", "approved", "rejected", 60_000)).toBe(false);
      expect(await call<string | null>(name, "read")).toBe("pending");
      expect(await call<boolean>(name, "swap", "pending", "approved", 60_000)).toBe(true);
      expect(await guess(name)).toEqual({ value: "approved", n: 1 });

      expect(await call<boolean>("do20-absent", "swap", "pending", "approved", 60_000)).toBe(false);
      expect(await dump("do20-absent")).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO21
  it(
    "lets exactly one of ten concurrent swaps from one value win",
    async () => {
      await call("do21", "write", "pending", 60_000);
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          call<boolean>("do21", "swap", "pending", `decided-${i}`, 60_000),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      const winner = results.indexOf(true);
      expect(await call<string | null>("do21", "read")).toBe(`decided-${winner}`);

      const fromNull = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          call<boolean>("do21-null", "swap", null, `first-${i}`, 60_000),
        ),
      );
      expect(fromNull.filter(Boolean)).toHaveLength(1);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO22
  it.each([0, -1, Number.NaN, 1.5, MAX_TTL_MS + 1])(
    "swap refuses TTL %p and writes nothing",
    async (ms) => {
      const name = `do22-${String(ms)}`;
      const refused = await refusal(name, "swap", null, "v", ms);
      expect(refused.name).toBe("RangeError");
      expect(refused.message).not.toContain(name);
      expect(await dump(name)).toEqual(EMPTY);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO23
  it(
    "remove({ value }) deletes only the value it names; another value stays as it was",
    async () => {
      const name = "do23";
      await call(name, "write", "first", 60_000);
      await call(name, "write", "second", 60_000);
      await guess(name);
      const before = await dump(name);
      expect(await call<boolean>(name, "remove", { value: "first" })).toBe(false);
      expect(await dump(name)).toEqual(before);
      expect(await guess(name)).toEqual({ value: "second", n: 2 });

      expect(await call<boolean>(name, "remove", { value: "second" })).toBe(true);
      expect(await dump(name)).toEqual(EMPTY);
      expect(await call<boolean>("do23-absent", "remove", { value: "second" })).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO24
  it(
    "remove({ hits }) takes back that many hits, keeping the window's end, and deletes when none are left",
    async () => {
      const name = "do24";
      await call(name, "increment", 60_000);
      await call(name, "increment", 60_000);
      await call(name, "increment", 60_000);
      const before = await dump(name);
      expect(await call<boolean>(name, "remove", { hits: 2 })).toBe(true);
      expect(await call<number>(name, "count")).toBe(1);
      expect((await dump(name)).alarm).toBe(before.alarm);
      // The window's end has not moved: the next hit counts on from what was left.
      expect(await call<number>(name, "increment", 60_000)).toBe(2);

      expect(await call<boolean>(name, "remove", { hits: 5 })).toBe(true);
      expect(await dump(name)).toEqual(EMPTY);
      expect(await call<boolean>(name, "remove", { hits: 1 })).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO25
  it.each([
    ["no key", {}],
    ["both keys", { value: "v", hits: 1 }],
    ["a value that is not a string", { value: 1 }],
    ["zero hits", { hits: 0 }],
    ["a fraction of a hit", { hits: 1.5 }],
    ["hits that are not a number", { hits: "1" }],
    ["not an object", "v"],
    ["null", null],
  ])(
    "remove refuses %s and leaves the entry as it was",
    async (label, condition) => {
      const name = `do25-${label}`;
      await call(name, "write", "v", 60_000);
      const before = await dump(name);
      const refused = await refusal(name, "remove", condition);
      expect(["TypeError", "RangeError"]).toContain(refused.name);
      expect(refused.message).not.toContain(name);
      expect(await dump(name)).toEqual(before);
      expect(await call<string | null>(name, "read")).toBe("v");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the client passes a remove's condition to the object on a real binding",
    async () => {
      const at = { namespace: "ceremony", key: "acct_2" };
      await send(mf, { ...at, op: "write", args: ["old", 60_000] });
      await send(mf, { ...at, op: "write", args: ["new", 60_000] });
      const kept = await send(mf, { ...at, op: "remove", args: [{ value: "old" }] });
      expect(kept).toEqual({ ok: true, result: false });
      expect(await call<string | null>("ceremony:acct_2", "read")).toBe("new");
      const removed = await send(mf, { ...at, op: "remove", args: [{ value: "new" }] });
      expect(removed).toEqual({ ok: true, result: true });
      expect(await call<string | null>("ceremony:acct_2", "read")).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  // F-DO11
  it(
    "keeps its state across a restart on the same storage",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "coordination-store-"));
      persistDirs.push(dir);
      const first = await boot(dir);
      try {
        for (const op of ["increment", "increment"]) {
          const outcome = await send(first, { name: "do11-count", op, args: [60_000] });
          expect(outcome.ok).toBe(true);
        }
        const wrote = await send(first, {
          name: "do11-value",
          op: "write",
          args: ["kept", 60_000],
        });
        expect(wrote.ok).toBe(true);
      } finally {
        await first.dispose();
      }
      const second = await boot(dir);
      try {
        expect(await send(second, { name: "do11-count", op: "count", args: [] })).toEqual({
          ok: true,
          result: 2,
        });
        expect(await send(second, { name: "do11-value", op: "read", args: [] })).toEqual({
          ok: true,
          result: "kept",
        });
      } finally {
        await second.dispose();
      }
    },
    HOOK_TIMEOUT_MS,
  );
});
