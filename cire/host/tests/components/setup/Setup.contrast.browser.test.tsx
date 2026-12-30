import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cardClass } from "@cire/ui/card";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";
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
import { localDay } from "../../../src/lib/days";
import { setThemePreference } from "../../../src/lib/preferences";
import { readCloth, type SceneWatch, watchScene } from "../../test-support/scene-rest";
import { BOTH_PLANS, inSetup, profile } from "../../test-support/setup-api";
import { openPortal, question, resetPortal } from "../../test-support/setup-portal";
import { wordsOverPictures } from "../../test-support/words-over-pictures";

const YEAR = Number(localDay(epochMilliseconds()).slice(0, 4)) + 1;
const PLACES = ["GB", "AU", "IN", "ID", "AE", "MX", null];
const WINDOWS = [
  [390, 844],
  [1280, 900],
] as const;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];
const FOIL = ".sc-mono";
const floorOf = (text: string) => (text === "&" ? 3 : 4.5);

let scene: SceneWatch;

beforeAll(async () => {
  await import("../../../src/components/setup/Setup");
  await readCloth();
});

beforeEach(() => {
  scene = watchScene();
});

afterEach(() => {
  cleanup();
  resetPortal();
  vi.restoreAllMocks();
  setThemePreference("system");
  delete document.documentElement.dataset.theme;
});

const put = (theme: Theme) => {
  setThemePreference(theme);
  flush();
};

const cases = WINDOWS.flatMap((size) =>
  PLACES.flatMap((country) => [
    {
      country,
      size,
      page: "month",
      heading: "When is it?",
      shown: ["January", "April", "July", "October"],
    },
    { country, size, page: "plan", heading: "Which plan suits you?", shown: ["Crimson"] },
  ]),
);

let lastViewport: readonly [number, number] | null = null;
const ensureViewport = async (width: number, height: number) => {
  if (lastViewport?.[0] === width && lastViewport[1] === height) return;
  await page.viewport(width, height);
  lastViewport = [width, height];
};

it.each(cases)(
  "keeps every word and tile at 4.5 or better, and the card’s gold ampersand at 3: $country, $size, $shown in both themes",
  async ({ country, size: [width, height], page: name, heading, shown }) => {
    await ensureViewport(width, height);
    put("light");
    openPortal(`/#/w/wed_a/setup/${name}`, {
      weddings: [inSetup("plan")],
      upgrades: BOTH_PLANS,
      profile: profile({
        country,
        guestCountEstimate: 140,
        budgetTotalMinor: 4_000_000,
        weddingMonth: `${YEAR}-01`,
      }),
    });
    await question(heading);
    const faint: string[] = [];
    for (const one of shown) {
      // oxlint-disable-next-line no-await-in-loop
      const radio = await screen.findByRole("radio", { name: new RegExp(one) });
      // oxlint-disable-next-line no-await-in-loop
      if (name === "month") await userEvent.click(radio.closest("label")!);
      for (const theme of THEMES) {
        put(theme);
        // oxlint-disable-next-line no-await-in-loop
        const words = await wordsOverPictures(scene, { leaveOut: FOIL });
        expect(words.length).toBeGreaterThan(5);
        for (const { text, ratio } of words) {
          if (ratio < floorOf(text)) faint.push(`${one}, ${theme}: "${text}" ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(faint).toEqual([]);
  },
);

it.each(THEMES)(
  "keeps the bar at 4.5 or better over the strip a keyboard leaves: %s",
  async (theme) => {
    await ensureViewport(360, 430);
    put(theme);
    openPortal("/#/w/wed_a/setup/size", {
      weddings: [inSetup("plan")],
      profile: profile({ country: "GB", weddingMonth: `${YEAR}-07`, guestCountEstimate: 140 }),
    });
    await question("How big, and how much?");
    await vi.waitFor(() => expect(document.querySelector(".sc-count, .sc-mail")).toBeTruthy());
    const words = await wordsOverPictures(scene, { leaveOut: FOIL });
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
