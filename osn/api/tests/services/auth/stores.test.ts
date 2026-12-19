import { afterEach, describe, expect, it, vi } from "vitest";

import { duration } from "../../../src/lib/clock";
import {
  createInMemoryAccountCap,
  createInMemoryChallengeClaimStore,
  createInMemoryJtiStore,
} from "../../../src/services/auth/stores";

const T = 1_767_225_600_789;
const MINUTE = duration({ minutes: 1 });

afterEach(() => {
  vi.useRealTimers();
});

describe("createInMemoryAccountCap", () => {
  it("refuses until its window ends, and opens a new window at the millisecond it does", async () => {
    const cap = createInMemoryAccountCap(1, MINUTE);
    vi.setSystemTime(T);
    expect(await cap.check("acc")).toBe(true);
    vi.setSystemTime(T + 59_999);
    expect(await cap.check("acc")).toBe(false);
    vi.setSystemTime(T + 60_000);
    expect(await cap.check("acc")).toBe(true);
  });
});

describe("createInMemoryChallengeClaimStore", () => {
  it("refuses a second claim until its time is up, and allows it at the millisecond it is", async () => {
    const claims = createInMemoryChallengeClaimStore();
    vi.setSystemTime(T);
    expect(await claims.claim("nonce-edge", MINUTE)).toBe(true);
    vi.setSystemTime(T + 59_999);
    expect(await claims.claim("nonce-edge", MINUTE)).toBe(false);
    vi.setSystemTime(T + 60_000);
    expect(await claims.claim("nonce-edge", MINUTE)).toBe(true);
  });
});

describe("createInMemoryJtiStore", () => {
  it("still refuses a replay exactly its time after the first use, and forgets it a millisecond later", async () => {
    const jtis = createInMemoryJtiStore();
    vi.setSystemTime(T);
    expect(await jtis.consume("jti-edge", MINUTE)).toBe(true);
    vi.setSystemTime(T + 60_000);
    expect(await jtis.consume("jti-edge", MINUTE)).toBe(false);
    vi.setSystemTime(T + 60_001);
    expect(await jtis.consume("jti-edge", MINUTE)).toBe(true);
  });
});
