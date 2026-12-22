import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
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

import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureEach } from "../test-support/picture-each";
import { resetViewCaches } from "../test-support/view-caches";

const PROFILE = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  weddingMonth: "2099-06" as string | null,
  weddingDate: "2099-06-01" as string | null,
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

const month = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Month" });
const year = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Year" });
const pair = () => screen.getByRole("group", { name: "Wedding month" });
const rect = (el: Element) => el.getBoundingClientRect();

async function openSettings(profile: typeof PROFILE, canManage = true) {
  routeFetch(authFetch, {});
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
    if (!String(input).endsWith("/settings")) return routed(input, init);
    if (init?.method === "PUT") return new Promise<Response>(() => {});
    return new Response(JSON.stringify({ wedding: profile }), {
      headers: { "Content-Type": "application/json" },
    });
  });
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage });
  await screen.findByDisplayValue("Rosa & Viktor");
}

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/wedding-month",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
      const { top } = rect(screen.getByText("Wedding month"));
      window.scrollBy({ top: top - innerHeight / 2, behavior: "instant" });
    },
  });

describe("Settings, the wedding month", () => {
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  });
  afterEach(() => {
    cleanup();
    resetViewCaches();
    authFetch.mockReset();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  it("draws the two selects on one line inside the page, level with the field beside them", async () => {
    await openSettings(PROFILE);
    for (const width of [390, 1280]) {
      await page.viewport(width, 900);
      expect([month().value, year().value], `${width}px`).toEqual(["06", "2099"]);
      expect([rect(month()).height, rect(year()).height], `${width}px heights`).toEqual([34, 34]);
      expect(rect(year()).top, `${width}px one line`).toBe(rect(month()).top);
      expect(rect(year()).left, `${width}px apart`).toBeGreaterThan(rect(month()).right);
      expect(rect(year()).right, `${width}px right edge`).toBeCloseTo(rect(pair()).right, 0);
      expect(document.documentElement.scrollWidth, `${width}px no sideways scroll`).toBe(width);
    }
    const name = screen.getByRole("textbox", { name: "Wedding name" });
    const label = screen.getByText("Wedding name");
    expect(rect(pair()).left, "a column beside the name").toBeGreaterThan(rect(name).right);
    expect(rect(month()).top, "controls level").toBeCloseTo(rect(name).top, 0);
    expect(rect(screen.getByText("Wedding month")).top, "labels level").toBeCloseTo(
      rect(label).top,
      0,
    );
    await pictures("settings-owner");
  });

  it("is set, moved and cleared from the keyboard", async () => {
    await page.viewport(390, 844);
    await openSettings({ ...PROFILE, weddingMonth: null, weddingDate: null });
    expect(year().disabled).toBe(true);
    await pictures("settings-not-decided");

    month().focus();
    await userEvent.keyboard("Sep");
    await waitFor(() => expect(month().value).toBe("09"));
    const filled = Number(year().value);
    expect(filled).toBeGreaterThanOrEqual(new Date().getFullYear());

    await userEvent.tab();
    expect(document.activeElement).toBe(year());
    await userEvent.keyboard(String(filled + 1));
    await waitFor(() => expect(year().value).toBe(String(filled + 1)));

    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(month());
    await userEvent.keyboard("Not");
    await waitFor(() => expect(month().value).toBe(""));
    expect(year().disabled).toBe(true);
    expect(document.activeElement).toBe(month());
  });

  it("stands level with the field beside it, and as tall, as an editor's text and while a save is out", async () => {
    const beside = (el: Element, state: string) => {
      const name = rect(screen.getByRole("textbox", { name: "Wedding name" }));
      expect(rect(el).left, `${state}, a column beside the name`).toBeGreaterThan(name.right);
      expect(rect(el).top, `${state}, level`).toBeCloseTo(name.top, 0);
      expect(rect(el).height, `${state}, as tall`).toBe(name.height);
    };
    await page.viewport(1280, 900);
    await openSettings(PROFILE, false);
    beside(screen.getByRole("textbox", { name: "Wedding month" }), "read-only");
    await pictures("settings-editor");
    cleanup();
    resetViewCaches();

    await page.viewport(1280, 900);
    await openSettings(PROFILE);
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("button", { name: "Saving…" });
    beside(month(), "held month");
    beside(year(), "held year");
    await pictures("settings-saving");
  });
});
