import { cleanup, render, screen } from "@tools/solid-testing";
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

describe("the crop editor on a phone", () => {
  it("names the keys once a keyboard reaches the box, and keeps them there", async () => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [800, 450];
    render(() => (
      <ImageCropModal
        imageUrl={canvas.toDataURL()}
        slot="hero"
        initialCrop={null}
        onSave={async () => {}}
        onReset={async () => {}}
        onClose={() => {}}
      />
    ));
    expect(matchMedia("(any-pointer: fine)").matches).toBe(false);
    const words = await screen.findByText(/^On the box, arrow keys move/);
    const box = document.querySelector<HTMLElement>("cropper-selection")!;
    expect(words.checkVisibility()).toBe(false);

    screen.getByRole("button", { name: "Free" }).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(box);
    await expect.poll(() => words.checkVisibility()).toBe(true);
    await userEvent.tab();
    expect(document.activeElement).not.toBe(box);
    expect(words.checkVisibility()).toBe(true);
  });
});
