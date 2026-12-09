import { cleanup, render } from "@solidjs/testing-library";
import type { JSX } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { Notice } from "../../src/ui/notice";

afterEach(cleanup);

const BOX =
  "base:font-ui-body base:flex base:items-start base:gap-2.5 base:rounded-ui-sm " +
  "base:border base:p-4 base:text-ui-base base:leading-ui-relaxed";

const TODAY = {
  danger: `${BOX} base:border-ui-danger/20 base:bg-ui-danger/5 base:text-ui-danger`,
  warn: `${BOX} base:border-ui-warn/20 base:bg-ui-warn/5 base:text-ui-warn`,
  success: `${BOX} base:border-ui-success/20 base:bg-ui-success/5 base:text-ui-success`,
  info: `${BOX} base:border-ui-hairline base:bg-ui-surface/30 base:text-ui-ink-secondary`,
} as const;

describe("Notice's default size", () => {
  it.each(["danger", "warn", "success", "info"] as const)(
    "renders the %s classes it rendered before",
    (tone) => {
      const { container } = render(() => <Notice tone={tone}>standing note</Notice>);
      expect(container.firstElementChild?.getAttribute("class")).toBe(TODAY[tone]);
    },
  );

  it("is `info` with no tone, and appends a caller's class last", () => {
    const { container } = render(() => <Notice class="mt-4">standing note</Notice>);
    expect(container.firstElementChild?.getAttribute("class")).toBe(`${TODAY.info} mt-4`);
  });
});

const BOXED = ["sm", "md"] as const;
const EVERY_TONE = ["danger", "warn", "success", "info", "accent"] as const;

function classesOf(view: () => JSX.Element): string[] {
  const { container, unmount } = render(view);
  const list = container.firstElementChild?.getAttribute("class")?.split(" ") ?? [];
  unmount();
  return list;
}

describe("Notice's fill", () => {
  it.each(BOXED.flatMap((size) => EVERY_TONE.map((tone) => [size, tone] as const)))(
    "draws the %s %s box with no fill as the tinted box less its one fill class",
    (size, tone) => {
      const omitted = classesOf(() => (
        <Notice size={size} tone={tone}>
          x
        </Notice>
      ));
      const tint = classesOf(() => (
        <Notice size={size} tone={tone} fill="tint">
          x
        </Notice>
      ));
      const none = classesOf(() => (
        <Notice size={size} tone={tone} fill="none">
          x
        </Notice>
      ));
      expect(tint).toEqual(omitted);
      expect(tint.filter((c) => c.startsWith("base:bg-"))).toHaveLength(1);
      expect(none).toEqual(tint.filter((c) => !c.startsWith("base:bg-")));
    },
  );
});

describe("Notice's props", () => {
  it("leaves the role, the handlers and the hiding attributes to the component", () => {
    const refused = () => (
      <>
        {/* @ts-expect-error — the role follows `alert`. */}
        <Notice role="alert">x</Notice>
        {/* @ts-expect-error — a notice that should not show is not rendered. */}
        <Notice hidden>x</Notice>
        {/* @ts-expect-error — nor taken out of the accessibility tree. */}
        <Notice inert>x</Notice>
        {/* @ts-expect-error — a notice is not a control. */}
        <Notice onClick={() => undefined}>x</Notice>
        {/* @ts-expect-error — markup is not a notice's prop: its words are children. */}
        <Notice innerHTML="<img src=x>">x</Notice>
      </>
    );
    expect(typeof refused).toBe("function");
  });

  it("lets a box drop its fill, and gives the inline line, which has no box, none to drop", () => {
    const accepted = () => (
      <>
        <Notice fill="none">x</Notice>
        <Notice size="sm" fill="none">
          x
        </Notice>
        <Notice size="md" fill="tint">
          x
        </Notice>
      </>
    );
    const refused = () => (
      <>
        {/* @ts-expect-error — `inline` draws no box, so there is no fill to choose. */}
        <Notice size="inline" fill="none">
          x
        </Notice>
        {/* @ts-expect-error — not even the default one. */}
        <Notice size="inline" fill="tint">
          x
        </Notice>
      </>
    );
    expect([typeof accepted, typeof refused]).toEqual(["function", "function"]);
  });
});
