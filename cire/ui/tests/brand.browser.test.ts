import { expect, it } from "vitest";

import lockup from "../src/brand/lockup.svg?raw";
import smallMonogram from "../src/brand/monogram-small.svg?raw";
import monogram from "../src/brand/monogram.svg?raw";

const SLACK = 0.02;

it.each([
  ["monogram.svg", monogram],
  ["lockup.svg", lockup],
  ["monogram-small.svg", smallMonogram],
])("%s fills its viewBox and stays inside it", (_name, source) => {
  const host = document.createElement("div");
  host.innerHTML = source;
  document.body.append(host);
  const svg = host.querySelector("svg")!;
  const { width, height } = svg.viewBox.baseVal;
  const box = svg.getBBox();
  const margins = {
    left: box.x / width,
    top: box.y / height,
    right: 1 - (box.x + box.width) / width,
    bottom: 1 - (box.y + box.height) / height,
  };
  for (const [side, margin] of Object.entries(margins))
    expect(Math.abs(margin), `${side} margin, as a share of the drawing`).toBeLessThan(SLACK);
  host.remove();
});
