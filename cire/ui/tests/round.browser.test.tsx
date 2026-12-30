import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import Button, { type ButtonSize } from "../src/button";

import "./test-support/tailwind.css";
import { composite, inkRatio, painted, ratio } from "./test-support/paint";

const forcedColors = (value: "active" | "none") =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: typeof value }) => Promise<void>;
    }
  ).emulateMedia({ forcedColors: value });

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute("style");
  await forcedColors("none");
});

function Ramp(props: { ramp: Ramp; children: JSX.Element }) {
  return (
    <div data-ramp={props.ramp === "light" ? "light" : undefined} class="bg-ui-ground p-4">
      {props.children}
    </div>
  );
}

function token(from: Element, name: string): string {
  return getComputedStyle(from).getPropertyValue(name).trim();
}

function over(under: string, color: string): string {
  return composite([under, color]).join(",");
}

async function settled(el: Element) {
  await Promise.all(el.getAnimations().map((a) => a.finished));
}

function Round(props: { size?: ButtonSize; label?: string }) {
  return (
    <Button variant="round" size={props.size} aria-label={props.label ?? "Close"}>
      <span aria-hidden="true">×</span>
    </Button>
  );
}

describe('Button variant="round"', () => {
  for (const ramp of RAMPS) {
    it(`sits on the surface fill with no visible edge, ${ramp}`, () => {
      render(() => (
        <Ramp ramp={ramp}>
          <Round />
        </Ramp>
      ));
      const button = screen.getByRole("button");
      const style = getComputedStyle(button);
      const ground = getComputedStyle(button.parentElement!).backgroundColor;
      expect(over(ground, style.backgroundColor)).toBe(over(ground, token(button, "--ui-surface")));
      expect(composite([style.backgroundColor])).toEqual(
        composite(["#000", style.backgroundColor]),
      );
      expect(style.borderTopColor).toBe("rgba(0, 0, 0, 0)");
    });

    it(`holds its glyph at 4.5:1 on its own fill, ${ramp}`, () => {
      render(() => (
        <Ramp ramp={ramp}>
          <Round />
        </Ramp>
      ));
      expect(inkRatio(screen.getByRole("button"))).toBeGreaterThanOrEqual(4.5);
    });
  }

  const SIDES = { sm: 28, md: 32, icon: 32, lg: 44 } as const satisfies Partial<
    Record<ButtonSize, number>
  >;
  for (const [size, side] of Object.entries(SIDES) as [ButtonSize, number][]) {
    it(`is a ${side}px circle at size ${size}`, () => {
      render(() => <Round size={size} />);
      const button = screen.getByRole("button");
      const box = button.getBoundingClientRect();
      expect(box.width).toBe(side);
      expect(box.height).toBe(side);
      expect(
        Number.parseFloat(getComputedStyle(button).borderTopLeftRadius),
      ).toBeGreaterThanOrEqual(side / 2);
    });
  }

  it("sets the close × on the contract's large text step", () => {
    render(() => <Round size="lg" />);
    const button = screen.getByRole("button");
    const probe = document.createElement("span");
    probe.style.fontSize = "var(--ui-text-lg)";
    button.parentElement!.append(probe);
    expect(getComputedStyle(button).fontSize).toBe(getComputedStyle(probe).fontSize);
  });

  it("changes only its glyph under the pointer, to the body ink", async () => {
    render(() => <Round />);
    const button = screen.getByRole("button");
    const rest = getComputedStyle(button).backgroundColor;
    const ink = over(rest, token(button, "--ui-ink"));
    expect(over(rest, getComputedStyle(button).color)).not.toBe(ink);
    await userEvent.hover(button);
    await settled(button);
    expect(getComputedStyle(button).backgroundColor).toBe(rest);
    expect(over(rest, getComputedStyle(button).color)).toBe(ink);
  });

  it.each([
    [390, 16, 44],
    [390, 32, 44],
    [834, 16, 32],
  ])(
    "is, at size touch, in a %ipx window with %ipx text, a %ipx circle",
    async (width, text, side) => {
      await page.viewport(width, 844);
      document.documentElement.style.fontSize = `${text}px`;
      render(() => <Round size="touch" />);
      const { width: wide, height } = screen.getByRole("button").getBoundingClientRect();
      expect([wide, height]).toEqual([side, side]);
    },
  );

  it.each(RAMPS)("keeps its ring on its own disc, clear of what is behind it, %s", async (ramp) => {
    render(() => (
      <Ramp ramp={ramp}>
        <Round />
      </Ramp>
    ));
    const button = screen.getByRole("button");
    await userEvent.tab();
    expect(document.activeElement).toBe(button);
    const style = getComputedStyle(button);
    const width = Number.parseFloat(style.outlineWidth);
    expect(-Number.parseFloat(style.outlineOffset)).toBeGreaterThanOrEqual(width + 1);
    const disc = composite([style.backgroundColor]);
    expect(ratio(composite([style.outlineColor]), disc)).toBeGreaterThanOrEqual(3);
  });

  it("draws that ring in the button's own system colours in a contrast theme", async () => {
    render(() => <Round />);
    const button = screen.getByRole("button");
    await forcedColors("active");
    await userEvent.tab();
    const probe = document.createElement("span");
    probe.style.cssText = "color: ButtonText; background: ButtonFace; forced-color-adjust: none";
    document.body.append(probe);
    const [style, system] = [button, probe].map((el) => getComputedStyle(el));
    expect(style!.outlineStyle).toBe("solid");
    expect(painted(style!.outlineColor)).toBe(painted(system!.color));
    expect(painted(style!.backgroundColor)).toBe(painted(system!.backgroundColor));
    probe.remove();
  });

  it("draws a 2px focus ring in --ui-focus that does not fade in", async () => {
    render(() => <Round />);
    const button = screen.getByRole("button");
    await userEvent.tab();
    expect(document.activeElement).toBe(button);
    const style = getComputedStyle(button);
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(painted(style.outlineColor)).toBe(painted(token(button, "--ui-focus")));
    expect(style.transitionProperty).not.toMatch(/outline|all/);
  });
});
