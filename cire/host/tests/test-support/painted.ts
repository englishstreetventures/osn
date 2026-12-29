import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { expect } from "vitest";

/** The colour an element is painted on: its ancestors' grounds, composited. */
export function backdrop(el: Element): string {
  const layers: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") layers.push(bg);
  }
  layers.push(getComputedStyle(document.documentElement).backgroundColor);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers.toReversed()) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** `colour` composited over `ground`, as an opaque rgb string. */
export function over(colour: string, ground: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

/** Every word drawn under `root` meets the WCAG AA text contrast. */
export function expectReadable(root: Element) {
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    const words =
      el instanceof HTMLTextAreaElement
        ? el.value
        : [...el.childNodes]
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent)
            .join("")
            .trim();
    const box = el.getBoundingClientRect();
    if (!words || box.width <= 1 || box.height <= 1) continue;
    const ground = backdrop(el);
    const ratio = contrastRatio(over(getComputedStyle(el).color, ground), ground)!;
    expect(ratio, `"${words}" reads at ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
      WCAG_TEXT_MIN,
    );
  }
}
