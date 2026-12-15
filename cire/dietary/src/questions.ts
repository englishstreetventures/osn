/**
 * Most live questions one event asks, its meal question included. Each is a
 * row on every attending guest's reply, so the cap keeps the form short.
 */
export const MAX_LIVE_QUESTIONS_PER_EVENT = 6;

/**
 * Most questions one event holds, retired ones included. A question that has
 * answers can only be retired, never deleted, so this bounds what one event's
 * questions cost the database; deleting an unanswered retired one frees room.
 */
export const MAX_QUESTIONS_PER_EVENT = 30;

/** Most live options one choice or meal question offers. */
export const MAX_LIVE_OPTIONS_PER_QUESTION = 8;

/** Most options one question holds, retired ones included. */
export const MAX_OPTIONS_PER_QUESTION = 20;

/** Longest question prompt, in UTF-16 code units after {@link normaliseRsvpText}. */
export const MAX_QUESTION_PROMPT_CHARS = 200;

/** Longest option label, in UTF-16 code units after {@link normaliseRsvpText}. */
export const MAX_OPTION_LABEL_CHARS = 80;

/** Longest free-text answer, in UTF-16 code units after {@link normaliseRsvpText}. */
export const MAX_TEXT_ANSWER_CHARS = 300;

/**
 * Most answers one RSVP submit carries. A household of the largest size, each
 * member answering every live question of every event they are invited to,
 * stays under it.
 */
export const MAX_ANSWERS_PER_SUBMIT = 400;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const JOINERS = /[‌‍]/gu;
const DRAWN = /[^\s\p{Default_Ignorable_Code_Point}]/u;
const BLANK_LETTERS = /[ᅟᅠㅤﾠ⠀]/u;

/**
 * Whether `value` holds a character a reader cannot see: a control or format
 * character, a line or paragraph separator, or a letter that draws as blank.
 * The zero-width joiner and non-joiner are allowed, since emoji sequences and
 * several scripts need them. Text an organiser or guest types and the couple,
 * the caterers and the CSVs then read is refused when this holds, so nothing in
 * it can hide, reorder or fake what is shown.
 */
export function hasHiddenCharacter(value: string): boolean {
  return HIDDEN.test(value.replace(JOINERS, "")) || BLANK_LETTERS.test(value);
}

/**
 * Whether anything in `value` draws: a character is left once white space and
 * the characters Unicode marks as ignorable when drawn are gone. Those are the
 * joiners {@link hasHiddenCharacter} lets through, the variation selectors and
 * the grapheme joiner, which shape the characters beside them and show nothing
 * alone. An emoji on its own draws.
 */
export function hasVisibleText(value: string): boolean {
  return DRAWN.test(value);
}

/**
 * Text a question, option or answer is stored as: Unicode compatibility forms
 * folded (NFKC), so full-width or ligature lookalikes store as the letters
 * they show, and the ends trimmed. Length caps apply to the result.
 */
export function normaliseRsvpText(value: string): string {
  return value.normalize("NFKC").trim();
}
