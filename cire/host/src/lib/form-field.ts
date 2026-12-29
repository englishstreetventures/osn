import { cardClass } from "@cire/ui/card";

/**
 * A bar of fields on a card, at the card's small step: the form that adds a
 * table, or a filter bar. The fields wrap in a row, aligned on their foot so a
 * field with a hint and one without share a baseline.
 */
export const FIELD_BAR_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-end gap-3`;

/**
 * The form that edits a row, under the row: its fields wrap as a bar's do, set
 * in from the row by a hairline down their start. They line up on their labels,
 * so a taller field, or an offer that opens under one, moves no other.
 */
export const ROW_FORM_CLASS =
  "border-border/60 ml-2 flex flex-wrap items-start gap-3 border-l pl-3";

/** A muted line beside a page's fields or in a card, one step above a field's hint. */
export const hintClass = "font-body text-text-muted text-ui-sm leading-ui-snug";

/** The hint under a control that is not a `Field`, at `Field`'s own step. */
export const fieldHintClass = "font-body text-text-muted text-ui-xs leading-ui-snug";
