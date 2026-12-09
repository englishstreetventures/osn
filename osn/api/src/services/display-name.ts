import { type DisplayNameRefusal, displayNameRefusal, trimDisplayName } from "@osn/db/display-name";
import { Effect, Schema } from "effect";

const REFUSAL_MESSAGES = {
  too_long: "A display name is too long",
  unassigned: "A display name cannot hold a hidden or control character",
  hidden: "A display name cannot hold a hidden or control character",
  marks: "A display name cannot stack that many marks on one letter",
  invisible: "A display name must show something",
} as const satisfies Record<DisplayNameRefusal, string>;

const DisplayNameInput = Schema.String.check(
  Schema.makeFilter((name: string) => {
    const refusal = displayNameRefusal(name);
    return refusal === undefined ? undefined : REFUSAL_MESSAGES[refusal];
  }),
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
    : Effect.map(Schema.decodeUnknownEffect(DisplayNameInput)(raw), trimDisplayName);
