import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { Copy } from "../../src/components/icons";

afterEach(() => cleanup());

function drawn() {
  const shared = render(() => <CopyGlyph />).container.querySelector("svg")!;
  const lucide = render(() => (
    <Copy aria-hidden="true" strokeWidth={1.75} />
  )).container.querySelector("svg")!;
  return { shared, lucide };
}

const SHAPE_ATTRIBUTES = ["x", "y", "width", "height", "rx", "ry", "d"] as const;
const FRAME_ATTRIBUTES = [
  "viewBox",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
] as const;

function shapes(svg: SVGSVGElement) {
  return Array.from(svg.children, (child) => ({
    tag: child.tagName.toLowerCase(),
    ...Object.fromEntries(SHAPE_ATTRIBUTES.map((name) => [name, child.getAttribute(name)])),
  }));
}

describe("CopyGlyph", () => {
  it("draws the same shapes as lucide's copy, in the same order", () => {
    const { shared, lucide } = drawn();
    expect(shapes(lucide).length).toBeGreaterThan(0);
    expect(shapes(shared)).toEqual(shapes(lucide));
  });

  it("draws them in the same frame and stroke as the host portal's lucide glyph", () => {
    const { shared, lucide } = drawn();
    const frame = (svg: SVGSVGElement) =>
      Object.fromEntries(FRAME_ATTRIBUTES.map((name) => [name, svg.getAttribute(name)]));
    expect(frame(shared)).toEqual(frame(lucide));
    expect(Number(shared.getAttribute("stroke-width"))).toBe(1.75);
  });

  it("is hidden from assistive technology", () => {
    expect(drawn().shared.getAttribute("aria-hidden")).toBe("true");
  });
});
