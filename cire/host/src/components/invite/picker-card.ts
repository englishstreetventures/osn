import { cardClass } from "@cire/ui/card";

import { BLOCK_CHOSEN, BLOCK_REST } from "../../lib/chosen-block";

const PICKER_CARD = `${cardClass({ padding: "sm", fill: "none" })} items-start gap-2 transition-[color,background-color,border-color,box-shadow]`;

const PICKER_IDLE = `${BLOCK_REST} has-[[role=radio]:not([aria-disabled]):hover]:border-gold-mark/50 has-[[role=radio]:not([aria-disabled]):hover]:ring-1 has-[[role=radio]:not([aria-disabled]):hover]:ring-gold-mark/30`;

export function pickerCardClass(chosen: boolean): string {
  return `${PICKER_CARD} ${chosen ? BLOCK_CHOSEN : PICKER_IDLE}`;
}
