import { contrastRatio } from "@cire/theme";
import { resetToasts, toast, Toaster } from "@shared/toast";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/styles/global.css";

const THEMES = ["light", "dark"] as const;

afterEach(() => {
  cleanup();
  resetToasts();
  delete document.documentElement.dataset.theme;
});

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function channelGap(a: string, b: string): number {
  const channels = (c: string) => c.match(/\d+/g)!.map(Number);
  const [x, y] = [channels(a), channels(b)];
  return Math.max(...x.map((v, i) => Math.abs(v - y[i])));
}

async function markPixels(
  mark: SVGSVGElement,
  points: readonly (readonly [number, number])[],
): Promise<string[]> {
  mark.setAttribute("width", "240");
  mark.setAttribute("height", "240");
  (mark.parentElement as HTMLElement).style.height = "auto";
  const base64 = await page.screenshot({ element: mark, save: false });
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const scale = bitmap.width / 24;
  return points.map(([x, y]) => {
    const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  });
}

describe("the warning toast's mark in the portal", () => {
  for (const theme of THEMES) {
    it(`paints the triangle in --warn-mark and its "!" in --warn-mark-ink, ${theme}`, async () => {
      document.documentElement.dataset.theme = theme;
      render(() => <Toaster />);
      toast.warning("Two events share a name", {
        dismissible: true,
        duration: Number.POSITIVE_INFINITY,
      });
      const item = await vi.waitFor(() => {
        const found = document.querySelector<HTMLElement>(".ui-toast--warning");
        expect(found).toBeTruthy();
        return found!;
      });
      await Promise.all(
        item
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
          .map((a) => a.finished.catch(() => {})),
      );

      const close = item.querySelector(".ui-toast__close")!.getBoundingClientRect();
      expect(
        Math.min(close.width, close.height),
        "the close button is under the 24px target",
      ).toBeGreaterThanOrEqual(24);

      const root = getComputedStyle(document.documentElement);
      const fill = composite([root.getPropertyValue("--warn-mark")]);
      const ink = composite([root.getPropertyValue("--warn-mark-ink")]);
      const surface = composite([root.getPropertyValue("--surface-raised")]);

      const mark = item.querySelector<SVGSVGElement>(".ui-toast__glyph svg")!;
      const [bang, body] = await markPixels(mark, [
        [12, 11.5],
        [8, 19],
      ]);
      expect(
        channelGap(body, fill),
        `the triangle (${body}) is not --warn-mark (${fill})`,
      ).toBeLessThanOrEqual(3);
      expect(
        channelGap(bang, ink),
        `the "!" (${bang}) is not --warn-mark-ink (${ink})`,
      ).toBeLessThanOrEqual(3);
      expect(
        contrastRatio(bang, body),
        'the "!" is illegible on the triangle',
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(body, surface),
        "the triangle is under 3:1 on the toast",
      ).toBeGreaterThanOrEqual(3);
    });
  }
});
