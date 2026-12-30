export type List<T> = { $: "Nil" } | { $: "Con"; head: T; tail: List<T> };
export type Maybe<T> = { $: "None" } | { $: "Some"; value: T };

export type Ch = { $: "Digit"; d: number } | { $: "Point" } | { $: "Blank" } | { $: "Other" };
export type Read =
  | { $: "Stored"; minor: number }
  | { $: "Missing" }
  | { $: "NotPlain" }
  | { $: "TooFine" }
  | { $: "TooHigh" };
export type PriceKind = { $: "From" } | { $: "PerPerson" } | { $: "Fixed" };
export type Price = { $: "Price"; minor: number; currency: number; kind: PriceKind };
export type Entry = { $: "Entry"; currency: number; decimals: number };

declare const model: {
  readonly "../../../../tools/bend/amount:read": (
    limit: number,
    decimals: number,
    text: List<Ch>,
  ) => Read;
  readonly "../../../../tools/bend/amount:shown": (decimals: number, minor: number) => List<Ch>;
  readonly "../../../../tools/bend/amount:printed": (decimals: number, minor: number) => List<Ch>;
  readonly "package:decimals_of": (table: List<Entry>, currency: number) => number;
  readonly "package:untouched": (
    limit: number,
    table: List<Entry>,
    region: number,
    packages: List<Maybe<Price>>,
  ) => Maybe<List<Maybe<Price>>>;
};
export default model;
