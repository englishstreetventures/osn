import { cardClass } from "@cire/ui/card";

/**
 * A bar of fields on a card, at the card's small step: an add form (an item, a
 * task, a vendor, a gift) or a filter bar. The fields wrap in a row, aligned on
 * their foot so a field with a hint and one without share a baseline.
 * The gift's form adds `items-start`: an offer can open under its name, and the
 * fields beside it hold still.
 */
export const FIELD_BAR_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-end gap-3`;
