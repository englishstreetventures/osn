export type List<T> = { $: "Nil" } | { $: "Con"; head: T; tail: List<T> };
export type Maybe<T> = { $: "None" } | { $: "Some"; value: T };

export type Ch = { $: "Digit"; d: number } | { $: "Point" } | { $: "Blank" } | { $: "Other" };
export type Read =
  | { $: "Taken"; minor: number }
  | { $: "Missing" }
  | { $: "NotPlain" }
  | { $: "TooLow" }
  | { $: "TooHigh" };
export type Gift = { $: "Gift"; row: number; shown: List<Ch>; figure: number };

declare const model: {
  readonly "../../../../tools/bend/amount:printed": (decimals: number, minor: number) => List<Ch>;
  readonly "gift:read": (
    least: number,
    most: number,
    iso: number,
    stripe: number,
    text: List<Ch>,
  ) => Read;
  readonly "gift:give": (
    least: number,
    most: number,
    iso: number,
    stripe: number,
    text: List<Ch>,
  ) => Maybe<Gift>;
  readonly "gift:to_stripe": (iso: number, stripe: number, minor: number) => number;
  readonly "gift:from_stripe": (iso: number, stripe: number, figure: number) => Maybe<number>;
  readonly "gift:refunded": (
    notices: List<number>,
    row: number,
    iso: number,
    stripe: number,
    back: number,
  ) => number;
};
export default model;
