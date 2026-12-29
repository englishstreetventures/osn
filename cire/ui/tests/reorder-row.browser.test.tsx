import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { reorderRowClass } from "../src/reorder-controls";

import "./test-support/tailwind.css";

afterEach(cleanup);

const styleOf = (classes: string, style = "") => {
  const { container } = render(() => (
    <div class={classes} style={style}>
      Row
    </div>
  ));
  return getComputedStyle(container.firstElementChild!);
};
const painted = (css: string) => styleOf("", `border: 1px solid; ${css}`);
const mixed = (token: string, strength: number) =>
  `color-mix(in oklab, var(${token}) ${strength}%, transparent)`;

describe("a row that can be dragged", () => {
  it("rests on a tenth of the surface with a hairline and the 6px corner", () => {
    const row = styleOf(reorderRowClass({ lifted: false, dragging: false }));
    const want = painted(
      `background: ${mixed("--ui-surface", 10)}; border-color: var(--ui-hairline)`,
    );
    expect(row.backgroundColor).toBe(want.backgroundColor);
    expect(row.borderTopColor).toBe(want.borderTopColor);
    expect([row.borderTopWidth, row.borderTopLeftRadius, row.position]).toEqual([
      "1px",
      "6px",
      "relative",
    ]);
    expect([row.boxShadow, row.zIndex, row.transitionProperty]).toEqual(["none", "auto", "all"]);
  });

  it("is lifted over the others while it is dragged, and follows the pointer at once", () => {
    const row = styleOf(
      `[--elev-2:0_12px_32px_-8px_rgb(1_2_3)] ${reorderRowClass({ lifted: true, dragging: true })}`,
    );
    const want = painted(
      `background: ${mixed("--ui-surface", 80)}; border-color: ${mixed("--ui-accent", 60)}`,
    );
    expect(row.backgroundColor).toBe(want.backgroundColor);
    expect(row.borderTopColor).toBe(want.borderTopColor);
    expect(row.boxShadow).toContain("rgb(1, 2, 3) 0px 12px 32px -8px");
    expect([row.zIndex, row.transitionProperty]).toEqual(["10", "all"]);
  });

  it("glides aside on the base step while another is dragged", () => {
    const row = styleOf(reorderRowClass({ lifted: false, dragging: true }));
    expect(row.transitionProperty).toContain("transform");
    expect(row.transitionDuration).toBe("0.15s");
    expect(row.transitionTimingFunction).toBe("cubic-bezier(0.65, 0, 0.35, 1)");
  });

  it("gives way to a ground the page puts on it", () => {
    const row = styleOf(
      `${reorderRowClass({ lifted: false, dragging: false })} bg-ui-ground border-ui-danger`,
    );
    const want = painted("background: var(--ui-ground); border-color: var(--ui-danger)");
    expect(row.backgroundColor).toBe(want.backgroundColor);
    expect(row.borderTopColor).toBe(want.borderTopColor);
  });
});
