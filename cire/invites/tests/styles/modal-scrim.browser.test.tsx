import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { applyPaletteToRoot } from "../../src/components/invite-theme";

import "../../src/styles/global.css";

afterEach(() => {
  cleanup();
  applyPaletteToRoot(null);
});

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return computed;
}

const DEEP_GROUND_72 = "color-mix(in srgb, var(--ui-ground-deep, #18181b) 72%, transparent)";

const SECTION_GROUND = { "--color-bg": "oklch(90% 0.02 90)" };

async function backdropUnder(
  name: string,
  palettePreset: "jewel" | null,
  panel?: typeof SECTION_GROUND,
): Promise<string> {
  applyPaletteToRoot(palettePreset ? { palettePreset, headingFont: null, bodyFont: null } : null);
  render(() => (
    <Modal open onClose={() => {}} label="Your reply" style={panel}>
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Your reply" });
  for (const animation of dialog.getAnimations({ subtree: true })) animation.finish();
  await page.screenshot({
    path: `__screenshots__/modal-scrim.browser.test.tsx/${name.replaceAll(" ", "-")}.png`,
  });
  return getComputedStyle(dialog, "::backdrop").backgroundColor;
}

describe("Modal's backdrop on the guest site", () => {
  it.each([
    ["the built-in palette", null, undefined],
    ["the jewel palette", "jewel", undefined],
    ["a section's ground on the panel", "jewel", SECTION_GROUND],
  ] as const)("is the deep ground at 72%% under %s", async (name, palettePreset, panel) => {
    const backdrop = await backdropUnder(name, palettePreset, panel);
    expect(backdrop).toBe(paint(DEEP_GROUND_72));
    expect(backdrop).not.toBe(paint("rgb(0 0 0 / 0.5)"));
  });

  it("follows the palette on `<html>`, not a section's ground on the panel", async () => {
    const builtIn = await backdropUnder("compared built-in", null);
    cleanup();
    const jewel = await backdropUnder("compared jewel", "jewel");
    cleanup();
    const section = await backdropUnder("compared section", "jewel", SECTION_GROUND);
    expect(jewel).not.toBe(builtIn);
    expect(section).toBe(jewel);
  });
});
