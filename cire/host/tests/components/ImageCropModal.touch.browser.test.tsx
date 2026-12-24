import { cleanup, render, screen } from "@tools/solid-testing";
import type { CropperImage, CropperSelection } from "cropperjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ImageCropModal from "../../src/components/ImageCropModal";

beforeEach(async () => {
  await page.viewport(390, 844);
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
});

afterEach(async () => {
  cleanup();
  await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
});

async function openOnPhone() {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [800, 450];
  render(() => (
    <ImageCropModal
      imageUrl={canvas.toDataURL()}
      slot="hero"
      initialCrop={{ x: 0.3, y: 0.3, w: 0.3, h: 0.3, natW: 800, natH: 450 }}
      onSave={async () => {}}
      onReset={async () => {}}
      onClose={() => {}}
    />
  ));
  expect(matchMedia("(any-pointer: fine)").matches).toBe(false);
  const words = await screen.findByText(/^On the box, arrow keys move/);
  const box = document.querySelector("cropper-selection") as CropperSelection;
  const image = document.querySelector("cropper-image") as CropperImage;
  await expect.poll(() => box.width).toBeGreaterThan(0);
  const dialog = document.querySelector("dialog")!;
  for (const animation of dialog.getAnimations({ subtree: true })) animation.finish();
  return { words, box, image, dialog };
}

async function tabTo(box: HTMLElement) {
  screen.getByRole("button", { name: "Free" }).focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(box);
}

const part = (box: Element, image: Element) => {
  const [b, i] = [box.getBoundingClientRect(), image.getBoundingClientRect()];
  return [(b.left - i.left) / i.width, (b.top - i.top) / i.height, b.width / i.width];
};

describe("the crop editor on a phone", () => {
  it("names the keys once a keyboard reaches the box, and keeps them there", async () => {
    const { words, box } = await openOnPhone();
    expect(words.checkVisibility()).toBe(false);
    await tabTo(box);
    await expect.poll(() => words.checkVisibility()).toBe(true);
    await userEvent.tab();
    expect(document.activeElement).not.toBe(box);
    expect(words.checkVisibility()).toBe(true);
  });

  it("keeps the zoom and the crop when the line that names the keys takes its room", async () => {
    const { words, box, image } = await openOnPhone();
    const stage = document.querySelector("cropper-canvas")!;
    image.$zoom(1);
    const [zoomed, height, chosen] = [
      image.getBoundingClientRect().width,
      stage.clientHeight,
      part(box, image),
    ];
    await tabTo(box);
    await expect.poll(() => words.checkVisibility()).toBe(true);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(stage.clientHeight).toBeLessThan(height - 10);
    expect(image.getBoundingClientRect().width).toBeCloseTo(zoomed, 1);
    for (const [i, side] of part(box, image).entries()) expect(side).toBeCloseTo(chosen[i]!, 3);
  });

  it("moves nothing and opens no keyboard on a tap, and names the keys at the first key", async () => {
    const { words, box, image, dialog } = await openOnPhone();
    dialog.scrollTop = 7;
    const still = () => [box.x, box.y, box.width, image.style.transform, dialog.scrollTop];
    const before = still();
    const at = box.getBoundingClientRect();
    const finger = { x: Math.round(at.left + at.width / 2), y: Math.round(at.top + at.height / 2) };
    await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
    await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(document.activeElement).toBe(box);
    expect(box.isContentEditable || box.matches("input, textarea, [contenteditable]")).toBe(false);
    expect(still()).toEqual(before);
    expect(words.checkVisibility()).toBe(false);
    expect(getComputedStyle(box, "::after").outlineStyle).not.toBe("solid");

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => words.checkVisibility()).toBe(true);
    expect(getComputedStyle(box, "::after").outlineStyle).toBe("solid");
  });
});
