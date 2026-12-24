import { describe, expect, test } from "bun:test";

import {
  contrastOklch,
  contrastRatio,
  derivePalette,
  FONT_CHOICES,
  FONT_STACKS,
  fontChoiceHasStack,
  fontStack,
  formatOklch,
  isSafeCssColor,
  PALETTE_PRESET_KEYS,
  PALETTE_PRESETS,
  paletteAdjustments,
  paletteContrastWarnings,
  parseColor,
  resolveSeeds,
  type PaletteSeeds,
  rgbToOklch,
  sectionToneVars,
  SECTION_TONES,
  toneScheme,
  WCAG_TEXT_MIN,
  WCAG_UI_MIN,
} from "../src/index";

function inSrgb({ l, c, h }: { l: number; c: number; h: number }, tolerance = 1e-3): boolean {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return channels.every((v) => v >= -tolerance && v <= 1 + tolerance);
}

describe("colour round-trip", () => {
  test("hex → oklch → rgb returns the original hex", () => {
    for (const hex of ["#d4af37", "#ffffff", "#000000", "#1b172a", "#c9a961"]) {
      const oklch = parseColor(hex);
      expect(oklch).not.toBeNull();
      const back = parseColor(formatOklch(oklch as never));
      expect(back).not.toBeNull();
      const a = contrastRatio(hex, formatOklch(oklch as never));
      expect(a).toBeCloseTo(1, 2);
      expect(back?.l).toBeCloseTo((oklch as never as { l: number }).l, 2);
    }
  });

  test("an oklch input is read directly, not round-tripped through sRGB", () => {
    const parsed = parseColor("oklch(74.99% 0.0854 82.08)");
    expect(parsed?.l).toBeCloseTo(0.7499, 4);
    expect(parsed?.c).toBeCloseTo(0.0854, 4);
    expect(parsed?.h).toBeCloseTo(82.08, 2);
  });

  test("a neutral colour reports a stable hue rather than floating-point noise", () => {
    expect(rgbToOklch({ r: 0.5, g: 0.5, b: 0.5 }).h).toBe(0);
  });

  test("alpha is emitted only when translucent", () => {
    expect(formatOklch({ l: 0.5, c: 0.1, h: 90, a: 1 })).toBe("oklch(50% 0.1 90)");
    expect(formatOklch({ l: 0.5, c: 0.1, h: 90, a: 0.35 })).toBe("oklch(50% 0.1 90 / 0.35)");
  });
});

describe("derivePalette", () => {
  test("every emitted value passes the CSS-colour allow-list", () => {
    for (const key of PALETTE_PRESET_KEYS) {
      for (const [token, value] of Object.entries(derivePalette(PALETTE_PRESETS[key]))) {
        expect(isSafeCssColor(value), `${key}/${token} = ${value}`).toBe(true);
      }
    }
  });

  test("a preset with no seed edits renders as THAT preset, not the default", () => {
    for (const key of PALETTE_PRESET_KEYS) {
      expect(derivePalette({}, key), key).toEqual(derivePalette(PALETTE_PRESETS[key]));
    }
  });

  test("an organiser's own seed still wins over the preset it sits on", () => {
    const v = derivePalette({ gilt: "#112233" }, "chapel");
    expect(v["--color-gold"]).toBe(
      derivePalette({ ...PALETTE_PRESETS.chapel, gilt: "#112233" })["--color-gold"],
    );
    expect(v["--color-bg"]).toBe(derivePalette(PALETTE_PRESETS.chapel)["--color-bg"]);
  });

  test("an unknown or absent preset key degrades to the built-in scheme", () => {
    const builtIn = derivePalette(PALETTE_PRESETS.evergreen);
    expect(derivePalette({}, "not-a-preset")).toEqual(builtIn);
    expect(derivePalette({}, null)).toEqual(builtIn);
    expect(derivePalette({})).toEqual(builtIn);
  });

  test("resolveSeeds is the one definition of a half-filled scheme", () => {
    expect(resolveSeeds({ gilt: "#112233" }, "jewel")).toEqual({
      ...PALETTE_PRESETS.jewel,
      gilt: "#112233",
    });
    expect(resolveSeeds(null, "fog")).toEqual({ ...PALETTE_PRESETS.fog });
  });

  test("falls back to the default preset for a missing or unparseable seed", () => {
    const expected = derivePalette(PALETTE_PRESETS.evergreen);
    expect(derivePalette(null)).toEqual(expected);
    expect(derivePalette({ ground: "not-a-colour", card: "" })).toEqual(expected);
  });
});

describe("contrast is enforced, not advised", () => {
  const textPairs = [
    ["--color-text", "--color-bg"],
    ["--color-text", "--color-surface"],
    ["--color-text", "--color-surface-raised"],
    ["--color-gold-ink", "--color-bg"],
    ["--color-gold-ink", "--color-surface"],
    ["--color-gold-ink", "--color-surface-raised"],
    ["--color-bg", "--color-bloom"],
    ["--color-on-gold", "--color-gold"],
  ] as const;
  const uiPairs = [
    ["--color-text-muted", "--color-surface"],
    ["--color-text-muted", "--color-bg"],
    ["--color-text-muted", "--color-surface-raised"],
    ["--color-gold", "--color-surface-raised"],
    ["--color-gold", "--color-bg"],
    ["--color-bloom", "--color-surface-raised"],
    ["--color-border-strong", "--color-surface"],
    ["--color-border-strong", "--color-surface-raised"],
    ["--color-border-strong", "--color-bg"],
    ["--invite-focus", "--color-bg"],
    ["--color-error", "--color-surface"],
    ["--color-success", "--color-surface"],
  ] as const;

  for (const key of PALETTE_PRESET_KEYS) {
    test(`preset ${key} clears WCAG on every derived pair`, () => {
      const v = derivePalette(PALETTE_PRESETS[key]);
      for (const [fg, bg] of textPairs) {
        expect(
          contrastRatio(v[fg] as string, v[bg] as string),
          `${key} ${fg}/${bg}`,
        ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      }
      for (const [fg, bg] of uiPairs) {
        expect(
          contrastRatio(v[fg] as string, v[bg] as string),
          `${key} ${fg}/${bg}`,
        ).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      }
    });
  }

  test("a deliberately awful palette still comes out readable", () => {
    const awful: PaletteSeeds = {
      ground: "#7a7a7a",
      card: "#7d7d7d",
      ink: "#808080",
      gilt: "#828282",
      bloom: "#858585",
    };
    const v = derivePalette(awful);
    expect(
      contrastRatio(v["--color-text"] as string, v["--color-bg"] as string),
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    expect(
      contrastRatio(v["--color-text"] as string, v["--color-surface"] as string),
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  });

  test("a well-chosen seed is passed through untouched", () => {
    const v = derivePalette(PALETTE_PRESETS.evergreen);
    expect(v["--color-gold"]).toBe(
      formatOklch(parseColor(PALETTE_PRESETS.evergreen.gilt) as never),
    );
  });

  test("success starts darker than error on a dark card, and still clears WCAG", () => {
    const v = derivePalette(PALETTE_PRESETS.evergreen);
    const success = parseColor(v["--color-success"] as string)!;
    const error = parseColor(v["--color-error"] as string)!;
    expect(success.l).toBeLessThan(error.l);
    expect(
      contrastRatio(v["--color-success"] as string, v["--color-surface"] as string),
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  });

  test("gold-as-prose leaves the metal alone when the metal is already legible", () => {
    const v = derivePalette(PALETTE_PRESETS.evergreen);
    expect(v["--color-gold-ink"]).toBe(v["--color-gold"]);
  });

  test("rescues a gold that clears the UI floor and fails as text (WCAG 1.4.3)", () => {
    const FIELD = {
      ground: "#CEC6B6",
      card: "#D6CFC2",
      ink: "#242218",
      gilt: "#938976",
      bloom: "#C7D1D5",
    };
    const v = derivePalette(FIELD);
    const surfaces = ["--color-bg", "--color-surface", "--color-surface-raised"] as const;

    for (const bg of surfaces) {
      const metal = contrastRatio(v["--color-gold"]!, v[bg]!)!;
      expect({ bg, ok: metal >= WCAG_UI_MIN && metal < WCAG_TEXT_MIN }).toEqual({ bg, ok: true });
      expect(contrastRatio(v["--color-gold-ink"]!, v[bg]!), bg).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
      expect(contrastRatio(v["--color-text"]!, v[bg]!), bg).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      expect(contrastRatio(v["--color-text-muted"]!, v[bg]!), bg).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    }

    expect(contrastRatio(v["--color-gold"]!, v["--color-surface"]!)).toBeCloseTo(3.35, 1);
    expect(contrastRatio(v["--color-gold"]!, "#756C59")).toBeCloseTo(1, 2);
    expect(v["--color-gold-ink"]).not.toBe(v["--color-gold"]);
    expect(parseColor(v["--color-gold-ink"]!)!.l).toBeLessThan(parseColor(v["--color-gold"]!)!.l);
    expect(paletteContrastWarnings(v)).toEqual([]);
  });

  test("no curated preset reports an adjusted seed", () => {
    for (const key of PALETTE_PRESET_KEYS) {
      expect({ key, adjustments: paletteAdjustments(PALETTE_PRESETS[key]) }).toEqual({
        key,
        adjustments: [],
      });
    }
  });

  test("garden's bloom paints exactly as the preset names it", () => {
    const v = derivePalette(PALETTE_PRESETS.garden);
    expect(v["--color-bloom"]).toBe(formatOklch(parseColor(PALETTE_PRESETS.garden.bloom)!));
  });

  test("on-gold ink keeps the page colour when it already reads on the metal", () => {
    const v = derivePalette(PALETTE_PRESETS.evergreen);
    expect(v["--color-on-gold"]).toBe(v["--color-bg"]);
  });

  test("on-gold ink walks toward black when black is the stronger pole (chapel)", () => {
    const v = derivePalette(PALETTE_PRESETS.chapel);
    const onGold = parseColor(v["--color-on-gold"]!)!;
    const gold = parseColor(v["--color-gold"]!)!;
    expect(contrastOklch(onGold, gold)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    expect(onGold.l).toBeLessThan(gold.l);
    expect(v["--color-gold"]).toBe(formatOklch(parseColor(PALETTE_PRESETS.chapel.gilt)!));
  });

  test("on-gold ink walks toward white when white is the stronger pole (garden)", () => {
    const v = derivePalette(PALETTE_PRESETS.garden);
    const onGold = parseColor(v["--color-on-gold"]!)!;
    const gold = parseColor(v["--color-gold"]!)!;
    expect(contrastOklch(onGold, gold)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    expect(onGold.l).toBeGreaterThan(gold.l);
  });

  test("on-gold ink keeps the scheme's tint and stops at the bar, short of the pole", () => {
    const BLACK = { l: 0, c: 0, h: 0, a: 1 };
    const WHITE = { l: 1, c: 0, h: 0, a: 1 };
    const cases = [
      { key: "chapel", from: "ink", pole: BLACK },
      { key: "garden", from: "ground", pole: WHITE },
    ] as const;
    for (const { key, from, pole } of cases) {
      const v = derivePalette(PALETTE_PRESETS[key]);
      const onGold = parseColor(v["--color-on-gold"]!)!;
      const seed = parseColor(PALETTE_PRESETS[key][from])!;
      const gold = parseColor(v["--color-gold"]!)!;
      expect({ key, hue: Math.round(onGold.h) }).toEqual({ key, hue: Math.round(seed.h) });
      expect(onGold.c, key).toBeLessThanOrEqual(seed.c);
      expect(contrastOklch(onGold, gold), key).toBeLessThan(contrastOklch(pole, gold));
    }
  });

  test("on-gold ink keeps the page colour whenever it reads, even where black would read better", () => {
    const v = derivePalette({
      ground: "#ffffff",
      card: "#ffffff",
      ink: "#333333",
      gilt: "#767676",
    });
    expect(v["--color-on-gold"]).toBe(v["--color-bg"]);
  });

  test("on-gold ink lightens the ink on a dark scheme whose gold sits mid-tone", () => {
    const ink = "oklch(66% 0.05 30)";
    const v = derivePalette({
      ground: "oklch(18% 0.04 260)",
      card: "oklch(22% 0.04 260)",
      ink,
      gilt: "oklch(50% 0.08 80)",
    });
    const onGold = parseColor(v["--color-on-gold"]!)!;
    expect(contrastOklch(onGold, parseColor(v["--color-gold"]!)!)).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
    expect(onGold.l).toBeGreaterThan(parseColor(ink)!.l);
    expect(Math.round(onGold.h)).toBe(30);
  });

  test("on-gold ink clears the text bar on the muted field schemes too", () => {
    for (const seeds of [
      { ground: "#CEC6B6", card: "#D6CFC2", ink: "#242218", gilt: "#938976", bloom: "#C7D1D5" },
      { ground: "#d6cfc2", card: "#e4ded3", ink: "#2b2721", gilt: "#756c59" },
    ]) {
      const v = derivePalette(seeds);
      expect(
        contrastRatio(v["--color-on-gold"]!, v["--color-gold"]!),
        seeds.ground,
      ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    }
  });

  test("reports which seeds it had to move, and stays quiet when it moved none", () => {
    expect(paletteAdjustments(PALETTE_PRESETS.evergreen)).toEqual([]);
    const reports = paletteAdjustments({
      ground: "#ffffff",
      card: "#ffffff",
      ink: "#fafafa",
      gilt: "#fefefe",
      bloom: "#fdfdfd",
    });
    expect(reports.map((r) => r.token).toSorted()).toEqual(["bloom", "gilt", "ink"]);
    expect(reports.filter((r) => r.reason.trim() === "")).toEqual([]);
  });

  test("reports a bloom that clears the UI floor but not the label's text bar", () => {
    const seeds = { ground: "#ffffff", bloom: "#888888" };
    const seedRatio = contrastRatio(seeds.bloom, seeds.ground)!;
    expect(seedRatio).toBeGreaterThan(WCAG_UI_MIN);
    expect(seedRatio).toBeLessThan(WCAG_TEXT_MIN);

    const reports = paletteAdjustments(seeds);
    expect(reports.map((r) => r.token)).toContain("bloom");
    expect(reports.filter((r) => r.reason.trim() === "")).toEqual([]);
    const v = derivePalette(seeds);
    expect(contrastRatio(v["--color-bloom"]!, v["--color-bg"]!)).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
  });
});

describe("residual contrast warnings", () => {
  test("every curated preset is clean", () => {
    for (const key of PALETTE_PRESET_KEYS) {
      expect({
        key,
        warnings: paletteContrastWarnings(derivePalette(PALETTE_PRESETS[key])),
      }).toEqual({ key, warnings: [] });
    }
  });

  test("the two notices describe different things, neither derivable from the other", () => {
    const seeds = { ground: "#101010", card: "#f2f2f2", ink: "#eeeeee", bloom: "#111111" };
    const moved = paletteAdjustments(seeds).map((a) => a.token);
    const survived = paletteContrastWarnings(derivePalette(seeds)).map((w) => w.id);
    expect(moved).toContain("ink");
    expect(survived).toContain("text-on-raised");
    for (const token of moved) expect(survived.some((id) => id.startsWith(token))).toBe(false);
  });

  test("a rescue that leaves a residual is still warned about", () => {
    const warnings = paletteContrastWarnings(
      derivePalette({
        ground: "#ffffff",
        card: "#ffffff",
        ink: "#fafafa",
        gilt: "#fefefe",
        bloom: "#fdfdfd",
      }),
    );
    expect(warnings.map((w) => w.id)).toEqual(["text-on-raised", "gilt-on-raised"]);
    for (const warning of warnings) expect(warning.ratio).toBeLessThan(warning.required);
    expect(warnings.find((w) => w.id === "text-on-raised")!.ratio).toBeLessThan(WCAG_TEXT_MIN);
  });

  test("a mid-tone page that no bloom can label is warned about, at the text bar", () => {
    const v = derivePalette({
      ground: "oklch(52% 0 0)",
      card: "oklch(56% 0 0)",
      ink: "#ffffff",
      gilt: "#828282",
      bloom: "#858585",
    });
    const warning = paletteContrastWarnings(v).find((w) => w.id === "label-on-bloom");
    expect(warning?.required).toBe(WCAG_TEXT_MIN);
    expect(warning?.ratio).toBeLessThan(WCAG_TEXT_MIN);
    expect(warning?.ratio).toBeCloseTo(contrastRatio(v["--color-bg"]!, v["--color-bloom"]!)!, 1);
  });

  test("holds secondary text to the TEXT minimum, not the UI floor", () => {
    const straddle = derivePalette({ ground: "#101010", card: "#f2f2f2", ink: "#eeeeee" });
    expect(
      paletteContrastWarnings(straddle).find((w) => w.id === "muted-on-raised")!.required,
    ).toBe(WCAG_TEXT_MIN);
    const cream = derivePalette({
      ground: "#d6cfc2",
      card: "#e4ded3",
      ink: "#2b2721",
      gilt: "#756c59",
    });
    expect(
      contrastRatio(cream["--color-text-muted"]!, cream["--color-bg"]!),
    ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    expect(paletteContrastWarnings(cream)).toEqual([]);
  });

  test("names the pairs a near-white card on a black page breaks", () => {
    const warnings = paletteContrastWarnings(
      derivePalette({
        ground: "#101010",
        card: "#f2f2f2",
        ink: "#eeeeee",
        gilt: "#d4af37",
        bloom: "#c0392b",
      }),
    );
    expect(warnings.map((w) => w.id).toSorted()).toEqual([
      "gilt-ink-on-raised",
      "gilt-ink-on-surface",
      "gilt-on-raised",
      "muted-on-raised",
      "muted-on-surface",
      "text-on-raised",
    ]);
    for (const warning of warnings) {
      expect(warning.ratio).toBeLessThan(warning.required);
      expect(warning.message.length).toBeGreaterThan(0);
    }
    const gilt = warnings.find((w) => w.id === "gilt-on-raised")!;
    expect(gilt.required).toBe(WCAG_UI_MIN);
    expect(warnings.find((w) => w.id === "text-on-raised")!.required).toBe(WCAG_TEXT_MIN);
  });

  test("warns when a COHERENT scheme leaves prose gold short on the card surface", () => {
    const seeds = { ground: "#831de1", card: "#d72920", ink: "#07649a", gilt: "#98d0c2" };
    const tokens = derivePalette(seeds);

    const lightness = (["--color-bg", "--color-surface", "--color-surface-raised"] as const).map(
      (t) => parseColor(tokens[t]!)!.l,
    );
    expect(new Set(lightness.map((l) => l < 0.5)).size).toBe(1);

    expect(contrastRatio(tokens["--color-gold-ink"]!, tokens["--color-surface"]!)).toBeLessThan(
      WCAG_TEXT_MIN,
    );
    const warning = paletteContrastWarnings(tokens).find((w) => w.id === "gilt-ink-on-surface");
    expect(warning?.required).toBe(WCAG_TEXT_MIN);
    expect(warning?.ratio).toBeLessThan(WCAG_TEXT_MIN);
  });

  test("every residual pair has a scheme that triggers it", () => {
    const schemes = [
      derivePalette({
        ground: "#8a57ac",
        card: "#b13f6c",
        ink: "#59c366",
        gilt: "#179033",
        bloom: "#07cc84",
      }),
      derivePalette({
        ground: "#101010",
        card: "#f2f2f2",
        ink: "#eeeeee",
        gilt: "#d4af37",
        bloom: "#e74c3c",
      }),
      {
        ...derivePalette(PALETTE_PRESETS.chapel),
        "--color-on-gold": derivePalette(PALETTE_PRESETS.chapel)["--color-bg"],
      },
    ];
    const warnings = schemes.flatMap((tokens) => paletteContrastWarnings(tokens));
    expect(warnings.filter((w) => w.message.trim() === "").map((w) => w.id)).toEqual([]);
    const all = new Set(warnings.map((w) => w.id));
    expect([...all].toSorted()).toEqual(
      [
        "text-on-raised",
        "muted-on-raised",
        "muted-on-ground",
        "muted-on-surface",
        "gilt-on-raised",
        "bloom-on-raised",
        "label-on-bloom",
        "label-on-gold",
        "gilt-ink-on-raised",
        "gilt-ink-on-surface",
        "border-strong-on-surface",
      ].toSorted(),
    );
  });

  test("the on-gold ink clears the text bar on any scheme an organiser can pick", () => {
    let state = 0x2f6b_1a3d;
    const next = () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state.toString(16).padStart(8, "0").slice(0, 6);
    };
    let walked = 0;
    for (let i = 0; i < 500; i++) {
      const seeds = {
        ground: `#${next()}`,
        card: `#${next()}`,
        ink: `#${next()}`,
        gilt: `#${next()}`,
        bloom: `#${next()}`,
      };
      const v = derivePalette(seeds);
      const onGold = v["--color-on-gold"]!;
      expect({
        seeds,
        ok: contrastRatio(onGold, v["--color-gold"]!)! >= WCAG_TEXT_MIN,
      }).toEqual({ seeds, ok: true });
      if (onGold === v["--color-bg"] || onGold === v["--color-text"]) continue;
      walked++;
      const label = parseColor(onGold)!;
      const sources = [v["--color-bg"]!, v["--color-text"]!].map((s) => parseColor(s)!.c);
      const keptAll = sources.some((c) => Math.abs(label.c - c) < 1e-4);
      const atEdge = !inSrgb({ ...label, c: label.c + 0.002 }, 0);
      expect({ seeds, onGold, inSrgb: inSrgb(label), kept: keptAll || atEdge }).toEqual({
        seeds,
        onGold,
        inSrgb: true,
        kept: true,
      });
    }
    expect(walked).toBeGreaterThan(300);
  });

  test("measures each pair against the surface its message names", () => {
    const raisedOnly = derivePalette({
      ground: "#101010",
      card: "#f2f2f2",
      ink: "#eeeeee",
      gilt: "#d4af37",
      bloom: "#c0392b",
    });
    const ids = paletteContrastWarnings(raisedOnly).map((w) => w.id);
    expect(ids).toContain("gilt-on-raised");
    const onCard = contrastRatio(raisedOnly["--color-gold"]!, raisedOnly["--color-surface"]!)!;
    const onRaised = contrastRatio(
      raisedOnly["--color-gold"]!,
      raisedOnly["--color-surface-raised"]!,
    )!;
    expect(onCard).not.toBeCloseTo(onRaised, 2);
    const reported = paletteContrastWarnings(raisedOnly).find((w) => w.id === "gilt-on-raised")!;
    expect(reported.ratio).toBeCloseTo(onRaised, 1);
  });

  test("warns about bloom on the card surface it actually paints", () => {
    const raisedOnly = derivePalette({
      ground: "#101010",
      card: "#f2f2f2",
      ink: "#eeeeee",
      gilt: "#d4af37",
      bloom: "#e74c3c",
    });
    const ids = paletteContrastWarnings(raisedOnly).map((w) => w.id);
    expect(ids).toContain("bloom-on-raised");
    const onRaised = contrastRatio(
      raisedOnly["--color-bloom"]!,
      raisedOnly["--color-surface-raised"]!,
    )!;
    const reported = paletteContrastWarnings(raisedOnly).find((w) => w.id === "bloom-on-raised")!;
    expect(reported.ratio).toBeCloseTo(onRaised, 1);
  });

  test("an unparseable or missing token is skipped, not reported as a failure", () => {
    expect(paletteContrastWarnings({})).toEqual([]);
    expect(paletteContrastWarnings({ "--color-text": "not-a-colour" })).toEqual([]);
  });
});

describe("surface ordering", () => {
  test("raised sits further from the page than card, in either direction", () => {
    const dark = derivePalette(PALETTE_PRESETS.evergreen);
    const light = derivePalette(PALETTE_PRESETS.fog);
    const l = (v: string) => (parseColor(v) as never as { l: number }).l;

    expect(l(dark["--color-surface"] as string)).toBeGreaterThan(l(dark["--color-bg"] as string));
    expect(l(dark["--color-surface-raised"] as string)).toBeGreaterThan(
      l(dark["--color-surface"] as string),
    );

    expect(l(light["--color-surface-raised"] as string)).not.toBe(
      l(light["--color-surface"] as string),
    );
  });

  test("a raised surface is always visibly distinct from its card", () => {
    const l = (v: string) => (parseColor(v) as never as { l: number }).l;
    for (const key of PALETTE_PRESET_KEYS) {
      const v = derivePalette(PALETTE_PRESETS[key]);
      const gap = Math.abs(
        l(v["--color-surface-raised"] as string) - l(v["--color-surface"] as string),
      );
      expect(gap, `${key} raised vs card`).toBeGreaterThan(0.02);
    }
    for (const card of ["#ffffff", "#000000", "#fefefe", "#010101"]) {
      const v = derivePalette({ ground: card, card, ink: "#808080", gilt: "#888", bloom: "#777" });
      const gap = Math.abs(
        l(v["--color-surface-raised"] as string) - l(v["--color-surface"] as string),
      );
      expect(gap, `card ${card}`).toBeGreaterThan(0.02);
    }
  });

  test("an inverted pick (dark card on a pale page) keeps the surfaces in order", () => {
    const v = derivePalette({
      ground: "#ffffff",
      card: "#e0e0e0",
      ink: "#111111",
      gilt: "#8a6d1f",
      bloom: "#7a3f5f",
    });
    const l = (s: string) => (parseColor(s) as never as { l: number }).l;
    expect(l(v["--color-surface"] as string)).toBeLessThan(l(v["--color-bg"] as string));
    expect(l(v["--color-surface-raised"] as string)).toBeLessThan(
      l(v["--color-surface"] as string),
    );
  });
});

describe("fonts", () => {
  test("every choice but `default` has a stack, and every stack is a choice", () => {
    for (const choice of FONT_CHOICES) {
      expect(fontChoiceHasStack(choice), choice).toBe(true);
      if (choice !== "default") expect(fontStack(choice), choice).not.toBeNull();
    }
    expect(Object.keys(FONT_STACKS).toSorted()).toEqual(
      FONT_CHOICES.filter((c) => c !== "default").toSorted(),
    );
  });

  test("an unknown choice keeps the built-in token rather than injecting a value", () => {
    for (const bad of ["default", "unknown", "../../etc/passwd", ""]) {
      expect(fontStack(bad), bad).toBeNull();
    }
  });
});

describe("hero scrim", () => {
  test("scrims dark on a dark page and light on a light page", () => {
    const l = (v: string) => (parseColor(v) as never as { l: number }).l;
    const dark = derivePalette(PALETTE_PRESETS.evergreen);
    const light = derivePalette(PALETTE_PRESETS.chapel);
    expect(l(dark["--invite-scrim-to"] as string)).toBeLessThan(0.2);
    expect(l(light["--invite-scrim-to"] as string)).toBeGreaterThan(0.8);
  });

  test("keeps the built-in scrim dark, so today's invite is unchanged", () => {
    const v = derivePalette(PALETTE_PRESETS.evergreen);
    expect(v["--invite-scrim-from"]).toContain("/ 0.3");
    expect(v["--invite-scrim-to"]).toContain("/ 0.55");
  });
});

describe("sectionToneVars", () => {
  test("an absent or unknown tone falls back to the page ground", () => {
    expect(sectionToneVars(null)).toEqual({ "--invite-section-bg": "var(--color-bg)" });
    expect(sectionToneVars("nonsense" as never)).toEqual({
      "--invite-section-bg": "var(--color-bg)",
    });
  });
});

describe("toast tokens", () => {
  test("paints the toast on the raised surface, matching where it actually sits", () => {
    const tokens = derivePalette(PALETTE_PRESETS.evergreen);
    expect(tokens["--toast-surface"]).toBe(tokens["--color-surface-raised"]);
  });

  test("clears WCAG text contrast on every preset scheme", () => {
    for (const key of PALETTE_PRESET_KEYS) {
      const tokens = derivePalette(PALETTE_PRESETS[key]);
      const surface = parseColor(tokens["--toast-surface"])!;
      for (const token of ["--toast-ink", "--toast-error", "--toast-success"] as const) {
        const fg = parseColor(tokens[token])!;
        expect(contrastOklch(fg, surface), `${token} on ${key}`).toBeGreaterThanOrEqual(
          WCAG_TEXT_MIN,
        );
      }
    }
  });

  test("clears contrast on a straddling scheme too", () => {
    const tokens = derivePalette({
      ground: "oklch(12% 0.02 260)",
      card: "oklch(96% 0.01 90)",
      ink: "oklch(20% 0.02 260)",
      gilt: "oklch(70% 0.09 82)",
      bloom: "oklch(65% 0.12 25)",
    });
    const surface = parseColor(tokens["--toast-surface"])!;
    for (const token of ["--toast-ink", "--toast-error", "--toast-success"] as const) {
      expect(contrastOklch(parseColor(tokens[token])!, surface), token).toBeGreaterThanOrEqual(
        WCAG_TEXT_MIN,
      );
    }
  });

  test("costs nothing on a scheme that already works", () => {
    const tokens = derivePalette(PALETTE_PRESETS.evergreen);
    expect(tokens["--toast-error"]).toBe(tokens["--color-error"]);
    expect(tokens["--toast-success"]).toBe(tokens["--color-success"]);
  });

  test("keeps the organiser's hue — a corrected red is still their red", () => {
    const tokens = derivePalette(PALETTE_PRESETS.jewel);
    const page = parseColor(tokens["--color-error"])!;
    const toast = parseColor(tokens["--toast-error"])!;
    expect(Math.abs(toast.h - page.h)).toBeLessThan(1);
  });
});

describe("toneScheme", () => {
  const schemeOf = (
    seeds: Parameters<typeof derivePalette>[0],
    preset: string | null,
    tone: string | null | undefined,
  ) => toneScheme(derivePalette(seeds, preset), tone);
  const DARK_PRESETS = ["evergreen", "jewel"] as const;
  const LIGHT_PRESETS = ["fog", "chapel", "garden"] as const;

  test("every preset's surfaces read on the side its ground does, on every tone", () => {
    expect([...DARK_PRESETS, ...LIGHT_PRESETS].toSorted()).toEqual(PALETTE_PRESET_KEYS.toSorted());
    for (const tone of SECTION_TONES) {
      for (const preset of DARK_PRESETS) expect(schemeOf(null, preset, tone)).toBe("dark");
      for (const preset of LIGHT_PRESETS) expect(schemeOf(null, preset, tone)).toBe("light");
    }
  });

  test("reads the tone's own surface, not the page ground", () => {
    const seeds = { card: "oklch(25% 0.03 85)" };
    expect(schemeOf(seeds, "chapel", "ground")).toBe("light");
    expect(schemeOf(seeds, "chapel", "card")).toBe("dark");
    expect(schemeOf(seeds, "chapel", "raised")).toBe("dark");
    const lit = { card: "oklch(92% 0.01 150)" };
    expect(schemeOf(lit, "evergreen", "ground")).toBe("dark");
    expect(schemeOf(lit, "evergreen", "card")).toBe("light");
    expect(schemeOf(lit, "evergreen", "raised")).toBe("light");
  });

  test("an absent or unknown tone reads as the ground", () => {
    const seeds = { card: "oklch(25% 0.03 85)" };
    expect(schemeOf(seeds, "chapel", null)).toBe("light");
    expect(schemeOf(seeds, "chapel", undefined)).toBe("light");
    expect(schemeOf(seeds, "chapel", "sideways")).toBe("light");
  });

  test("splits at half lightness, as the hero scrim does", () => {
    expect(schemeOf({ ground: "oklch(49% 0 0)" }, "fog", "ground")).toBe("dark");
    expect(schemeOf({ ground: "oklch(50% 0 0)" }, "fog", "ground")).toBe("light");
    expect(derivePalette({ ground: "oklch(49% 0 0)" }, "fog")["--invite-scrim-from"]).toMatch(
      /^oklch\(8%/,
    );
    expect(derivePalette({ ground: "oklch(50% 0 0)" }, "fog")["--invite-scrim-from"]).toMatch(
      /^oklch\(97%/,
    );
  });

  test("an unknown preset falls back to the default, which is dark", () => {
    expect(schemeOf(null, "nope", "ground")).toBe("dark");
    expect(schemeOf(null, null, "ground")).toBe("dark");
  });
});
