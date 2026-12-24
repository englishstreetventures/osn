/**
 * The guest site's menu of links (`cire/invites` `LinkMenu`), which draws its
 * own menu in the top layer rather than load the house `DropdownMenu`.
 *
 * - `panel`: the raised surface at the 10px corner, at least 224px wide
 *   (`MENU_WIDTH`), `p-2` with a 4px gap
 *   between rows, in a column, under `shadow-lg`. `LinkMenu` places itself
 *   before it has measured from these numbers (`ITEM_GAP`, `MENU_CHROME`), so
 *   they hold.
 * - `row`: a 44px row, a guest's touch floor, in the secondary ink, at the
 *   contract's menu-row corner (`rounded-ui-menu-row`), which cire leaves to
 *   its 6px small corner. Filled with the accent and its on-accent ink under
 *   the pointer, for the keyboard and while pressed — never for focus alone:
 *   a tap focuses the link it lands on, and a row filled for that reads as
 *   already chosen. The fill is the focus cue, so the outline is hidden rather
 *   than removed: a contrast theme drops the fill and paints the hidden
 *   outline in its own colour instead.
 */
export const MENU_TOUCH = {
  panel:
    "base:border-ui-hairline base:bg-ui-surface-raised base:flex base:min-w-56 base:flex-col base:gap-1 base:rounded-ui-md base:border base:p-2 base:shadow-lg",
  row:
    "base:font-ui-body base:text-ui-ink-secondary base:text-ui-sm base:tracking-ui-normal base:flex base:min-h-11 base:items-center base:rounded-ui-menu-row base:px-3 " +
    "base:hover:bg-ui-accent base:hover:text-ui-on-accent base:focus-visible:bg-ui-accent base:focus-visible:text-ui-on-accent base:active:bg-ui-accent base:active:text-ui-on-accent " +
    "base:transition-[color,background-color] base:duration-[var(--dur-fast,var(--ui-dur-fast))] base:ease-[var(--ease-out,var(--ui-ease-out))] base:focus-visible:outline-hidden",
} as const;
