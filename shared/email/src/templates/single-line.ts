const REORDERS_OR_HIDES =
  /[\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g;
const BREAKS_AND_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;

/**
 * `text` as one line that reads as it is stored. The characters that change the
 * order text is drawn in, or that take up no room (direction marks, zero-width
 * spaces, soft hyphens), are deleted. A run of line breaks and control
 * characters then becomes one space, and the ends are trimmed. The zero-width
 * joiner and non-joiner stay, since emoji and several scripts need them.
 */
export function singleLine(text: string): string {
  return text.replace(REORDERS_OR_HIDES, "").replace(BREAKS_AND_CONTROLS, " ").trim();
}
