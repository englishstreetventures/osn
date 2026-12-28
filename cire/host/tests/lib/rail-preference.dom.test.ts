import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RAIL_PREFERENCE_KEY,
  readRailChoice,
  writeRailChoice,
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

function writesNothingLoudly(): void {
  for (const choice of ["collapsed", "expanded", null] as const) {
    expect(() => writeRailChoice(choice)).not.toThrow();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  globalThis.localStorage.removeItem(RAIL_PREFERENCE_KEY);
});

describe("rail-preference", () => {
  it("reads no choice, and writes nothing, when reaching storage throws", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    expect(readRailChoice()).toBeNull();
    writesNothingLoudly();
  });

  it("reads no choice when there is no storage at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readRailChoice()).toBeNull();
    writesNothingLoudly();
  });

  it("reads no choice when a read throws", () => {
    storageThatThrows(["getItem"]);
    expect(readRailChoice()).toBeNull();
  });

  it("swallows a failed write, whatever the choice", () => {
    storageThatThrows(["setItem", "removeItem"], "collapsed");
    expect(readRailChoice()).toBe("collapsed");
    writesNothingLoudly();
  });

  it("reads back each choice it writes", () => {
    for (const choice of ["collapsed", "expanded"] as const) {
      writeRailChoice(choice);
      expect(readRailChoice()).toBe(choice);
    }
  });

  it("reads no choice for any stored value but the two it writes", () => {
    for (const stale of ["true", "1", "Collapsed", "open", ""]) {
      globalThis.localStorage.setItem(RAIL_PREFERENCE_KEY, stale);
      expect(readRailChoice(), `stored ${JSON.stringify(stale)}`).toBeNull();
    }
  });

  it("forgets the choice when it is taken back", () => {
    writeRailChoice("collapsed");
    writeRailChoice(null);
    expect(readRailChoice()).toBeNull();
    expect(globalThis.localStorage.getItem(RAIL_PREFERENCE_KEY)).toBeNull();
  });
});
