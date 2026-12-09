import { cleanup, render } from "@tools/solid-testing";
import { createSignal, flush, type Accessor } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import {
  createCompact,
  ViewBarContext,
  type ViewBarContextValue,
} from "../../src/components/ViewBar";

afterEach(cleanup);

function measure(widths: (number | null)[]): boolean[] {
  const [width, setWidth] = createSignal<number | null>(null);
  const bar: ViewBarContextValue = {
    mount: () => undefined,
    panelWidth: width,
    hold: () => () => {},
    replaceTabs: () => () => {},
  };
  let compact: Accessor<boolean> = () => false;
  function Probe() {
    compact = createCompact(
      () => 40,
      () => false,
    ).compact;
    return null;
  }
  render(() => (
    <ViewBarContext value={bar}>
      <Probe />
    </ViewBarContext>
  ));
  return widths.map((w) => {
    setWidth(w);
    flush();
    return compact();
  });
}

describe("createCompact", () => {
  it("draws the wide layout when the panel is first measured just past the narrow width", () => {
    expect(measure([40 * 16 + 8])).toEqual([false]);
  });
});
