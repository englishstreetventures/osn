import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hasSeenImportHelp,
  markImportHelpSeen,
  resetImportHelpSeen,
} from "../../src/lib/import-help";

afterEach(() => {
  resetImportHelpSeen();
  vi.restoreAllMocks();
});

describe("import-help", () => {
  it("starts unseen, and stays seen once marked", () => {
    expect(hasSeenImportHelp()).toBe(false);
    markImportHelpSeen();
    expect(hasSeenImportHelp()).toBe(true);
  });

  it("shares one bit across both sheets", () => {
    markImportHelpSeen();
    expect(hasSeenImportHelp()).toBe(true);
    resetImportHelpSeen();
    expect(hasSeenImportHelp()).toBe(false);
  });

  it("reports 'not seen' rather than throwing when storage is unavailable", () => {
    vi.spyOn(globalThis.localStorage, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(hasSeenImportHelp()).toBe(false);
  });

  it("swallows a failed write", () => {
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => markImportHelpSeen()).not.toThrow();
  });
});
