import { expect, it } from "vitest";

import { titleBackdropOf } from "../../src/components/hero-display";
import type { HeroDisplay } from "../../src/frames/types";

const display = (opacity: unknown, blur: unknown) =>
  ({ blur: 28, titleBackdrop: { opacity, blur } }) as HeroDisplay;

it.each([
  ["keeps values inside the ranges", 60, 8, { opacity: 60, blur: 8 }],
  ["keeps the ends of the ranges", 100, 20, { opacity: 100, blur: 20 }],
  ["pins values over the top", 500, 99, { opacity: 100, blur: 20 }],
  ["pins values under the bottom", -5, -1, { opacity: 0, blur: 0 }],
  ["drops numeric strings to the defaults", "60", "8", { opacity: 0, blur: 0 }],
  ["drops NaN to the defaults", Number.NaN, Number.NaN, { opacity: 0, blur: 0 }],
])("%s", (_name, opacity, blur, expected) => {
  expect(titleBackdropOf(display(opacity, blur))).toEqual(expected);
});

it("is the default when an older payload has no display, or no title backdrop", () => {
  expect(titleBackdropOf(undefined)).toEqual({ opacity: 0, blur: 0 });
  expect(titleBackdropOf({ blur: 28 } as HeroDisplay)).toEqual({ opacity: 0, blur: 0 });
});
