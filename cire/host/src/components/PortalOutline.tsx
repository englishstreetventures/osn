import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { For, Match, Show, Switch } from "solid-js";

import type { DashboardRoute } from "../lib/dashboard-route";
import { moduleDef } from "../lib/module-nav";
import { RailSample } from "./ModuleSidebar";
import { OverviewSample } from "./Overview";
import { MODULE_HEADING, SHELL_COLUMNS, SHELL_PANEL } from "./shell-layout";
import WeddingTile, { CreateAffordance } from "./WeddingTile";

const SAMPLE_WEDDING = { displayName: "Amelia & James", slug: "amelia-and-james" } as const;

const BLOCKS = ["h-24", "h-24", "h-24"] as const;

/**
 * What the portal shows while it finds out who is signed in and which weddings
 * they host: the page the address names, drawn hollow in its own layout, so the
 * real one lands where it stood. It shows no words, only a visually hidden
 * status for a screen reader, and `late-in` keeps it unseen
 * for the first moments of a load, so a prompt refresh does not flash it.
 *
 * `waited` is how long this load has been going, in milliseconds. The outline
 * is drawn twice, before the session answers and after, and both count from the
 * same start.
 */
export default function PortalOutline(props: { route: DashboardRoute; waited: number }) {
  const page = () => {
    const { view, weddingId, module } = props.route;
    if (view !== "weddings") return "account";
    return weddingId === null ? "list" : module;
  };
  return (
    <div class="late-in" style={{ "--waited": `${Math.round(props.waited)}ms` }}>
      <p role="status" class="sr-only">
        Opening your portal
      </p>
      <Show when={page()} keyed>
        {(drawn) => (
          <SkeletonOutline>
            <Switch fallback={<ModuleSample module={props.route.module} />}>
              <Match when={drawn === "account"}>
                <Blocks />
              </Match>
              <Match when={drawn === "list"}>
                <div class="auto-grid auto-rows-fr [--auto-grid-min:20rem]">
                  <div class="flex">
                    <WeddingTile wedding={SAMPLE_WEDDING} onSelect={() => {}} />
                  </div>
                  <div class="flex">
                    <CreateAffordance onClick={() => {}} />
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

function Blocks() {
  return (
    <div class="flex flex-col gap-4">
      <For each={BLOCKS}>{(height) => <Skeleton class={height} />}</For>
    </div>
  );
}

function ModuleSample(props: { module: DashboardRoute["module"] }) {
  return (
    <div class="@container/shell">
      <div class={SHELL_COLUMNS}>
        <RailSample active={props.module} />
        <div class={SHELL_PANEL}>
          <div class="mb-4 flex flex-col gap-4">
            <p class={MODULE_HEADING}>{moduleDef(props.module).label}</p>
            <hr class="gilt-rule opacity-60" />
          </div>
          <Show when={props.module === "overview"} fallback={<Blocks />}>
            <OverviewSample />
          </Show>
        </div>
      </div>
    </div>
  );
}
