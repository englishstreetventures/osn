import Button, { buttonClass } from "@cire/ui/button";

import type { WeddingSummary } from "./CreateWeddingForm";
import { Plus } from "./icons";

/** One wedding on the list, and the tile `PortalOutline` draws hollow. */
export default function WeddingTile(props: {
  wedding: Pick<WeddingSummary, "displayName" | "slug">;
  onSelect: () => void;
}) {
  return (
    <Button
      variant="tile"
      size="lg"
      type="button"
      data-skeleton="text"
      onClick={() => props.onSelect()}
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

/** The dashed tile that opens the create form, last on the list. */
export function CreateAffordance(props: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-skeleton="text"
      onClick={() => props.onClick()}
      class={`${buttonClass({ variant: "dashed", size: "lg" })} rounded-ui-field w-full flex-col gap-2 py-6`}
    >
      <Plus aria-hidden="true" strokeWidth={1.75} class="size-4.5" />
      Create a wedding
    </button>
  );
}
