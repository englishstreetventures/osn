import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/styles/global.css";

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-theme");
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

async function backdropIn(theme: "dark" | "light"): Promise<string> {
  document.documentElement.setAttribute("data-theme", theme);
  render(() => (
    <Modal open onClose={() => {}} label="Remove guest">
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Remove guest" });
  for (const animation of dialog.getAnimations({ subtree: true })) animation.finish();
  await page.screenshot({ path: `__screenshots__/modal-scrim.browser.test.tsx/${theme}.png` });
  return getComputedStyle(dialog, "::backdrop").backgroundColor;
}

describe("Modal's backdrop in the portal", () => {
  it.each([["dark"], ["light"]] as const)("is the deep ground at 72%% in %s", async (theme) => {
    const backdrop = await backdropIn(theme);
    expect(backdrop).toBe(paint(DEEP_GROUND_72));
    expect(backdrop).not.toBe(paint("rgb(0 0 0 / 0.5)"));
  });

  it("follows the theme: dark and light paint different backdrops", async () => {
    const dark = await backdropIn("dark");
    cleanup();
    const light = await backdropIn("light");
    expect(light).not.toBe(dark);
  });
});

describe("Modal under reduced motion in the portal", () => {
  afterEach(async () => {
    await commands.emulateMedia({ reducedMotion: "no-preference" });
  });

  it("fades the panel on Modal's own entry time, which the page's clamp leaves alone", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    render(() => (
      <Modal open onClose={() => {}} label="Remove guest">
        <p>Inside</p>
      </Modal>
    ));
    const dialog = await screen.findByRole("dialog", { name: "Remove guest" });
    const style = getComputedStyle(dialog);

    expect(style.transitionProperty).toBe("opacity");
    expect(Number.parseFloat(style.transitionDuration)).toBeGreaterThan(0.05);
    expect(style.transform).toBe("none");
  });
});
