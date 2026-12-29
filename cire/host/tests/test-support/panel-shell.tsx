import type { JSX } from "@solidjs/web";
import { type Accessor, createSignal, onSettled } from "solid-js";

import { BESIDE_RAIL } from "../../src/components/ModuleSidebar";
import { SHELL_PANEL } from "../../src/components/shell-layout";
import { ViewBarContext } from "../../src/components/ViewBar";

/**
 * The module shell round one view, with no rail and no bar: its containers, and
 * the panel width it tells the view. `width` sets that width where nothing is
 * laid out; without it the panel is measured, as the shell measures it.
 */
export function PanelShell(props: { width?: Accessor<number>; children: JSX.Element }) {
  const [measured, setMeasured] = createSignal<number | null>(null);
  let panel!: HTMLDivElement;
  onSettled(() => {
    if (props.width) return;
    setMeasured(panel.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasured(entry.contentRect.width);
    });
    observer.observe(panel);
    return () => observer.disconnect();
  });
  const bar = {
    mount: () => undefined,
    panelWidth: () => (props.width ? props.width() : measured()),
    hold: () => () => {},
    replaceTabs: () => () => {},
  };
  return (
    <div class="@container/shell">
      <div class={BESIDE_RAIL} style={{ "--rail-w": "0px", "--rail-gap": "0px" }}>
        <div ref={panel} class={SHELL_PANEL} data-testid="panel">
          <ViewBarContext value={bar}>{props.children}</ViewBarContext>
        </div>
      </div>
    </div>
  );
}
