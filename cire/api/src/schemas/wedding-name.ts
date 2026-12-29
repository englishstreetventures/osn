import { hasVisibleText } from "@cire/dietary";
import { singleLine } from "@shared/email";
import { Schema, SchemaTransformation } from "effect";

import { MAX_DISPLAY_NAME } from "../lib/slug";

const cleanedBy = (decode: (name: string) => string) =>
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transform({ decode, encode: (name) => name }),
    ),
  );

/** Whether a wedding's name draws nothing once it is cleaned. */
export function showsNothing(name: string): boolean {
  return !hasVisibleText(singleLine(name));
}

/**
 * A new wedding's name. It is cleaned by `singleLine` in `@shared/email`, as
 * every email subject is, rather than refused. What is left must show
 * something and hold at most {@link MAX_DISPLAY_NAME} characters.
 */
export const WeddingName = cleanedBy(singleLine).check(
  Schema.makeFilter((name) => !showsNothing(name) || "Must show at least one character"),
  Schema.isMaxLength(MAX_DISPLAY_NAME),
);

/**
 * A wedding's name in a settings save, cleaned as {@link WeddingName} is. A
 * name that would show nothing passes as it was sent, because only
 * `weddingSettingsService.save` knows whether it is the name already stored:
 * then the stored name stays and the other settings save, and any other such
 * name is refused.
 */
export const WeddingNameInSettings = cleanedBy((name) =>
  showsNothing(name) ? name : singleLine(name),
).check(Schema.isMaxLength(MAX_DISPLAY_NAME));
