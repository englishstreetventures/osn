import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import DietaryPresets from "../src/dietary-presets";
import DietaryPresetsPopover from "../src/dietary-presets-popover";

import "./test-support/tailwind.css";
import { composite, painted, ratio } from "./test-support/paint";

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

afterEach(async () => {
  cleanup();
  await page.viewport(414, 896);
});

const settle = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));
const token = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();

const LANDING = {
  "--ui-ground": "oklch(19.96% 0.0331 147.34)",
  "--ui-accent": "oklch(74.99% 0.0854 82.08)",
  "--ui-accent-ink": "oklch(74.99% 0.0854 82.08)",
  "--ui-accent-mark": "initial",
} as JSX.CSSProperties;

function Ground(props: { ramp?: Ramp; style?: JSX.CSSProperties; children: JSX.Element }) {
  return (
    <div
      data-ramp={props.ramp === "light" ? "light" : undefined}
      class="bg-ui-ground w-80 p-4"
      style={props.style}
    >
      {props.children}
    </div>
  );
}

function pill(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name }).closest("label")!;
}

function ringSpread(el: Element): number {
  const shadow = getComputedStyle(el).boxShadow;
  if (shadow === "none") return 0;
  const rings = shadow.split(/,(?![^(]*\))/).map((s) => s.trim());
  const visible = rings.find((r) => !r.startsWith("rgba(0, 0, 0, 0)") && !/\/ 0\)/.test(r));
  const lengths = visible?.match(/-?\d+(\.\d+)?px/g) ?? [];
  return lengths.length ? Number.parseFloat(lengths.at(-1)!) : 0;
}

function onGround(el: Element, color: string): [number, number, number] {
  const ground = getComputedStyle(el.closest("[class*='bg-ui-ground']")!).backgroundColor;
  return composite([ground, color]);
}

describe("a ticked pill", () => {
  for (const [name, ramp, style] of [
    ["the portals' dark ramp", "dark", undefined],
    ["the portals' light ramp", "light", undefined],
    ["the marketing site", "dark", LANDING],
  ] as const) {
    it(`wears choice's chosen look, its word at 4.5:1, on ${name}`, async () => {
      render(() => (
        <Ground ramp={ramp} style={style}>
          <DietaryPresets value={["vegan"]} onChange={() => {}} wrap />
        </Ground>
      ));
      await settle();
      const chosen = pill("Vegan");
      const look = getComputedStyle(chosen);
      const edge = style ? "--ui-accent" : "--ui-accent-mark";
      expect(painted(look.borderTopColor)).toBe(painted(token(chosen, edge)));
      expect(ringSpread(chosen)).toBe(2);
      expect(painted(look.color)).toBe(painted(token(chosen, "--ui-accent-ink")));
      expect(
        ratio(onGround(chosen, look.color), onGround(chosen, "transparent")),
      ).toBeGreaterThanOrEqual(4.5);
      expect(look.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    });
  }

  it("goes halfway under the pointer when unticked, with a 1px ring", async () => {
    render(() => (
      <Ground>
        <DietaryPresets value={["vegan"]} onChange={() => {}} wrap />
      </Ground>
    ));
    const idle = pill("Vegetarian");
    await userEvent.hover(idle);
    await settle();
    expect(ringSpread(idle)).toBe(1);
    const edge = painted(getComputedStyle(idle).borderTopColor);
    expect(edge).not.toBe(painted(token(idle, "--ui-hairline")));
    expect(edge).not.toBe(painted(token(idle, "--ui-accent-mark")));
    const word = painted(getComputedStyle(idle).color);
    expect(word).not.toBe(painted(token(idle, "--ui-ink")));
    expect(word).not.toBe(painted(token(idle, "--ui-accent-ink")));
  });
});

describe("a locked picker", () => {
  it("fades every pill, shows it cannot be pressed, and goes nowhere under the pointer", async () => {
    render(() => (
      <Ground>
        <DietaryPresets value={["vegan"]} onChange={() => {}} disabled wrap />
      </Ground>
    ));
    const idle = pill("Vegetarian");
    expect(getComputedStyle(idle).opacity).toBe("0.5");
    expect(getComputedStyle(idle).cursor).toBe("not-allowed");
    await userEvent.hover(idle, { force: true });
    await settle();
    expect(ringSpread(idle)).toBe(0);
    expect(painted(getComputedStyle(idle).borderTopColor)).toBe(
      painted(token(idle, "--ui-hairline")),
    );
  });
});

describe("a pill's focus", () => {
  it("is the house outline, 2px at 2px, with no ring of its own", async () => {
    render(() => (
      <Ground>
        <button type="button">Before</button>
        <DietaryPresets value={[]} onChange={() => {}} wrap />
      </Ground>
    ));
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    const focused = document.activeElement!.closest("label")!;
    const style = getComputedStyle(focused);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "2px",
    ]);
    expect(ringSpread(focused)).toBe(0);
    expect(style.transitionProperty).not.toMatch(/outline|all/);
  });

  it("has room in the scrolling track for the outline and the ring", async () => {
    render(() => (
      <Ground>
        <DietaryPresets value={["vegan"]} onChange={() => {}} />
      </Ground>
    ));
    const chosen = pill("Vegan");
    let scroller = chosen.parentElement!;
    while (getComputedStyle(scroller).overflowX !== "auto") scroller = scroller.parentElement!;
    const clip = scroller.getBoundingClientRect();
    const padding = getComputedStyle(scroller);
    for (const side of [padding.paddingTop, padding.paddingBottom, padding.paddingLeft]) {
      expect(Number.parseFloat(side)).toBeGreaterThanOrEqual(4);
    }
    const box = chosen.getBoundingClientRect();
    expect(box.top - clip.top).toBeGreaterThanOrEqual(4);
    expect(clip.bottom - box.bottom).toBeGreaterThanOrEqual(4);
    const first = scroller.firstElementChild!.getBoundingClientRect();
    expect(first.left - clip.left).toBeGreaterThanOrEqual(4);
    expect(first.left).toBe(scroller.parentElement!.getBoundingClientRect().left);
    scroller.scrollLeft = scroller.scrollWidth;
    const pills = [...scroller.querySelectorAll("label")];
    const last = pills.at(-1)!.getBoundingClientRect();
    expect(clip.right - last.right).toBeGreaterThanOrEqual(4);
  });
});

describe("a pill's motion", () => {
  const LADDER = {
    "--dur-fast": "70ms",
    "--dur-base": "170ms",
    "--ease-out": "cubic-bezier(0.1, 0.9, 0.2, 1)",
    "--ease-in-out": "cubic-bezier(0.6, 0, 0.4, 1)",
  } as JSX.CSSProperties;

  it("hovers on the fast step and the house curve, and ticks on the base step", () => {
    render(() => (
      <Ground style={LADDER}>
        <DietaryPresets value={["vegan"]} onChange={() => {}} wrap />
      </Ground>
    ));
    const clock = (el: Element) => {
      const style = getComputedStyle(el);
      return [style.transitionDuration, style.transitionTimingFunction];
    };
    expect(clock(pill("Vegetarian"))).toEqual(["0.07s", "cubic-bezier(0.1, 0.9, 0.2, 1)"]);
    expect(clock(pill("Vegan"))).toEqual(["0.17s", "cubic-bezier(0.6, 0, 0.4, 1)"]);
  });
});

describe("the quiet words", () => {
  for (const ramp of RAMPS) {
    it(`draws a band's label in the secondary ink, ${ramp}`, () => {
      const { container } = render(() => (
        <Ground ramp={ramp}>
          <DietaryPresets value={[]} onChange={() => {}} wrap />
        </Ground>
      ));
      const label = container.querySelector("fieldset p")!;
      expect(painted(getComputedStyle(label).color)).toBe(
        painted(token(label, "--ui-ink-secondary")),
      );
    });
  }

  it("draws the organiser's trigger at the portals' 34px, its empty words and caret secondary", async () => {
    await page.viewport(1024, 800);
    render(() => (
      <Ground>
        <DietaryPresetsPopover value={[]} onChange={() => {}} />
      </Ground>
    ));
    const trigger = await screen.findByRole("button");
    expect(trigger.getBoundingClientRect().height).toBe(34);
    for (const word of trigger.querySelectorAll("span")) {
      expect(painted(getComputedStyle(word).color)).toBe(
        painted(token(word, "--ui-ink-secondary")),
      );
    }
  });

  it("opens its panel under the trigger's start, 6px below it", async () => {
    await page.viewport(1024, 800);
    render(() => (
      <Ground>
        <DietaryPresetsPopover value={["vegan"]} onChange={() => {}} />
      </Ground>
    ));
    const trigger = await screen.findByRole("button");
    await userEvent.click(trigger);
    const panel = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
      if (!el) throw new Error("no panel");
      return el;
    });
    await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => undefined)));
    const at = trigger.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(box.left).toBeCloseTo(at.left, 0);
    expect(box.top - at.bottom).toBeCloseTo(6, 0);
  });

  it("draws a chosen summary in the field's ink, its caret still secondary", async () => {
    await page.viewport(1024, 800);
    render(() => (
      <Ground>
        <DietaryPresetsPopover value={["vegan"]} onChange={() => {}} />
      </Ground>
    ));
    const trigger = await screen.findByRole("button");
    const [summary, caret] = trigger.querySelectorAll("span");
    expect(painted(getComputedStyle(summary!).color)).toBe(painted(token(summary!, "--ui-ink")));
    expect(painted(getComputedStyle(caret!).color)).toBe(
      painted(token(caret!, "--ui-ink-secondary")),
    );
  });
});
