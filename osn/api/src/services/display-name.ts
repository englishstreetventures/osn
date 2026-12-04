import { Effect, Schema } from "effect";

/**
 * The longest display name a profile may carry, in UTF-16 code units — what
 * both TypeBox's `maxLength` and Effect Schema's `isMaxLength` count. Every
 * route that takes a display name (profile create, the profile edit, sign-up)
 * declares it on its body, and the services hold it again through
 * {@link normaliseDisplayName}, so a name the HTTP boundary refuses is refused
 * for every other caller too. `@osn/client` exports the same number as
 * `DISPLAY_NAME_MAX_LENGTH`; its contract test reads it from the OpenAPI
 * document.
 */
export const DISPLAY_NAME_MAX_LENGTH = 100;

/**
 * A character a display name may not hold, because it shows as nothing or
 * changes how the text around it reads: a control (`Cc`), a format character
 * (`Cf`: zero-width spaces, bidirectional overrides and isolates and marks,
 * the byte order mark, tag characters), an unassigned code point (`Cn`), a
 * line or paragraph separator, or a letter drawn blank (Hangul fillers, the
 * blank Braille pattern). The zero-width non-joiner and joiner and the
 * Mongolian vowel separator stay: Persian needs the first, emoji sequences the
 * second, and Mongolian script the third.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cn}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0\u2800]/u;
const ALLOWED_FORMAT = new Set(["\u200C", "\u200D", "\u180E"]);

/** A character that shows something: not a mark, not ignorable, not a space. */
const VISIBLE = /[^\p{M}\p{Default_Ignorable_Code_Point}\p{White_Space}]/u;

/**
 * Combining marks stacked on one character. Real writing stacks a few
 * (Vietnamese two, pointed Hebrew with cantillation three, a Tibetan
 * consonant stack three); eight or more draw over the lines around them. The
 * format characters a name may hold do not break a run, since they start no
 * new character.
 */
const MARK_STACK = /(?:\p{M}(?:\u200C|\u200D|\u180E)*){8,}/u;

/** Why a name is refused, or undefined for one that may be stored. */
const refusal = (name: string): string | undefined => {
  for (const ch of name) {
    if (HIDDEN.test(ch) && !ALLOWED_FORMAT.has(ch)) {
      return "A display name cannot hold a hidden or control character";
    }
  }
  if (MARK_STACK.test(name)) return "A display name cannot stack that many marks on one letter";
  // A name of spaces alone is no name; anything else must show something.
  if (name.trim() !== "" && !VISIBLE.test(name)) return "A display name must show something";
  return undefined;
};

const DisplayNameInput = Schema.String.check(
  Schema.isMaxLength(DISPLAY_NAME_MAX_LENGTH),
  Schema.makeFilter(refusal),
);

/**
 * The display name to store for what the caller sent: trimmed, and `null` —
 * no name, so apps show the handle — for nothing at all or a name of spaces.
 * Fails with the schema's error for a name over the bound, or one that holds a
 * hidden character, stacks marks or shows nothing; its message does not quote
 * the name.
 */
export const normaliseDisplayName = (
  raw: string | undefined,
): Effect.Effect<string | null, Schema.SchemaError> =>
  raw === undefined
    ? Effect.succeed(null)
    : Effect.map(Schema.decodeUnknownEffect(DisplayNameInput)(raw), (name) => {
        const trimmed = name.trim();
        return trimmed === "" ? null : trimmed;
      });
