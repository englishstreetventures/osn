import { graphemes } from "./graphemes";

const MOST = 80;
const HEAVIEST = 32;

const HIDDEN =
  /(?!\u200C|\u200D|[\uFE00-\uFE0F]|[\u180B-\u180D]|\u180F)[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu;

/**
 * A name a person typed, for a sentence whose place on the screen this portal
 * does not draw or cannot spare much of: a `window.confirm`, or a toast. One
 * line of at most 80 characters, with line breaks and other control characters
 * as spaces, and without the characters that turn or hide text. Empty for a
 * name with nothing to read in it.
 */
export function shortName(name: string): string {
  const line = name
    .replace(HIDDEN, "")
    .replace(/[\p{White_Space}\p{Cc}]+/gu, " ")
    .trim();
  const all = graphemes(line);
  const heavy = all.findIndex((one) => one.length > HEAVIEST);
  if (heavy === -1 && all.length <= MOST) return line;
  const kept = all.slice(0, heavy === -1 ? MOST - 1 : Math.min(heavy, MOST - 1));
  return `${kept.join("").trimEnd()}…`;
}

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]|\p{Bidi_Control}/u;

/**
 * A name for a sentence of ours that is drawn as one run of text. One that holds
 * right-to-left letters is set apart, so that it does not move the words and
 * the full stop round it.
 */
export const isolated = (name: string): string =>
  RIGHT_TO_LEFT.test(name) ? `\u2068${name}\u2069` : name;
