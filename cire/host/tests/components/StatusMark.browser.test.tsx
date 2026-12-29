import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";
import {
  around,
  discCentre,
  outlineCentre,
  rgbOver,
  shot,
} from "../../../ui/tests/test-support/mark-shape";
import { StatusDot, StatusMark, type MarkTone } from "../../src/components/StatusMark";

afterEach(cleanup);

const TONES: readonly MarkTone[] = ["yes", "no", "maybe"];
const OFFSETS = ["0px", "0.25px", "0.5px", "0.75px"] as const;
const EDGE_PX = 1;

function Marks(props: { tone: MarkTone; offset: string }) {
  return (
    <div class="bg-bg flex items-start gap-3 p-2">
      {(["inline", "stacked", "dot"] as const).map((kind) => (
        <span
          data-kind={kind}
          class="inline-flex"
          style={{
            "padding-top": `calc(0.25rem + ${props.offset})`,
            "padding-left": `calc(0.25rem + ${props.offset})`,
          }}
        >
          {kind === "dot" ? (
            <StatusDot tone={props.tone} />
          ) : (
            <StatusMark tone={props.tone} label="" stacked={kind === "stacked"} />
          )}
        </span>
      ))}
    </div>
  );
}

describe("a reply's glyph", () => {
  it("sits in the middle of its circle as painted, at every size and sub-pixel place", async () => {
    document.documentElement.dataset.theme = "dark";
    const off: object[] = [];
    for (const tone of TONES) {
      for (const offset of OFFSETS) {
        const { container } = render(() => <Marks tone={tone} offset={offset} />);
        const row = container.firstElementChild!;
        const under = getComputedStyle(row).backgroundColor;
        const ground = rgbOver(under, "black");
        const picture = await shot(
          row,
          `__screenshots__/StatusMark.browser.test.tsx/${tone}-${offset}.png`,
        );
        for (const dot of container.querySelectorAll<HTMLElement>("[data-status-dot]")) {
          const kind = dot.closest<HTMLElement>("[data-kind]")!.dataset.kind!;
          const img = around(picture, row, dot);
          const fill = rgbOver(getComputedStyle(dot).backgroundColor, under);
          const ink = rgbOver(getComputedStyle(dot.querySelector("svg")!).color, under);
          const middle = discCentre(img, ground, fill);
          const reach = dot.getBoundingClientRect().width / 2 - EDGE_PX - 0.7;
          const glyph = outlineCentre(img, { fill, ink, middle, reach });
          const dx = Math.round((glyph.x - middle.x) * 100) / 100;
          const dy = Math.round((glyph.y - middle.y) * 100) / 100;
          if (!(Math.abs(dx) <= 0.3 && Math.abs(dy) <= 0.3))
            off.push({ tone, kind, offset, dx, dy });
        }
        cleanup();
      }
    }
    delete document.documentElement.dataset.theme;
    expect(off).toEqual([]);
  });
});
