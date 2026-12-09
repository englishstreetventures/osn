import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { Card, CardDescription, CardHeader, CardTitle } from "../src/ui/card";
import { frames } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/card.browser.test.tsx/${name}.png`;

describe("CardTitle's weight", () => {
  for (const width of [390, 1440] as const) {
    it(`is 600 with no token and follows \`--ui-weight-title\` set on an ancestor, at ${width}px`, async () => {
      await page.viewport(width, 600);
      render(() => (
        <div data-testid="frame" class="flex flex-wrap items-start gap-4 p-4">
          <div>
            <Card class="w-72">
              <CardHeader>
                <CardTitle>Rooftop, Friday</CardTitle>
                <CardDescription>No token set.</CardDescription>
              </CardHeader>
            </Card>
          </div>
          <div style={{ "--ui-weight-title": "500" }}>
            <Card class="w-72">
              <CardHeader>
                <CardTitle>Garden, Saturday</CardTitle>
                <CardDescription>--ui-weight-title: 500 on the wrapper.</CardDescription>
              </CardHeader>
            </Card>
          </div>
        </div>
      ));
      await frames();
      await page.screenshot({
        path: shot(`weights-${width}`),
        element: screen.getByTestId("frame"),
      });
      const weight = (name: string) =>
        getComputedStyle(screen.getByRole("heading", { name })).fontWeight;
      expect(weight("Rooftop, Friday")).toBe("600");
      expect(weight("Garden, Saturday")).toBe("500");
    });
  }
});

describe('Card padding="section"', () => {
  const cases = [
    { width: 320, padding: "12px" },
    { width: 767, padding: "12px" },
    { width: 768, padding: "20px" },
    { width: 1440, padding: "20px" },
  ] as const;
  for (const { width, padding } of cases) {
    it(`is ${padding} on every side at ${width}px`, async () => {
      await page.viewport(width, 600);
      render(() => (
        <Card padding="section" data-testid="card">
          Garden, Saturday
        </Card>
      ));
      await frames();
      const style = getComputedStyle(screen.getByTestId("card"));
      expect([
        style.paddingTop,
        style.paddingRight,
        style.paddingBottom,
        style.paddingLeft,
      ]).toEqual([padding, padding, padding, padding]);
    });
  }
});
