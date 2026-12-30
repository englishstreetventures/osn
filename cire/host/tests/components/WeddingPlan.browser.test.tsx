import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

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
import { __resetHostsCache } from "../../src/lib/hosts-store";
import type { PlanUse } from "../../src/lib/plan-use";
import type { Tier } from "../../src/lib/tiers";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { setBrowserText } from "../test-support/browser-text";
import { lettersOf, lettersShown, pastTheScreen } from "../test-support/cut-text";
import { frames } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch, topBar } from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { pictureEach, settle } from "../test-support/picture-each";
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
const SEATS = [
  {
    hostId: "seat_1",
    osnProfileId: "usr_1",
    handle: "rosa",
    displayName: "Rosa Host",
    role: "owner",
    createdAt: 1,
  },
  {
    hostId: "seat_2",
    osnProfileId: "usr_2",
    handle: "viktor",
    displayName: "Viktor Shaw",
    role: "editor",
    createdAt: 2,
  },
];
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
      : String(input).endsWith("/hosts")
        ? Response.json({ hosts: SEATS, total: SEATS.length })
        : routed(input, init),
  );
  renderOrganiserPage({ module: "settings", sub: "wedding", canManage, tier: use.tier });
  await screen.findByDisplayValue("Rosa & Viktor");
}

const pictures = (name: string) =>
  pictureEach(name, {
    dir: "../../../../test-artifacts/wedding-plan",
    setTheme: (theme) => (document.documentElement.dataset.theme = theme),
    before: async () => {
      const codes = screen.getByRole("region", { name: "Household codes" });
      const column = screen.getByRole("complementary", { name: /^What guests see/ });
      const form = document.querySelector("form")!;
      const isDesk = innerWidth > 600;
      await screen.findByText("Viktor Shaw");
      await waitFor(() => {
        expect(rect(column).left > rect(form).right).toBe(isDesk);
        if (isDesk) {
          window.scrollTo({ top: topBar().offsetHeight, behavior: "instant" });
          column.scrollTop += rect(codes).top - rect(column).top;
        } else window.scrollBy({ top: rect(codes).top - 120, behavior: "instant" });
        expect(rect(codes).top).toBeGreaterThanOrEqual(0);
        expect(rect(plan()).top).toBeLessThan(innerHeight - 200);
      });
      await frames(3);
    },
  });

// WARNING: `page.screenshot` puts the browser's text back to 16px, so a page at larger text is shot over CDP.
async function shootAtTextSize(name: string) {
  await settle();
  const { data } = await cdp().send("Page.captureScreenshot", { format: "png" });
  await commands.writeFile(`../../test-artifacts/wedding-plan/${name}.png`, data, {
    encoding: "base64",
  });
}

describe("Settings, the plan", () => {
  beforeEach(() => {
    const root = document.documentElement;
    root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
    root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
  });
  afterEach(async () => {
    cleanup();
    resetViewCaches();
    __resetUpgradeStore();
    __resetHostsCache();
    authFetch.mockReset();
    await setBrowserText(16);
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

  it.each([
    [
      "Gold",
      "crimson",
      "the section's heading",
      () => screen.getByRole("heading", { name: "Plan" }),
    ],
    [
      "Ivory",
      "gold",
      "the button it was opened from",
      () => within(plan()).getByRole("button", { name: "Have a code?" }),
    ],
  ] as const)(
    "after a code typed on %s that gives %s, puts the focus on %s",
    async (from, to, _where, target) => {
      const held = from === "Gold" ? "gold" : "ivory";
      authFetch.mockImplementation(async () => Response.json({ tier: to }));
      const [tier, setTier] = createSignal<Tier>(held);
      render(() => (
        <WeddingPlan
          weddingId="wed_1"
          tier={tier()}
          use={useOf(held, 62, 4)}
          canManage
          onTierRaised={setTier}
        />
      ));
      within(plan()).getByRole("button", { name: "Have a code?" }).focus();
      await userEvent.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", { name: "Use a code" });
      await userEvent.fill(within(dialog).getByRole("textbox", { name: "Code" }), "a-code");
      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(target()));
      expect(getComputedStyle(target()).outlineStyle).not.toBe("none");
    },
  );

  it("keeps the focus in the price dialog when Try again takes its own line away", async () => {
    await page.viewport(1280, 800);
    await openSettings(useOf("gold", 214, 7));
    const routed = authFetch.getMockImplementation()!;
    let isDown = true;
    authFetch.mockImplementation(async (input: unknown, init?: RequestInit) =>
      isDown && String(input).endsWith("/upgrade/catalogue")
        ? Response.json({ error: "down" }, { status: 503 })
        : routed(input, init),
    );
    await userEvent.click(within(plan()).getByRole("button", { name: "Upgrade to Crimson" }));
    const dialog = await screen.findByRole("dialog", { name: "Upgrade: Crimson" });
    const again = await within(dialog).findByRole("button", { name: "Try again" });
    await pictureEach("price-failed", {
      dir: "../../../../test-artifacts/wedding-plan",
      setTheme: (theme) => (document.documentElement.dataset.theme = theme),
    });
    isDown = false;
    again.focus();
    await userEvent.keyboard("{Enter}");
    await within(dialog).findByText("paid once");
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  it.each([320, 390])(
    "cuts nothing and passes no edge at %ipx with the browser's text at 32px",
    async (width) => {
      await page.viewport(width, 844);
      await setBrowserText(32);
      usePhoneScrollbar();
      await openSettings(useOf("ivory", 1140, 19));
      const words = [...plan().querySelectorAll("h3, h4, p, li, button")].filter(
        (el) => !el.closest("dialog"),
      );
      expect(words.length).toBeGreaterThan(10);
      expect(words.filter((el) => lettersShown(el) !== lettersOf(el.textContent))).toEqual([]);
      expect(pastTheScreen(plan())).toEqual([]);
      const { left, right } = rect(plan());
      const outside = words.filter(
        (el) => rect(el).left < left - 0.5 || rect(el).right > right + 0.5,
      );
      expect(outside.map((el) => el.textContent)).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect(getComputedStyle(document.documentElement).fontSize).toBe("32px");
      const heading = within(plan()).getByRole("heading", { name: "Plan" });
      const code = within(plan()).getByRole("button", { name: "Have a code?" });
      for (const [part, block, shown] of [
        ["top", "start", heading],
        ["foot", "end", code],
      ] as const) {
        shown.scrollIntoView({ block, behavior: "instant" });
        await frames(3);
        const { x, y, width: w, height: h } = rect(shown);
        expect(shown.contains(document.elementFromPoint(x + w / 2, y + 1))).toBe(true);
        expect(shown.contains(document.elementFromPoint(x + w / 2, y + h - 1))).toBe(true);
        await shootAtTextSize(`large-text-${width}-${part}`);
      }
    },
  );

  it.each(["light", "dark"])(
    "stands its plans one above another below 28rem of room and side by side from there, inside its card, in %s",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await page.viewport(1280, 900);
      for (const [width, beside] of [
        ["18rem", false],
        ["22rem", false],
        ["30.5rem", false],
        ["30.7rem", true],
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

  it.each([
    ["owner-ivory", useOf("ivory", 62, 4), true, "Up to 1,000 guests and 40 people"],
    ["co-host-gold", useOf("gold", 214, 7), false, "An owner can upgrade this wedding."],
    ["owner-over", useOf("ivory", 140, 9), true, "This wedding is over its plan's people limit."],
    ["owner-gold", useOf("gold", 214, 7), true, "214 of 500 guests"],
  ] as const)("is pictured at rest: %s", async (name, use, canManage, line) => {
    await openSettings(use, canManage);
    expect(plan().textContent).toContain(line);
    await userEvent.hover(document.body, { position: { x: 0, y: 0 } });
    await pictures(name);
  });
});
