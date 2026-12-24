import LateIn from "@cire/ui/late-in";
import Skeleton from "@cire/ui/skeleton";
import { For } from "solid-js";

const BLOCKS = ["h-24", "h-24", "h-24"] as const;

/** Three card blocks: what a module's panel draws before anything of it is
 *  known, here and in `PortalOutline`, so one takes the other's place unseen. */
export function PanelBlocks() {
  return (
    <div class="flex flex-col gap-4">
      <For each={BLOCKS}>{(height) => <Skeleton class={height} />}</For>
    </div>
  );
}

/** What a panel shows while its chunk or its first read is in flight: blocks,
 *  unseen for the first 300ms (`LateIn`), and never a visible word. Shared by
 *  every `lazy()` panel in the portal and by the views that read before they
 *  can draw anything.
 *
 *  `says` is the status a screen reader finds.
 *
 *  The min-height is not decoration. This sits inside the auto-sized frame, so
 *  a shorter fallback would collapse the panel, animate down, then snap back up
 *  when the content lands. */
export default function PanelLoading(props: { says?: string }) {
  return (
    <div>
      <output class="sr-only">{props.says ?? "Loading…"}</output>
      <div class="min-h-80" aria-busy="true">
        <LateIn>
          <PanelBlocks />
        </LateIn>
      </div>
    </div>
  );
}
