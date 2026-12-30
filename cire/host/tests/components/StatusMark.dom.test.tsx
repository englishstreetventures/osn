import { cleanup, render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { StatusDot, StatusMark, type MarkTone } from "../../src/components/StatusMark";

afterEach(cleanup);

describe("a mark whose reply changes", () => {
  it("draws the new reply's glyph in place of the old one, in every kind of mark", () => {
    const [tone, setTone] = createSignal<MarkTone>("yes");
    const { container } = render(() => (
      <>
        <StatusMark tone={tone()} label="" />
        <StatusMark tone={tone()} label="" stacked />
        <StatusDot tone={tone()} />
      </>
    ));
    const glyphs = () =>
      [...container.querySelectorAll("[data-status-dot]")].map((dot) =>
        [...dot.querySelectorAll("path")].map((path) => path.getAttribute("d")).join(" "),
      );
    const drawnAfresh = (of: MarkTone) => {
      const { container: fresh, unmount } = render(() => <StatusDot tone={of} />);
      const drawn = [...fresh.querySelectorAll("path")].map((path) => path.getAttribute("d"));
      unmount();
      return Array.from({ length: 3 }, () => drawn.join(" "));
    };
    expect(glyphs()).toEqual(drawnAfresh("yes"));
    for (const next of ["maybe", "no", "yes"] as const) {
      setTone(next);
      flush();
      expect(glyphs()).toEqual(drawnAfresh(next));
    }
    setTone("none");
    flush();
    expect(glyphs()).toEqual(["", "", ""]);
  });
});
