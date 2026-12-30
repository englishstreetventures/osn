import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { GildedWave, holdGilded, releaseGilded, STALL_MS } from "../src/gilded/gilded";

const root = document.documentElement;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

let frame: HTMLElement;
let source: HTMLButtonElement;
let wave: GildedWave;
let said: string[];
let free: () => void;

// WARNING: a pending update is how the browser itself stops a page; it draws nothing until a skip, or for four seconds.
function stopTheNextWave() {
  const held = new Promise<void>((done) => (free = done));
  let changed = () => {};
  const landed = new Promise<void>((done) => (changed = done));
  const real = document.startViewTransition.bind(document);
  vi.spyOn(document, "startViewTransition").mockImplementationOnce((update) =>
    real(async () => {
      await (update as () => void)();
      changed();
      await held;
    }),
  );
  return landed;
}

const flip = (revealed: boolean) =>
  wave.update({
    revealed,
    source,
    onHandover: (to) => said.push(`handover ${to}`),
    onFinish: (to) => said.push(`finish ${to}`),
  });

beforeEach(() => {
  source = document.createElement("button");
  source.style.cssText = "position:fixed;top:64px;right:16px;height:28px;width:88px";
  frame = document.createElement("section");
  frame.hidden = true;
  frame.style.cssText = "position:fixed;inset:120px 0 0;background:#f3ecdf";
  document.body.append(source, frame);
  said = [];
  free = () => {};
  wave = new GildedWave(frame);
  flip(false);
});

afterEach(() => {
  free();
  releaseGilded();
  wave.destroy();
  frame.remove();
  source.remove();
  vi.restoreAllMocks();
});

it("G1: a wave whose page has stopped ends at the bound, on the frame asked for, and the page draws again", async () => {
  const changed = stopTheNextWave();
  flip(true);
  await changed;
  const from = performance.now();
  let drawn = false;
  requestAnimationFrame(() => (drawn = true));

  await wait(STALL_MS / 2);
  expect([drawn, said], "the page is stopped, as in a stall").toEqual([false, []]);

  const mustDraw = () => {
    if (!drawn) throw new Error("the page has drawn nothing");
  };
  await vi.waitFor(mustDraw, { timeout: 2_000 });
  await vi.waitFor(() => expect(drawn).toBe(true), { timeout: STALL_MS });
  expect(performance.now() - from, "well inside the browser's own four seconds").toBeLessThan(
    2_000,
  );
  expect(said).toEqual(["handover true", "finish true"]);
  expect(frame.hidden).toBe(false);
  expect(wave.debug.mode).toBeNull();
  expect(root.classList.contains("cire-gilded")).toBe(false);
  expect(frame.style.viewTransitionName).toBe("");
});

it("G3: a held wave that is slow to begin is not ended", async () => {
  await holdGilded(0.3);
  const changed = stopTheNextWave();
  flip(true);
  await changed;
  await wait(STALL_MS * 1.3);
  expect(said).toEqual([]);
  expect(wave.debug.mode).toBe("wave");

  free();
  await vi.waitFor(() =>
    expect(root.style.getPropertyValue("--cire-gilded-mask")).toMatch(/^radial-gradient\(/),
  );
  expect(said).toEqual([]);
});

it("G4: a wave destroyed before its frame changes leaves no timer", async () => {
  const start = vi.spyOn(document, "startViewTransition");
  const timers = vi.spyOn(window, "setTimeout");
  flip(true);
  wave.destroy();
  await (start.mock.results[0]!.value as ViewTransition).finished;
  await wait(0);
  expect(timers.mock.calls.map(([, ms]) => ms)).not.toContain(STALL_MS);
  expect(said).toEqual([]);
});
