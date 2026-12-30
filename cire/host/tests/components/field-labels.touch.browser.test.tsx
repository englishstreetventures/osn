import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

import { DateField, turnsOf, WhoField } from "../test-support/labelled-fields";
import { settle } from "../test-support/picture-each";

beforeEach(async () => {
  await page.viewport(390, 844);
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});

afterEach(async () => {
  cleanup();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

async function tap(el: Element) {
  const box = el.getBoundingClientRect();
  const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  await settle();
}

describe.each([
  { field: "date", label: "Due", Draw: DateField, button: () => screen.getByRole("button") },
  { field: "people", label: "Who", Draw: WhoField, button: () => screen.getByRole("combobox") },
])("a tap on the label of a $field field", ({ label, Draw, button }) => {
  it("opens it once, and a second tap closes it and leaves it shut", async () => {
    render(() => <Draw />);
    const turns = turnsOf(button());
    await tap(screen.getByText(label));
    expect(turns()).toEqual(["true"]);
    await tap(screen.getByText(label));
    expect(turns()).toEqual(["true", "false"]);
  });
});
