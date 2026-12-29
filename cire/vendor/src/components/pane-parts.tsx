/** The heading each of an organisation's views opens with: the organisation's name. */
export const PANE_HEADING = "font-display text-text text-ui-lg leading-ui-tight min-w-0 font-light";

/**
 * A view's body before its code has arrived, for a `HollowWait`: two lines and
 * a block. Drawn from here, not from the view, so that waiting for a chunk
 * never needs the chunk.
 */
export function PaneBody() {
  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <p class="text-text text-ui-base leading-ui-normal">
          Couples see whether you're free on each of their event days.
        </p>
        <p class="text-text-muted text-ui-sm leading-ui-snug">
          Booked and blocked days both show as Unavailable.
        </p>
      </div>
      <div data-skeleton="block" class="rounded-ui-lg h-40" />
    </div>
  );
}
