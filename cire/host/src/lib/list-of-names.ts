let conjunction: Intl.ListFormat | undefined;

/** Names as a sentence reads them: "Sam Lee, Kim Park and @jo". */
export const listOfNames = (names: readonly string[]): string =>
  (conjunction ??= new Intl.ListFormat("en-AU", { type: "conjunction" })).format(names);
