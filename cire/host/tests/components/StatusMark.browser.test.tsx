import { cleanup, render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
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
    <div data-tone={props.tone} data-offset={props.offset} class="flex h-12 items-start gap-3 p-2">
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
    const { container } = render(() => (
      <div class="bg-bg grid w-96 grid-cols-3">
        {OFFSETS.flatMap((offset) => TONES.map((tone) => <Marks tone={tone} offset={offset} />))}
      </div>
    ));
    const sheet = container.firstElementChild!;
    const under = getComputedStyle(sheet).backgroundColor;
    const ground = rgbOver(under, "black");
    const picture = await shot(
      sheet,
      "__screenshots__/StatusMark.browser.test.tsx/every-reply.png",
    );
    const dots = [...container.querySelectorAll<HTMLElement>("[data-status-dot]")];
    expect(dots).toHaveLength(TONES.length * OFFSETS.length * 3);
    for (const dot of dots) {
      const { tone, offset } = dot.closest<HTMLElement>("[data-tone]")!.dataset;
      const kind = dot.closest<HTMLElement>("[data-kind]")!.dataset.kind!;
      const img = around(picture, sheet, dot);
      const fill = rgbOver(getComputedStyle(dot).backgroundColor, under);
      const ink = rgbOver(getComputedStyle(dot.querySelector("svg")!).color, under);
      const middle = discCentre(img, ground, fill);
      const reach = dot.getBoundingClientRect().width / 2 - EDGE_PX - 0.7;
      const glyph = outlineCentre(img, { fill, ink, middle, reach });
      const dx = Math.round((glyph.x - middle.x) * 100) / 100;
      const dy = Math.round((glyph.y - middle.y) * 100) / 100;
      if (!(Math.abs(dx) <= 0.3 && Math.abs(dy) <= 0.3)) off.push({ tone, kind, offset, dx, dy });
    }
    delete document.documentElement.dataset.theme;
    expect(off).toEqual([]);
  });
});

describe("a mark whose reply changes", () => {
  it("draws the new reply's glyph in place of the old one, in every kind of mark", () => {
    const [tone, setTone] = createSignal<MarkTone>("yes");
    const { container } = render(() => <Marks tone={tone()} offset="0px" />);
    const glyphs = () =>
      [...container.querySelectorAll("[data-status-dot]")].map((dot) =>
        [...dot.querySelectorAll("path")].map((path) => path.getAttribute("d")).join(" "),
      );
    const drawnAfresh = (of: MarkTone) => {
      const { container: fresh, unmount } = render(() => <StatusDot tone={of} />);
      const drawn = [...fresh.querySelectorAll("path")].map((path) => path.getAttribute("d"));
      unmount();
      return Array.from({ length: 3 }, () => drawn.join(" "));
    };
    expect(glyphs()).toEqual(drawnAfresh("yes"));
    for (const next of ["maybe", "no", "yes"] as const) {
      setTone(next);
      flush();
      expect(glyphs()).toEqual(drawnAfresh(next));
    }
    setTone("none");
    flush();
    expect(glyphs()).toEqual(["", "", ""]);
  });
});
