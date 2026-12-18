import { describe, expect, it, vi } from "vitest";

import { CEREMONY_STORE_MAX, createInMemoryCeremonyStore } from "../../src/lib/ceremony-store";
import { now, duration } from "../../src/lib/clock";
import { createDurableCeremonyStore } from "../../src/lib/coordination/durable";
import { createFakeNamespace } from "../helpers/coordination-namespace";

interface Entry {
  challenge: string;
  attempts: number;
  expiresAt: number;
}

const entry = (challenge: string, attempts = 0): Entry => ({
  challenge,
  attempts,
  expiresAt: now().epochMilliseconds + 60_000,
});

describe("createInMemoryCeremonyStore", () => {
  it("get returns null for unknown / deleted keys", async () => {
    const store = createInMemoryCeremonyStore<Entry>("reg_challenge");
    expect(await store.get("ghost")).toBe(null);
    await store.set("k", entry("c"), duration({ minutes: 1 }));
    await store.delete("k");
    expect(await store.get("k")).toBe(null);
  });

  it("expires entries past ttlMs (TTL expiry)", async () => {
    const store = createInMemoryCeremonyStore<Entry>("login_challenge");
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      await store.set("k", entry("c"), duration({ seconds: 1 }));
      expect(await store.get("k")).toMatchObject({ challenge: "c" });
      vi.setSystemTime(1_000_000 + 1_000);
      expect(await store.get("k")).toBe(null);
      vi.setSystemTime(1_000_000 + 2_000);
      expect(await store.get("k")).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sweeps expired entries on set at most once per debounce window", async () => {
    const onEntryDelta = vi.fn();
    const store = createInMemoryCeremonyStore<Entry>("login_challenge", { onEntryDelta });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      await store.set("stale", entry("s"), duration({ seconds: 1 }));

      vi.setSystemTime(1_000_000 + 5_000);
      await store.set("fresh1", entry("f1"), duration({ minutes: 1 }));
      expect(onEntryDelta).not.toHaveBeenCalledWith(-1, "login_challenge");

      vi.setSystemTime(1_000_000 + 40_000);
      await store.set("fresh2", entry("f2"), duration({ minutes: 1 }));
      expect(onEntryDelta).toHaveBeenCalledWith(-1, "login_challenge");
      expect(await store.get("stale")).toBe(null);
      expect(await store.get("fresh1")).not.toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sweeps on the set exactly the debounce window after the last sweep, and not a millisecond before", async () => {
    const onEntryDelta = vi.fn();
    const store = createInMemoryCeremonyStore<Entry>("login_challenge", { onEntryDelta });
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    try {
      vi.setSystemTime(1_000_000);
      await store.set("stale", entry("s"), duration({ seconds: 1 }));

      vi.setSystemTime(1_000_000 + 29_999);
      await store.set("fresh1", entry("f1"), duration({ minutes: 1 }));
      expect(onEntryDelta).not.toHaveBeenCalledWith(-1, "login_challenge");

      vi.setSystemTime(1_000_000 + 30_000);
      await store.set("fresh2", entry("f2"), duration({ minutes: 1 }));
      expect(onEntryDelta).toHaveBeenCalledWith(-1, "login_challenge");
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries an updated attempts counter across set/get (attempts carry-over)", async () => {
    const store = createInMemoryCeremonyStore<Entry>("pending_totp_enroll");
    await store.set("k", entry("c", 0), duration({ minutes: 1 }));
    const first = (await store.get("k"))!;
    await store.set("k", { ...first, attempts: first.attempts + 1 }, duration({ minutes: 1 }));
    expect((await store.get("k"))!.attempts).toBe(1);
  });

  it("bounds the map to CEREMONY_STORE_MAX entries", async () => {
    const store = createInMemoryCeremonyStore<Entry>("cross_device");
    for (let i = 0; i < CEREMONY_STORE_MAX + 5; i++) {
      // eslint-disable-next-line no-await-in-loop -- sequential insert
      await store.set(`k${i}`, entry(`c${i}`), duration({ minutes: 1 }));
    }
    expect(await store.get("k0")).toBe(null);
    expect(await store.get(`k${CEREMONY_STORE_MAX + 4}`)).not.toBe(null);
  });

  it("evicts expired entries before FIFO-dropping live ones on a cap breach", async () => {
    const onEntryDelta = vi.fn();
    const store = createInMemoryCeremonyStore<Entry>("cross_device", { onEntryDelta });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const shortIndices = new Set([100, 5_000, 9_000]);
      for (let i = 0; i < CEREMONY_STORE_MAX + 1; i++) {
        if (shortIndices.has(i)) {
          // eslint-disable-next-line no-await-in-loop -- sequential insert
          await store.set(`short-${i}`, entry(`s${i}`), duration({ seconds: 1 }));
        } else {
          // eslint-disable-next-line no-await-in-loop -- sequential insert
          await store.set(`live-${i}`, entry(`l${i}`), duration({ minutes: 10 }));
        }
      }
      expect(onEntryDelta).not.toHaveBeenCalledWith(-1, "cross_device");

      vi.setSystemTime(1_000_000 + 5_000);
      await store.set("extra", entry("x"), duration({ minutes: 10 }));

      const evictions = onEntryDelta.mock.calls.filter(
        ([delta, ns]) => delta === -1 && ns === "cross_device",
      );
      expect(evictions).toHaveLength(3);
      for (const i of shortIndices) {
        // eslint-disable-next-line no-await-in-loop -- sequential read
        expect(await store.get(`short-${i}`)).toBe(null);
      }
      expect(await store.get("live-0")).toMatchObject({ challenge: "l0" });
      expect(await store.get("extra")).toMatchObject({ challenge: "x" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("emits op + entry-delta observer hooks", async () => {
    const onOp = vi.fn();
    const onEntryDelta = vi.fn();
    const store = createInMemoryCeremonyStore<Entry>("reg_challenge", { onOp, onEntryDelta });
    await store.set("k", entry("c"), duration({ minutes: 1 }));
    await store.get("k");
    await store.delete("k");
    expect(onOp).toHaveBeenCalledWith("set", "reg_challenge");
    expect(onEntryDelta).toHaveBeenCalledWith(1, "reg_challenge");
    expect(onEntryDelta).toHaveBeenCalledWith(-1, "reg_challenge");
    expect(onOp.mock.calls).toEqual([
      ["set", "reg_challenge"],
      ["get", "reg_challenge"],
      ["delete", "reg_challenge"],
    ]);
    expect(onEntryDelta.mock.calls).toEqual([
      [1, "reg_challenge"],
      [-1, "reg_challenge"],
    ]);
  });
});

describe("CeremonyStore.consume — first consumer wins", () => {
  it("memory: exactly one of two racing claims wins", async () => {
    const store = createInMemoryCeremonyStore<Entry>("recovery_disown");
    await store.set("k", entry("c"), duration({ minutes: 1 }));
    const results = await Promise.all([store.consume("k"), store.consume("k")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.get("k")).toBe(null);
  });

  it("an absent key is not a claim", async () => {
    const store = createInMemoryCeremonyStore<Entry>("recovery_disown");
    expect(await store.consume("nothing-here")).toBe(false);
  });

  it("memory: an expired entry is removed but wins nothing", async () => {
    const store = createInMemoryCeremonyStore<Entry>("recovery_disown");
    await store.set("k", entry("c"), duration({ milliseconds: 1 }));
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(50);
      expect(await store.consume("k")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("CeremonyStore.guess and take", () => {
  it("counts nothing, and stores nothing, when there is no live entry", async () => {
    const store = createInMemoryCeremonyStore<Entry>("pending_totp_enroll");
    expect(await store.guess("ghost")).toEqual({ value: null, n: 0 });
    expect(await store.get("ghost")).toBe(null);
    await store.set("k", entry("c"), duration({ milliseconds: 1 }));
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(50);
      expect(await store.guess("k")).toEqual({ value: null, n: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts each guess on the entry and answers the value with the count", async () => {
    const store = createInMemoryCeremonyStore<Entry>("pending_totp_enroll");
    await store.set("k", entry("c"), duration({ minutes: 1 }));
    const results = await Promise.all([store.guess("k"), store.guess("k"), store.guess("k")]);
    expect(results.map((r) => r.n).toSorted()).toEqual([1, 2, 3]);
    expect(results.every((r) => r.value?.challenge === "c")).toBe(true);
  });

  it("set restarts the count; delete and consume clear it with the entry", async () => {
    const store = createInMemoryCeremonyStore<Entry>("pending_totp_enroll");
    await store.set("k", entry("first"), duration({ minutes: 1 }));
    await store.guess("k");
    await store.guess("k");
    await store.set("k", entry("second"), duration({ minutes: 1 }));
    expect(await store.guess("k")).toMatchObject({ value: { challenge: "second" }, n: 1 });

    await store.delete("k");
    await store.set("k", entry("third"), duration({ minutes: 1 }));
    expect((await store.guess("k")).n).toBe(1);

    expect(await store.consume("k")).toBe(true);
    await store.set("k", entry("fourth"), duration({ minutes: 1 }));
    expect((await store.guess("k")).n).toBe(1);
  });

  it("take answers the live value once and removes it", async () => {
    const store = createInMemoryCeremonyStore<Entry>("login_challenge");
    await store.set("k", entry("c"), duration({ minutes: 1 }));
    const results = await Promise.all([store.take("k"), store.take("k")]);
    expect(results.filter((r) => r?.challenge === "c")).toHaveLength(1);
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(await store.get("k")).toBe(null);
    expect(await store.take("absent")).toBe(null);
  });

  it("take answers null for an expired entry", async () => {
    const store = createInMemoryCeremonyStore<Entry>("login_challenge");
    await store.set("k", entry("c"), duration({ milliseconds: 1 }));
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(50);
      expect(await store.take("k")).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe.each([
  ["memory", () => createInMemoryCeremonyStore<Entry>("cross_device")],
  [
    "durable_object",
    () => createDurableCeremonyStore<Entry>(createFakeNamespace().ns, "cross_device", vi.fn()),
  ],
] as const)("CeremonyStore.swap (%s)", (_backend, build) => {
  it("from null writes where nothing is live, and keeps a live entry and its count", async () => {
    const store = build();
    const first = entry("first");
    expect(await store.swap("k", null, first, duration({ minutes: 1 }))).toBe(true);
    expect(await store.get("k")).toEqual(first);
    await store.guess("k");
    expect(await store.swap("k", null, entry("second"), duration({ minutes: 1 }))).toBe(false);
    expect(await store.guess("k")).toEqual({ value: first, n: 2 });
  });

  it("from a value get answered replaces only that value, and restarts the count", async () => {
    const store = build();
    await store.set("k", entry("pending"), duration({ minutes: 1 }));
    await store.guess("k");
    const read = await store.get("k");
    const decided = entry("decided");
    expect(await store.swap("k", entry("other"), decided, duration({ minutes: 1 }))).toBe(false);
    expect(await store.swap("k", read, decided, duration({ minutes: 1 }))).toBe(true);
    expect(await store.guess("k")).toEqual({ value: decided, n: 1 });
    expect(await store.swap("k", read, entry("late"), duration({ minutes: 1 }))).toBe(false);
    expect(await store.swap("absent", read, decided, duration({ minutes: 1 }))).toBe(false);
    expect(await store.get("absent")).toBeNull();
  });

  it("lets exactly one of several swaps from one value win", async () => {
    const store = build();
    await store.set("k", entry("pending"), duration({ minutes: 1 }));
    const read = await store.get("k");
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        store.swap("k", read, entry(`decided-${i}`), duration({ minutes: 1 })),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe.each([
  ["memory", () => createInMemoryCeremonyStore<Entry>("pending_email_change")],
  [
    "durable_object",
    () =>
      createDurableCeremonyStore<Entry>(createFakeNamespace().ns, "pending_email_change", vi.fn()),
  ],
] as const)("CeremonyStore.delete and consume with the value read (%s)", (_backend, build) => {
  it("consume leaves a value written since, with its count, and wins nothing", async () => {
    const store = build();
    await store.set("k", entry("guessed"), duration({ minutes: 1 }));
    const { value: read } = await store.guess("k");
    const fresh = entry("fresh");
    await store.set("k", fresh, duration({ minutes: 1 }));
    await store.guess("k");
    expect(await store.consume("k", read!)).toBe(false);
    expect(await store.guess("k")).toEqual({ value: fresh, n: 2 });
  });

  it("consume removes the value it read, and wins", async () => {
    const store = build();
    await store.set("k", entry("guessed"), duration({ minutes: 1 }));
    const { value: read } = await store.guess("k");
    expect(await store.consume("k", read!)).toBe(true);
    expect(await store.guess("k")).toEqual({ value: null, n: 0 });
    expect(await store.consume("k", read!)).toBe(false);
  });

  it("leaves a value written since, with its count", async () => {
    const store = build();
    await store.set("k", entry("completed"), duration({ minutes: 1 }));
    const { value: read } = await store.guess("k");
    const fresh = entry("fresh");
    await store.set("k", fresh, duration({ minutes: 1 }));
    await store.guess("k");
    await store.delete("k", read!);
    expect(await store.guess("k")).toEqual({ value: fresh, n: 2 });
  });

  it("removes the value it read, with its count", async () => {
    const store = build();
    await store.set("k", entry("completed"), duration({ minutes: 1 }));
    const { value: read } = await store.guess("k");
    await store.delete("k", read!);
    expect(await store.guess("k")).toEqual({ value: null, n: 0 });
  });
});
