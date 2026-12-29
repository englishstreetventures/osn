import { cleanup, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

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

async function open(sub = "wedding") {
  await page.viewport(...FOLDED);
  usePhoneScrollbar();
  routeFetch(authFetch, { settings: { wedding: PROFILE } });
  renderOrganiserPage({ module: "settings", sub });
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

  it("is left where it is while the page is still gliding from a scroll", async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      await open();
      const name = field(/^Wedding name/);
      await userEvent.fill(name, "Rosa and Vik");
      name.scrollIntoView({ block: "center" });
      await frames(3);
      const from = window.scrollY;
      const places: number[] = [];
      const watch = () => places.push(window.scrollY);
      window.addEventListener("scroll", watch);
      const frame = window.frameElement!.getBoundingClientRect();
      const finger = (type: string, y: number) =>
        cdp().send("Input.dispatchTouchEvent", {
          type: type as "touchStart",
          touchPoints: type === "touchEnd" ? [] : [{ x: frame.left + 190, y: frame.top + y }],
        });
      await finger("touchStart", 400);
      for (let y = 390; y >= 300; y -= 15) await finger("touchMove", y);
      await finger("touchEnd", 0);
      await page.viewport(FOLDED[0], FOLDED[1] + 56);
      await frames(30);
      window.removeEventListener("scroll", watch);
      expect(window.scrollY).toBeGreaterThan(from);
      expect(places).toEqual(places.toSorted((a, b) => a - b));
      expect(document.activeElement).toBe(name);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

describe("walking a page with Tab on a folded phone", () => {
  it.each(["wedding", "hosts", "export"])("stops only where it can be seen, on %s", async (sub) => {
    await open(sub);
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
    expect(seen.size).toBeGreaterThan(sub === "export" ? 0 : 1);
  });
});
