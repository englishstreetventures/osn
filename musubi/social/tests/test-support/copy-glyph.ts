/**
 * The copy glyph where a control draws it, read from the rendered page:
 * every control that copies to the clipboard leads its words with the same
 * glyph (`@shared/ui`'s `CopyGlyph`, or lucide's `copy` in the cire host
 * portal). The same file sits in the test support of
 * `musubi/social`, `cire/host`, `cire/ui` and `pulse/web`: a test helper is
 * not a package's export.
 */

import { expect } from "vitest";

/** The box the browser lays `words` out in, inside `root`. */
function wordsBox(root: Element, words: string): DOMRect {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(words) ?? -1;
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + words.length);
    return range.getBoundingClientRect();
  }
  throw new Error(`"${words}" is not in the control`);
}

/**
 * Holds `control` to the glyph: lucide's `copy` (a rounded square, and the
 * corner of the one behind it) in an `svg` hidden from assistive technology,
 * 14px square at stroke 1.75, 8px before `words` and centred on their line.
 * Returns the glyph.
 */
export function expectCopyGlyph(control: Element, words: string): SVGSVGElement {
  const glyph = control.querySelector("svg");
  expect(glyph).not.toBeNull();
  expect(glyph!.getAttribute("aria-hidden")).toBe("true");
  expect(glyph!.getAttribute("stroke-width")).toBe("1.75");
  const shapes = Array.from(glyph!.children, (shape) => [
    shape.tagName.toLowerCase(),
    ...["x", "y", "width", "height", "d"].map((name) => shape.getAttribute(name)),
  ]);
  expect(shapes).toEqual([
    ["rect", "8", "8", "14", "14", null],
    ["path", null, null, null, null, "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  ]);
  const box = glyph!.getBoundingClientRect();
  const text = wordsBox(control, words);
  expect({
    width: Math.round(box.width),
    height: Math.round(box.height),
    gap: Math.round(text.left - box.right),
  }).toEqual({ width: 14, height: 14, gap: 8 });
  const middle = (r: DOMRect) => (r.top + r.bottom) / 2;
  expect(Math.abs(middle(box) - middle(text))).toBeLessThanOrEqual(1.5);
  return glyph!;
}
