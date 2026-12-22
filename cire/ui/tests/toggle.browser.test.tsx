import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import Button from "../src/button";

import "./test-support/tailwind.css";
import { composite, painted, ratio } from "./test-support/paint";

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

afterEach(cleanup);

function Ground(props: { ramp: Ramp; children: JSX.Element }) {
  return (
    <div data-ramp={props.ramp === "light" ? "light" : undefined} class="bg-ui-ground p-4">
      {props.children}
    </div>
  );
}

const token = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim();
const settled = (el: Element) => Promise.all(el.getAnimations().map((a) => a.finished));

describe('Button variant="toggle"', () => {
  for (const ramp of RAMPS) {
    it(`holds the pressed label at 4.5:1 on the brand wash, ${ramp}`, () => {
      render(() => (
        <Ground ramp={ramp}>
          <Button variant="toggle" size="sm" aria-pressed="true">
            Seat 2 together
          </Button>
        </Ground>
      ));
      const button = screen.getByRole("button");
      const ground = getComputedStyle(button.parentElement!).backgroundColor;
      const wash = composite([ground, token(button, "--brand-wash")]);
      const label = composite([
        ground,
        token(button, "--brand-wash"),
        getComputedStyle(button).color,
      ]);
      expect(ratio(label, wash)).toBeGreaterThanOrEqual(4.5);
      expect(painted(getComputedStyle(button).color)).toBe(painted(token(button, "--ui-ink")));
    });

    it(`paints the wash and a brand-ink edge pressed, and neither unpressed, ${ramp}`, () => {
      render(() => (
        <Ground ramp={ramp}>
          <Button variant="toggle" size="sm" aria-pressed="true">
            On
          </Button>
          <Button variant="toggle" size="sm" aria-pressed="false">
            Off
          </Button>
        </Ground>
      ));
      const on = screen.getByRole("button", { name: "On" });
      const off = screen.getByRole("button", { name: "Off" });
      expect(painted(getComputedStyle(on).borderTopColor)).toBe(painted(token(on, "--brand-ink")));
      expect(getComputedStyle(on).boxShadow).toContain("inset");
      expect(getComputedStyle(on).backgroundImage).toBe("none");
      expect(getComputedStyle(off).boxShadow).toBe("none");
      expect(painted(getComputedStyle(off).borderTopColor)).not.toBe(
        painted(token(off, "--brand-ink")),
      );
      expect(painted(getComputedStyle(off).color)).toBe(painted(token(off, "--ui-ink-secondary")));
    });

    it(`draws a pressed one's edge in the accent ink and no wash where the app sets no brand tokens, ${ramp}`, () => {
      render(() => (
        <Ground ramp={ramp}>
          <div style={{ "--brand-ink": "initial", "--brand-wash": "initial" }}>
            <Button variant="toggle" size="sm" aria-pressed="true">
              On
            </Button>
          </div>
        </Ground>
      ));
      const on = screen.getByRole("button");
      expect(painted(getComputedStyle(on).borderTopColor)).toBe(
        painted(token(on, "--ui-accent-ink")),
      );
      expect(getComputedStyle(on).boxShadow).toContain("rgba(0, 0, 0, 0) 0px 0px 0px 999px inset");
    });

    it(`moves the wash on the same clock as the edge and the ink, ${ramp}`, async () => {
      render(() => (
        <Ground ramp={ramp}>
          <Button variant="toggle" size="sm" aria-pressed="false">
            On
          </Button>
        </Ground>
      ));
      const button = screen.getByRole("button");
      const style = getComputedStyle(button);
      const properties = style.transitionProperty.split(", ");
      const durations = style.transitionDuration.split(", ");
      const clock = (name: string) => durations[properties.indexOf(name) % durations.length];
      expect(properties).toContain("box-shadow");
      expect(clock("box-shadow")).toBe(clock("border-color"));
      expect(clock("box-shadow")).toBe(clock("color"));
    });

    it(`does not move a pressed one under the pointer, ${ramp}`, async () => {
      render(() => (
        <Ground ramp={ramp}>
          <Button variant="toggle" size="sm" aria-pressed="true">
            On
          </Button>
        </Ground>
      ));
      const button = screen.getByRole("button");
      const rest = [getComputedStyle(button).borderTopColor, getComputedStyle(button).color];
      await userEvent.hover(button);
      await settled(button);
      expect([getComputedStyle(button).borderTopColor, getComputedStyle(button).color]).toEqual(
        rest,
      );
    });
  }
});
