import { cleanup, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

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

import { setThemePreference } from "../../../src/lib/preferences";
import { BOTH_PLANS, inSetup, profile } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";
import { wordsOverPictures } from "../../test-support/words-over-pictures";

const YEAR = new Date().getFullYear() + 1;
const PLACES = ["GB", "AU", "IN", "ID", "AE", "MX", null];
const WINDOWS = [
  [390, 844],
  [1280, 900],
] as const;
const THEMES = ["light", "dark"] as const;
const FOIL = ".sc-mono";
const floorOf = (text: string) => (text === "&" ? 3 : 4.5);

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
});

afterEach(() => {
  cleanup();
  resetPortal();
  setThemePreference("system");
  delete document.documentElement.dataset.theme;
});

const cases = PLACES.flatMap((country) =>
  THEMES.flatMap((theme) => WINDOWS.map((size) => ({ country, theme, size }))),
);

it.each(cases)(
  "keeps every word and tile at 4.5 or better, and the card’s gold ampersand at 3: $country, $theme, $size",
  async ({ country, theme, size: [width, height] }) => {
    await page.viewport(width, height);
    setThemePreference(theme);
    flush();
    const saved = { country, guestCountEstimate: 140, budgetTotalMinor: 4_000_000 };
    openPortal("/#/w/wed_a/setup/month", {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
      profile: profile({ ...saved, weddingMonth: `${YEAR}-01` }),
    });
    await question("When is it?");
    const faint: string[] = [];
    const measure = async (where: string) => {
      const words = await wordsOverPictures({ leaveOut: FOIL });
      expect(words.length).toBeGreaterThan(5);
      for (const { text, ratio } of words) {
        if (ratio < floorOf(text)) faint.push(`${where}: "${text}" ${ratio.toFixed(2)}`);
      }
    };
    for (const month of ["January", "April", "July", "October"]) {
      // oxlint-disable-next-line no-await-in-loop
      const radio = await screen.findByRole("radio", { name: month });
      // oxlint-disable-next-line no-await-in-loop
      await userEvent.click(radio.closest("label")!);
      // oxlint-disable-next-line no-await-in-loop
      await measure(month);
    }
    window.location.hash = "#/w/wed_a/setup/plan";
    await screen.findByRole("radio", { name: /Crimson/ });
    await measure("the plans");
    expect(faint).toEqual([]);
  },
);

it.each(THEMES)(
  "keeps the bar at 4.5 or better over the strip a keyboard leaves: %s",
  async (theme) => {
    await page.viewport(360, 430);
    setThemePreference(theme);
    flush();
    openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("plan")],
      profile: profile({ country: "GB", weddingMonth: `${YEAR}-07`, guestCountEstimate: 140 }),
    });
    await question("How big, and how much?");
    await vi.waitFor(() => expect(document.querySelector(".sc-count, .sc-mail")).toBeTruthy());
    const words = await wordsOverPictures({ leaveOut: FOIL });
    const bar = words.filter(({ text }) => /Back|Finish later/.test(text));
    expect(bar.map(({ text }) => text)).toEqual(["Back", "Finish later"]);
    expect(bar.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
  },
);
