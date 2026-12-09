import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { Button, type ButtonProps } from "../src/ui/button";

import "./test-support/tailwind.css";

type Variant = NonNullable<ButtonProps["variant"]>;
type Size = NonNullable<ButtonProps["size"]>;

type PairOf<P extends ButtonProps> = P extends unknown
  ? { variant: NonNullable<P["variant"]>; size: NonNullable<P["size"]> }
  : never;
type Pair = PairOf<ButtonProps>;

const VARIANTS = Object.keys({
  default: 1,
  destructive: 1,
  outline: 1,
  secondary: 1,
  ghost: 1,
  ghostDanger: 1,
  link: 1,
} satisfies Record<Variant, 1>) as Variant[];
const SIZES = Object.keys({ default: 1, sm: 1, lg: 1, icon: 1, inline: 1 } satisfies Record<
  Size,
  1
>) as Size[];

const atSize = (size: Size): Pair =>
  size === "inline" ? { variant: "link", size } : { variant: "default", size };

const CASES: Pair[] = [
  ...VARIANTS.map((variant): Pair => ({ variant, size: "default" })),
  ...SIZES.filter((size) => size !== "default").map(atSize),
];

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

function renderCase(pair: Pair) {
  render(() => (
    <div>
      <div data-testid="away" style={{ width: "40px", height: "40px" }} />
      <button type="button" aria-label="Before" />
      <Button {...pair} aria-label="Target" />
      <button type="button" aria-label="Plain" />
    </div>
  ));
  return {
    away: screen.getByTestId("away"),
    target: screen.getByRole("button", { name: "Target" }),
    plain: screen.getByRole("button", { name: "Plain" }),
  };
}

describe("Button outside a contrast theme", () => {
  it.each(CASES)("$variant, size $size, at rest", async (pair) => {
    const { away, target, plain } = renderCase(pair);
    await userEvent.hover(away);
    settle();
    expect(matchMedia("(forced-colors: active)").matches).toBe(false);
    expect(target.matches(":hover")).toBe(false);
    expect(document.activeElement).not.toBe(target);
    const ours = readStyle(target);
    expect(differences(ours, readStyle(plain, ours.keys()))).toMatchSnapshot("computed style");
  });

  it.each(CASES)("$variant, size $size, with keyboard focus", async (pair) => {
    const { away, target, plain } = renderCase(pair);
    await userEvent.hover(away);
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.keyboard("{Tab}");
    settle();
    expect(matchMedia("(forced-colors: active)").matches).toBe(false);
    expect(document.activeElement).toBe(target);
    expect(target.matches(":focus-visible")).toBe(true);
    expect(target.matches(":hover")).toBe(false);
    const ours = readStyle(target);

    await userEvent.keyboard("{Tab}");
    settle();
    expect(document.activeElement).toBe(plain);
    expect(plain.matches(":focus-visible")).toBe(true);
    const dump = differences(ours, readStyle(plain, ours.keys()));

    expect(Object.keys(dump)).toContain("--tw-ring-shadow");
    expect(dump).toMatchSnapshot("computed style");
  });
});
