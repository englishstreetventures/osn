/** The heading each view opens with: the organisation's name, or the inbox's. */
export const PANE_HEADING = "font-display text-text text-ui-lg leading-ui-tight min-w-0 font-light";

/** The organisation every outline is drawn from. Never read or seen, and no
 *  test's fixture takes its name, or a query could find the outline for the real one. */
export const SAMPLE_ORG = { name: "Linden Estate", handle: "linden-estate" } as const;

const BLOCK = {
  availability: "h-184.5 @2xl/frame:h-164",
  billing: "h-104.5 @2xl/frame:h-49",
  enquiry: "h-40",
} as const;

/** A view fetched on demand. */
export type LazyView = keyof typeof BLOCK;

/**
 * A view's body before its code has arrived, for a `HollowWait`: two lines and
 * a block, as tall together as the view's own outline, to a line of text: a
 * font that wraps the view's words elsewhere moves it by one. Drawn from here, not
 * from the view, so that waiting for a chunk never needs the chunk.
 */
export function PaneBody(props: { view: LazyView }) {
  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <p class="text-text text-ui-base leading-ui-normal">
          A sentence about as long as the one that opens the view.
        </p>
        <p class="text-text-muted text-ui-sm leading-ui-snug">
          A quieter one under it, about this long.
        </p>
      </div>
      <div data-skeleton="block" class={`rounded-ui-lg ${BLOCK[props.view]}`} />
    </div>
  );
}
