import { cleanup } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

import { closingMs, openingMs, primaryPointer } from "../test-support/dialog-pace";

afterEach(() => cleanup());

describe("a dialog's pace follows the input", () => {
  it("opens in 200ms and closes in 150ms with a mouse", async () => {
    expect(primaryPointer()).toBe("fine");
    expect(await openingMs()).toBe(200);
    expect(await closingMs()).toBe(150);
  });
});
