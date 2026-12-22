import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import Wordmark, { WordmarkPlaceholder } from "../src/wordmark";

import "./test-support/tailwind.css";
import { composite, inkRatio, painted } from "./test-support/paint";

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

type MediaPreference = { reducedMotion?: "reduce" | "no-preference" };
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  await emulateMedia({ reducedMotion: "no-preference" });
  cleanup();
});

const NARROW = 671;
const WIDE = 672;

function Bar(props: { ramp: Ramp; frame?: number; children: JSX.Element }) {
  return (
    <div
      data-ramp={props.ramp === "light" ? "light" : undefined}
      class="bg-ui-ground @container/frame"
      style={{ width: `${props.frame ?? WIDE}px` }}
    >
      <div data-row class="flex h-14 items-center gap-2 px-4">
        {props.children}
        <span data-divider aria-hidden="true" class="bg-ui-hairline h-5 w-px shrink-0" />
        <span class="text-ui-xs">All weddings</span>
      </div>
    </div>
  );
}

function renderBar(ramp: Ramp, frame = WIDE) {
  render(() => (
    <Bar ramp={ramp} frame={frame}>
      <Wordmark label="Cire — all weddings" onClick={() => {}} />
    </Bar>
  ));
  const button = screen.getByRole("button", { name: "Cire — all weddings" });
  const [monogram, lockup] = [...button.children] as [HTMLElement, HTMLElement];
  return { button, monogram, lockup };
}

function token(from: Element, name: string): string {
  return getComputedStyle(from).getPropertyValue(name).trim();
}

async function settled(el: Element) {
  await Promise.all(el.getAnimations().map((a) => a.finished));
}

const drawing = (mark: Element) => mark.querySelector("svg")!.getBoundingClientRect();

function ratioOf(mark: Element): number {
  const { width, height } = mark.querySelector("svg")!.viewBox.baseVal;
  return width / height;
}

function paintOf(mark: Element) {
  const shapes = [...mark.querySelectorAll("path")];
  return {
    fills: [...new Set(shapes.map((shape) => painted(getComputedStyle(shape).fill)))],
    readable: inkRatio(mark) >= 4.5,
  };
}

const inkOf = (mark: Element) => ({ fills: [painted(token(mark, "--ui-ink"))], readable: true });

describe("Wordmark", () => {
  for (const ramp of RAMPS) {
    it(`paints both marks in --ui-ink, at 4.5:1 on the bar, ${ramp}`, () => {
      const { monogram, lockup } = renderBar(ramp);
      expect(paintOf(monogram)).toEqual(inkOf(monogram));
      expect(paintOf(lockup)).toEqual(inkOf(lockup));
    });

    it(`washes under the pointer and keeps both in ink at 4.5:1 on the wash, ${ramp}`, async () => {
      const { button, monogram, lockup } = renderBar(ramp);
      const ground = getComputedStyle(button.parentElement!.parentElement!).backgroundColor;
      await userEvent.hover(button);
      await settled(button);
      const wash = getComputedStyle(button).backgroundColor;
      expect(composite([ground, wash])).not.toEqual(composite([ground]));
      expect(paintOf(monogram)).toEqual(inkOf(monogram));
      expect(paintOf(lockup)).toEqual(inkOf(lockup));
      await userEvent.unhover(button);
    });

    it(`draws the house ring on keyboard focus, at once, ${ramp}`, async () => {
      const { button } = renderBar(ramp);
      await userEvent.tab();
      expect(document.activeElement).toBe(button);
      const style = getComputedStyle(button);
      expect(style.outlineStyle).toBe("solid");
      expect(style.outlineWidth).toBe("2px");
      expect(style.outlineOffset).toBe("2px");
      expect(painted(style.outlineColor)).toBe(painted(token(button, "--ui-focus")));
      expect(style.transitionProperty).not.toMatch(/outline|all/);
    });
  }

  it("draws the monogram at 40px beside the lockup at 24px, each at its own ratio", () => {
    const { monogram, lockup } = renderBar("dark");
    const mark = drawing(monogram);
    const words = drawing(lockup);
    expect([mark.height, words.height]).toEqual([40, 24]);
    for (const el of [monogram, lockup]) {
      expect(getComputedStyle(el.querySelector("svg")!).overflow, "clips at a zoom").toBe(
        "visible",
      );
    }
    expect(mark.width).toBeCloseTo(40 * ratioOf(monogram), 1);
    expect(words.width).toBeCloseTo(24 * ratioOf(lockup), 1);
    expect(words.left - mark.right).toBeCloseTo(5, 1);
    expect(words.top + words.height / 2).toBeCloseTo(mark.top + mark.height / 2, 1);
  });

  it("draws the monogram alone below the bar's 42rem breakpoint", () => {
    const { button, monogram, lockup } = renderBar("dark", NARROW);
    expect(drawing(monogram).height).toBe(40);
    expect(lockup.checkVisibility()).toBe(false);
    const box = button.getBoundingClientRect();
    expect(box.width).toBeCloseTo(drawing(monogram).width + 12, 1);
    cleanup();
    expect(renderBar("dark", WIDE).lockup.checkVisibility()).toBe(true);
  });

  it("is 44px high and keeps its ring inside the 56px bar, which sits at the top of the screen", async () => {
    const { button } = renderBar("dark", NARROW);
    await userEvent.tab();
    const row = button.parentElement!.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    const reach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    expect(row.height).toBe(56);
    expect(box.height).toBe(44);
    expect(box.top - reach).toBeGreaterThanOrEqual(row.top);
    expect(box.bottom + reach).toBeLessThanOrEqual(row.bottom);
  });

  it("keeps its ring clear of the divider, and its monogram on the page edge", async () => {
    const { button } = renderBar("dark");
    const row = button.parentElement!;
    const divider = row.querySelector("[data-divider]")!;
    await userEvent.tab();
    const box = button.getBoundingClientRect();
    const style = getComputedStyle(button);
    const ringReach = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
    const clear = divider.getBoundingClientRect().left - (box.right + ringReach);
    expect(clear).toBeGreaterThanOrEqual(3.5);
    const contentLeft =
      row.getBoundingClientRect().left + parseFloat(getComputedStyle(row).paddingLeft);
    expect(contentLeft - box.left).toBeCloseTo(4, 1);
    const monogram = drawing(button.firstElementChild!);
    expect(monogram.left - contentLeft).toBeCloseTo(2, 1);
  });

  it("fades its wash on the app's ease-out, and not at all with reduced motion", async () => {
    const { button } = renderBar("dark");
    const squash = (value: string) => value.replace(/\s+/g, "");
    expect(squash(getComputedStyle(button).transitionTimingFunction)).toBe(
      squash(token(button, "--ease-out")),
    );
    await emulateMedia({ reducedMotion: "reduce" });
    expect(getComputedStyle(button).transitionProperty).toBe("none");
  });

  for (const frame of [NARROW, WIDE]) {
    it(`lands the boot bar's copy on the button's marks at ${frame}px`, () => {
      const { container } = render(() => (
        <>
          <Bar ramp="dark" frame={frame}>
            <WordmarkPlaceholder />
          </Bar>
          <Bar ramp="dark" frame={frame}>
            <Wordmark label="Cire — all weddings" onClick={() => {}} />
          </Bar>
        </>
      ));
      const [bootRow, islandRow] = [...container.querySelectorAll("[data-row]")] as HTMLElement[];
      const marks = (row: HTMLElement) =>
        [...row.firstElementChild!.querySelectorAll("svg")]
          .filter((mark) => mark.checkVisibility())
          .map((mark) => {
            const rect = mark.getBoundingClientRect();
            const top = row.getBoundingClientRect().top;
            return [rect.left, rect.top - top, rect.width, rect.height].map((n) => n.toFixed(2));
          });
      expect(marks(bootRow!)).toHaveLength(frame === WIDE ? 2 : 1);
      expect(marks(bootRow!)).toEqual(marks(islandRow!));
    });
  }
});
