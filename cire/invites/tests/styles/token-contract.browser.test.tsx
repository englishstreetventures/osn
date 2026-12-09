import Button from "@cire/ui/button";
import { render } from "@solidjs/testing-library";
import { beforeAll, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

beforeAll(() => {
  const stop = document.createElement("style");
  stop.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(stop);
});

describe("the contract reaches the pixel", () => {
  it("emits CSS for a contract utility at all", () => {
    const { getByRole } = render(() => <Button variant="cta">Open invitation</Button>);
    expect(getComputedStyle(getByRole("button")).borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("draws the call to action in the invite's own gold", () => {
    const { getByRole } = render(() => <Button variant="cta">Open invitation</Button>);
    const style = getComputedStyle(getByRole("button"));

    expect(style.color).toBe(paint(token("--color-gold-ink")));
    expect(style.borderTopColor).toBe(paint(token("--color-gold")));
  });

  it("leaves the call to action unfilled at rest, so a photograph stays the loudest thing", () => {
    const { getByRole } = render(() => <Button variant="cta">Open invitation</Button>);
    expect(getComputedStyle(getByRole("button")).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("follows an organiser's palette, because the mapping aliases `--color-*`", () => {
    const { getByRole } = render(() => <Button variant="cta">Open invitation</Button>);
    const before = getComputedStyle(getByRole("button")).borderTopColor;

    document.documentElement.style.setProperty("--color-gold", "rgb(1, 2, 3)");
    const after = getComputedStyle(getByRole("button")).borderTopColor;
    document.documentElement.style.removeProperty("--color-gold");

    expect(after).not.toBe(before);
    expect(after).toBe("rgb(1, 2, 3)");
  });

  it("keeps component defaults at zero specificity, so a call site still wins", () => {
    const { getByRole } = render(() => (
      <Button variant="cta" class="border-error">
        Open invitation
      </Button>
    ));
    expect(getComputedStyle(getByRole("button")).borderTopColor).toBe(
      paint(token("--color-error")),
    );
  });

  it("carries a focus ring of its own, which this app's global rule does not supply to it first", () => {
    const { getByRole } = render(() => <Button variant="cta">Open invitation</Button>);
    const button = getByRole("button");
    button.focus();
    const style = getComputedStyle(button);
    expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThan(0);
    expect(style.outlineStyle).not.toBe("none");
  });
});
