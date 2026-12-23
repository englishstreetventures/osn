import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  country: "GB",
  weddingMonth: "2099-06",
  weddingDate: "2099-06-01",
  guestCountEstimate: 120,
  currency: "GBP",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

async function openSettings(canManage = true) {
  routeFetch(authFetch, {});
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
    String(input).endsWith("/settings")
      ? new Response(JSON.stringify({ wedding: PROFILE }), {
          headers: { "Content-Type": "application/json" },
        })
      : routed(input, init),
  );
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage });
  await screen.findByDisplayValue("United Kingdom");
}

const rect = (el: Element) => el.getBoundingClientRect();
const country = () => screen.getByRole("combobox", { name: "Country" });

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/wedding-place",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
      const { top } = rect(screen.getByRole("textbox", { name: "Invite link" }));
      window.scrollBy({ top: top - 160, behavior: "instant" });
    },
  });

describe("Settings, where they are based and their currency", () => {
  afterEach(() => {
    cleanup();
    resetViewCaches();
    authFetch.mockReset();
    delete document.documentElement.dataset.theme;
  });

  it("stand side by side and level at a desk", async () => {
    await page.viewport(1280, 900);
    await openSettings();
    const currency = screen.getByRole("combobox", { name: "Currency" });
    expect(rect(currency).top).toBeCloseTo(rect(country()).top, 0);
    expect(rect(currency).left).toBeGreaterThan(rect(country()).right);
    expect([rect(country()).height, rect(currency).height]).toEqual([34, 34]);
    expect(rect(currency).width).toBeCloseTo(rect(country()).width, 0);
    await pictures("settings-owner");
  });

  it("are text for a co-host", async () => {
    await page.viewport(1280, 900);
    await openSettings(false);
    expect(screen.queryByRole("combobox")).toBeNull();
    await pictures("settings-co-host");
  });

  it("offer a country by what is typed, over the rest of the form", async () => {
    await page.viewport(390, 844);
    await openSettings();
    await userEvent.fill(country(), "island");
    await screen.findByRole("option", { name: "Cook Islands" });
    await pictures("settings-list-open");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect((country() as HTMLInputElement).value).toBe("United Kingdom");
  });
});
