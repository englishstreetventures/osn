import { describe, expect, it, vi } from "vitest";

import { duration } from "../../src/lib/clock";
import {
  createInMemoryRecoveryLockoutStore,
  RECOVERY_LOCKOUT_THRESHOLD,
} from "../../src/lib/recovery-lockout-store";

describe("createInMemoryRecoveryLockoutStore", () => {
  it("locks after THRESHOLD failures and resets on success", async () => {
    const store = createInMemoryRecoveryLockoutStore();
    expect(await store.status("acc_a")).toEqual({ status: "open", failures: 0 });
    for (let i = 0; i < RECOVERY_LOCKOUT_THRESHOLD; i++) {
      // eslint-disable-next-line no-await-in-loop -- sequential
      await store.recordFailure("acc_a");
    }
    expect(await store.status("acc_a")).toEqual({
      status: "locked",
      failures: RECOVERY_LOCKOUT_THRESHOLD,
    });
    await store.reset("acc_a", RECOVERY_LOCKOUT_THRESHOLD);
    expect(await store.status("acc_a")).toEqual({ status: "open", failures: 0 });
  });

  it("reset takes back only the failures its caller read; one recorded since stands", async () => {
    const store = createInMemoryRecoveryLockoutStore();
    await store.recordFailure("acc_a");
    await store.recordFailure("acc_a");
    expect(await store.status("acc_a")).toEqual({ status: "open", failures: 2 });
    await store.recordFailure("acc_a");
    await store.reset("acc_a", 2);
    expect(await store.status("acc_a")).toEqual({ status: "open", failures: 1 });
    expect(await store.recordFailure("acc_a")).toBe(2);
  });

  it("recordFailure returns the running count", async () => {
    const store = createInMemoryRecoveryLockoutStore();
    expect(await store.recordFailure("acc_a")).toBe(1);
    expect(await store.recordFailure("acc_a")).toBe(2);
  });

  it("isolates counters per account", async () => {
    const store = createInMemoryRecoveryLockoutStore();
    for (let i = 0; i < RECOVERY_LOCKOUT_THRESHOLD; i++) {
      // eslint-disable-next-line no-await-in-loop -- sequential
      await store.recordFailure("acc_a");
    }
    expect(await store.status("acc_a")).toMatchObject({ status: "locked" });
    expect(await store.status("acc_b")).toEqual({ status: "open", failures: 0 });
  });

  it("stays locked until the window's last millisecond, and opens at its end", async () => {
    const store = createInMemoryRecoveryLockoutStore({ lockout: duration({ seconds: 1 }) });
    vi.useFakeTimers({ toFake: ["Date", "Temporal"] });
    try {
      vi.setSystemTime(1_000_000);
      for (let i = 0; i < RECOVERY_LOCKOUT_THRESHOLD; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential
        await store.recordFailure("acc_a");
      }
      vi.setSystemTime(1_000_000 + 999);
      expect(await store.status("acc_a")).toMatchObject({ status: "locked" });
      vi.setSystemTime(1_000_000 + 1_000);
      expect(await store.status("acc_a")).toEqual({ status: "open", failures: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires the lockout window (TTL expiry)", async () => {
    const store = createInMemoryRecoveryLockoutStore({ lockout: duration({ seconds: 1 }) });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      for (let i = 0; i < RECOVERY_LOCKOUT_THRESHOLD; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential
        await store.recordFailure("acc_a");
      }
      expect(await store.status("acc_a")).toMatchObject({ status: "locked" });
      vi.setSystemTime(1_000_000 + 2_000);
      expect(await store.status("acc_a")).toEqual({ status: "open", failures: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});
