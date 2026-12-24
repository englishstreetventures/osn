import { Schema, SchemaTransformation } from "effect";

import { MAX_DISPLAY_NAME } from "../lib/slug";

const BREAKS_AND_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;

/**
 * A wedding's name, as a host sends it. It is stored on one line: a run of line
 * breaks and control characters becomes one space, and the ends are trimmed. It
 * is cleaned rather than refused, so a stored name sent back beside another
 * setting never stops that setting from saving. What is left holds 1 to
 * {@link MAX_DISPLAY_NAME} characters.
 */
export const WeddingName = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (name) => name.replace(BREAKS_AND_CONTROLS, " ").trim(),
      encode: (name) => name,
    }),
  ),
).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_DISPLAY_NAME));
