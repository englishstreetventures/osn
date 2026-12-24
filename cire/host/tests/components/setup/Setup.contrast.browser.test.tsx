import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cardClass } from "@cire/ui/card";
import { cleanup, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, expect, it, onTestFinished, vi } from "vitest";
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

import { rowsOfYears, yearOf } from "../../../src/components/setup/scene/calendar";
import { lightsOf, lightVars } from "../../../src/components/setup/scene/seasons";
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

const PLANS_PAGE = "the plans";
const SHOWN = [["January", "April"], ["July", "October"], [PLANS_PAGE]];

const cases = PLACES.flatMap((country) =>
  THEMES.flatMap((theme) =>
    WINDOWS.flatMap((size) => SHOWN.map((shown) => ({ country, theme, size, shown }))),
  ),
);

it.each(cases)(
  "keeps every word and tile at 4.5 or better, and the card’s gold ampersand at 3: $country, $theme, $size, $shown",
  async ({ country, theme, size: [width, height], shown }) => {
    await page.viewport(width, height);
    setThemePreference(theme);
    flush();
    const saved = { country, guestCountEstimate: 140, budgetTotalMinor: 4_000_000 };
    const hasMonths = !shown.includes(PLANS_PAGE);
    openPortal(`/#/w/wed_a/setup/${hasMonths ? "month" : "plan"}`, {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
      profile: profile({ ...saved, weddingMonth: `${YEAR}-01` }),
    });
    await question(hasMonths ? "When is it?" : "Which plan suits you?");
    const faint: string[] = [];
    const measure = async (where: string) => {
      const words = await wordsOverPictures({ leaveOut: FOIL });
      expect(words.length).toBeGreaterThan(5);
      for (const { text, ratio } of words) {
        if (ratio < floorOf(text)) faint.push(`${where}: "${text}" ${ratio.toFixed(2)}`);
      }
    };
    for (const name of shown) {
      // oxlint-disable-next-line no-await-in-loop
      const radio = await screen.findByRole("radio", { name: hasMonths ? name : /Crimson/ });
      // oxlint-disable-next-line no-await-in-loop
      if (hasMonths) await userEvent.click(radio.closest("label")!);
      // oxlint-disable-next-line no-await-in-loop
      await measure(name);
    }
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

it.each(THEMES)(
  "keeps the chosen plan’s radio at 3 or better in every month’s light: %s",
  (theme) => {
    document.documentElement.dataset.theme = theme;
    const ground = document.createElement("div");
    ground.dataset.setup = "";
    ground.dataset.hue = "";
    const card = document.createElement("div");
    card.className = cardClass({ padding: "sm", fill: "wash" });
    card.style.accentColor = "var(--gold-mark)";
    ground.append(card);
    document.body.append(ground);
    onTestFinished(() => ground.remove());
    const brush = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
    const paint = (...layers: string[]) => {
      for (const layer of layers) {
        brush.fillStyle = layer;
        brush.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = brush.getImageData(0, 0, 1, 1).data;
      return `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    };
    const years = new Set(
      [null, ...rowsOfYears().map(({ countries }) => countries[0]!)].map(yearOf),
    );
    const faint: string[] = [];
    for (const year of years) {
      for (const [month, light] of lightsOf(year).entries()) {
        for (const [name, value] of Object.entries(lightVars(light, theme))) {
          ground.style.setProperty(name, value);
        }
        ground.style.transition = "none";
        const beneath = getComputedStyle(ground).backgroundColor;
        const { backgroundColor, accentColor } = getComputedStyle(card);
        const ratio = contrastRatio(paint(accentColor), paint(beneath, backgroundColor)) ?? 0;
        if (ratio < WCAG_UI_MIN) faint.push(`${year} ${month}: ${ratio.toFixed(2)}`);
      }
    }
    expect(years.size).toBeGreaterThan(20);
    expect(faint).toEqual([]);
  },
);
