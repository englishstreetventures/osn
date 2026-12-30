import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { AvailabilityDisc, type AvailabilityStatus } from "@cire/ui/availability-mark";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { cdp } from "vitest/browser";

import "../../src/styles/global.css";
import { glyphMiddle, rgbOver, shadowsOf } from "../../../ui/tests/test-support/mark-shape";

const forcedColours = (value: "active" | "none") =>
  cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value }] });

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await forcedColours("none");
});

const FILLED = [
  "available",
  "tentative",
  "unavailable",
  "booked",
] as const satisfies readonly AvailabilityStatus[];
const RINGS = ["blocked", null] as const;
const THEMES = ["light", "dark"] as const;
const HAIRLINE = "0px 0px 0px 1px inset";

const css = (rgb: readonly number[]) => `rgb(${rgb.join(", ")})`;

const centreOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const GROUNDS = ["bg-bg", "bg-surface"] as const;

function inkOf(token: string, ground: string) {
  const probe = document.body.appendChild(document.createElement("span"));
  probe.style.color = `var(${token})`;
  const ink = css(rgbOver(getComputedStyle(probe).color, ground));
  probe.remove();
  return ink;
}

function drawn(status: AvailabilityStatus | null, on: (typeof GROUNDS)[number] = "bg-surface") {
  const { container } = render(() => (
    <div class={on}>
      <AvailabilityDisc status={status} />
    </div>
  ));
  const card = container.firstElementChild!;
  const disc = container.querySelector<HTMLElement>("[data-status-dot]")!;
  const ground = css(rgbOver(getComputedStyle(card).backgroundColor, "white"));
  return { disc, ground };
}

describe("a day's disc", () => {
  for (const theme of THEMES) {
    it(`has the reply circles' thin edge on every filled state, and a readable glyph, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      for (const status of FILLED) {
        const { disc, ground } = drawn(status);
        const edges = shadowsOf(disc, ground);
        expect([status, edges.map((edge) => edge.shape)]).toEqual([status, [HAIRLINE]]);
        expect([status, contrastRatio(edges[0]!.colour, ground)! >= WCAG_UI_MIN]).toEqual([
          status,
          true,
        ]);
        const fill = css(rgbOver(getComputedStyle(disc).backgroundColor, ground));
        const ink = css(rgbOver(getComputedStyle(disc.querySelector("svg")!).color, fill));
        expect([status, contrastRatio(ink, fill)! >= WCAG_TEXT_MIN]).toEqual([status, true]);
        cleanup();
      }
    });
  }

  for (const theme of THEMES) {
    it(`rings a day with no mark in --text-faint and a blocked day in --text-muted, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      for (const on of GROUNDS) {
        for (const [status, token] of [
          [null, "--text-faint"],
          ["blocked", "--text-muted"],
        ] as const) {
          const { disc, ground } = drawn(status, on);
          const ring = css(rgbOver(getComputedStyle(disc).borderTopColor, ground));
          expect([on, status, ring]).toEqual([on, status, inkOf(token, ground)]);
          const ratio = contrastRatio(ring, ground)!;
          expect([on, status, ratio >= WCAG_UI_MIN]).toEqual([on, status, true]);
          cleanup();
        }
      }
    });
  }

  it("is a plain 2px ring on a blocked day and on a day with no mark", () => {
    for (const status of RINGS) {
      const { disc, ground } = drawn(status);
      expect([status, getComputedStyle(disc).borderTopWidth]).toEqual([status, "2px"]);
      expect([status, shadowsOf(disc, ground)]).toEqual([status, []]);
      cleanup();
    }
  });

  for (const theme of THEMES) {
    it(`draws every glyph in the middle of its box, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      const off: object[] = [];
      for (const status of [...FILLED, "blocked"] as const) {
        const { disc } = drawn(status);
        const svg = disc.querySelector("svg")!;
        const middle = glyphMiddle(svg);
        if (Math.abs(middle.x - 12) > 0.1 || Math.abs(middle.y - 12) > 0.1)
          off.push({ status, middle });
        const box = centreOf(svg);
        const circle = centreOf(disc);
        if (Math.hypot(box.x - circle.x, box.y - circle.y) > 0.02)
          off.push({ status, box, circle });
        cleanup();
      }
      expect(off).toEqual([]);
    });
  }

  it("keeps its outline in a forced-colours theme, whatever its state", async () => {
    await forcedColours("active");
    for (const status of [...FILLED, ...RINGS]) {
      const style = getComputedStyle(drawn(status).disc);
      expect([status, style.borderTopStyle, parseFloat(style.borderTopWidth) >= 1]).toEqual([
        status,
        "solid",
        true,
      ]);
      cleanup();
    }
  });
});
