import { render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import { Button } from "../src/ui/button";

import "./test-support/tailwind.css";

const idleCallback = globalThis.requestIdleCallback;

beforeAll(() => {
  // @ts-expect-error a browser without it is the case under test.
  delete globalThis.requestIdleCallback;
});

afterAll(() => {
  globalThis.requestIdleCallback = idleCallback;
});

const orbFetches = () =>
  performance.getEntriesByType("resource").filter((entry) => /\/ui\/orb\.tsx\b/.test(entry.name));

it("fetches the orb without an idle callback, and draws it the moment the button is busy", async () => {
  expect(typeof globalThis.requestIdleCallback).toBe("undefined");
  const [busy, setBusy] = createSignal(false);
  render(() => <Button busy={busy()}>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });
  expect(button.children).toHaveLength(0);

  await expect.poll(() => orbFetches().length, { timeout: 5000 }).toBe(1);
  await import("../src/ui/orb");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(button.children).toHaveLength(0);

  setBusy(true);
  flush();
  expect(button.firstElementChild?.tagName).toBe("CANVAS");
  expect(button.querySelector("span[aria-hidden]")).toBeNull();
  expect(orbFetches()).toHaveLength(1);
});
