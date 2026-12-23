import { derivePalette, PALETTE_PRESETS } from "@cire/theme";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  applyPaletteToRoot,
  type InviteTheme,
  sectionScheme,
} from "../../src/components/invite-theme";

vi.mock("@cire/theme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@cire/theme")>();
  return { ...actual, derivePalette: vi.fn(actual.derivePalette) };
});

const root = document.documentElement;
const theme = (over: Partial<InviteTheme> = {}): InviteTheme => ({
  headingFont: null,
  bodyFont: null,
  palettePreset: "evergreen",
  palette: { ...PALETTE_PRESETS.jewel },
  ...over,
});
const token = (name: string) => root.style.getPropertyValue(name);

const palettes = vi.fn();

beforeEach(() => {
  root.removeAttribute("style");
  document.addEventListener("cire:palette", palettes);
  applyPaletteToRoot(theme());
  vi.clearAllMocks();
});

afterEach(() => {
  document.removeEventListener("cire:palette", palettes);
});

it("derives nothing for an equal theme, and still announces the palette", () => {
  const before = root.getAttribute("style");
  applyPaletteToRoot(theme());

  expect(derivePalette).not.toHaveBeenCalled();
  expect(palettes).toHaveBeenCalledOnce();
  expect(root.getAttribute("style")).toBe(before);
});

it("derives once for two equal themes after a change", () => {
  applyPaletteToRoot(theme({ palette: PALETTE_PRESETS.fog }));
  applyPaletteToRoot(theme({ palette: { ...PALETTE_PRESETS.fog } }));

  expect(derivePalette).toHaveBeenCalledOnce();
  expect(token("--color-bg")).toBe(derivePalette(PALETTE_PRESETS.fog)["--color-bg"]);
});

it.each<[string, Partial<InviteTheme>]>([
  ["ground", { palette: { ...PALETTE_PRESETS.jewel, ground: PALETTE_PRESETS.fog.ground } }],
  ["card", { palette: { ...PALETTE_PRESETS.jewel, card: PALETTE_PRESETS.fog.card } }],
  ["ink", { palette: { ...PALETTE_PRESETS.jewel, ink: PALETTE_PRESETS.fog.ink } }],
  ["gilt", { palette: { ...PALETTE_PRESETS.jewel, gilt: PALETTE_PRESETS.fog.gilt } }],
  ["bloom", { palette: { ...PALETTE_PRESETS.jewel, bloom: PALETTE_PRESETS.fog.bloom } }],
  ["preset", { palettePreset: "fog" }],
  ["heading font", { headingFont: "lato" }],
  ["body font", { bodyFont: "cormorant" }],
  ["heading size", { headingSize: "large" }],
  ["heading weight", { headingWeight: "bold" }],
  ["heading style", { headingStyle: "italic" }],
  ["body weight", { bodyWeight: "bold" }],
  ["body style", { bodyStyle: "italic" }],
])("repaints when only the %s changes", (_name, change) => {
  applyPaletteToRoot(theme(change));
  expect(derivePalette).toHaveBeenCalledOnce();
});

it("repaints a theme it has painted before, once another has replaced it", () => {
  const first = token("--color-bg");
  applyPaletteToRoot(theme({ palette: PALETTE_PRESETS.fog }));
  expect(token("--color-bg")).not.toBe(first);
  applyPaletteToRoot(theme());
  expect(token("--color-bg")).toBe(first);
});

it("repaints the same theme when the root no longer holds it", () => {
  const first = token("--color-bg");
  root.removeAttribute("style");
  applyPaletteToRoot(theme());
  expect(token("--color-bg")).toBe(first);
});

it("reads a section's scheme from the palette already derived for the page", () => {
  const next = theme({ palette: PALETTE_PRESETS.fog, tones: { welcome: "card" } });
  expect(sectionScheme(next, "welcome")).toBe("light");
  expect(derivePalette).toHaveBeenCalledOnce();

  applyPaletteToRoot(next);
  expect(sectionScheme(next, "hero")).toBe("light");

  expect(derivePalette).toHaveBeenCalledOnce();
  expect(token("--color-bg")).toBe(derivePalette(PALETTE_PRESETS.fog)["--color-bg"]);
});
