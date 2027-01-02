import { contrastRatio } from "@cire/theme";
import { page } from "vitest/browser";

/** An opaque sRGB colour, 0 to 255 a channel. */
export type Rgb = readonly [number, number, number];

/** A screenshot, read a pixel at a time. */
export interface Pixels {
  width: number;
  height: number;
  at: (x: number, y: number) => Rgb;
}

/** How far apart two colours are. */
export const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** `colour`, any opaque CSS colour, by channel. */
export function rgbOf(colour: string): Rgb {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

/** What `element` looks like on screen. */
export async function shot(element: Element): Promise<Pixels> {
  const taken: unknown = await page.screenshot({ element, save: false, base64: true });
  const image = new Image();
  image.src = `data:image/png;base64,${typeof taken === "string" ? taken : (taken as { base64: string }).base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const at = (x: number, y: number): Rgb => {
    const i = (y * image.width + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  return { width: image.width, height: image.height, at };
}

/** The contrast of the strongest line drawn in `element` with the ground at its corner. */
export async function drawnContrast(element: Element): Promise<number> {
  const img = await shot(element);
  const css = (colour: Rgb) => `rgb(${colour.join(", ")})`;
  const ground = css(img.at(0, 0));
  let best = 1;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      best = Math.max(best, contrastRatio(css(img.at(x, y)), ground)!);
    }
  }
  return best;
}
