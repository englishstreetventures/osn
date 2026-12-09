import { render, screen } from "@solidjs/testing-library";
import { afterAll, beforeAll, expect, it } from "vitest";
import { commands } from "vitest/browser";

import { Button } from "../src/ui/button";

import "./test-support/tailwind.css";

const ORB = "**/src/ui/orb.tsx*";

const requests = commands as unknown as {
  failRequests: (pattern: string) => Promise<void>;
  allowRequests: (pattern: string) => Promise<void>;
};

beforeAll(async () => {
  await requests.failRequests(ORB);
});

afterAll(async () => {
  await requests.allowRequests(ORB);
});

const orbFetches = () =>
  performance.getEntriesByType("resource").filter((entry) => /\/ui\/orb\.tsx\b/.test(entry.name));

it("keeps its label, its busy state and the orb's room when the orb fails to load", async () => {
  const fetched = orbFetches().length;
  render(() => <Button busy>Creating…</Button>);
  const button = screen.getByRole("button", { name: "Creating…" });
  const width = button.getBoundingClientRect().width;
  await expect.poll(() => orbFetches().length, { timeout: 5000 }).toBeGreaterThan(fetched);
  await new Promise((resolve) => requestIdleCallback(resolve, { timeout: 2500 }));
  await expect(import("@shared/ui/ui/orb")).rejects.toThrow(
    "Failed to fetch dynamically imported module",
  );
  expect(button.querySelector("canvas")).toBeNull();
  const mark = button.firstElementChild!;
  expect(mark.tagName).toBe("SPAN");
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  expect(button.getBoundingClientRect().width).toBe(width);
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.textContent).toBe("Creating…");
});

it("asks for the orb again when a later button is busy", async ({ task }) => {
  const first = !task.result?.repeatCount;
  const fetched = orbFetches().length;
  expect(fetched).toBeGreaterThan(0);
  await requests.allowRequests(ORB);
  render(() => <Button busy>Saving…</Button>);
  const button = screen.getByRole("button", { name: "Saving…" });
  expect(button.firstElementChild?.tagName).toBe(first ? "SPAN" : "CANVAS");
  await expect.poll(() => button.querySelector("canvas"), { timeout: 5000 }).not.toBeNull();
  await expect.poll(() => orbFetches().length, { timeout: 5000 }).toBe(fetched + (first ? 1 : 0));
});
