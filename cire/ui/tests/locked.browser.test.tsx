import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import AvailabilityCalendar from "../src/availability-calendar";
import Button, { type ButtonVariant } from "../src/button";

import "./test-support/tailwind.css";

const HOVER_CHANGES = {
  primary: ["background"],
  cta: ["background", "ink"],
  outline: ["border"],
  quiet: ["border", "ink"],
  bar: ["background", "border", "ink"],
  quietDanger: ["border", "ink"],
  choice: ["border", "ink", "ring"],
  toggle: ["border", "ink"],
  glass: ["background", "ink"],
  tile: ["background", "border"],
  dashed: ["border", "ink"],
  field: ["border"],
  danger: ["background", "border"],
  chip: ["border"],
  round: ["ink"],
  link: ["underline"],
  subtle: ["ink", "underline"],
  touchLink: ["ink"],
  bare: ["ink"],
  bareDanger: ["ink"],
} as const satisfies Record<ButtonVariant, readonly (keyof ReturnType<typeof look>)[]>;

const VARIANTS = Object.keys(HOVER_CHANGES) as ButtonVariant[];

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

const STATE_GATED = ["quiet", "bar", "toggle", "choice"] as const satisfies ButtonVariant[];

const STATES: readonly (readonly [string, JSX.ButtonHTMLAttributes<HTMLButtonElement>])[] = [
  ["expanded", { "aria-expanded": "true" }],
  ["pressed", { "aria-pressed": "true" }],
];

afterEach(cleanup);

function look(el: Element) {
  const style = getComputedStyle(el);
  return {
    background: style.backgroundColor,
    border: style.borderTopColor,
    ink: style.color,
    ring: style.boxShadow,
    underline: style.textDecorationLine,
    outline: style.outlineStyle === "none" ? "none" : `${style.outlineStyle} ${style.outlineColor}`,
    opacity: style.opacity,
  };
}

async function settled(el: Element) {
  await Promise.all(el.getAnimations().map((animation) => animation.finished));
}

async function lookAtRestAndHovered(target: Element) {
  await userEvent.hover(screen.getByTestId("park"));
  await settled(target);
  expect(target.matches(":hover")).toBe(false);
  const rest = look(target);
  await userEvent.hover(target);
  expect(target.matches(":hover")).toBe(true);
  await settled(target);
  return { rest, hovered: look(target) };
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
  return lookAtRestAndHovered(screen.getByTestId("target"));
}

function lockedRestThenHover(
  ramp: Ramp,
  variant: ButtonVariant,
  state: JSX.ButtonHTMLAttributes<HTMLButtonElement> = {},
) {
  return restThenHover(ramp, variant, { ...state, "aria-disabled": "true" });
}

describe.each(RAMPS)("a locked Button under the pointer, %s", (ramp) => {
  it.each(VARIANTS)("looks as it did before the pointer came, %s", async (variant) => {
    const { rest, hovered } = await lockedRestThenHover(ramp, variant);
    expect(hovered).toEqual(rest);
  });

  describe.each(STATES)("%s", (_state, state) => {
    it.each(STATE_GATED)("looks as it did before the pointer came, %s", async (variant) => {
      const { rest, hovered } = await lockedRestThenHover(ramp, variant, state);
      expect(hovered).toEqual(rest);
    });
  });
});

describe.each([
  ["no aria-disabled", {}],
  ["aria-disabled false", { "aria-disabled": "false" }],
] as const)("an unlocked Button under the pointer, %s", (_name, props) => {
  it.each(VARIANTS)("changes what its hover names and no more, %s", async (variant) => {
    const { rest, hovered } = await restThenHover("dark", variant, props);
    const changed = Object.keys(rest).filter(
      (key) => hovered[key as keyof typeof rest] !== rest[key as keyof typeof rest],
    );
    expect(changed.toSorted()).toEqual([...HOVER_CHANGES[variant]].toSorted());
  });
});

describe("a locked AvailabilityCalendar weekday heading", () => {
  it("looks under the pointer as it did before the pointer came", async () => {
    render(() => (
      <div class="bg-ui-ground flex w-96 flex-col p-4">
        <span data-testid="park">park</span>
        <AvailabilityCalendar
          label="Availability"
          month="2027-03"
          first="2027-01-01"
          last="2027-12-31"
          days={new Map()}
          paint={{ status: null, unsaved: new Set(), onChange: () => {} }}
        />
      </div>
    ));
    const [heading] = screen.getAllByRole("button", { name: /Sunday/ });
    expect(heading!.getAttribute("aria-disabled")).toBe("true");
    const { rest, hovered } = await lookAtRestAndHovered(heading!);
    expect(hovered).toEqual(rest);
  });
});
