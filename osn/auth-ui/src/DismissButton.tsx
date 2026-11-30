import { Button } from "@shared/ui/ui/button";

/**
 * The control that puts away a prompt for good: a `ghost` icon Button drawing
 * a 14px cross, an inline SVG and never a font glyph (DESIGN.md §5), 28px
 * square from `md` and 40px below it, the touch floor. One part draws it, so
 * every dismissible prompt — this package's add-a-profile card, Musubi's
 * recovery-codes prompt — keeps the same cross and the same target.
 */
export function DismissButton(props: { onClick: () => void; label?: string }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      class="h-7 w-7 shrink-0 max-md:h-10 max-md:w-10"
      onClick={() => props.onClick()}
      aria-label={props.label ?? "Dismiss"}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-3.5 w-3.5"
      >
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </Button>
  );
}
