import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import ColorPicker from "../../src/components/ColorPicker";
import DatePicker from "../../src/components/DatePicker";

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ forcedColors: "none", reducedMotion: "no-preference" });
});

function mount(value: string | null = "#808080") {
  render(() => (
    <div class="bg-bg text-text p-4">
      <ColorPicker label="Accent" value={value} onChange={() => {}} />
    </div>
  ));
  return screen.getByLabelText("Accent colour");
}

async function focusFromKeyboard(trigger: HTMLElement) {
  await userEvent.tab();
  expect(document.activeElement).toBe(trigger);
  expect(trigger.matches(":focus-visible")).toBe(true);
  return getComputedStyle(trigger);
}

describe("ColorPicker's trigger", () => {
  it("wears the date picker's trigger look and its focus ring, drawn at once", async () => {
    const trigger = mount();
    const style = await focusFromKeyboard(trigger);
    const mine = [
      style.boxShadow,
      style.outlineStyle,
      style.height,
      style.borderTopColor,
      style.borderTopLeftRadius,
      style.transitionDuration,
    ];

    cleanup();
    render(() => (
      <div class="bg-bg text-text p-4">
        <DatePicker label="Date" value="2099-06-20" onChange={() => {}} />
      </div>
    ));
    const date = screen.getByRole("button", { name: /^Date/ });
    await userEvent.tab();
    expect(document.activeElement).toBe(date);
    const theirs = getComputedStyle(date);
    expect(mine).toEqual([
      theirs.boxShadow,
      theirs.outlineStyle,
      theirs.height,
      theirs.borderTopColor,
      theirs.borderTopLeftRadius,
      theirs.transitionDuration,
    ]);
    expect(style.boxShadow).not.toBe("none");
  });

  it("keeps a visible focus outline in a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const trigger = mount();
    const rest = getComputedStyle(trigger);
    expect(rest.outlineStyle).toBe("none");
    const focused = await focusFromKeyboard(trigger);
    expect(focused.outlineStyle).toBe("solid");
    expect(Number.parseFloat(focused.outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(Number.parseFloat(focused.outlineOffset)).toBeGreaterThanOrEqual(2);
  });
});

describe("ColorPicker's panel", () => {
  it("leaves in one frame with a transition running inside it", async () => {
    const trigger = mount();
    await userEvent.click(trigger);
    const panel = await screen.findByRole("dialog");
    expect(panel.hasAttribute("data-open")).toBe(true);
    await Promise.all(panel.getAnimations().map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const hex = screen.getByLabelText("Hex");
      hex.classList.add("slow-fade");
      hex.style.opacity = "0.5";
      expect(hex.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(panel.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });
});

describe("ColorPicker's hue track", () => {
  it("paints every hue at full saturation whatever the colour held", async () => {
    const trigger = mount("#808080");
    await userEvent.click(trigger);
    await screen.findByRole("dialog");
    const track = document.querySelector<HTMLElement>('[data-slot="color-picker-slider"]')!;
    expect(track).toBeTruthy();
    const image = getComputedStyle(track).backgroundImage;
    const stops = [...image.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map((m) =>
      m.slice(1).map(Number),
    );
    expect(stops).toEqual([
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
      [0, 255, 255],
      [0, 0, 255],
      [255, 0, 255],
      [255, 0, 0],
    ]);
  });
});
