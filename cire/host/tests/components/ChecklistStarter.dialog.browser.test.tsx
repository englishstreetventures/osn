import { cleanup, screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetEventsCache } from "../../src/lib/events-store";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetVendorsCache } from "../../src/lib/vendors-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureEach } from "../test-support/picture-each";
import { resetViewCaches } from "../test-support/view-caches";

const ITEMS = [
  ["agree-budget", "Agree on an overall budget", "12m", "2098-06-19"],
  ["book-venues", "Visit and book your venues", "12m", "2098-06-19"],
  ["send-invitations", "Send your invitations", "3m", "2099-03-21"],
  ["confirm-numbers", "Confirm final guest numbers with suppliers", "1m", "2099-05-20"],
] as const;

async function openStarter(countsFrom: string | null, weddingMonth: string | null) {
  routeFetch(authFetch, { settings: { wedding: { weddingMonth, weddingDate: null } } });
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown) => {
    if (!String(input).endsWith("/tasks/templates/starter")) return routed(input);
    const items = ITEMS.map(([key, title, timeframeBucket, dueAt]) => ({
      key,
      title,
      timeframeBucket,
      dueAt: countsFrom && dueAt,
      state: "new",
    }));
    return new Response(
      JSON.stringify({
        preview: { templateId: "starter", countsFrom, weddingDate: countsFrom, items },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  });
  await page.viewport(1280, 800);
  renderOrganiserPage({ module: "checklist", sub: "" });
  await userEvent.click(
    await screen.findByRole("button", { name: "Preview the starter checklist" }),
  );
  const dialog = await screen.findByRole("dialog", { name: "Starter checklist" });
  await within(dialog).findByRole("checkbox", { name: /Send your invitations/ });
  return dialog;
}

beforeEach(() => {
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
});

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetEventsCache();
  __resetTasksCache();
  __resetVendorsCache();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
});

for (const [name, countsFrom, month, dates, says] of [
  [
    "counting",
    "2099-06-19",
    "2099-06",
    4,
    /before the first event in or after your wedding month\./,
  ],
  [
    "counting-from-an-event",
    "2099-06-19",
    null,
    4,
    /before your first event\. Set your wedding month in Settings/,
  ],
  [
    "nothing-to-count-from",
    null,
    null,
    0,
    /before the first event in or after your wedding month\./,
  ],
] as const) {
  it(`says what its dates count from inside the screen, on a phone and a computer: ${name}`, async () => {
    const dialog = await openStarter(countsFrom, month);
    expect(within(dialog).getByText(/^Each task is due/).textContent).toMatch(says);
    expect(within(dialog).queryAllByText(/^due 20/)).toHaveLength(dates);
    expect(within(dialog).queryAllByText(/^Set your wedding month in Settings/)).toHaveLength(
      countsFrom === null ? 1 : 0,
    );
    for (const width of [390, 1280]) {
      await page.viewport(width, 844);
      const at = dialog.getBoundingClientRect();
      expect(at.left, `${width}px left`).toBeGreaterThanOrEqual(0);
      expect(at.right, `${width}px right`).toBeLessThanOrEqual(width);
      expect(at.bottom, `${width}px bottom`).toBeLessThanOrEqual(844);
      expect(dialog.scrollWidth, `${width}px cut`).toBeLessThanOrEqual(dialog.clientWidth);
    }
    await pictureEach(`starter-${name}`, {
      dir: "../../../../test-artifacts/wedding-month",
      setTheme: (theme) => {
        document.documentElement.dataset.theme = theme;
      },
    });
  });
}
