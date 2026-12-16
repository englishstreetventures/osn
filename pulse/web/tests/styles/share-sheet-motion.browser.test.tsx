import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { ShareEventButton } from "../../src/components/ShareEventButton";

import "../../src/app.css";

afterEach(async () => {
  await commands.emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
});

interface Frame {
  shift: number;
  height: number;
  transform: string;
  opacity: number;
  scrim: number;
}

function scrimOf(panel: Element): HTMLElement {
  const scrim = panel.previousElementSibling;
  if (!(scrim instanceof HTMLElement)) throw new Error("no scrim before the sheet");
  return scrim;
}

function read(panel: HTMLElement): Frame {
  const box = panel.getBoundingClientRect();
  const style = getComputedStyle(panel);
  return {
    shift: box.bottom - innerHeight,
    height: box.height,
    transform: style.transform,
    opacity: Number(style.opacity),
    scrim: Number(getComputedStyle(scrimOf(panel)).opacity),
  };
}

async function openHeld(): Promise<{ frame: Frame; runs: Animation[]; panel: HTMLElement }> {
  await page.viewport(390, 844);
  render(() => <ShareEventButton eventId="evt_1" eventTitle="Picnic" />);

  let held: { frame: Frame; runs: Animation[]; panel: HTMLElement } | undefined;
  const listen = (event: TransitionEvent) => {
    const panel = event.target;
    if (held || !["transform", "opacity"].includes(event.propertyName)) return;
    if (!(panel instanceof HTMLElement) || panel.getAttribute("role") !== "dialog") return;
    if (!panel.hasAttribute("data-open") || panel.hasAttribute("data-starting-style")) return;
    const runs = [...panel.getAnimations(), ...scrimOf(panel).getAnimations()];
    for (const run of runs) {
      run.pause();
      run.currentTime = 0;
    }
    held = { frame: read(panel), runs, panel };
  };
  document.addEventListener("transitionrun", listen, true);
  await userEvent.click(screen.getByRole("button", { name: "Share event" }));
  const caught = await vi.waitFor(
    () => {
      if (!held) throw new Error("the share sheet started no transition as it opened");
      return held;
    },
    { timeout: 3000 },
  );
  document.removeEventListener("transitionrun", listen, true);
  return caught;
}

it("rises from below the bottom edge at 390px, at full opacity, and settles there", async () => {
  const { frame, runs, panel } = await openHeld();

  expect(panel.getBoundingClientRect().width).toBeCloseTo(390, 0);
  expect(Math.abs(frame.shift - frame.height), `held ${frame.shift}px down`).toBeLessThanOrEqual(1);
  const matrix = new DOMMatrix(frame.transform === "none" ? undefined : frame.transform);
  expect([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e]).toEqual([1, 0, 0, 1, 0]);
  expect(frame.opacity).toBe(1);
  expect(frame.scrim).toBe(0);

  for (const run of runs) run.play();
  await Promise.all(runs.map((run) => run.finished.catch(() => undefined)));
  const rest = read(panel);
  expect(Math.abs(rest.shift)).toBeLessThanOrEqual(0.5);
  expect(rest.scrim).toBe(1);
});

it("fades in place at 390px under reduced motion, its scrim with it", async () => {
  await commands.emulateMedia({ reducedMotion: "reduce" });
  const { frame, runs, panel } = await openHeld();

  expect(Math.abs(frame.shift), `held ${frame.shift}px down`).toBeLessThanOrEqual(0.5);
  expect(frame.transform).toBe("none");
  expect(frame.opacity).toBe(0);
  expect(frame.scrim).toBe(0);

  for (const run of runs) run.play();
  await Promise.all(runs.map((run) => run.finished.catch(() => undefined)));
  const rest = read(panel);
  expect(rest.transform).toBe("none");
  expect(rest.opacity).toBe(1);
  expect(rest.scrim).toBe(1);
});
