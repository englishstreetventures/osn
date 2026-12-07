/**
 * What `users.display_name` may hold. SQLite has no Unicode character
 * classes, so the column cannot hold the rule itself; this module is the rule,
 * with no dependencies, so every writer can apply it: osn-api's services
 * (through `normaliseDisplayName`), its operator run that brings names stored
 * before the rule into line, and the seeds, which write rows directly. Pulse
 * applies it too, to the creator name it copies into each event and series
 * (`pulse/api/src/lib/creator.ts`), and bundles this module into its Worker,
 * so it must keep importing nothing.
 */

/**
 * The longest display name a profile may carry, in UTF-16 code units — what
 * both TypeBox's `maxLength` and `String.prototype.length` count. Every osn-api
 * route that takes a display name declares it on its body. `@osn/client`
 * exports the same number as `DISPLAY_NAME_MAX_LENGTH`; its contract test reads
 * it from the OpenAPI document.
 */
export const DISPLAY_NAME_MAX_LENGTH = 100;

/** Why a name may not be stored. */
export type DisplayNameRefusal = "too_long" | "unassigned" | "hidden" | "marks" | "invisible";

/** An unassigned code point: one this engine's Unicode tables do not know. */
const UNASSIGNED = /\p{Cn}/u;

/**
 * A character a display name may not hold, because it shows as nothing or
 * changes how the text around it reads: a control (`Cc`), a format character
 * (`Cf`: zero-width spaces, bidirectional overrides and isolates and marks,
 * the byte order mark, tag characters), a line or paragraph separator, or a
 * letter drawn blank (Hangul fillers, the blank Braille pattern). The
 * zero-width non-joiner and joiner and the Mongolian vowel separator stay:
 * Persian needs the first, emoji sequences the second, and Mongolian script
 * the third.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0\u2800]/u;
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

/**
 * Why `name` may not be stored, or undefined for a name that may: longer than
 * {@link DISPLAY_NAME_MAX_LENGTH}; holding an unassigned code point or another
 * hidden character; stacking eight or more marks on one letter; or, unless it
 * is spaces alone, showing nothing. A name of spaces may be offered, and
 * stores as no name ({@link trimDisplayName}).
 */
export const displayNameRefusal = (name: string): DisplayNameRefusal | undefined => {
  if (name.length > DISPLAY_NAME_MAX_LENGTH) return "too_long";
  for (const ch of name) {
    if (UNASSIGNED.test(ch)) return "unassigned";
    if (HIDDEN.test(ch) && !ALLOWED_FORMAT.has(ch)) return "hidden";
  }
  if (MARK_STACK.test(name)) return "marks";
  if (name.trim() !== "" && !VISIBLE.test(name)) return "invisible";
  return undefined;
};

/** The name to store for one the rule accepts: trimmed, and null for none, so apps show the handle. */
export const trimDisplayName = (name: string): string | null => {
  const trimmed = name.trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * `name`, for a seed to write as it is: the seeds insert rows directly, past
 * osn-api, so a name the rule would refuse or store differently throws. The
 * error names the reason, never the name.
 */
export const seedDisplayName = (name: string): string => {
  const refusal = displayNameRefusal(name);
  if (refusal !== undefined) throw new Error(`A seeded display name is refused: ${refusal}`);
  const stored = trimDisplayName(name);
  if (stored === null) throw new Error("A seeded display name is blank");
  if (stored !== name) throw new Error("A seeded display name would be trimmed");
  return name;
};
