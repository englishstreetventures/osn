import { cleanup, render } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { VineCanvas } from "../../src/components/VineCanvas";

const WIDTH = 1000;
const HEIGHT = 3000;
const VIEWPORT = 800;

function pin(target: object, key: string, value: number) {
  Object.defineProperty(target, key, { configurable: true, get: () => value });
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function expectedProgress(g: SVGGElement, scrollY: number): string {
  const front = scrollY + VIEWPORT * 0.82;
  const top = Number(g.dataset.top);
  const span = Math.max(1, Number(g.dataset.bottom) - top);
  return Math.min(1, Math.max(0, (front - top) / span)).toFixed(3);
}

async function mount() {
  const { container } = render(() => <VineCanvas />);
  flush();
  await Promise.resolve();
  flush();
  const layer = container.querySelector<HTMLDivElement>(".vine-layer");
  if (!layer) throw new Error("no vine layer drawn");
  return layer;
}

const groups = (layer: HTMLElement) => [...layer.querySelectorAll<SVGGElement>("[data-vine]")];

describe("VineCanvas", () => {
  beforeEach(() => {
    pin(document.documentElement, "clientWidth", WIDTH);
    pin(document.documentElement, "scrollHeight", HEIGHT);
    pin(window, "innerHeight", VIEWPORT);
    pin(window, "scrollY", 0);
  });

  afterEach(() => {
    cleanup();
    for (const key of ["clientWidth", "scrollHeight"]) {
      Reflect.deleteProperty(document.documentElement, key);
    }
    for (const key of ["innerHeight", "scrollY"]) Reflect.deleteProperty(window, key);
  });

  it("once mounted, grows vines sized to this page rather than the server's stand-in", async () => {
    const layer = await mount();

    expect(layer.className).toBe("vine-layer is-animated");
    expect(layer.querySelector("svg")?.getAttribute("viewBox")).toBe(`0 0 ${WIDTH} ${HEIGHT}`);
    expect(groups(layer).length).toBeGreaterThan(0);
  });

  it("draws each vine up to the growth front on the first frame", async () => {
    const layer = await mount();
    await nextFrame();

    const drawn = groups(layer).map((g) => g.style.getPropertyValue("--p"));
    expect(drawn).toEqual(groups(layer).map((g) => expectedProgress(g, 0)));
    expect(drawn.some((p) => Number(p) > 0)).toBe(true);
  });

  it("moves the growth front with the page as it scrolls", async () => {
    const layer = await mount();
    await nextFrame();
    const before = groups(layer).map((g) => g.style.getPropertyValue("--p"));

    pin(window, "scrollY", 1_500);
    window.dispatchEvent(new Event("scroll"));
    await nextFrame();

    const after = groups(layer).map((g) => g.style.getPropertyValue("--p"));
    expect(after).toEqual(groups(layer).map((g) => expectedProgress(g, 1_500)));
    expect(after).not.toEqual(before);
  });
});
