import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
    String(input).split("?")[0]!.endsWith("/settings")
      ? new Response(JSON.stringify({ wedding: PROFILE }), {
          headers: { "Content-Type": "application/json" },
        })
      : routed(input, init),
  );
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage });
  await screen.findByRole(canManage ? "combobox" : "textbox", { name: "Where you are based" });
  await screen.findByDisplayValue("United Kingdom");
}

const rect = (el: Element) => el.getBoundingClientRect();
const country = () => screen.getByRole("combobox", { name: "Where you are based" });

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
  beforeAll(async () => {
    await import("../../src/components/PlaceFields");
  });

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

  it("send nothing for text that names no country, and say so at the field", async () => {
    await page.viewport(390, 844);
    await openSettings();
    const puts = () => authFetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    await userEvent.fill(country(), "atlantis");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const alert = await screen.findByText("Choose a country from the list.");
    expect(alert.closest("[role=alert]")).toBeTruthy();
    expect(document.activeElement).toBe(country());
    expect((country() as HTMLInputElement).value).toBe("atlantis");
    expect(country().getAttribute("aria-invalid")).toBe("true");
    expect(puts()).toHaveLength(0);
    await pictures("settings-refused");
    await userEvent.fill(country(), "France");
    await waitFor(() => expect(screen.queryByText("Choose a country from the list.")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(JSON.parse(String(puts()[0]![1].body)).country).toBe("FR");
  });

  it.each([
    ["with its list closed", false],
    ["with its list open", true],
  ])("let another change be saved once Escape puts the country back, %s", async (_what, open) => {
    await page.viewport(1280, 900);
    await openSettings();
    const puts = () => authFetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    const saveIt = () => userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await userEvent.fill(country(), "atlantis");
    await userEvent.fill(screen.getByRole("textbox", { name: "Wedding name" }), "Rosa & Vik");
    await saveIt();
    await screen.findByText("Choose a country from the list.");
    if (open) {
      await userEvent.click(country());
      await screen.findByText("No country matches that.");
    }
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect((country() as HTMLInputElement).value).toBe("United Kingdom"));
    expect(screen.queryByText("Choose a country from the list.")).toBeNull();
    await saveIt();
    await waitFor(() => expect(puts()).toHaveLength(1));
    const sent = JSON.parse(String(puts()[0]![1].body));
    expect(sent.displayName).toBe("Rosa & Vik");
    expect("country" in sent).toBe(false);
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
