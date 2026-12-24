/** An `aspect-ratio` as numbers: engines round and spell the same ratio differently. */
export function readAspectRatio(value: string): { auto: boolean; ratio: number } {
  const match = /^(auto )?([\d.]+)(?: \/ ([\d.]+))?$/.exec(value);
  if (!match) throw new Error(`not an aspect-ratio with a number: "${value}"`);
  return { auto: match[1] !== undefined, ratio: Number(match[2]) / Number(match[3] ?? 1) };
}

/** A percentage `background-size` as numbers; one value leaves the height `auto`. */
export function readBackgroundSize(value: string): { width: number; height: number | "auto" } {
  const match = /^([\d.]+)%(?: (?:(auto)|([\d.]+)%))?$/.exec(value);
  if (!match) throw new Error(`not a percentage background-size: "${value}"`);
  return { width: Number(match[1]), height: match[3] === undefined ? "auto" : Number(match[3]) };
}
