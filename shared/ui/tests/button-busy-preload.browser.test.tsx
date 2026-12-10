import { render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { expect, it } from "vitest";

import { Button } from "../src/ui/button";

import "./test-support/tailwind.css";

const orbFetches = () =>
  performance.getEntriesByType("resource").filter((entry) => /\/ui\/orb\.tsx\b/.test(entry.name));

it("fetches the orb for a button that can be busy, and draws it the moment it is", async () => {
  const [busy, setBusy] = createSignal(false);
  render(() => <Button busy={busy()}>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });
  expect(button.children).toHaveLength(0);

  await expect.poll(() => orbFetches().length, { timeout: 5000 }).toBe(1);
  await import("../src/ui/orb");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(button.children).toHaveLength(0);
  expect(button.hasAttribute("aria-busy")).toBe(false);

  setBusy(true);
  flush();
  expect(button.firstElementChild?.tagName).toBe("CANVAS");
  expect(button.querySelector("span[aria-hidden]")).toBeNull();
  expect(orbFetches()).toHaveLength(1);
});
