import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import Button from "../src/button";
import Card from "../src/card";

import "./test-support/tailwind.css";

const LABEL = "Download every guest and household as a CSV";

afterEach(async () => {
  cleanup();
  await page.viewport(414, 896);
});

const box = (el: Element) => el.getBoundingClientRect();
const lines = (el: Element) => {
  const text = document.createRange();
  text.selectNodeContents(el);
  return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
};

describe("a window narrower than 20rem", () => {
  it.each(["sm", "form", "md"] as const)(
    "wraps a %s pill's label inside a pill that grows to hold it",
    async (size) => {
      await page.viewport(319, 640);
      render(() => (
        <div class="w-40" style={{ "--pill-sm-height": "1.75rem" }} data-testid="column">
          <Button variant="outline" size={size}>
            {LABEL}
          </Button>
        </div>
      ));
      const pill = screen.getByRole("button", { name: LABEL });
      expect(box(pill).width).toBeLessThanOrEqual(box(screen.getByTestId("column")).width);
      expect(lines(pill)).toBeGreaterThan(1);
      const words = document.createRange();
      words.selectNodeContents(pill);
      expect(words.getBoundingClientRect().bottom).toBeLessThanOrEqual(box(pill).bottom);
    },
  );

  it.each([
    { width: 319, padding: "16px" },
    { width: 320, padding: "24px" },
  ])("gives an lg card $padding of room at $width px", async ({ width, padding }) => {
    await page.viewport(width, 640);
    render(() => <Card padding="lg">Words</Card>);
    expect(getComputedStyle(screen.getByText("Words")).paddingLeft).toBe(padding);
  });

  it.each([
    { size: "sm", height: 28 },
    { size: "form", height: 34 },
  ] as const)("ends at 20rem: a $size pill is $height px on one line", async ({ size, height }) => {
    await page.viewport(320, 640);
    render(() => (
      <div class="w-40" style={{ "--pill-sm-height": "1.75rem" }}>
        <Button variant="outline" size={size}>
          {LABEL}
        </Button>
      </div>
    ));
    const pill = screen.getByRole("button", { name: LABEL });
    expect(lines(pill)).toBe(1);
    expect(box(pill).height).toBe(height);
  });
});
