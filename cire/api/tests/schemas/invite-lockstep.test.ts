import { describe, expect, it } from "bun:test";

import { PALETTE_SEED_KEYS } from "@cire/theme";

import { InviteThemeBody, THEME_SECTIONS } from "../../src/schemas/invite";

describe("InviteThemeBody ↔ @cire/theme lockstep", () => {
  const fields = Object.keys(InviteThemeBody.fields);

  it("declares one seed field per palette seed key", () => {
    const expected = PALETTE_SEED_KEYS.map(
      (key) => `palette${key.charAt(0).toUpperCase()}${key.slice(1)}`,
    );
    expect(
      fields.filter((f) => f.startsWith("palette") && f !== "palettePreset").toSorted(),
    ).toEqual(expected.toSorted());
  });

  it("declares one tone field per themeable section", () => {
    const expected = THEME_SECTIONS.map((section) => `${section}Tone`);
    expect(fields.filter((f) => f.endsWith("Tone")).toSorted()).toEqual(expected.toSorted());
  });
});
