import { Notice } from "@shared/ui/ui/notice";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../src/App.css";
import { LegalDocument } from "../../src/components/LegalDocument";

const PAINT = [
  "color",
  "backgroundColor",
  "borderTopColor",
  "borderTopWidth",
  "borderTopLeftRadius",
  "paddingTop",
  "paddingLeft",
  "fontSize",
  "lineHeight",
] as const;

function paint(element: Element): Record<string, string> {
  const style = getComputedStyle(element);
  return Object.fromEntries(PAINT.map((prop) => [prop, style[prop]]));
}

beforeAll(() => {
  const stop = document.createElement("style");
  stop.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(stop);
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe("the legal pages' draft line", () => {
  it.each(["light", "dark"])("is a warn Notice at sm, in %s", (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    const { container, getByTestId, getByText } = render(() => (
      <>
        <LegalDocument title="Privacy Notice" updated="2026-10-30" draft>
          <p>Body.</p>
        </LegalDocument>
        <Notice tone="warn" size="sm" data-testid="reference">
          Reference
        </Notice>
      </>
    ));
    const line = container.querySelector("article")?.firstElementChild;
    if (!line) throw new Error("the article has no draft line");

    expect(paint(line)).toEqual(paint(getByTestId("reference")));
    expect(line.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    expect(line.textContent).toMatch(/^Warning: Draft — this notice is not final\./);
    expect(getComputedStyle(getByText("Draft")).fontWeight).toBe("500");
  });
});
