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

async function open() {
  await page.viewport(...FOLDED);
  usePhoneScrollbar();
  routeFetch(authFetch, { settings: { wedding: PROFILE } });
  renderOrganiserPage({ module: "settings", sub: "wedding" });
  await screen.findByRole("textbox", { name: "Wedding name" });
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
});
