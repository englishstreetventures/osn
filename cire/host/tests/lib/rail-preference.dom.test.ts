import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RAIL_PREFERENCE_KEY,
  readRailCollapsed,
  writeRailCollapsed,
} from "../../src/lib/rail-preference";

const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function storageThatThrows(
  methods: readonly ("getItem" | "setItem" | "removeItem")[],
  stored: string | null = null,
): void {
  const fail = (name: string) => () => {
    throw new DOMException(`${name} refused`, "SecurityError");
  };
  vi.stubGlobal("localStorage", {
    getItem: methods.includes("getItem") ? fail("getItem") : () => stored,
    setItem: methods.includes("setItem") ? fail("setItem") : () => {},
    removeItem: methods.includes("removeItem") ? fail("removeItem") : () => {},
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  globalThis.localStorage.removeItem(RAIL_PREFERENCE_KEY);
});

describe("rail-preference", () => {
  it("reads expanded, and writes nothing, when reaching storage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    expect(readRailCollapsed()).toBe(false);
    expect(() => writeRailCollapsed(true)).not.toThrow();
    expect(() => writeRailCollapsed(false)).not.toThrow();
  });

  it("reads expanded when there is no storage at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readRailCollapsed()).toBe(false);
    expect(() => writeRailCollapsed(true)).not.toThrow();
    expect(() => writeRailCollapsed(false)).not.toThrow();
  });

  it("reads expanded when a read throws", () => {
    storageThatThrows(["getItem"]);
    expect(readRailCollapsed()).toBe(false);
  });

  it("swallows a failed write in either direction", () => {
    storageThatThrows(["setItem", "removeItem"], "collapsed");
    expect(readRailCollapsed()).toBe(true);
    expect(() => writeRailCollapsed(true)).not.toThrow();
    expect(() => writeRailCollapsed(false)).not.toThrow();
  });

  it("reads expanded for any stored value but the one it writes", () => {
    for (const stale of ["true", "1", "Collapsed", "expanded", ""]) {
      globalThis.localStorage.setItem(RAIL_PREFERENCE_KEY, stale);
      expect(readRailCollapsed(), `stored ${JSON.stringify(stale)}`).toBe(false);
    }
  });

  it("forgets the choice when the rail is expanded again", () => {
    writeRailCollapsed(true);
    writeRailCollapsed(false);
    expect(readRailCollapsed()).toBe(false);
    expect(globalThis.localStorage.getItem(RAIL_PREFERENCE_KEY)).toBeNull();
  });
});
