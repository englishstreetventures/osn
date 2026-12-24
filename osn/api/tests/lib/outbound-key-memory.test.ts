import { afterEach, describe, expect, it, vi } from "vitest";

import { now } from "../../src/lib/clock";
import type { PublishedArcKey } from "../../src/lib/outbound-arc";
import {
  ABSENT_KEY_HELD,
  ABSENT_MEMORY_MAX,
  createOutboundKeyMemory,
  FOUND_KEY_HELD,
  READ_SHARED,
} from "../../src/lib/outbound-key-memory";

const KEY: PublishedArcKey = {
  kty: "EC",
  crv: "P-256",
  x: "x",
  y: "y",
  kid: "k.1.m",
  alg: "ES256",
  use: "sig",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const counting = (key: PublishedArcKey | null) => {
  const reads = { count: 0 };
  return { reads, read: async () => (reads.count++, key) };
};

describe("osn-api's key memory", () => {
  it("lets a new ask read when the read it would share has run past five seconds", async () => {
    const memory = createOutboundKeyMemory();
    const start = now().epochMilliseconds;
    vi.setSystemTime(start);
    void memory.answer("k.1", () => new Promise<PublishedArcKey | null>(() => {}), true);
    vi.setSystemTime(start + READ_SHARED.total("milliseconds"));
    const { reads, read } = counting(KEY);
    expect(await memory.answer("k.1", read, true)).toEqual({ key: KEY, read: true, full: false });
    expect(reads.count).toBe(1);
    expect(await memory.answer("k.1", read, true)).toEqual({ key: KEY, read: false, full: false });
  });

  it("holds a key found however many absences fill their own map", async () => {
    const memory = createOutboundKeyMemory();
    vi.setSystemTime(now().epochMilliseconds);
    const none = counting(null);
    for (let i = 0; i < ABSENT_MEMORY_MAX * 2; i++) {
      // eslint-disable-next-line no-await-in-loop -- one ask at a time
      await memory.answer(`absent.${i}`, none.read, true);
    }
    const { reads, read } = counting(KEY);
    await memory.answer("k.1", read, true);
    await memory.answer("k.1", read, true);
    expect(reads.count).toBe(1);
    const before = none.reads.count;
    await memory.answer(`absent.${ABSENT_MEMORY_MAX * 2 - 1}`, none.read, true);
    expect(none.reads.count).toBe(before + 1);
    await memory.answer("absent.0", none.read, true);
    expect(none.reads.count).toBe(before + 1);
  });

  it("answers an absence from memory until thirty seconds from its read, and reads again then", async () => {
    const memory = createOutboundKeyMemory();
    const start = 1_767_225_600_789;
    vi.setSystemTime(start);
    const { reads, read } = counting(null);
    await memory.answer("k.gone", read, true);
    vi.setSystemTime(start + ABSENT_KEY_HELD.total("milliseconds") - 1);
    expect(await memory.answer("k.gone", read, true)).toEqual({
      key: null,
      read: false,
      full: false,
    });
    vi.setSystemTime(start + 30_000);
    expect(await memory.answer("k.gone", read, true)).toEqual({
      key: null,
      read: true,
      full: false,
    });
    expect(reads.count).toBe(2);
  });

  it("never holds an absence it was not asked to", async () => {
    const memory = createOutboundKeyMemory();
    const { reads, read } = counting(null);
    await memory.answer("k.1", read, false);
    await memory.answer("k.1", read, false);
    expect(reads.count).toBe(2);
    expect(memory.held("k.1")).toBeUndefined();
  });

  it("counts a key's minute from when its read started", async () => {
    const memory = createOutboundKeyMemory();
    const start = now().epochMilliseconds;
    vi.setSystemTime(start);
    let reads = 0;
    await memory.answer(
      "k.1",
      async () => {
        reads++;
        vi.setSystemTime(start + 10_000);
        return KEY;
      },
      true,
    );
    vi.setSystemTime(start + FOUND_KEY_HELD.total("milliseconds") - 1);
    expect(memory.held("k.1")).toEqual({ key: KEY });
    vi.setSystemTime(start + FOUND_KEY_HELD.total("milliseconds"));
    expect(memory.held("k.1")).toBeUndefined();
    expect(reads).toBe(1);
  });
});
