import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";

import "../../src/styles/global.css";
import { glyphMiddle, shadowsOf } from "../../../ui/tests/test-support/mark-shape";
import { Ban, Minus } from "../../src/components/icons";
import { OpenedGlyph, SentGlyph } from "../../src/components/InviteGlyphs";
import { StatusDot, StatusMark, type MarkTone } from "../../src/components/StatusMark";
import { backdrop } from "../test-support/painted";

afterEach(async () => {
  cleanup();
  delete document.documentElement.dataset.theme;
  await commands.emulateMedia({ forcedColors: "none" });
});

const FILLED: readonly MarkTone[] = ["yes", "no", "maybe"];
const THEMES = ["light", "dark"] as const;
const HAIRLINE = "0px 0px 0px 1px inset";

const dotIn = (container: Element) => container.querySelector<HTMLElement>("[data-status-dot]")!;

const middleOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

describe("a reply circle", () => {
  for (const theme of THEMES) {
    it(`has one thin edge, the same for each reply, that reads on the page, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      for (const tone of FILLED) {
        const { container } = render(() => (
          <div class="bg-bg">
            <StatusDot tone={tone} />
          </div>
        ));
        const dot = dotIn(container);
        const ground = backdrop(dot.parentElement!);
        const edges = shadowsOf(dot, ground);
        expect([tone, edges.map((edge) => edge.shape)]).toEqual([tone, [HAIRLINE]]);
        expect([tone, contrastRatio(edges[0]!.colour, ground)! >= WCAG_UI_MIN]).toEqual([
          tone,
          true,
        ]);
        cleanup();
      }
    });
  }

  it("is a plain 2px ring where there is no reply", () => {
    const { container } = render(() => <StatusDot tone="none" />);
    const dot = dotIn(container);
    expect(getComputedStyle(dot).borderTopWidth).toBe("2px");
    expect(shadowsOf(dot, "white")).toEqual([]);
  });

  for (const theme of THEMES) {
    it(`draws every glyph in the middle of its box, and the box in the middle of the circle, in ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      const off: object[] = [];
      const marks = [
        ...FILLED.map((tone) => ({ name: tone, tone, glyph: undefined })),
        { name: "sent", tone: "maybe", glyph: SentGlyph },
        { name: "opened", tone: "yes", glyph: OpenedGlyph },
        { name: "no event", tone: "maybe", glyph: Minus },
        { name: "deactivated", tone: "no", glyph: Ban },
      ] as const;
      for (const { name, tone, glyph } of marks) {
        for (const stacked of [false, true]) {
          const { container } = render(() => (
            <StatusMark tone={tone} glyph={glyph} label="" stacked={stacked} />
          ));
          const svg = dotIn(container).querySelector("svg")!;
          const drawn = glyphMiddle(svg);
          const box = middleOf(svg);
          const circle = middleOf(dotIn(container));
          if (Math.abs(drawn.x - 12) > 0.1 || Math.abs(drawn.y - 12) > 0.1)
            off.push({ name, drawn });
          if (Math.hypot(box.x - circle.x, box.y - circle.y) > 0.02)
            off.push({ name, box, circle });
          cleanup();
        }
      }
      expect(off).toEqual([]);
    });
  }

  it("is one block with no edge while its row loads", () => {
    const { container } = render(() => (
      <SkeletonOutline>
        <StatusMark tone="maybe" label="Maybe" />
      </SkeletonOutline>
    ));
    expect(shadowsOf(dotIn(container), "white")).toEqual([]);
  });

  it("keeps its outline in a forced-colours theme, where fill and shadow are dropped", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    for (const tone of [...FILLED, "none"] as const) {
      const { container } = render(() => <StatusMark tone={tone} label="" />);
      const style = getComputedStyle(dotIn(container));
      expect([tone, style.borderTopStyle, parseFloat(style.borderTopWidth) >= 1]).toEqual([
        tone,
        "solid",
        true,
      ]);
      cleanup();
    }
  });
});
