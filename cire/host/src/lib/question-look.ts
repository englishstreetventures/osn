import { TOUCH_TARGET } from "./touch-target";

/** The couple's own words, a question or a choice, which wrap anywhere. */
export const WORDS = "font-body text-text text-ui-base leading-ui-snug wrap-anywhere";

/** What the portal says beside them. */
export const HINT = "font-body text-text-muted text-ui-sm leading-ui-normal";

/** A borderless word that acts on the line it ends: Edit, Retire, Clear. */
export const TEXT_BUTTON = `min-h-6 shrink-0 ${TOUCH_TARGET}`;
