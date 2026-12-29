import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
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

import HouseholdCodes from "../../src/components/HouseholdCodes";
import WeddingPlan from "../../src/components/WeddingPlan";
import type { PlanUse } from "../../src/lib/plan-use";
import type { Tier } from "../../src/lib/tiers";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { pictureEach } from "../test-support/picture-each";
import { resetViewCaches } from "../test-support/view-caches";

const PROFILE = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  country: null,
  weddingMonth: "2099-06",
  weddingDate: "2099-06-01",
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
  codeStyle: "secure",
};
const useOf = (tier: Tier, guests: number, people: number): PlanUse => ({
  tier,
  guests,
  people,
  limits: {
    ivory: { guests: 100, people: 6 },
    gold: { guests: 500, people: 15 },
    crimson: { guests: 1000, people: 40 },
  },
});

const plan = () => screen.getByRole("region", { name: "Plan" });
const rect = (el: Element) => el.getBoundingClientRect();

const offered = (tier: Tier) => ({
  tier: "ivory",
  upgrades: (["gold", "crimson"] as const)
    .filter((one) => one !== tier)
    .map((one) => ({
      tier: one,
      fromTier: tier,
      title: one === "gold" ? "Gold" : "Crimson",
      blurb: "What the plan adds.",
      amountMinor: 100,
      currency: "AUD",
    })),
});

async function openSettings(use: PlanUse, canManage = true) {
  routeFetch(authFetch, { settings: { wedding: PROFILE, plan: use } });
  const routed = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
    String(input).endsWith("/upgrade/catalogue")
      ? Response.json(offered(use.tier))
      : routed(input, init),
  );
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage, tier: use.tier });
  await screen.findByDisplayValue("Rosa & Viktor");
}

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/wedding-plan",
    setTheme: (theme) => {
      document.documentElement.dataset.theme = theme;
      const { top } = rect(screen.getByRole("region", { name: "Household codes" }));
      window.scrollBy({ top: top - 120, behavior: "instant" });
    },
  });

describe("Settings, the plan", () => {
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  });
  afterEach(() => {
    cleanup();
    resetViewCaches();
    __resetUpgradeStore();
    authFetch.mockReset();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.theme;
  });

  it.each([
    ["Gold", "Cancel"],
    ["Gold", "Escape"],
    ["Crimson", "Cancel"],
    ["Crimson", "Escape"],
  ])(
    "gives the focus back to the %s button its dialog was opened from, on %s",
    async (name, by) => {
      await page.viewport(1280, 800);
      await openSettings(useOf("ivory", 62, 4));
      const button = within(plan()).getByRole("button", { name: `Upgrade to ${name}` });
      await userEvent.click(button);
      const dialog = await screen.findByRole("dialog", { name: `Upgrade: ${name}` });
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      if (by === "Escape") await userEvent.keyboard("{Escape}");
      else await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.activeElement).toBe(button);
    },
  );

  it.each(["light", "dark"])(
    "stands its plans one above another at 18rem and side by side at 44rem, inside its width, in %s",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 900);
      for (const [width, beside] of [
        ["18rem", false],
        ["44rem", true],
      ] as const) {
        const { container, unmount } = render(() => (
          <div style={{ width }}>
            <HouseholdCodes
              style="simple"
              codesPage={{ href: "#/w/wed_1/invite/codes", onOpen: () => {} }}
            />
            <WeddingPlan weddingId="wed_1" tier="ivory" use={useOf("ivory", 1140, 19)} canManage />
          </div>
        ));
        const box = container.firstElementChild!;
        expect(box.scrollWidth, `${width}, no sideways scroll`).toBe(box.clientWidth);
        for (const part of box.querySelectorAll("p, li, h3, h4, button, a")) {
          if (part.closest("dialog")) continue;
          expect(rect(part).right, `${width}: ${part.textContent}`).toBeLessThanOrEqual(
            rect(box).right + 0.5,
          );
        }
        const [gold, crimson] = ["Upgrade to Gold", "Upgrade to Crimson"].map((name) =>
          rect(within(plan()).getByRole("button", { name })),
        );
        expect(crimson!.left > gold!.right, `${width}, side by side`).toBe(beside);
        expect(crimson!.top > gold!.bottom, `${width}, one above another`).toBe(!beside);
        const isLevel = Math.abs(crimson!.bottom - gold!.bottom) < 1;
        expect(isLevel, `${width}, buttons level`).toBe(beside);
        unmount();
      }
    },
  );

  it("is pictured for an owner on Ivory, a co-host on Gold and a wedding over its limits", async () => {
    for (const [name, use, canManage] of [
      ["owner-ivory", useOf("ivory", 62, 4), true],
      ["co-host-gold", useOf("gold", 214, 7), false],
      ["owner-over", useOf("ivory", 140, 9), true],
      ["owner-gold", useOf("gold", 214, 7), true],
    ] as const) {
      await openSettings(use, canManage);
      expect(plan()).toBeTruthy();
      await pictures(name);
      cleanup();
      resetViewCaches();
      __resetUpgradeStore();
    }
  });
});
