import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { createWelcomeBack, setReturningHousehold } from "../../src/components/returning-household";

afterEach(() => {
  setReturningHousehold(false);
});

describe("createWelcomeBack", () => {
  it("holds the server's choice until the hero has mounted, even when the household is already known", () => {
    setReturningHousehold(true);
    let welcomeBack!: () => boolean;
    let beforeMount = true;
    const dispose = createRoot((disposeRoot) => {
      welcomeBack = createWelcomeBack();
      beforeMount = welcomeBack();
      return disposeRoot;
    });
    flush();

    expect(beforeMount).toBe(false);
    expect(welcomeBack()).toBe(true);
    dispose();
  });

  it("follows the store after mount, both ways", () => {
    let welcomeBack!: () => boolean;
    const dispose = createRoot((disposeRoot) => {
      welcomeBack = createWelcomeBack();
      return disposeRoot;
    });
    flush();

    expect(welcomeBack()).toBe(false);
    setReturningHousehold(true);
    expect(welcomeBack()).toBe(true);
    setReturningHousehold(false);
    expect(welcomeBack()).toBe(false);
    dispose();
  });
});
