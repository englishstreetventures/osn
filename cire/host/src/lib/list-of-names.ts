let conjunction: Intl.ListFormat | undefined;

const format = (): Intl.ListFormat =>
  (conjunction ??= new Intl.ListFormat("en-AU", { type: "conjunction" }));

/** Names as a sentence reads them: "Sam Lee, Kim Park and @jo". */
export const listOfNames = (names: readonly string[]): string => format().format(names);

/** The same sentence in pieces, so each name can be marked up on its own. */
export const listOfNamesInParts = (
  names: readonly string[],
): readonly { readonly type: "element" | "literal"; readonly value: string }[] =>
  format().formatToParts(names);
