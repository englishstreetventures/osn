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

async function openOnPhone([natW, natH]: readonly [number, number] = [800, 450]) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [natW, natH];
  render(() => (
    <ImageCropModal
      imageUrl={canvas.toDataURL()}
      slot="hero"
      initialCrop={{ x: 0.3, y: 0.3, w: 0.3, h: 0.3, natW: natW, natH: natH }}
      onSave={async () => "saved"}
      onReset={async () => "saved"}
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

const status = () => document.querySelector("dialog output")!.textContent;

const twoFrames = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

type Finger = Readonly<{ x: number; y: number }>;

const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: Finger[]) =>
  cdp().send("Input.dispatchTouchEvent", { type, touchPoints });

function middleOf(box: Element): Finger {
  const { left, top, width, height } = box.getBoundingClientRect();
  return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) };
}

async function tap(box: Element, at = middleOf(box)) {
  await touch("touchStart", at);
  await touch("touchEnd");
  await twoFrames();
  expect(document.activeElement).toBe(box);
}

const part = (box: Element, image: Element) => {
  const [b, i] = [box.getBoundingClientRect(), image.getBoundingClientRect()];
  return [
    (b.left - i.left) / i.width,
    (b.top - i.top) / i.height,
    b.width / i.width,
    b.height / i.height,
  ];
};

function wholeWidth([natW, natH]: readonly [number, number]) {
  const { clientWidth, clientHeight } = document.querySelector("cropper-canvas")!;
  return Math.min(clientWidth, (clientHeight * natW) / natH);
}

describe("the crop editor on a phone", () => {
  it("names the keys once a keyboard reaches the box, and keeps them there", async () => {
    const { words, box } = await openOnPhone();
    expect(words.checkVisibility()).toBe(false);
    await tabTo(box);
    await expect.poll(() => words.checkVisibility()).toBe(true);
    await expect.poll(() => status()).toMatch(/^30% from the left, 30% from the top/);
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
    await twoFrames();
    expect(stage.clientHeight).toBeLessThan(height - 10);
    expect(image.getBoundingClientRect().width).toBeCloseTo(zoomed, 1);
    for (const [i, side] of part(box, image).entries()) expect(side).toBeCloseTo(chosen[i]!, 3);
  });

  it("takes the focus and moves nothing on a tap, and names the keys at the first key", async () => {
    await page.viewport(390, 300);
    const { words, box, image, dialog } = await openOnPhone();
    const foot = () => dialog.getBoundingClientRect().bottom;
    dialog.scrollTop += box.getBoundingClientRect().top + 18 - foot();
    expect(dialog.scrollTop).toBeGreaterThan(0);
    expect(box.getBoundingClientRect().bottom).toBeGreaterThan(foot() + 5);
    const still = () => [box.x, box.y, box.width, image.style.transform, dialog.scrollTop];
    const before = still();
    await tap(box, { ...middleOf(box), y: Math.round(box.getBoundingClientRect().top + 9) });
    expect(box.isContentEditable || box.matches("input, textarea, [contenteditable]")).toBe(false);
    expect(still()).toEqual(before);
    expect(words.checkVisibility()).toBe(false);
    expect(getComputedStyle(box, "::after").outlineStyle).not.toBe("solid");

    await userEvent.keyboard("{ArrowRight}");
    await expect.poll(() => words.checkVisibility()).toBe(true);
    expect(getComputedStyle(box, "::after").outlineStyle).toBe("solid");
  });

  it.each([
    ["wide", [800, 450]],
    ["tall", [450, 800]],
  ] as const)("zooms in by the first key after a tap: a %s picture", async (_, size) => {
    const { words, box, image } = await openOnPhone(size);
    await tap(box);
    await userEvent.keyboard("=");
    await twoFrames();
    expect(words.checkVisibility()).toBe(true);
    expect(image.getBoundingClientRect().width).toBeCloseTo(wholeWidth(size) * 1.1, 1);
  });

  it.each([
    ["wide", [800, 450]],
    ["tall", [450, 800]],
  ] as const)(
    "keeps the crop when the first key after a tap zooms out of a whole image: a %s picture",
    async (_, size) => {
      const { words, box, image } = await openOnPhone(size);
      const chosen = part(box, image);
      await tap(box);
      await userEvent.keyboard("-");
      await twoFrames();
      expect(words.checkVisibility()).toBe(true);
      expect(image.getBoundingClientRect().width).toBeCloseTo(wholeWidth(size), 1);
      for (const [i, side] of part(box, image).entries()) expect(side).toBeCloseTo(chosen[i]!, 3);
    },
  );

  it("keeps a zoom made by the first key during a drag, once the finger lifts", async () => {
    const { words, box, image } = await openOnPhone();
    const at = middleOf(box);
    await touch("touchStart", at);
    await touch("touchMove", { x: at.x + 20, y: at.y });
    await userEvent.keyboard("=");
    await touch("touchMove", { x: at.x + 40, y: at.y });
    await touch("touchEnd");
    await twoFrames();
    expect(words.checkVisibility()).toBe(true);
    expect(image.getBoundingClientRect().width).toBeCloseTo(wholeWidth([800, 450]) * 1.1, 1);
  });
});
