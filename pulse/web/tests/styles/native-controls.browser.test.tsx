import { Input } from "@shared/ui/ui/input";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/app.css";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

function luminance(r: number, g: number, b: number): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

async function contrastInside(element: Element): Promise<number> {
  const base64 = await page.screenshot({ element, save: false });
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const inset = Math.round(image.height / 5);
  const { data } = context.getImageData(
    inset,
    inset,
    image.width - 2 * inset,
    image.height - 2 * inset,
  );
  const ground = luminance(data[0]!, data[1]!, data[2]!);
  let best = 1;
  for (let i = 0; i < data.length; i += 4) {
    const ink = luminance(data[i]!, data[i + 1]!, data[i + 2]!);
    best = Math.max(best, (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05));
  }
  return best;
}

describe("the browser's own parts of a control", () => {
  it.each(["light", "dark"])("draws a date field's calendar mark to be seen, %s", async (theme) => {
    await page.viewport(390, 844);
    document.documentElement.classList.toggle("dark", theme === "dark");
    render(() => (
      <div class="p-4">
        <Input type="datetime-local" aria-label="When" class="text-transparent!" />
      </div>
    ));
    expect(await contrastInside(screen.getByLabelText("When"))).toBeGreaterThanOrEqual(3);
  });
});
