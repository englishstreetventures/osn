import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page } from "vitest/browser";

import "../../src/styles/global.css";

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { createChecklistServer, taskRow, WEDDING } from "../test-support/checklist-server";

let server: ReturnType<typeof createChecklistServer>;
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: string, init?: RequestInit) => server.authFetch(url, init),
  }),
}));

beforeEach(async () => {
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
  server = createChecklistServer([taskRow({ dueAt: "2098-06-20" })]);
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});

afterEach(async () => {
  cleanup();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

describe("a tap on Add task", () => {
  it("opens the form and leaves its fields alone, so no keyboard covers it", async () => {
    await page.viewport(390, 844);
    render(() => <ChecklistView weddingId={WEDDING} canEdit={true} />);
    const box = (await screen.findByRole("button", { name: "Add task" })).getBoundingClientRect();
    const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const form = await screen.findByRole("form", { name: "Add a task" });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(form.contains(document.activeElement)).toBe(false);
  });
});
