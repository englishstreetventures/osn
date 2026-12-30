import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import "../../../src/styles/global.css";
import { glyphMiddle, shadowsOf } from "../../../../ui/tests/test-support/mark-shape";
import { ChairMark, type ChairState } from "../../../src/components/seating/FloorTable";
import { type MarkTone, StatusDot } from "../../../src/components/StatusMark";
import { over } from "../../test-support/painted";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

const THEMES = ["light", "dark"] as const;

function chairBesideCircle(state: ChairState, tone: MarkTone) {
  const { container } = render(() => (
    <div class="bg-surface-sunk">
      <svg viewBox="-34 -34 68 68" width="68" height="68">
        <ChairMark state={state} turn={0} />
      </svg>
      <StatusDot tone={tone} />
    </div>
  ));
  const floor = over(getComputedStyle(container.firstElementChild!).backgroundColor, "white");
  const ring = over(getComputedStyle(container.querySelector("circle")!).stroke, floor);
  const edge = shadowsOf(container.querySelector("[data-status-dot]")!, floor)[0]?.colour;
  return { container, floor, ring, edge };
}

describe("a chair on the floor", () => {
  for (const theme of THEMES) {
    it(`draws every glyph in the middle of the chair, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      const off: object[] = [];
      for (const state of ["maybe", "declined", "withdrawn", "preview"] as const) {
        for (const turn of [0, 90]) {
          const { container } = render(() => (
            <svg viewBox="-34 -34 68 68" width="68" height="68">
              <ChairMark state={state} turn={turn} />
            </svg>
          ));
          const glyph = container.querySelector<SVGGElement>("[data-glyph]")!;
          const drawn = glyphMiddle(glyph);
          const at = new DOMPoint(drawn.x, drawn.y).matrixTransform(glyph.getCTM()!);
          const chair = new DOMPoint(0, 0).matrixTransform(
            (glyph.parentElement as unknown as SVGGElement).getCTM()!,
          );
          if (Math.hypot(at.x - chair.x, at.y - chair.y) > 0.2) off.push({ state, turn, drawn });
          cleanup();
        }
      }
      expect(off).toEqual([]);
    });
  }

  for (const theme of THEMES) {
    it(`rings a Maybe in the edge of its circle, which reads on the floor by itself, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      const { floor, ring, edge } = chairBesideCircle("maybe", "maybe");
      expect(ring).toBe(edge);
      expect(contrastRatio(ring, floor)!).toBeGreaterThanOrEqual(WCAG_UI_MIN);
    });

    it(`rings a Declined and a withdrawn chair in the edge of the Declined circle, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      for (const state of ["declined", "withdrawn"] as const) {
        const { floor, ring, edge } = chairBesideCircle(state, "no");
        expect([state, ring]).toEqual([state, edge]);
        expect([state, contrastRatio(ring, floor)! >= WCAG_UI_MIN]).toEqual([state, true]);
        cleanup();
      }
    });
  }
});
