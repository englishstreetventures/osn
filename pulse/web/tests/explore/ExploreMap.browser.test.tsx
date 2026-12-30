import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ExploreMap } from "../../src/explore/ExploreMap";

import "../../src/app.css";
import "../../src/explore/explore.css";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

function rgb(colour: string): [number, number, number] {
  const context = document.createElement("canvas").getContext("2d", { colorSpace: "srgb" })!;
  context.fillStyle = colour;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

async function pixelsOf(element: Element, colour: string): Promise<number> {
  const base64 = await page.screenshot({ element, save: false });
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const want = rgb(colour);
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (want.every((channel, at) => Math.abs(channel - data[i + at]!) <= 2)) count++;
  }
  return count;
}

describe("the heat slider under the keyboard", () => {
  it.each(["light", "dark"])("rings its thumb in the focus colour, %s", async (theme) => {
    await page.viewport(1280, 800);
    document.documentElement.classList.toggle("dark", theme === "dark");
    render(() => (
      <div class="explore-root h-150">
        <ExploreMap events={[]} />
      </div>
    ));
    const slider = screen.getByRole("slider");
    const probe = document.createElement("i");
    probe.style.color = "var(--ui-focus)";
    document.body.append(probe);
    const focus = getComputedStyle(probe).color;
    probe.remove();

    const panel = slider.parentElement!;
    const before = await pixelsOf(panel, focus);
    while (document.activeElement !== slider) await userEvent.tab();
    expect(await pixelsOf(panel, focus)).toBeGreaterThan(before + 40);
  });
});
