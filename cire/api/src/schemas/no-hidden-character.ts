import { hasHiddenCharacter } from "@cire/dietary";
import { Schema } from "effect";

/** One line of typed text that others are shown: nothing in it that does not draw, a line break included. */
export const noHiddenCharacter = Schema.makeFilter((value: string) =>
  hasHiddenCharacter(value) ? "Must not contain invisible or control characters" : undefined,
);
