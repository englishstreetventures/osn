import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../../src/styles/page.css";
import { ConsentPreferences } from "../../../src/components/consent/ConsentPreferences";
import { resetConsentForTest } from "../../test-support/consent";

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

describe("the consent dialog, as painted", () => {
  afterEach(async () => {
    cleanup();
    resetConsentForTest();
    await page.viewport(414, 896);
  });

  function panel(): HTMLDialogElement {
    render(() => <ConsentPreferences />);
    return document.querySelector("dialog")!;
  }

  it("sits on the page ground it asks for, not the component's raised surface", () => {
    const style = getComputedStyle(panel());

    expect(style.backgroundColor).toBe(paint("var(--color-bg)"));
    expect(style.backgroundColor).not.toBe(paint("var(--ui-surface-raised)"));
  });

  it("is as wide as it asks to be", () => {
    expect(getComputedStyle(panel()).maxWidth).toBe("512px");
  });

  it("keeps the category rows distinguishable from the panel behind them", () => {
    const dialog = panel();
    const row = dialog
      .querySelector<HTMLElement>("input[type=checkbox]")!
      .closest("div")!.parentElement!;
    expect(getComputedStyle(row).backgroundColor).not.toBe(
      getComputedStyle(dialog).backgroundColor,
    );
  });

  it("is a bottom sheet on a phone and stays reachable", async () => {
    const dialog = panel();
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
    const rect = dialog.getBoundingClientRect();

    expect(rect.width).toBeGreaterThan(0);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight + 1);
    expect(rect.top).toBeGreaterThanOrEqual(0);
  });

  it.each([
    [390, 844],
    [1280, 900],
    [320, 568],
  ])("keeps Save in view at %ix%i, with every row within reach above it", async (width, height) => {
    await page.viewport(width, height);
    const dialog = panel();
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished));

    const save = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Save choices",
    )!;
    const seen = () => {
      const rect = save.getBoundingClientRect();
      const frame = dialog.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {
        insideTheSheet: rect.top >= frame.top && rect.bottom <= frame.bottom,
        insideTheScreen: rect.top >= 0 && rect.bottom <= window.innerHeight,
        pressable: save.contains(top),
      };
    };
    const whole = { insideTheSheet: true, insideTheScreen: true, pressable: true };
    expect(seen()).toEqual(whole);

    const rows = dialog.querySelectorAll<HTMLElement>("input[type=checkbox]");
    const last = rows[rows.length - 1]!.closest<HTMLElement>("div.border")!;
    last.scrollIntoView({ block: "end", behavior: "instant" });
    const row = last.getBoundingClientRect();
    expect(row.bottom).toBeLessThanOrEqual(save.parentElement!.getBoundingClientRect().top);
    expect(row.bottom).toBeGreaterThan(dialog.getBoundingClientRect().top);
    expect(seen()).toEqual(whole);
  });
});
