import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";

import { CardTitle } from "../src/ui/card";

import "./test-support/tailwind.css";

function readStyle(element: Element, names: Iterable<string> = []): Map<string, string> {
  const style = getComputedStyle(element);
  const out = new Map<string, string>();
  for (const name of [...Array.from(style), ...names]) out.set(name, style.getPropertyValue(name));
  return out;
}

function differences(ours: Map<string, string>, theirs: Map<string, string>) {
  const ink = ours.get("color");
  const out: Record<string, string> = {};
  const names = [...new Set([...ours.keys(), ...theirs.keys()])];
  names.sort();
  for (const name of names) {
    const value = ours.get(name) ?? "";
    if (name !== "color" && name.endsWith("-color") && value === ink) continue;
    if (value !== (theirs.get(name) ?? "")) out[name] = value;
  }
  return out;
}

describe("CardTitle with no weight token set", () => {
  it("computes the styles it computed before the token, beside a plain heading", () => {
    render(() => (
      <div>
        <CardTitle data-testid="target" />
        {/* oxlint-disable-next-line jsx-a11y/heading-has-content -- a style baseline, never read out: empty so no height comes from a platform font. */}
        <h3 data-testid="plain" />
      </div>
    ));
    const target = screen.getByTestId("target");
    const ours = readStyle(target);
    const dump = differences(ours, readStyle(screen.getByTestId("plain"), ours.keys()));

    expect(Object.keys(dump)).toContain("font-weight");
    expect(Object.keys(dump)).toContain("--tw-font-weight");
    expect(Object.keys(dump)).toContain("color");
    expect(dump).toMatchSnapshot("computed style");
  });
});
