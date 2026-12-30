import type { PackagePrice, PriceKind } from "@cire/places";

import model from "../../laws/package-price/model.mjs";
import type {
  Ch,
  Entry,
  Form,
  List,
  Maybe,
  Packages,
  Price,
  Read,
} from "../../laws/package-price/model.mjs";

/** The most a package's price can be, as the form and cire-api each hold it. */
export const LIMIT = 9_000_000_000_000;

/** ISO 4217's decimals for the currencies the test uses, and two for `ZZZ`, a code on no list. */
export const DECIMALS = { JPY: 0, AUD: 2, HUF: 2, KWD: 3, IQD: 3, NZD: 2, USD: 2, ZZZ: 2 } as const;
export type Currency = keyof typeof DECIMALS;

const CODES = Object.keys(DECIMALS) as Currency[];
const ON_NO_LIST: Currency = "ZZZ";

const list = <T>(items: readonly T[]): List<T> =>
  items.reduceRight<List<T>>((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });

function array<T>(items: List<T>): T[] {
  const out: T[] = [];
  let cell = items;
  while (cell.$ === "Con") {
    out.push(cell.head);
    cell = cell.tail;
  }
  return out;
}

const mark = (one: string): Ch => {
  if (/[0-9]/.test(one)) return { $: "Digit", d: Number(one) };
  if (one === ".") return { $: "Point" };
  return { $: /\s/.test(one) ? "Blank" : "Other" };
};
const WRITTEN = { Point: ".", Blank: " ", Other: "?" } as const;

const toMarks = (text: string): List<Ch> => list(text.split("").toReversed().map(mark));
const toText = (marks: List<Ch>): string =>
  array(marks)
    .toReversed()
    .map((one) => (one.$ === "Digit" ? String(one.d) : WRITTEN[one.$]))
    .join("");

// WARNING: the compiled model throws on a number over 2^48 - 1, which only an amount far over the limit is.
const pastTheModel = (error: unknown) =>
  typeof error === "string" && error.includes("past the largest immediate");

/** The amount the model stores for `text`, or the name of its refusal. */
export function modelRead(text: string, currency: Currency): number | Exclude<Read["$"], "Stored"> {
  try {
    const read = model["../../../../tools/bend/amount:read"](
      LIMIT,
      DECIMALS[currency],
      toMarks(text),
    );
    return read.$ === "Stored" ? read.minor : read.$;
  } catch (error) {
    if (pastTheModel(error)) return "TooHigh";
    throw error;
  }
}

export const modelShown = (minor: number, currency: Currency): string =>
  toText(model["../../../../tools/bend/amount:shown"](DECIMALS[currency], minor));

export const modelPrinted = (minor: number, currency: Currency): string =>
  toText(model["../../../../tools/bend/amount:printed"](DECIMALS[currency], minor));

const TABLE: List<Entry> = list(
  CODES.filter((code) => code !== ON_NO_LIST).map((code) => ({
    $: "Entry",
    currency: CODES.indexOf(code),
    decimals: DECIMALS[code],
  })),
);

/** The model's `decimalsOf`. */
export const modelDecimals = (currency: Currency): number =>
  model["package:decimals_of"](TABLE, CODES.indexOf(currency));

const KINDS = { from: "From", per_person: "PerPerson", fixed: "Fixed" } as const;
const KIND_OF = { From: "from", PerPerson: "per_person", Fixed: "fixed" } as const satisfies Record<
  string,
  PriceKind
>;

const toModel = (price: PackagePrice | null): Maybe<Price> =>
  price === null
    ? { $: "None" }
    : {
        $: "Some",
        value: {
          $: "Price",
          minor: price.amountMinor,
          currency: CODES.indexOf(price.currency as Currency),
          kind: { $: KINDS[price.kind] },
        },
      };

const fromModel = (price: Maybe<Price>): PackagePrice | null =>
  price.$ === "None"
    ? null
    : {
        amountMinor: price.value.minor,
        currency: CODES[price.value.currency]!,
        kind: KIND_OF[price.value.kind.$],
      };

const toPackages = (prices: readonly (PackagePrice | null)[]): Packages =>
  list(prices.map(toModel));
const fromPackages = (packages: Packages) => array(packages).map(fromModel);

/** The prices the form shows, the ones it knows to be stored, or null when it does not know, and the stored ones. */
export interface FormPrices {
  shown: readonly (PackagePrice | null)[];
  known: readonly (PackagePrice | null)[] | null;
  stored: readonly (PackagePrice | null)[];
}

const toForm = ({ shown, known, stored }: FormPrices): Form => ({
  $: "Form",
  shown: toPackages(shown),
  known: known === null ? { $: "None" } : { $: "Some", value: toPackages(known) },
  stored: toPackages(stored),
});

/** Whether the model's save sends the packages. */
export const modelSends = (form: FormPrices): boolean => {
  const { shown, known } = toForm(form);
  return model["saving:sends"](shown, known);
};

/** The model's form once the vendor has changed the prices to `step`, or a save has ended as it says. */
export function modelStep(
  step: readonly (PackagePrice | null)[] | "Answered" | "LostStored" | "LostUnstored" | "Gone",
  form: FormPrices,
): FormPrices {
  const { shown, known, stored } = model["saving:step"](
    typeof step === "string" ? { $: step } : { $: "Edit", to: toPackages(step) },
    toForm(form),
  );
  return {
    shown: fromPackages(shown),
    known: known.$ === "None" ? null : fromPackages(known.value),
    stored: fromPackages(stored),
  };
}

/** What the model's form sends when it opens on `prices` and nothing in it is changed, or null for a refused save. */
export function modelUntouched(
  prices: readonly (PackagePrice | null)[],
): (PackagePrice | null)[] | null {
  const sent = model["package:untouched"](LIMIT, TABLE, CODES.indexOf("USD"), toPackages(prices));
  return sent.$ === "None" ? null : fromPackages(sent.value);
}
