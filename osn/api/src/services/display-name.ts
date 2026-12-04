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
 * (`Cf`: zero-width spaces, bidirectional overrides and isolates, the byte
 * order mark, tag characters), a line or paragraph separator, or a letter
 * drawn blank (Hangul fillers, the blank Braille pattern). The zero-width
 * non-joiner and joiner stay: scripts such as Persian need the first, and
 * emoji sequences the second.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠㅤﾠ⠀]/u;
const JOINERS = new Set(["‌", "‍"]);

const hasHiddenCharacter = (name: string): boolean => {
  for (const ch of name) if (HIDDEN.test(ch) && !JOINERS.has(ch)) return true;
  return false;
};

const DisplayNameInput = Schema.String.check(
  Schema.isMaxLength(DISPLAY_NAME_MAX_LENGTH),
  Schema.makeFilter((name) =>
    hasHiddenCharacter(name)
      ? "A display name cannot hold a hidden or control character"
      : undefined,
  ),
);

/**
 * The display name to store for what the caller sent: trimmed, and `null` —
 * no name, so apps show the handle — for nothing at all or a name of spaces.
 * Fails with the schema's error for a name over the bound or one holding a
 * hidden character; its message does not quote the name.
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
