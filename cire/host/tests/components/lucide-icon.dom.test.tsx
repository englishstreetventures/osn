import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { X } from "../../src/components/icons";
import type { IconProps } from "../../src/components/lucide-icon";

afterEach(cleanup);

function svgOf(container: HTMLElement): SVGSVGElement {
  return container.querySelector("svg")!;
}

describe("lucideIcon", () => {
  it("hides an icon from a screen reader unless something names it", () => {
    const cases = [
      ["bare", () => <X />, "true"],
      ["a data attribute", () => <X data-glyph="x" />, "true"],
      ["an empty label", () => <X aria-label={undefined} />, "true"],
      ["a label", () => <X aria-label="Close" />, null],
      ["a role", () => <X role="img" />, null],
      ["a title", () => <X {...({ title: "Close" } as unknown as IconProps)} />, null],
    ] as const;
    for (const [name, draw, hidden] of cases) {
      const { container, unmount } = render(draw);
      expect([name, svgOf(container).getAttribute("aria-hidden")]).toEqual([name, hidden]);
      unmount();
    }
  });

  it("puts the caller's classes after its own, each once, with no empty ones", () => {
    const spaced = [" size-4", "", "size-4 "].join(" ");
    const { container } = render(() => <X class={spaced} />);
    expect(svgOf(container).getAttribute("class")).toBe("lucide lucide-x lucide-icon size-4");
  });

  it("stops hiding an icon given children, and still draws only its own paths", () => {
    const { container } = render(() => <X>Close</X>);
    const svg = svgOf(container);
    expect(svg.getAttribute("aria-hidden")).toBeNull();
    expect(svg.textContent).toBe("");
    expect([...svg.children].map((child) => child.getAttribute("d"))).toEqual([
      "M18 6 6 18",
      "m6 6 12 12",
    ]);
  });
});
