import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen, waitFor, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { localDay } from "../../../src/lib/days";

import "../../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { signedInMock } = await import("../../test-support/setup-api");
  return signedInMock();
});
vi.mock("@shared/toast", async () => {
  const { toastsMock } = await import("../../test-support/setup-api");
  return toastsMock();
});
vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../../src/lib/timezones", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/timezones")>()),
  browserTimeZone: () => "Australia/Sydney",
}));

import { setThemePreference } from "../../../src/lib/preferences";
import { pictureEach, type Theme } from "../../test-support/picture-each";
import { BOTH_PLANS, held, inSetup, json, profile } from "../../test-support/setup-api";
import {
  button,
  openPortal,
  painted,
  question,
  resetPortal,
} from "../../test-support/setup-portal";
import { visibleWaitingWords } from "../../test-support/waiting-words";

const YEAR = Number(localDay(epochMilliseconds()).slice(0, 4)) + 1;
const WEDDING = { weddings: [inSetup("plan")], upgrades: BOTH_PLANS };
const wed = (name: string) => `/#/w/wed_a/setup/${name}`;
const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole("button", { name }));
const setup = () => document.querySelector<HTMLElement>("[data-setup]")!;
const litRoom = () =>
  waitFor(() => expect(setup().querySelector('[data-opening="done"]')).toBeTruthy(), {
    timeout: 5_000,
  });
const alert = (words: string | RegExp) =>
  waitFor(() => expect(within(setup()).getByRole("alert").textContent).toMatch(words));

beforeAll(async () => {
  await (await import("../../../src/components/setup/load-setup")).loadSetup();
});

beforeEach(async () => {
  await page.viewport(1280, 800);
  const root = document.documentElement;
  root.style.setProperty("--font-ui", 'system-ui, -apple-system, "Segoe UI", sans-serif');
  root.style.setProperty("--font-flair", '"Iowan Old Style", Palatino, Georgia, serif');
});

afterEach(() => {
  cleanup();
  resetPortal();
  document.documentElement.removeAttribute("style");
  setThemePreference("system");
  delete document.documentElement.dataset.theme;
});

const STATES: Record<string, () => Promise<unknown>> = {
  "names-new": async () => {
    openPortal("/#/weddings/new");
    await question("Whose wedding is it?");
    await litRoom();
  },
  "names-missing": async () => {
    openPortal("/#/weddings/new");
    await question("Whose wedding is it?");
    await press("Continue");
    await alert("Enter your partner’s name.");
  },
  "names-not-saved": async () => {
    const api = openPortal(wed("names"), WEDDING);
    api.next("PUT", /settings|onboarding/, () => json({}, 500));
    await userEvent.fill(
      await screen.findByRole("textbox", { name: "Your partner’s name" }),
      "Samuel",
    );
    await press("Continue");
    await alert("That was not saved.");
  },
  partner: async () => {
    openPortal(wed("partner"), WEDDING);
    await screen.findByRole("combobox", { name: "Sam’s Musubi handle" });
  },
  "partner-unknown": async () => {
    const api = openPortal(wed("partner"), WEDDING);
    api.next("POST", /hosts/, () => json({ error: "No Musubi account with that handle" }, 404));
    await userEvent.fill(
      await screen.findByRole("combobox", { name: "Sam’s Musubi handle" }),
      "sma",
    );
    await press("Add Sam");
    await press("Yes, add them as an owner");
    await alert(/./);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
  "partner-added": async () => {
    openPortal(wed("partner"), {
      ...WEDDING,
      hosts: [
        { osnProfileId: "usr_owner", handle: "mia", role: "owner" },
        { osnProfileId: "usr_sam", handle: "sam", role: "owner" },
      ],
    });
    await screen.findByText(/@sam is an owner/);
  },
  country: async () => {
    openPortal(wed("country"), { weddings: [inSetup("country")], upgrades: BOTH_PLANS });
    await screen.findByText(/We guessed from your device/);
  },
  "country-list": async () => {
    openPortal(wed("country"), WEDDING);
    await userEvent.fill(await screen.findByRole("combobox", { name: /^Country/ }), "uni");
    await screen.findByRole("option", { name: "United Kingdom" });
  },
  "country-no-match": async () => {
    openPortal(wed("country"), WEDDING);
    await userEvent.fill(await screen.findByRole("combobox", { name: /^Country/ }), "atlantis");
    await screen.findByText("No country matches that.");
  },
  "country-refused": async () => {
    openPortal(wed("country"), WEDDING);
    await userEvent.fill(await screen.findByRole("combobox", { name: /^Country/ }), "atlantis");
    await press("Continue");
    await alert("Choose a country from the list.");
  },
  "country-money-locked": async () => {
    const api = openPortal(wed("country"), WEDDING);
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    await userEvent.fill(await screen.findByRole("combobox", { name: /^Country/ }), "France");
    await userEvent.keyboard("{Enter}");
    await press("Continue");
    await screen.findByText(/Money gifts are turned on/);
  },
  month: async () => {
    openPortal(wed("month"), { ...WEDDING, profile: profile({ weddingMonth: "2099-06" }) });
    await screen.findByRole("radio", { name: "June" });
  },
  "month-passed": async () => {
    const api = openPortal(wed("month"), WEDDING);
    api.next("PUT", /settings/, () => json({ error: "wedding_month_in_past" }, 400));
    await screen.findByRole("radio", { name: /^October/ });
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Year" }), `${YEAR}`);
    await userEvent.click(screen.getByText("Oct"));
    await press("Continue");
    await alert("That month has passed.");
  },
  size: async () => {
    openPortal(wed("size"), {
      ...WEDDING,
      profile: profile({ country: "GB", currency: "GBP", guestCountEstimate: 140 }),
    });
    await screen.findByRole("combobox", { name: "Currency" });
  },
  "size-wrong": async () => {
    openPortal(wed("size"), WEDDING);
    await userEvent.fill(await screen.findByRole("spinbutton", { name: /Guests/ }), "0");
    await press("Continue");
    await alert("Enter a whole number");
  },
  "size-money-locked": async () => {
    const api = openPortal(wed("size"), WEDDING);
    api.next("PUT", /settings/, () => json({ error: "currency_locked_by_cash_gifts" }, 409));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Currency" }), "GBP");
    await press("Continue");
    await alert("Money gifts are turned on");
  },
  "size-saving": async () => {
    const api = openPortal(wed("size"), { weddings: [inSetup("size")] });
    api.next("PUT", /onboarding/, held().response);
    await press("Open your dashboard");
    await screen.findByRole("button", { name: "Saving…" });
  },
  "plan-reading": async () => {
    const api = openPortal(wed("plan"), WEDDING);
    api.next("GET", /catalogue/, held().response);
    await screen.findByText("Loading plans…");
    expect(visibleWaitingWords()).toEqual([]);
  },
  plan: async () => {
    openPortal(wed("plan"), WEDDING);
    await screen.findByRole("radio", { name: /Crimson/ });
  },
  "plan-many-guests": async () => {
    openPortal(wed("plan"), {
      ...WEDDING,
      profile: profile({ guestCountEstimate: 1400, budgetTotalMinor: 4_000_000 }),
    });
    await screen.findByText(/The largest plan holds/);
  },
  "plan-gold": async () => {
    openPortal(wed("plan"), { ...WEDDING, profile: profile({ guestCountEstimate: 140 }) });
    const gold = await screen.findByRole("radio", { name: /Gold/ });
    await screen.findByText(/You expect 140 guests/);
    gold.focus();
    await userEvent.keyboard(" ");
  },
  "plan-refused": async () => {
    const api = openPortal(wed("plan"), WEDDING);
    api.next("POST", /upgrade\/session/, () => json({}, 502));
    await userEvent.click(await screen.findByRole("radio", { name: /Gold/ }));
    await press("Continue to payment");
    await alert("Could not start checkout.");
  },
  "plan-cancelled": async () => {
    openPortal("/?w=wed_a&m=setup", WEDDING);
    await screen.findByText(/nothing was charged/);
    await screen.findByRole("radio", { name: /Crimson/ });
  },
  "plan-no-prices": async () => {
    const api = openPortal(wed("plan"), WEDDING);
    api.next("GET", /catalogue/, () => json({}, 500));
    api.next("GET", /catalogue/, () => json({}, 500));
    await screen.findByText(/other plans/);
  },
  "plan-checking": async () => {
    openPortal("/?w=wed_a&m=setup&upgrade=upg_1", WEDDING);
    await question("Confirming your payment");
  },
  "plan-held": async () => {
    const api = openPortal(wed("plan"), WEDDING);
    api.next("POST", /unlock-code/, () => {
      api.change("wed_a", { tier: "gold" });
      return json({ tier: "gold" });
    });
    await press("Have a code?");
    await userEvent.fill(await screen.findByRole("textbox", { name: "Code" }), "abcd");
    await press("Use code");
    await question("Your wedding is on Gold");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
  "answers-reading": async () => {
    const api = openPortal(wed("country"), WEDDING);
    api.next("GET", /settings/, held().response);
    api.next("GET", /settings/, held().response);
    await question("Where are you based?");
    await within(setup()).findByText("Loading your answers…");
    expect(visibleWaitingWords()).toEqual([]);
  },
  "answers-unread": async () => {
    const api = openPortal(wed("country"), WEDDING);
    api.next("GET", /settings/, () => json({}, 500));
    api.next("GET", /settings/, () => json({}, 500));
    api.next("GET", /settings/, () => json({}, 500));
    await screen.findByRole("button", { name: "Try again" });
  },
};

const isDrawn = import.meta.env.VITE_SETUP_PICTURES === "1";
const WINDOWS = [
  [390, 844],
  [1280, 800],
] as const;

const setTheme = (theme: Theme) => {
  setThemePreference(theme);
  flush();
};

describe("setup, at both widths", () => {
  it.each(Object.keys(STATES))("%s fits, with its way on in sight", async (name) => {
    await STATES[name]!();
    for (const [width, height] of WINDOWS) {
      // oxlint-disable-next-line no-await-in-loop
      await page.viewport(width, height);
      // oxlint-disable-next-line no-await-in-loop
      await painted();
      const foot = document.querySelector("[data-setup-foot]")?.getBoundingClientRect();
      expect(setup().scrollWidth, `${name}, ${width}`).toBeLessThanOrEqual(setup().clientWidth);
      expect(foot?.bottom ?? 0, `${name}, ${width}`).toBeLessThanOrEqual(window.innerHeight);
    }
    expect(button(/^(Finish later|Not now)$/)).toBeTruthy();
    if (isDrawn)
      await pictureEach(name, { dir: "../../../../../test-artifacts/setup-pages", setTheme });
  });
});
