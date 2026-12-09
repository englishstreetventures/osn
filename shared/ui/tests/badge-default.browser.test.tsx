import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { Badge, type BadgeProps } from "../src/ui/badge";

import "./test-support/tailwind.css";

type Variant = NonNullable<BadgeProps["variant"]>;
type Treatment = NonNullable<BadgeProps["treatment"]>;

const VARIANTS = Object.keys({
  default: 1,
  secondary: 1,
  destructive: 1,
  outline: 1,
} satisfies Record<Variant, 1>) as Variant[];
const TREATMENTS = Object.keys({ default: 1, eyebrow: 1 } satisfies Record<
  Treatment,
  1
>) as Treatment[];

const CASES = VARIANTS.flatMap((variant) =>
  TREATMENTS.map((treatment) => ({ variant, treatment })),
);

function settle() {
  for (const animation of document.getAnimations()) animation.finish();
}

function readStyle(element: Element, names: Iterable<string> = []): Map<string, string> {
  const style = getComputedStyle(element);
  const out = new Map<string, string>();
  for (const name of [...Array.from(style), ...names]) out.set(name, style.getPropertyValue(name));
  return out;
}

function differences(ours: Map<string, string>, theirs: Map<string, string>) {
  const out: Record<string, string> = {};
  const names = [...new Set([...ours.keys(), ...theirs.keys()])];
  names.sort();
  for (const name of names) {
    const value = ours.get(name) ?? "";
    if (value !== (theirs.get(name) ?? "")) out[name] = value;
  }
  return out;
}

describe("Badge with no weight token set", () => {
  it.each(CASES)("$variant, treatment $treatment, at rest", ({ variant, treatment }) => {
    render(() => (
      <div>
        <Badge variant={variant} treatment={treatment} data-testid="target" />
        <div data-testid="plain" />
      </div>
    ));
    const target = screen.getByTestId("target");
    const plain = screen.getByTestId("plain");
    settle();
    expect(matchMedia("(forced-colors: active)").matches).toBe(false);
    const ours = readStyle(target);
    const dump = differences(ours, readStyle(plain, ours.keys()));

    expect(Object.keys(dump)).toContain("font-weight");
    expect(Object.keys(dump)).toContain("--tw-font-weight");
    expect(dump).toMatchSnapshot("computed style");
  });
});
