import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEYS = { themeKey: "test.theme", hapticsKey: "test.haptics" };
const EVERY_NAME = ["commit", "reject", "pickup", "step", "dismiss"] as const;

async function load() {
  vi.resetModules();
  const { createPreferences } = await import("../../src/lib/theme");
  const { createHaptics } = await import("../../src/lib/haptics");
  const preferences = createPreferences(KEYS);
  const haptics = createHaptics({ enabled: preferences.hapticsEnabled, names: EVERY_NAME });
  return { ...haptics, ...preferences, createHaptics };
}

function mockEngine() {
  const engines = { built: [] as unknown[], destroyed: [] as number[], played: [] as number[] };
  vi.resetModules();
  vi.doMock("web-haptics", () => ({
    WebHaptics: class {
      readonly id: number;
      constructor(options: unknown) {
        this.id = engines.built.push(options) - 1;
      }
      trigger = () => {
        engines.played.push(this.id);
        return Promise.resolve();
      };
      destroy = () => {
        engines.destroyed.push(this.id);
      };
    },
  }));
  return engines;
}

let vibrate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  vibrate = vi.fn(() => true);
  Object.defineProperty(navigator, "vibrate", {
    configurable: true,
    writable: true,
    value: vibrate,
  });
});

afterEach(() => {
  vi.doUnmock("web-haptics");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("haptic", () => {
  it("fires nothing at all when haptics are off", async () => {
    const { haptic, setHapticsEnabled } = await load();
    setHapticsEnabled(false);
    flush();
    haptic("commit");
    haptic("reject");
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("gives each name its own pattern", async () => {
    const { haptic } = await load();
    const patterns = new Map<string, unknown>();
    for (const name of ["commit", "reject", "pickup", "step", "dismiss"] as const) {
      vibrate.mockClear();
      haptic(name);
      expect(vibrate).toHaveBeenCalledTimes(1);
      patterns.set(name, JSON.stringify(vibrate.mock.calls[0]?.[0]));
    }
    expect(new Set(patterns.values()).size).toBe(patterns.size);
  });

  it("keeps `commit` and `reject` distinguishable by length, not just by feel", async () => {
    const { haptic } = await load();
    const lengthOf = (name: "commit" | "reject") => {
      vibrate.mockClear();
      haptic(name);
      const pattern = vibrate.mock.calls[0]?.[0];
      expect(Array.isArray(pattern)).toBe(true);
      return (pattern as number[]).length;
    };
    expect(lengthOf("reject")).toBeGreaterThan(lengthOf("commit"));
  });

  it("plays nothing for a name the set was not made with", async () => {
    const { createHaptics } = await load();
    const three = createHaptics({ enabled: () => true, names: ["commit", "reject", "dismiss"] });
    three.haptic("pickup" as "commit");
    three.haptic("step" as "commit");
    expect(vibrate).not.toHaveBeenCalled();
    three.haptic("dismiss");
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("follows a live change to the preference", async () => {
    const { haptic, setHapticsEnabled } = await load();
    haptic("commit");
    expect(vibrate).toHaveBeenCalledTimes(1);
    setHapticsEnabled(false);
    flush();
    haptic("commit");
    expect(vibrate).toHaveBeenCalledTimes(1);
    setHapticsEnabled(true);
    flush();
    haptic("commit");
    expect(vibrate).toHaveBeenCalledTimes(2);
  });
});

describe("createHaptics", () => {
  it("keeps each set's engine its own, so one set's reset leaves another playing", async () => {
    const engines = mockEngine();
    const { createHaptics } = await import("../../src/lib/haptics");
    const one = createHaptics({ enabled: () => true, names: EVERY_NAME });
    const two = createHaptics({ enabled: () => true, names: EVERY_NAME });
    one.haptic("commit");
    two.haptic("commit");
    expect(engines.built).toHaveLength(2);
    one.resetHaptics();
    expect(engines.destroyed).toEqual([0]);
    two.haptic("reject");
    expect(engines.built).toHaveLength(2);
    expect(engines.played.at(-1)).toBe(1);
    two.resetHaptics();
  });
});

describe("the engine", () => {
  it("is built once per set, with no visible switch, and destroyed on reset", async () => {
    const engines = mockEngine();
    const { createHaptics } = await import("../../src/lib/haptics");
    const set = createHaptics({ enabled: () => true, names: EVERY_NAME });
    expect(engines.built).toEqual([]);
    set.haptic("commit");
    set.haptic("step");
    expect(engines.built).toEqual([{ showSwitch: false }]);
    set.resetHaptics();
    expect(engines.destroyed).toEqual([0]);
    set.haptic("commit");
    expect(engines.built).toHaveLength(2);
  });
});

describe("hapticsAvailable", () => {
  it("stays true where the Vibration API is absent, because the iOS fallback is not", async () => {
    vi.resetModules();
    vi.doMock("web-haptics", () => ({
      WebHaptics: class {
        static isSupported = false;
        trigger = () => Promise.resolve();
        destroy = () => {};
      },
    }));
    const { createHaptics } = await import("../../src/lib/haptics");
    const { haptic, hapticsAvailable, resetHaptics } = createHaptics({
      enabled: () => true,
      names: EVERY_NAME,
    });
    expect(hapticsAvailable()).toBe(true);
    expect(() => haptic("dismiss")).not.toThrow();
    resetHaptics();
  });
});
