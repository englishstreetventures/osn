import { page } from "vitest/browser";

export type Pixel = [red: number, green: number, blue: number];

/** Paints the window and reads it back: the colour drawn at a point of it. */
export async function paintedWindow(): Promise<(x: number, y: number) => Pixel> {
  const screenful = document.createElement("div");
  screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
  const layer = document.querySelector("dialog[open]") ?? document.body;
  layer.append(screenful);
  const { width } = screenful.getBoundingClientRect();
  const shot: unknown = await page.screenshot({ element: screenful, save: false, base64: true });
  screenful.remove();
  const image = new Image();
  image.src = `data:image/png;base64,${String(shot)}`;
  await image.decode();
  const scale = image.width / width;
  const pen = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
  pen.drawImage(image, 0, 0);
  return (x, y) => {
    const [r = 0, g = 0, b = 0] = pen.getImageData(
      Math.floor(x * scale),
      Math.floor(y * scale),
      1,
      1,
    ).data;
    return [r, g, b];
  };
}

/** A pixel as a colour `contrastRatio` reads. */
export const css = ([r, g, b]: Pixel) => `rgb(${r}, ${g}, ${b})`;
