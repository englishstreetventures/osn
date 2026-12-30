const LONGEST = 40;

/** What a photo or a package is called in a label or read out: its own words cut short, or `without` when it has none. */
export function shortName(words: string, without: string): string {
  const name = words.trim();
  if (name === "") return without;
  return name.length > LONGEST ? `${name.slice(0, LONGEST - 1).trimEnd()}…` : name;
}
