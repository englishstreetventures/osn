import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import Button, { type ButtonVariant } from "../src/button";

import "./test-support/tailwind.css";

const VARIANTS = Object.keys({
  primary: 1,
  cta: 1,
  outline: 1,
  quiet: 1,
  bar: 1,
  quietDanger: 1,
  choice: 1,
  toggle: 1,
  glass: 1,
  tile: 1,
  dashed: 1,
  field: 1,
  danger: 1,
  chip: 1,
  round: 1,
  link: 1,
  subtle: 1,
  touchLink: 1,
  bare: 1,
  bareDanger: 1,
} satisfies Record<ButtonVariant, 1>) as ButtonVariant[];

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

const STATES: readonly (readonly [string, JSX.ButtonHTMLAttributes<HTMLButtonElement>])[] = [
  ["at rest", {}],
  ["expanded", { "aria-expanded": "true" }],
  ["pressed", { "aria-pressed": "true" }],
  ["not pressed", { "aria-pressed": "false" }],
];

afterEach(cleanup);

function look(el: Element) {
  const style = getComputedStyle(el);
  return {
    background: style.backgroundColor,
    border: style.borderTopColor,
    ink: style.color,
    ring: style.boxShadow,
    underline: `${style.textDecorationLine} ${style.textDecorationColor}`,
    outline: `${style.outlineStyle} ${style.outlineColor}`,
    opacity: style.opacity,
  };
}

async function settled(el: Element) {
  await Promise.all(el.getAnimations().map((animation) => animation.finished));
}

async function restThenHover(
  ramp: Ramp,
  variant: ButtonVariant,
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement>,
) {
  render(() => (
    <div
      data-ramp={ramp === "light" ? "light" : undefined}
      class="bg-ui-ground inline-flex gap-16 p-4"
    >
      <span data-testid="park">park</span>
      <Button {...props} data-testid="target" variant={variant} aria-label="Save">
        {variant === "round" ? <span aria-hidden="true">×</span> : "Save"}
      </Button>
    </div>
  ));
  const target = screen.getByTestId("target");
  await userEvent.hover(screen.getByTestId("park"));
  await settled(target);
  expect(target.matches(":hover")).toBe(false);
  const rest = look(target);
  await userEvent.hover(target);
  expect(target.matches(":hover")).toBe(true);
  await settled(target);
  return { rest, hovered: look(target) };
}

describe.each(RAMPS)("a locked Button under the pointer, %s", (ramp) => {
  describe.each(STATES)("%s", (_state, state) => {
    it.each(VARIANTS)("looks as it did before the pointer came, %s", async (variant) => {
      const { rest, hovered } = await restThenHover(ramp, variant, {
        ...state,
        "aria-disabled": "true",
      });
      expect(hovered).toEqual(rest);
    });
  });
});

describe.each(RAMPS)("an unlocked Button under the pointer, %s", (ramp) => {
  it.each(VARIANTS)("still answers it, %s", async (variant) => {
    const { rest, hovered } = await restThenHover(ramp, variant, {});
    expect(hovered).not.toEqual(rest);
  });

  it.each(VARIANTS)("answers it with aria-disabled false, %s", async (variant) => {
    const { rest, hovered } = await restThenHover(ramp, variant, { "aria-disabled": "false" });
    expect(hovered).not.toEqual(rest);
  });
});
