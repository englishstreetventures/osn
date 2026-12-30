import { calendar, EVENTS, json, LISTING, listings } from "./vendor-days";

const photo = (id: string, altText = "") => ({ id, altText });

/** `count` photos of one listing, the first two described. Their numbers start at `from`. */
export const photosOf = (count: number, from = 0) =>
  Array.from({ length: count }, (_, at) =>
    photo(`dvp_${from + at}`, ["The barn at dusk, doors open", "Long tables under the oaks"][at]),
  );
/** A photo whose picture does not load. */
export const UNREAD = photo("dvp_unread", "The garden in spring");

const priced = (
  id: number,
  name: string,
  description: string | null,
  price: [amountMinor: number, kind: "from" | "per_person" | "fixed"] | null,
) => ({
  id: `dvk_${id}`,
  name,
  description,
  price: price && { amountMinor: price[0], currency: "AUD", kind: price[1] },
});

/** Six packages: each kind of price, none, and one of each length. */
export const PACKAGES = [
  priced(1, "Barn day hire", "The barn, the garden and the kitchen from 9am to midnight.", [
    480_000,
    "from",
  ]),
  priced(2, "Shared table dinner", "Three courses down the middle of the table.", [
    12_550,
    "per_person",
  ]),
  priced(3, "Garden ceremony", null, null),
  priced(
    4,
    "The whole weekend, with the cottage and breakfast for the wedding party",
    "Friday from noon to Sunday at ten: the barn, the garden, the cottage for twelve, breakfast both days, and someone on site throughout.",
    [1_240_000, "fixed"],
  ),
  priced(5, "Weekday wedding", "Monday to Thursday, May to August.", [290_000, "from"]),
  priced(6, "Late bar", null, [1_800, "per_person"]),
];

const vendor = (over: Partial<typeof LISTING> & { cover?: object | null }) => ({
  ...LISTING,
  enquired: false,
  availability: [] as object[],
  ...over,
});

/** The listing the tests open. */
export const BARN = vendor({
  id: "dv_barn",
  name: "Rosewood Barn",
  description: "A timber barn with a walled garden, for up to 160 guests.",
  locationText: "Southern Highlands",
  cover: photosOf(1)[0],
});

const OTHERS = [
  ["dv_bloom", "Bloom & Co", ["florals"], "Bouquets, arches and tables, grown within an hour.", 1],
  ["dv_quartet", "Quiet Quartet", ["music_entertainment"], "Two violins, a viola and a cello.", 0],
  ["dv_light", "Halflight", ["photography"], "Film and digital, with an album made by hand.", 7],
  ["dv_table", "Long Table", ["catering"], null, 0],
  ["dv_lamps", "Lamplighters", ["decor_styling"], "Strings of lights, lanterns and candles.", 3],
  ["dv_cake", "Émile & Daughters", ["cake"], "Three tiers or thirty small ones.", 0],
] as const;

/** A page of vendors, some with a photo and some without. */
export const mixedPage = () => [
  { ...BARN, availability: listings()[0]!.availability },
  ...OTHERS.map(([id, name, categories, description, number]) =>
    vendor({
      id,
      name,
      categories: [...categories],
      description: description as string,
      cover: number === 0 ? null : photosOf(1, number)[0],
    }),
  ),
];
/** A listing's row with another first photo, or none. */
export const withCover = <Row extends object>(row: Row, cover: object | null) => ({
  ...row,
  cover,
});
/** The same page with no photo on it. */
export const plainPage = () => mixedPage().map((row) => withCover(row, null));

export { calendar, EVENTS, json };
