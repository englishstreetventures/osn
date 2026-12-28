import { describe, it, expect } from "vitest";

import {
  ASPECT_PRESETS,
  boxWithinBounds,
  CROP_ASPECT,
  cropAspectRatio,
  cropBackgroundStyle,
  fitAspectBox,
  isRenderableCrop,
  MIN_BOX_SIDE,
  moveBox,
  presetAspectRatio,
  presetForCrop,
  resizeBox,
  shiftIntoView,
  zoomImage,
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

describe("moveBox", () => {
  const image = { x: 20, y: 40, w: 600, h: 300 };
  const box = { x: 100, y: 100, w: 200, h: 100 };

  it("moves one step along the axis asked for and keeps the size", () => {
    expect(moveBox(box, { x: 5, y: 0 }, image)).toEqual({ ...box, x: 105 });
    expect(moveBox(box, { x: -5, y: 0 }, image)).toEqual({ ...box, x: 95 });
    expect(moveBox(box, { x: 0, y: 5 }, image)).toEqual({ ...box, y: 105 });
    expect(moveBox(box, { x: 0, y: -5 }, image)).toEqual({ ...box, y: 95 });
  });

  it("lands on each edge when less than a step is left, and stays there", () => {
    const left = moveBox({ ...box, x: 23 }, { x: -5, y: 0 }, image);
    const top = moveBox({ ...box, y: 43 }, { x: 0, y: -5 }, image);
    const right = moveBox({ ...box, x: 417 }, { x: 5, y: 0 }, image);
    const bottom = moveBox({ ...box, y: 237 }, { x: 0, y: 5 }, image);
    expect([left.x, top.y, right.x, bottom.y]).toEqual([20, 40, 420, 240]);
    expect(moveBox(left, { x: -5, y: 0 }, image)).toEqual(left);
    expect(moveBox(right, { x: 5, y: 0 }, image)).toEqual(right);
  });

  it("lets a box past an edge come back by a step and go no further out", () => {
    const past = { ...box, x: -30, y: 260 };
    expect(moveBox(past, { x: -5, y: 0 }, image)).toEqual(past);
    expect(moveBox(past, { x: 0, y: 5 }, image)).toEqual(past);
    expect(moveBox(past, { x: 5, y: 0 }, image)).toEqual({ ...past, x: -25 });
    expect(moveBox(past, { x: 0, y: -5 }, image)).toEqual({ ...past, y: 255 });
  });
});

describe("resizeBox", () => {
  const image = { x: 0, y: 0, w: 600, h: 300 };
  const stage = { w: 600, h: 400 };
  const box = { x: 100, y: 50, w: 200, h: 100 };
  const free = Number.NaN;

  it("moves only the side asked for when the shape is free", () => {
    expect(resizeBox(box, { x: 5, y: 0 }, free, image, stage)).toEqual({ ...box, w: 205 });
    expect(resizeBox(box, { x: 0, y: -5 }, free, image, stage)).toEqual({ ...box, h: 95 });
  });

  it("keeps a locked shape along either axis", () => {
    expect(resizeBox(box, { x: 6, y: 0 }, 2, image, stage)).toEqual({ ...box, w: 206, h: 103 });
    expect(resizeBox(box, { x: 0, y: -5 }, 2, image, stage)).toEqual({ ...box, w: 190, h: 95 });
  });

  it("stops growing at the image's edges", () => {
    const wide = { ...box, w: 498 };
    expect(resizeBox(wide, { x: 5, y: 0 }, free, image, stage).w).toBe(500);
    const tall = { ...box, h: 248 };
    expect(resizeBox(tall, { x: 0, y: 5 }, free, image, stage).h).toBe(250);
    const locked = { x: 0, y: 50, w: 498, h: 249 };
    expect(resizeBox(locked, { x: 5, y: 0 }, 2, image, stage)).toEqual({
      ...locked,
      w: 500,
      h: 250,
    });
    const upright = { x: 480, y: 0, w: 118, h: 236 };
    expect(resizeBox(upright, { x: 5, y: 0 }, 0.5, image, stage)).toEqual({
      ...upright,
      w: 120,
      h: 240,
    });
  });

  it("stops growing at the stage's size over a zoomed image", () => {
    const zoomed = { x: -900, y: -500, w: 3000, h: 1500 };
    const wide = { x: 0, y: 0, w: 598, h: 100 };
    expect(resizeBox(wide, { x: 5, y: 0 }, free, zoomed, stage).w).toBe(600);
    const tall = { x: 0, y: 0, w: 100, h: 398 };
    expect(resizeBox(tall, { x: 0, y: 5 }, free, zoomed, stage).h).toBe(400);
  });

  it("shrinks no side under the smallest, and never grows a smaller box", () => {
    const small = { x: 0, y: 0, w: MIN_BOX_SIDE + 2, h: MIN_BOX_SIDE + 2 };
    expect(resizeBox(small, { x: -5, y: 0 }, free, image, stage).w).toBe(MIN_BOX_SIDE);
    expect(resizeBox(small, { x: 0, y: -5 }, free, image, stage).h).toBe(MIN_BOX_SIDE);
    const wide = { x: 0, y: 0, w: 2 * MIN_BOX_SIDE + 2, h: MIN_BOX_SIDE + 1 };
    expect(resizeBox(wide, { x: -5, y: 0 }, 2, image, stage)).toEqual({
      ...wide,
      w: 2 * MIN_BOX_SIDE,
      h: MIN_BOX_SIDE,
    });
    const upright = { x: 0, y: 0, w: MIN_BOX_SIDE + 1, h: 2 * MIN_BOX_SIDE + 2 };
    expect(resizeBox(upright, { x: 0, y: -5 }, 0.5, image, stage)).toEqual({
      ...upright,
      w: MIN_BOX_SIDE,
      h: 2 * MIN_BOX_SIDE,
    });
    const tiny = { x: 0, y: 0, w: 10, h: 10 };
    expect(resizeBox(tiny, { x: -5, y: 0 }, free, image, stage)).toEqual(tiny);
  });

  it("takes a locked shape inside a box that is off it, so no side goes past an edge", () => {
    const off = { x: 0, y: 0, w: 600, h: 200 };
    const grown = resizeBox(off, { x: 5, y: 0 }, 2, image, stage);
    expect(grown).toEqual({ x: 0, y: 0, w: 405, h: 202.5 });
  });

  it("does not push out a box already past an edge", () => {
    const past = { x: 500, y: 50, w: 200, h: 100 };
    expect(resizeBox(past, { x: 5, y: 0 }, free, image, stage)).toEqual(past);
  });
});

describe("zoomImage", () => {
  const stage = { w: 600, h: 400 };
  const whole = { x: 0, y: 50, w: 600, h: 300 };
  const box = { x: 200, y: 150, w: 100, h: 50 };

  it("grows and shrinks the image by a tenth about the middle of the box", () => {
    const zoomed = { x: -600, y: -350, w: 1800, h: 900 };
    const nearer = zoomImage(zoomed, true, box, stage);
    expect(nearer.w).toBeCloseTo(1980);
    expect(nearer.h).toBeCloseTo(990);
    expect((250 - nearer.x) / nearer.w).toBeCloseTo((250 - zoomed.x) / zoomed.w);
    expect((175 - nearer.y) / nearer.h).toBeCloseTo((175 - zoomed.y) / zoomed.h);
    const back = zoomImage(nearer, false, box, stage);
    expect(back.w).toBeCloseTo(zoomed.w);
    expect(back.x).toBeCloseTo(zoomed.x);
    expect(back.y).toBeCloseTo(zoomed.y);
  });

  it("stops at the whole image, and centres it", () => {
    const near = { x: -10, y: 45, w: 620, h: 310 };
    const out = zoomImage(near, false, box, stage);
    expect(out).toEqual(whole);
    expect(zoomImage(out, false, box, stage)).toEqual(whole);
  });

  it("stops at five times the whole image", () => {
    let image = whole;
    for (let i = 0; i < 40; i++) image = zoomImage(image, true, box, stage);
    expect(image.w).toBeCloseTo(3000);
    expect(image.h).toBeCloseTo(1500);
    const nearer = { x: -1500, y: -800, w: 3600, h: 1800 };
    expect(zoomImage(nearer, true, box, stage).w).toBe(3600);
  });

  it("leaves no gap beside an image larger than the stage", () => {
    const corner = { x: 0, y: 0, w: 50, h: 40 };
    const topLeft = zoomImage({ x: 0, y: 0, w: 900, h: 450 }, false, corner, stage);
    expect([topLeft.x, topLeft.y]).toEqual([0, 0]);
    const far = { x: 550, y: 360, w: 50, h: 40 };
    const bottomRight = zoomImage({ x: -300, y: -50, w: 900, h: 450 }, false, far, stage);
    expect(bottomRight.x + bottomRight.w).toBeCloseTo(600);
    expect(bottomRight.y + bottomRight.h).toBeCloseTo(400);
  });

  it("never shrinks the image out from under the box", () => {
    const top = { x: 0, y: 0, w: 300, h: 150 };
    const image = zoomImage({ x: 0, y: 0, w: 640, h: 320 }, false, top, stage);
    expect(image).toEqual({ x: 0, y: 0, w: 600, h: 300 });
    const low = { x: 300, y: 250, w: 300, h: 150 };
    const under = zoomImage({ x: -40, y: 80, w: 640, h: 320 }, false, low, stage);
    expect(under).toEqual({ x: 0, y: 100, w: 600, h: 300 });
    const tall = { x: 250, y: 0, w: 100, h: 400 };
    const kept = zoomImage({ x: -120, y: -10, w: 840, h: 420 }, false, tall, stage);
    expect(kept).toEqual({ x: -100, y: 0, w: 800, h: 400 });
  });

  it("does not grow an image a wheel left smaller than whole when asked to shrink it", () => {
    const small = { x: 100, y: 100, w: 400, h: 200 };
    expect(zoomImage(small, false, box, stage).w).toBe(400);
  });
});

describe("shiftIntoView", () => {
  const stage = { w: 600, h: 400 };

  it("moves a box just far enough to stand on the stage", () => {
    expect(shiftIntoView({ x: 10, y: 10, w: 590, h: 390 }, stage)).toEqual({ x: 0, y: 0 });
    expect(shiftIntoView({ x: -30, y: 380, w: 100, h: 50 }, stage)).toEqual({ x: 30, y: -30 });
    expect(shiftIntoView({ x: 550, y: -5, w: 100, h: 50 }, stage)).toEqual({ x: -50, y: 5 });
  });

  it("settles a box larger than the stage at its top left", () => {
    const large = { x: -40, y: 30, w: 700, h: 500 };
    const shift = shiftIntoView(large, stage);
    expect(shift).toEqual({ x: 40, y: -30 });
    const settled = { ...large, x: 0, y: 0 };
    expect(shiftIntoView(settled, stage)).toEqual({ x: 0, y: 0 });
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
