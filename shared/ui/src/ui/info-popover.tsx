import { Popover, PopoverContent, PopoverTrigger, type PopoverContentProps } from "./popover";

interface InfoPopoverProps {
  /** Accessible name for the trigger — the glyph alone announces nothing. */
  label?: string;
  /** The explanation itself. Plain prose; the panel is 15rem wide. */
  body: string;
  /** Character in the circle. `?` asks a question, `i` offers a fact. */
  glyph?: string;
  /**
   * Which side the panel opens on. The default, `"bottom"`, covers whatever
   * sits below the trigger — pass `"top"` where that is a field the reader is
   * about to type into. It flips to the opposite side when the chosen one does
   * not fit.
   */
  side?: PopoverContentProps["side"];
}

/**
 * A small circled glyph beside a form label, opening a panel that explains
 * what the field is for.
 *
 * The trigger is a native `<button type="button">`: Enter and Space activate
 * it, and it never submits the form it sits inside. The popover owns Escape,
 * outside-press dismissal and focus, which stays on the trigger.
 */
export function InfoPopover(props: InfoPopoverProps) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={props.label ?? "More info"}
        class="bg-ui-surface-sunk text-ui-ink-secondary hover:bg-ui-surface-sunk/80 focus-visible:ring-ui-focus rounded-ui-pill text-ui-xs ml-1 inline-flex h-4 w-4 items-center justify-center font-semibold focus-visible:ring-2 focus-visible:outline-hidden"
      >
        {props.glyph ?? "?"}
      </PopoverTrigger>
      <PopoverContent side={props.side}>{props.body}</PopoverContent>
    </Popover>
  );
}
