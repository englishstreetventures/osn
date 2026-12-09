import Button from "@cire/ui/button";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

function paint(color: string): string {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data.slice(0, 3).join(",");
}

describe("the portal's floating depth", () => {
  for (const theme of ["dark", "light"] as const) {
    it(`carries the inner lip in what floats, ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      render(() => <div data-float style={{ "box-shadow": "var(--elev-2)" }} />);
      const shadows = getComputedStyle(document.querySelector("[data-float]")!)
        .boxShadow.split(/,(?![^(]*\))/)
        .map((s) => s.trim());
      expect(shadows.some((s) => s.includes("inset") && s.includes("0px 1px 0px"))).toBe(true);
      expect(shadows.some((s) => s.includes("12px 32px -8px"))).toBe(true);
    });
  }
});

describe("the portal's pill tokens", () => {
  for (const theme of ["dark", "light"] as const) {
    it(`draw a small pill at 28px and a quiet one on the track's ground, ${theme}`, () => {
      document.documentElement.dataset.theme = theme;
      render(() => (
        <div class="bg-bg p-4">
          <Button variant="outline" size="sm">
            Download
          </Button>
          <Button variant="quiet">Record</Button>
        </div>
      ));
      expect(screen.getByRole("button", { name: "Download" }).getBoundingClientRect().height).toBe(
        28,
      );
      const surface = getComputedStyle(document.documentElement)
        .getPropertyValue("--surface")
        .trim();
      expect(
        paint(getComputedStyle(screen.getByRole("button", { name: "Record" })).backgroundColor),
      ).toBe(paint(`color-mix(in oklab, ${surface} 30%, transparent)`));
    });
  }
});
