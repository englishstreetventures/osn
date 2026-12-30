import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import { __resetHostsCache } from "../../src/lib/hosts-store";
import type { Tier } from "../../src/lib/tiers";
import { frames, rect, viewBar } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";
import { resetViewCaches } from "../test-support/view-caches";

const PROFILE = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  country: "AU",
  weddingMonth: "2099-06",
  weddingDate: "2099-06-01",
  guestCountEstimate: 120,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

const FOLDED = [382, 580] as const;
const UNFOLDED = [951, 585] as const;
const UPRIGHT = [669, 867] as const;

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  __resetHostsCache();
  document.documentElement.removeAttribute("style");
  window.scrollTo(0, 0);
});

async function open(sub = "wedding", tier: Tier = "crimson") {
  await page.viewport(...FOLDED);
  usePhoneScrollbar();
  routeFetch(authFetch, { settings: { wedding: { ...PROFILE, codeStyle: "secure" } } });
  renderOrganiserPage({ module: "settings", sub, tier });
  if (sub === "wedding") await screen.findByRole("textbox", { name: "Wedding name" });
  await frames(3);
}

const resize = async (size: readonly [number, number]) => {
  await page.viewport(...size);
  await frames(20);
};

const field = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name);

function isClear(el: Element): boolean {
  const tabs = document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect();
  const foot = tabs && tabs.height > 0 ? tabs.top : innerHeight;
  return rect(el).top >= rect(viewBar()).bottom && rect(el).bottom <= foot;
}

describe("the names, in the narrowest side column", () => {
  it("breaks no word of a long name", async () => {
    await page.viewport(1280, 800);
    routeFetch(authFetch, {
      settings: {
        wedding: { ...PROFILE, displayName: "Alexandrina Featherstonehaugh & Maximilian" },
      },
    });
    renderOrganiserPage({ module: "settings", sub: "wedding" });
    const name = await screen.findByText("Alexandrina Featherstonehaugh & Maximilian");
    await document.fonts.ready;
    await frames(3);
    const words = document.createRange();
    const text = name.firstChild!;
    const start = text.textContent!.indexOf("Featherstonehaugh");
    words.setStart(text, start);
    words.setEnd(text, start + "Featherstonehaugh".length);
    expect(words.getClientRects()).toHaveLength(1);
  });
});

describe("a field being typed in, as a phone is unfolded and folded", () => {
  it.each([/^Wedding name/, /^Expected guests/])("stays on screen: %s", async (name) => {
    await open();
    await userEvent.fill(field(name), "80");
    field(name).scrollIntoView({ block: "center" });
    await frames(3);
    for (const size of [UNFOLDED, UPRIGHT, FOLDED]) {
      await resize(size);
      expect(document.activeElement).toBe(field(name));
      expect(isClear(field(name)), `at ${size.join("x")}`).toBe(true);
    }
  });

  it("is left where it is once the host has scrolled away from it", async () => {
    await open();
    await userEvent.fill(field(/^Wedding name/), "Rosa and Vik");
    window.scrollTo(0, 900);
    await frames(3);
    await resize(UPRIGHT);
    expect(rect(field(/^Wedding name/)).bottom).toBeLessThan(0);
  });

  it.each([
    ["folded", FOLDED],
    ["unfolded", UPRIGHT],
  ])("is left half under the bars when the address bar folds away, %s", async (_, size) => {
    await open();
    await resize(size);
    const name = field(/^Wedding name/);
    await userEvent.fill(name, "Rosa and Vik");
    await frames(3);
    window.scrollBy(0, rect(name).top + rect(name).height / 2 - rect(viewBar()).bottom);
    await frames(3);
    const at = window.scrollY;
    expect(isClear(name)).toBe(false);
    await resize([size[0], size[1] + 56]);
    expect(window.scrollY).toBe(at);
    expect(document.activeElement).toBe(name);
  });

  it("comes back when the window gets shorter and nothing was scrolled", async () => {
    await open();
    const guests = field(/^Expected guests/);
    guests.scrollIntoView({ block: "end" });
    await frames(3);
    await userEvent.fill(guests, "80");
    await frames(3);
    await userEvent.type(guests, "1");
    await resize([FOLDED[0], FOLDED[1] - 200]);
    expect(isClear(guests)).toBe(true);
  });

  it("comes back when the window gets shorter after a fold", async () => {
    await open();
    const guests = field(/^Expected guests/);
    await userEvent.fill(guests, "80");
    await frames(3);
    const before = window.scrollY;
    await resize(UNFOLDED);
    expect(window.scrollY).not.toBe(before);
    await resize([UNFOLDED[0], Math.ceil(rect(guests).bottom) - 10]);
    expect(isClear(guests)).toBe(true);
  });
});

describe("walking a page with Tab on a folded phone", () => {
  it.each([
    ["wedding", "crimson"],
    ["wedding", "ivory"],
    ["hosts", "crimson"],
    ["export", "crimson"],
  ] as const)("stops only where it can be seen, on %s with the %s plan", async (sub, tier) => {
    await open(sub, tier);
    const bench = document.querySelector<HTMLElement>(".bench")!;
    const stops = [...bench.querySelectorAll<HTMLElement>("a[href], button, input, select")].filter(
      (el) => el.checkVisibility({ visibilityProperty: true }) && !el.matches(":disabled"),
    );
    expect(stops.length).toBeGreaterThan(0);
    stops[0]!.focus();
    const seen = new Set<Element>();
    while (bench.contains(document.activeElement) && !seen.has(document.activeElement!)) {
      const at = document.activeElement!;
      seen.add(at);
      await frames(2);
      expect(isClear(at), `${at.tagName} ${at.getAttribute("aria-label") ?? at.textContent}`).toBe(
        true,
      );
      await userEvent.tab();
    }
    expect([sub, seen.size, stops.length]).toEqual([sub, stops.length, stops.length]);
  });
});
