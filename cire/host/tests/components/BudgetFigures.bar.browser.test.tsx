import { contrastRatio } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

import BudgetFigures from "../../src/components/BudgetFigures";
import { backdrop, over } from "../test-support/painted";
import { PanelShell } from "../test-support/panel-shell";
import { pictureViewport, settle } from "../test-support/picture-each";

const PARTS = ["paid", "agreed", "estimated"] as const;
const THEMES = ["light", "dark"] as const;
const FIGURES = {
  paid: 900_000,
  agreed: 1_100_000,
  estimated: 800_000,
  cost: 2_800_000,
  left: 1_200_000,
  lines: new Map(),
};

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

async function show(width: number, theme: "light" | "dark" = "light", total = 4_000_000) {
  document.documentElement.dataset.theme = theme;
  await page.viewport(width, 500);
  render(() => (
    <PanelShell>
      <BudgetFigures
        figures={FIGURES}
        total={total}
        currency="AUD"
        waiting={false}
        vendorsUnread={false}
        onSaveTotal={async () => null}
      />
    </PanelShell>
  ));
  await settle();
}

const bar = () => screen.getByTestId("budget-bar");
const part = (key: string) => bar().querySelector<HTMLElement>(`[data-part="${key}"]`)!;
const swatch = (key: string) =>
  screen
    .getByTestId(`budget-${key}`)
    .parentElement!.querySelector<HTMLElement>("dt [aria-hidden]")!;
const ground = (el: Element) => getComputedStyle(el).backgroundColor;
const track = () => backdrop(bar());
const fill = (key: string) => over(ground(part(key)), track());

describe.each(THEMES)("the bar, in the %s theme", (theme) => {
  it("is three solid shades of one colour, Paid standing out the most", async () => {
    await show(1280, theme);
    for (const key of PARTS) {
      expect(getComputedStyle(part(key)).backgroundImage, `${key}`).toBe("none");
      expect(ground(swatch(key)), `${key}`).toBe(ground(part(key)));
    }
    const against = PARTS.map((key) => contrastRatio(fill(key), track())!);
    const [paid, agreed, estimated] = against as [number, number, number];
    expect(paid, `paid on the track, ${paid.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    expect(paid / agreed, `paid over agreed, ${agreed.toFixed(2)}:1`).toBeGreaterThan(1.3);
    expect(agreed / estimated, `agreed over estimated, ${estimated.toFixed(2)}:1`).toBeGreaterThan(
      1.2,
    );
    expect(estimated, `estimated on the track, ${estimated.toFixed(2)}:1`).toBeGreaterThan(1.2);
  });

  it("parts them with the track's own colour, 2px of it", async () => {
    await show(1280, theme);
    for (const key of ["paid", "agreed"]) {
      const style = getComputedStyle(part(key));
      expect(parseFloat(style.borderRightWidth), `${key}`).toBeGreaterThanOrEqual(2);
      expect(over(style.borderRightColor, fill(key)), `${key}`).toBe(track());
    }
  });

  it("gives each swatch an edge that shows on the card", async () => {
    await show(1280, theme);
    for (const key of PARTS) {
      const card = backdrop(swatch(key).parentElement!);
      const edge = contrastRatio(over(getComputedStyle(swatch(key)).borderTopColor, card), card)!;
      expect(edge, `${key}, ${edge.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe.each([390, 1280, 1920])("the figures at %ipx", (width) => {
  it("say each part's name and amount and nothing under it", async () => {
    await show(width);
    const terms = [...document.querySelectorAll("dl > div")].map((el) => el.textContent);
    expect(terms).toEqual(["PaidA$9,000", "AgreedA$11,000", "EstimatedA$8,000"]);
    expect(bar().getAttribute("aria-hidden")).toBe("true");
    for (const theme of THEMES) {
      document.documentElement.dataset.theme = theme;
      await settle();
      await pictureViewport(`../../../../e2e-artifacts/cire-host/budget/bar-${width}-${theme}.png`);
    }
  });
});

it("tells the parts apart by pattern when the system picks the colours", async () => {
  await commands.emulateMedia({ forcedColors: "active" });
  await show(1280);
  const looks = PARTS.map((key) => getComputedStyle(part(key)).backgroundImage);
  expect(looks[0]).toBe("none");
  expect(looks[1]).toContain("repeating-linear-gradient");
  expect(looks[2]).toContain("radial-gradient");
  await pictureViewport("../../../../e2e-artifacts/cire-host/budget/bar-forced-colours.png");
});

it.each([2_800_000, 2_000_000])(
  "fills to its end against a total of %i, with no gap there",
  async (total) => {
    await show(1280, "light", total);
    const right = (key: string) => Number.parseFloat(getComputedStyle(part(key)).borderRightWidth);
    expect(right("estimated")).toBe(0);
    expect(right("paid")).toBe(2);
  },
);
