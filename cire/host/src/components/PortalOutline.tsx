import { joinWait } from "@cire/ui/lib/one-wait";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { Match, Show, Switch, untrack } from "solid-js";

import type { DashboardRoute } from "../lib/dashboard-route";
import { BESIDE_RAIL, RailSample } from "./ModuleSidebar";
import { OverviewSample } from "./Overview";
import { PanelBlocks } from "./PanelLoading";
import { SHELL_PANEL, splitsAtFold } from "./shell-layout";
import WeddingTile, { PlanAffordance } from "./WeddingTile";

const SAMPLE_WEDDING = { displayName: "Amelia & James", slug: "amelia-and-james" } as const;

/**
 * What the portal shows while it finds out who is signed in and which weddings
 * they host: the page the address names, drawn hollow in its own layout, so the
 * real one lands where it stood. It shows no words, only a visually hidden
 * status for a screen reader, and `late-in` keeps it unseen
 * for the first moments of a load, so a prompt refresh does not flash it.
 *
 * `waited` is how long this load has been going, in milliseconds. The outline
 * is drawn twice, before the session answers and after, and both count from the
 * same start, as does the panel that takes its place (`joinWait`).
 */
export default function PortalOutline(props: { route: DashboardRoute; waited: number }) {
  const soFar = joinWait(performance.now() - untrack(() => props.waited));
  const page = () => {
    if (props.route.view !== "weddings" || props.route.setup) return "blocks";
    const { weddingId, module } = props.route;
    return weddingId === null ? "list" : module;
  };
  return (
    <div class="late-in" style={{ "--waited": `${Math.round(soFar)}ms` }}>
      <output class="sr-only">Opening your portal</output>
      <Show when={page()} keyed>
        {(drawn) => (
          <SkeletonOutline>
            <Switch fallback={<ModuleSample route={props.route} />}>
              <Match when={drawn === "blocks"}>
                <div class="page-measure">
                  <PanelBlocks />
                </div>
              </Match>
              <Match when={drawn === "list"}>
                <div class="page-measure auto-grid auto-rows-fr [--auto-grid-min:20rem]">
                  <div class="flex">
                    <WeddingTile wedding={SAMPLE_WEDDING} onSelect={() => {}} />
                  </div>
                  <div class="flex">
                    <PlanAffordance onClick={() => {}} />
                  </div>
                </div>
              </Match>
            </Switch>
          </SkeletonOutline>
        )}
      </Show>
    </div>
  );
}

function ModuleSample(props: { route: DashboardRoute }) {
  return (
    <div class="@container/shell">
      <div
        class={BESIDE_RAIL}
        data-splits-at-fold={splitsAtFold(props.route.module, props.route.sub) ? "" : undefined}
      >
        <RailSample />
        <div class={SHELL_PANEL}>
          <Show when={props.route.module === "overview"} fallback={<PanelBlocks />}>
            <OverviewSample />
          </Show>
        </div>
      </div>
    </div>
  );
}
