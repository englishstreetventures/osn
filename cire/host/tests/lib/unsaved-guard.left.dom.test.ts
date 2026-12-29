import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { overviewRoute } from "../../src/lib/dashboard-route";
import { confirmNavigation, registerUnsavedGuard } from "../../src/lib/unsaved-guard";

const confirm = vi.fn(() => true);
const left = vi.fn();
let dirty = true;
let unregister: () => void;

beforeEach(() => {
  confirm.mockReset().mockReturnValue(true);
  left.mockReset();
  dirty = true;
  vi.stubGlobal("confirm", confirm);
  unregister = registerUnsavedGuard(
    () => dirty,
    (next) => next.module === "invite",
    undefined,
    left,
  );
});

afterEach(() => {
  unregister();
  vi.unstubAllGlobals();
});

describe("a form is told that its page is being left", () => {
  it("as the host says yes, before the answer goes back to who asked", () => {
    expect(confirmNavigation()).toBe(true);
    expect(left).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("with no question, when it holds nothing unsaved", () => {
    dirty = false;
    expect(confirmNavigation({ next: overviewRoute("wed_a") })).toBe(true);
    expect(left).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("and not when the host stays, or goes to a page it stays mounted on", () => {
    confirm.mockReturnValue(false);
    expect(confirmNavigation()).toBe(false);
    const kept = { ...overviewRoute("wed_a"), module: "invite", sub: "style" } as const;
    expect(confirmNavigation({ next: kept })).toBe(true);
    dirty = false;
    expect(confirmNavigation({ next: kept })).toBe(true);
    expect(left).not.toHaveBeenCalled();
  });

  it("also after the form before it goes, which was drawn first", () => {
    const before = registerUnsavedGuard(() => false);
    const after = registerUnsavedGuard(() => true, undefined, undefined, left);
    before();
    expect(confirmNavigation()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(left).toHaveBeenCalledTimes(1);
    after();
  });

  it("nor once it is unregistered", () => {
    unregister();
    expect(confirmNavigation()).toBe(true);
    expect(left).not.toHaveBeenCalled();
  });
});
