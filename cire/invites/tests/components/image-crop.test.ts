import { describe, it, expect } from "vitest";

import {
  cropAspectRatio,
  cropBackgroundImageSetDeclaration,
  cropBackgroundStyle,
  heroCropBackgroundStyle,
  heroCropLayers,
  heroImgRevealClass,
  isRenderableCrop,
} from "../../src/components/image-crop";

describe("isRenderableCrop", () => {
  it("accepts a genuine sub-rectangle", () => {
    expect(isRenderableCrop({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 })).toBe(true);
  });

  it("rejects an out-of-range or degenerate rectangle", () => {
    expect(isRenderableCrop({ x: 0.8, y: 0, w: 0.5, h: 0.5 })).toBe(false);
    expect(isRenderableCrop({ x: 0, y: 0, w: 0, h: 0.5 })).toBe(false);
    expect(isRenderableCrop({ x: 0, y: 0, w: Number.NaN, h: 0.5 })).toBe(false);
  });
});

describe("cropBackgroundStyle", () => {
  it("returns null when there's no renderable crop (caller keeps plain object-cover)", () => {
    expect(cropBackgroundStyle("u", null)).toBeNull();
    expect(cropBackgroundStyle("u", { x: 0, y: 0, w: 1, h: 1 })).toBeNull();
  });

  it("maps a centred half-frame crop to a SINGLE-value size 200% and position 50%/50%", () => {
    const style = cropBackgroundStyle("https://x/img.jpg", { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    expect(style).not.toBeNull();
    expect(style!["background-image"]).toBe('url("https://x/img.jpg")');
    expect(style!["background-size"]).toBe("200.0000%");
    expect(style!["background-position"]).toBe("50.0000% 50.0000%");
    expect(style!["background-repeat"]).toBe("no-repeat");
  });

  it("uses a SINGLE-value background-size so the image scales UNIFORMLY (anti-distortion)", () => {
    const tall = cropBackgroundStyle("u", { x: 0.1, y: 0.05, w: 0.3, h: 0.8 });
    expect(tall).not.toBeNull();
    const size = tall!["background-size"];
    expect(size.trim().split(/\s+/)).toHaveLength(1);
    expect(size).toBe("333.3333%");

    const wide = cropBackgroundStyle("u", { x: 0, y: 0.2, w: 0.9, h: 0.25 });
    expect(wide!["background-size"].trim().split(/\s+/)).toHaveLength(1);
  });

  it("pins the position to 0% on an axis that is full width/height", () => {
    const style = cropBackgroundStyle("u", { x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(style).not.toBeNull();
    const [posX, posY] = style!["background-position"].split(" ");
    expect(posX).toBe("100.0000%");
    expect(posY).toBe("0%");
  });
});

describe('an address inside url("…")', () => {
  const HOSTILE = 'a"b\\c\nd\re\u0000f\u001fg h';
  const ESCAPED = 'url("a\\"b\\\\cdefg h")';
  const CROP = { x: 0, y: 0, w: 0.5, h: 0.5 };

  it("cropBackgroundStyle escapes quotes and backslashes and drops control characters", () => {
    expect(cropBackgroundStyle(HOSTILE, CROP)!["background-image"]).toBe(ESCAPED);
  });

  it("heroCropBackgroundStyle does the same", () => {
    expect(heroCropBackgroundStyle(HOSTILE, CROP)!["background-image"]).toBe(ESCAPED);
  });

  it("cropBackgroundImageSetDeclaration does the same to both addresses", () => {
    const decl = cropBackgroundImageSetDeclaration(`1${HOSTILE}`, `2${HOSTILE}`, CROP)!;
    const one = 'url("1a\\"b\\\\cdefg h")';
    const two = 'url("2a\\"b\\\\cdefg h")';
    expect(decl).toContain(`background-image:${one};`);
    expect(decl).toContain(`background-image:image-set(${one} 1x, ${two} 2x);`);
  });
});

describe("cropAspectRatio (box adopts the crop's true pixel aspect)", () => {
  it("falls back rather than emitting an aspect CSS cannot parse", () => {
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1e308, natH: 1e-300 }, 3)).toBe(3);
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 1, natH: 1e6 }, 3)).toBe(3);
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 3000, natH: 1000 }, 1)).toBeCloseTo(
      3,
    );
  });
  it("returns the fallback when the source dims are absent (legacy crop)", () => {
    expect(cropAspectRatio({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 4 / 3)).toBe(4 / 3);
    expect(cropAspectRatio(null, 16 / 9)).toBe(16 / 9);
  });

  it("computes (w·natW)/(h·natH) when dims are present", () => {
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 4000, natH: 2000 }, 1)).toBeCloseTo(
      2,
    );
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.6, h: 0.3, natW: 1000, natH: 1000 }, 1)).toBeCloseTo(
      2,
    );
  });

  it("falls back on a bad/zero dimension rather than producing a non-finite aspect", () => {
    expect(cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: 0, natH: 100 }, 4 / 3)).toBe(4 / 3);
    expect(
      cropAspectRatio({ x: 0, y: 0, w: 0.5, h: 0.5, natW: Number.NaN, natH: 100 }, 4 / 3),
    ).toBe(4 / 3);
  });
});

describe("anti-distortion invariant (uniform scale on both axes)", () => {
  it("fills the box on both axes with a single uniform scale (no stretch)", () => {
    const crop = { x: 0.1, y: 0.2, w: 0.4, h: 0.25, natW: 3000, natH: 2000 };
    const style = cropBackgroundStyle("u", crop)!;

    const boxW = 1000;
    const boxAspect = cropAspectRatio(crop, 1);
    const boxH = boxW / boxAspect;

    const sizePct = Number.parseFloat(style["background-size"]);
    const imgDisplayW = (sizePct / 100) * boxW;
    const scale = imgDisplayW / crop.natW;
    const imgDisplayH = scale * crop.natH;

    const regionW = crop.w * imgDisplayW;
    const regionH = crop.h * imgDisplayH;

    expect(regionW).toBeCloseTo(boxW, 6);
    expect(regionH).toBeCloseTo(boxH, 6);
  });
});

describe("heroCropBackgroundStyle (full-bleed focal cover)", () => {
  it("returns null for an absent/identity crop", () => {
    expect(heroCropBackgroundStyle("u", null)).toBeNull();
    expect(heroCropBackgroundStyle("u", { x: 0, y: 0, w: 1, h: 1 })).toBeNull();
  });

  it("covers uniformly and centres on the crop region's focal point", () => {
    const style = heroCropBackgroundStyle("https://x/h.jpg", {
      x: 0.25,
      y: 0.1,
      w: 0.5,
      h: 0.4,
    })!;
    expect(style["background-size"]).toBe("cover");
    expect(style["background-position"]).toBe("50.0000% 30.0000%");
  });
});

describe("heroCropLayers (per-breakpoint hero crops, migration 0046)", () => {
  const DESKTOP = { x: 0.25, y: 0.1, w: 0.5, h: 0.4 };
  const MOBILE = { x: 0.6, y: 0, w: 0.3, h: 0.9 };

  it("no crops ⇒ both layers null (the plain centre-cover img everywhere)", () => {
    const layers = heroCropLayers("u", null, null);
    expect(layers.wide).toBeNull();
    expect(layers.narrow).toBeNull();
  });

  it("desktop crop only ⇒ narrow FALLS BACK to the desktop layer (pre-0046 render)", () => {
    const layers = heroCropLayers("u", DESKTOP, null);
    expect(layers.wide).not.toBeNull();
    expect(layers.narrow).toEqual(layers.wide);
  });

  it("both crops ⇒ each breakpoint gets its own focal point", () => {
    const layers = heroCropLayers("u", DESKTOP, MOBILE);
    expect(layers.wide!["background-position"]).toBe("50.0000% 30.0000%");
    expect(layers.narrow!["background-position"]).toBe("75.0000% 45.0000%");
  });

  it("mobile crop only ⇒ a narrow layer with no wide layer", () => {
    const layers = heroCropLayers("u", null, MOBILE);
    expect(layers.wide).toBeNull();
    expect(layers.narrow).not.toBeNull();
  });

  it("an identity mobile crop is ignored (falls back to desktop)", () => {
    const layers = heroCropLayers("u", DESKTOP, { x: 0, y: 0, w: 1, h: 1 });
    expect(layers.narrow).toEqual(layers.wide);
  });
});

describe("cropBackgroundImageSetDeclaration (viewport+DPR sibling of cropBackgroundStyle, BRIEF-88)", () => {
  const CROP = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };

  it("returns null when there's no renderable crop, same as the object helper", () => {
    expect(cropBackgroundImageSetDeclaration("a", "b", null)).toBeNull();
    expect(cropBackgroundImageSetDeclaration("a", "b", { x: 0, y: 0, w: 1, h: 1 })).toBeNull();
  });

  it("declares the plain url() fallback BEFORE image-set() (Safari < 17 has no unprefixed image-set)", () => {
    const decl = cropBackgroundImageSetDeclaration(
      "https://x/img.jpg?variant=card",
      "https://x/img.jpg?variant=hero",
      CROP,
    )!;
    const urlIndex = decl.indexOf('background-image:url("https://x/img.jpg?variant=card")');
    const imageSetIndex = decl.indexOf("background-image:image-set(");
    expect(urlIndex).toBeGreaterThanOrEqual(0);
    expect(imageSetIndex).toBeGreaterThan(urlIndex);
  });

  it("names the image-set() candidates at 1x and 2x, matching the caller's card/hero URLs", () => {
    const decl = cropBackgroundImageSetDeclaration(
      "https://x/img.jpg?variant=card",
      "https://x/img.jpg?variant=hero",
      CROP,
    )!;
    expect(decl).toContain(
      'image-set(url("https://x/img.jpg?variant=card") 1x, url("https://x/img.jpg?variant=hero") 2x)',
    );
  });

  it("computes byte-identical crop maths to the object helper for the same crop", () => {
    const objectStyle = cropBackgroundStyle("https://x/img.jpg?variant=hero", CROP)!;
    const decl = cropBackgroundImageSetDeclaration(
      "https://x/img.jpg?variant=card",
      "https://x/img.jpg?variant=hero",
      CROP,
    )!;
    expect(decl).toContain(`background-size:${objectStyle["background-size"]};`);
    expect(decl).toContain(`background-position:${objectStyle["background-position"]};`);
  });
});

describe("heroImgRevealClass (img visible only where no crop layer covers)", () => {
  const STYLE = { "background-image": 'url("u")' };

  it("no layers ⇒ visible everywhere", () => {
    expect(heroImgRevealClass({ wide: null, narrow: null })).toBe("opacity-100");
  });

  it("a wide layer ⇒ hidden everywhere (narrow always falls back to it)", () => {
    expect(heroImgRevealClass({ wide: STYLE, narrow: STYLE })).toBe("opacity-0");
  });

  it("narrow-only ⇒ hidden on phones, visible from md: up", () => {
    expect(heroImgRevealClass({ wide: null, narrow: STYLE })).toBe("opacity-0 md:opacity-100");
  });
});
