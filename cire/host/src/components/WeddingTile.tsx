import Button, { buttonClass } from "@cire/ui/button";

import type { WeddingSummary } from "../lib/wedding-summary";
import { Plus } from "./icons";

/** One wedding on the list, and the tile `PortalOutline` draws hollow. */
export default function WeddingTile(props: {
  wedding: Pick<WeddingSummary, "displayName" | "slug">;
  onSelect: () => void;
  /** The pointer or the focus has come to it. */
  onNear?: () => void;
}) {
  return (
    <Button
      variant="tile"
      size="lg"
      type="button"
      data-skeleton="text"
      onClick={() => props.onSelect()}
      onPointerEnter={() => props.onNear?.()}
      onFocus={() => props.onNear?.()}
      class="group relative flex w-full flex-col overflow-hidden text-left whitespace-normal"
    >
      <span
        aria-hidden="true"
        class="bg-gold-mark absolute inset-y-0 left-0 w-0.5 origin-top scale-y-0 transition-transform duration-(--dur-fast) ease-(--ease-out) group-hover:scale-y-100"
      />
      <span class="font-display text-text text-ui-lg leading-ui-tight font-light">
        {props.wedding.displayName}
      </span>
      <span class="text-text-muted text-ui-xs tracking-ui-widest mt-1 uppercase">
        {props.wedding.slug}
      </span>
      <span class="font-body text-text-muted group-hover:text-gold-ink text-ui-sm transition-ui-colors mt-2 flex items-center gap-2 duration-(--dur-fast) ease-(--ease-out)">
        Open dashboard
        <span
          aria-hidden="true"
          class="transition-transform duration-(--dur-fast) ease-(--ease-out) group-hover:translate-x-1"
        >
          →
        </span>
      </span>
    </Button>
  );
}

/** The dashed tile that opens setup for a new wedding, last on the list. */
export function PlanAffordance(props: { onClick: () => void; onNear?: () => void }) {
  return (
    <button
      type="button"
      data-plan-wedding
      data-skeleton="text"
      onClick={() => props.onClick()}
      onPointerEnter={() => props.onNear?.()}
      onFocus={() => props.onNear?.()}
      class={`${buttonClass({ variant: "dashed", size: "lg" })} rounded-ui-field w-full flex-col gap-2 py-6`}
    >
      <Plus aria-hidden="true" strokeWidth={1.75} class="size-4.5" />
      Plan another wedding
    </button>
  );
}
