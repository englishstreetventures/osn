import { cleanup, render, screen } from "@solidjs/testing-library";
import { expect, it } from "vitest";

import { Button } from "../src/ui/button";

import "./test-support/tailwind.css";

const orbFetches = () =>
  performance.getEntriesByType("resource").filter((entry) => /\/ui\/orb\.tsx\b/.test(entry.name));

const idle = () => new Promise((resolve) => requestIdleCallback(resolve, { timeout: 2500 }));

it("fetches the orb only for a busy button, and keeps its width while the orb arrives", async ({
  task,
}) => {
  const first = !task.result?.repeatCount;
  render(() => <Button>Save</Button>);
  await idle();
  expect(orbFetches()).toHaveLength(first ? 0 : 1);
  cleanup();

  const busyAt = performance.now();
  render(() => <Button busy>Creating…</Button>);
  const button = screen.getByRole("button", { name: "Creating…" });
  const mark = button.firstElementChild!;
  expect(mark.tagName).toBe(first ? "SPAN" : "CANVAS");
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  const waiting = button.getBoundingClientRect().width;
  const markBox = mark.getBoundingClientRect();
  expect([markBox.width, markBox.height]).toEqual([20, 20]);

  await expect.poll(() => button.querySelector("canvas"), { timeout: 5000 }).not.toBeNull();
  expect(button.firstElementChild?.tagName).toBe("CANVAS");
  expect(button.getBoundingClientRect().width).toBe(waiting);
  expect(orbFetches()).toHaveLength(1);
  expect(orbFetches().filter((entry) => entry.startTime >= busyAt)).toHaveLength(first ? 1 : 0);
});
