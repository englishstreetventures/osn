import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import ChecklistView from "../../src/components/ChecklistView";
import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetSettingsCache } from "../../src/lib/settings-store";
import { __resetTasksCache, setCachedTasks } from "../../src/lib/tasks-store";
import { taskRow, WEDDING } from "../test-support/checklist-server";

const at = (runAt: string | null) =>
  taskRow({ title: "Meet the florist", timeframeBucket: "day_of", runAt, runTimezone: "UTC" });

const row = () => screen.getByRole("button", { name: "Meet the florist" }).closest("li")!;

function reset() {
  cleanup();
  authFetch.mockReset();
  __resetTasksCache();
  __resetHostsCache();
  __resetEventsCache();
  __resetSettingsCache();
}

beforeEach(async () => {
  reset();
  authFetch.mockImplementation(async () => new Response("{}", { status: 500 }));
  await page.viewport(1280, 800);
});

afterEach(reset);

describe("a task's time on its row", () => {
  it("is the new one when the time changes under a row already drawn", async () => {
    setCachedTasks(WEDDING, [at("2099-06-20T14:30:00Z")]);
    render(() => <ChecklistView weddingId={WEDDING} canEdit />);
    await waitFor(() => expect(row()).toMatchTextContent(/No date · runs at 2:30\spm/i));
    const drawn = row();

    setCachedTasks(WEDDING, [at("2099-06-20T16:45:00Z")]);
    await waitFor(() => expect(row()).toMatchTextContent(/No date · runs at 4:45\spm/i));
    expect(row()).not.toMatchTextContent(/2:30/);
    expect(row()).toBe(drawn);

    setCachedTasks(WEDDING, [at(null)]);
    await waitFor(() => expect(row()).not.toMatchTextContent(/runs at/));
  });
});
