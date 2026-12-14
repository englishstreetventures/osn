import { cleanup } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { cdp } from "vitest/browser";

import "../../src/styles/global.css";

import { closingMs, openingMs, primaryPointer } from "../test-support/dialog-pace";

afterEach(() => cleanup());

describe("a dialog's pace follows the input", () => {
  it("opens on Modal's own defaults on touch, and closes in the same 150ms as a mouse", async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      expect(primaryPointer()).toBe("coarse");
      expect(await openingMs()).toBe(350);
      expect(await closingMs()).toBe(150);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});
