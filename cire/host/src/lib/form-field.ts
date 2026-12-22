import { cardClass } from "@cire/ui/card";

/**
 * A bar of fields on a card, at the card's small step: an add form (an item, a
 * task, a vendor, a gift) or a filter bar. The fields wrap in a row, aligned on
 * their foot so a field with a hint and one without share a baseline.
 * The gift's and the vendor's forms add `items-start`: an offer can open under a
 * gift's name, and a vendor's notes are taller, and the fields beside hold still.
 */
export const FIELD_BAR_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-end gap-3`;

/**
 * The form that edits a row, under the row: its fields wrap as a bar's do, set
 * in from the row by a hairline down their start. They line up on their labels,
 * so a taller field, or an offer that opens under one, moves no other.
 */
export const ROW_FORM_CLASS =
  "border-border/60 ml-2 flex flex-wrap items-start gap-3 border-l pl-3";
