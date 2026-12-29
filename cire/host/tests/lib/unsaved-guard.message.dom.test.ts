import { afterEach, describe, expect, it, vi } from "vitest";

import { confirmNavigation, registerUnsavedGuard } from "../../src/lib/unsaved-guard";

let unregister: () => void = () => {};
afterEach(() => {
  unregister();
  vi.unstubAllGlobals();
});

function asked(options?: Parameters<typeof confirmNavigation>[0]): unknown {
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal("confirm", confirm);
  expect(confirmNavigation(options)).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  return confirm.mock.calls[0]![0];
}

describe("the words an unsaved guard asks with", () => {
  it("are the guard's own, read as it asks", () => {
    let open = "Ceremony";
    unregister = registerUnsavedGuard(
      () => true,
      undefined,
      () => `Leave ${open} without saving?`,
    );
    expect(asked()).toBe("Leave Ceremony without saving?");
    open = "Reception";
    expect(asked()).toBe("Leave Reception without saving?");
  });

  it("are today's for a guard that brings none", () => {
    unregister = registerUnsavedGuard(() => true);
    expect(asked()).toBe("You have unsaved invite changes. Leave without saving?");
  });

  it("are the caller's where it has some", () => {
    unregister = registerUnsavedGuard(
      () => true,
      undefined,
      () => "Leave the event?",
    );
    expect(asked({ message: "Leave the import?" })).toBe("Leave the import?");
  });
});
