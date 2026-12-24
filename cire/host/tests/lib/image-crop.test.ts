import { describe, it, expect } from "vitest";

import {
  ASPECT_PRESETS,
  boxWithinBounds,
  CROP_ASPECT,
  cropAspectRatio,
  cropBackgroundStyle,
  fitAspectBox,
  isRenderableCrop,
  presetAspectRatio,
  presetForCrop,
} from "../../src/lib/image-crop";

describe("CROP_ASPECT", () => {
  it("opens each slot on a sensible default shape", () => {
    expect(CROP_ASPECT.hero).toBeCloseTo(16 / 9);
    expect(CROP_ASPECT["hero-mobile"]).toBeCloseTo(9 / 16);
    expect(CROP_ASPECT.story).toBeCloseTo(3 / 2);
    expect(CROP_ASPECT.event).toBeCloseTo(4 / 3);
    expect(CROP_ASPECT.footer).toBeCloseTo(16 / 9);
  });
});

describe("fitAspectBox", () => {
  const bounds = { x: 98, y: 0, w: 704, h: 440 };

  it("fits the largest ratio-locked box fully inside the bounds", () => {
    const box = fitAspectBox(bounds, 16 / 9);
    expect(box.w).toBeCloseTo(704);
    expect(box.h).toBeCloseTo(704 / (16 / 9));
    expect(box.x).toBeCloseTo(98);
    expect(box.y).toBeCloseTo((440 - box.h) / 2);
  });

  it("switches to height-limited when the ratio is narrower than the bounds", () => {
    const box = fitAspectBox(bounds, 1);
    expect(box.h).toBeCloseTo(440);
    expect(box.w).toBeCloseTo(440);
    expect(box.x).toBeGreaterThanOrEqual(bounds.x);
    expect(box.x + box.w).toBeLessThanOrEqual(bounds.x + bounds.w + 1e-6);
  });

  it("returns the whole bounds for a non-finite or non-positive (freeform) ratio", () => {
    expect(fitAspectBox(bounds, Number.NaN)).toEqual(bounds);
    expect(fitAspectBox(bounds, Number.POSITIVE_INFINITY)).toEqual(bounds);
    expect(fitAspectBox(bounds, 0)).toEqual(bounds);
    expect(fitAspectBox(bounds, -1)).toEqual(bounds);
  });

  it("clamps a requested centre so the box never escapes the bounds", () => {
    const box = fitAspectBox(bounds, 1, bounds.x, bounds.y);
    expect(box.x).toBeCloseTo(bounds.x);
    expect(box.y).toBeCloseTo(bounds.y);
    const box2 = fitAspectBox(bounds, 1, bounds.x + bounds.w, bounds.y + bounds.h);
    expect(box2.x + box2.w).toBeCloseTo(bounds.x + bounds.w);
    expect(box2.y + box2.h).toBeCloseTo(bounds.y + bounds.h);
  });
});

describe("boxWithinBounds", () => {
  const bounds = { x: 98, y: 0, w: 704, h: 440 };
  const EPS = 1;

  it("accepts a box fully inside the bounds", () => {
    expect(boxWithinBounds({ x: 200, y: 100, w: 300, h: 200 }, bounds, EPS)).toBe(true);
  });

  it("accepts an image-hugging box within the rounding slack", () => {
    expect(boxWithinBounds({ x: 97.5, y: -0.5, w: 705, h: 441 }, bounds, EPS)).toBe(true);
  });

  it("rejects a box escaping past the slack on any single edge", () => {
    const inside = { x: 200, y: 100, w: 300, h: 200 };
    expect(boxWithinBounds({ ...inside, x: bounds.x - 2 }, bounds, EPS)).toBe(false);
    expect(boxWithinBounds({ ...inside, y: bounds.y - 2 }, bounds, EPS)).toBe(false);
    expect(boxWithinBounds({ ...inside, w: bounds.w }, bounds, EPS)).toBe(false);
    expect(boxWithinBounds({ ...inside, h: bounds.h }, bounds, EPS)).toBe(false);
  });

  it("lets a box already past an edge move back or stay, and go no further out", () => {
    const right = bounds.x + bounds.w;
    const bottom = bounds.y + bounds.h;
    const size = { w: 100, h: 80 };
    const past = [
      { from: { x: bounds.x - 50, y: 100, ...size }, out: { x: -1, y: 0 } },
      { from: { x: 200, y: bounds.y - 50, ...size }, out: { x: 0, y: -1 } },
      { from: { x: right - 50, y: 100, ...size }, out: { x: 1, y: 0 } },
      { from: { x: 200, y: bottom - 30, ...size }, out: { x: 0, y: 1 } },
    ];
    for (const { from, out } of past) {
      const moved = (by: number) => ({ ...from, x: from.x + by * out.x, y: from.y + by * out.y });
      expect(boxWithinBounds(moved(-10), bounds, EPS, from)).toBe(true);
      expect(boxWithinBounds(moved(0), bounds, EPS, from)).toBe(true);
      expect(boxWithinBounds(moved(1), bounds, EPS, from)).toBe(false);
    }
  });
});

describe("organiser image-crop (mirror of cire/invites)", () => {
  it("is not renderable for null or a full-frame identity crop", () => {
    expect(isRenderableCrop(null)).toBe(false);
    expect(isRenderableCrop({ x: 0, y: 0, w: 1, h: 1 })).toBe(false);
  });

  it("renders a sub-rectangle with a SINGLE-value (uniform) background-size", () => {
    const style = cropBackgroundStyle("https://x/img.jpg", { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(style).not.toBeNull();
    expect(style!["background-size"]).toBe("200.0000%");
    expect(style!["background-size"].trim().split(/\s+/)).toHaveLength(1);
    expect(style!["background-position"]).toBe("50.0000% 50.0000%");
  });

  it("escapes quotes and backslashes and drops control characters inside url()", () => {
    const style = cropBackgroundStyle('a"b\\c\nd\re\u0000f\u001fg h', {
      x: 0,
      y: 0,
      w: 0.5,
      h: 0.5,
    });
    expect(style!["background-image"]).toBe('url("a\\"b\\\\cdefg h")');
  });

  it("returns null for an out-of-range rectangle (caller keeps object-cover)", () => {
    expect(cropBackgroundStyle("u", { x: 0.8, y: 0, w: 0.5, h: 0.5 })).toBeNull();
  });
});

describe("cropAspectRatio (mirror of cire/invites)", () => {
  it("falls back rather than emitting an aspect CSS cannot parse", () => {
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1e308, natH: 1e-300 }, 3)).toBe(3);
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1, natH: 1e6 }, 3)).toBe(3);
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 3000, natH: 1000 }, 1)).toBeCloseTo(
      3,
    );
  });
  it("falls back without dims, computes (w·natW)/(h·natH) with them", () => {
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5 }, 4 / 3)).toBe(4 / 3);
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 4000, natH: 2000 }, 1)).toBeCloseTo(
      2,
    );
  });
});

describe("aspect presets", () => {
  it("offers the expected set of shapes (incl. Original + Free)", () => {
    expect(ASPECT_PRESETS.map((p) => p.id)).toEqual([
      "original",
      "16:9",
      "3:2",
      "4:3",
      "1:1",
      "4:5",
      "9:16",
      "freeform",
    ]);
  });

  it("resolves Original to the slot default and Freeform to NaN (unlocked)", () => {
    expect(presetAspectRatio("original", "hero")).toBeCloseTo(16 / 9);
    expect(presetAspectRatio("original", "hero-mobile")).toBeCloseTo(9 / 16);
    expect(presetAspectRatio("original", "event")).toBeCloseTo(4 / 3);
    expect(Number.isNaN(presetAspectRatio("freeform", "story"))).toBe(true);
    expect(presetAspectRatio("1:1", "event")).toBe(1);
    expect(presetAspectRatio("4:5", "event")).toBeCloseTo(4 / 5);
    expect(presetAspectRatio("9:16", "story")).toBeCloseTo(9 / 16);
    expect(presetAspectRatio("original", "footer")).toBeCloseTo(16 / 9);
  });

  it("re-opens the closing crop editor on the intended preset (footer tie-break)", () => {
    expect(
      presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.28125, natW: 1000, natH: 1000 }, "footer"),
    ).toBe("original");
    expect(presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1000, natH: 1000 }, "footer")).toBe(
      "1:1",
    );
  });

  it("re-opens the phone crop editor on the intended preset (hero-mobile tie-break)", () => {
    expect(
      presetForCrop({ x: 0, y: 0, w: 0.28125, h: 0.5, natW: 1000, natH: 1000 }, "hero-mobile"),
    ).toBe("original");
    expect(
      presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1000, natH: 1000 }, "hero-mobile"),
    ).toBe("1:1");
  });

  it("restores a saved crop's preset from its captured dims (re-open the editor)", () => {
    expect(presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1000, natH: 1000 }, "event")).toBe(
      "1:1",
    );
    expect(presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.375, natW: 1000, natH: 1000 }, "event")).toBe(
      "original",
    );
    expect(presetForCrop({ x: 0, y: 0, w: 0.5, h: 0.5 }, "event")).toBe("original");
    expect(presetForCrop(null, "hero")).toBe("original");
  });
});
