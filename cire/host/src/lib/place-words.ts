import { COUNTRY_CODES, currencyOf, isCountryCode } from "@cire/places";

import { browserTimeZone } from "./timezones";
import { COUNTRY_BY_ZONE } from "./zone-countries";

const LOCALE = "en-AU";
const NEW_WEDDING_CURRENCY = "AUD";
const CURRENCY_WHERE_OWN_CANNOT_PRINT = "USD";

const countryNames = new Intl.DisplayNames([LOCALE], { type: "region" });

/** "United Kingdom": the country's name on its own, as a list shows it. */
export const placeName = (code: string): string => countryNames.of(code) ?? code;

const TAKES_THE = new Set(
  "AE AX BQ BS CC CF CK DO FK FO GB GM IM KM KY MH MP MV NL PH PN PS SB SC TC US VG VI".split(" "),
);

const IN_A_SENTENCE: ReadonlyMap<string, string> = new Map([
  ["CD", "the Democratic Republic of the Congo"],
  ["CG", "the Republic of the Congo"],
  ["HK", "Hong Kong"],
  ["MO", "Macau"],
]);

/** "the United Kingdom", and "Australia": the name as it reads in a sentence. */
export const placeInSentence = (code: string): string =>
  IN_A_SENTENCE.get(code) ?? `${TAKES_THE.has(code) ? "the " : ""}${placeName(code)}`;

const OTHER_NAMES: ReadonlyMap<string, readonly string[]> = new Map([
  ["AE", ["UAE", "Dubai"]],
  ["CD", ["DRC", "Democratic Republic of the Congo"]],
  ["CG", ["Republic of the Congo"]],
  ["CI", ["Ivory Coast"]],
  ["CV", ["Cabo Verde"]],
  ["CZ", ["Czech Republic"]],
  ["GB", ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"]],
  ["KR", ["Korea"]],
  ["MO", ["Macau"]],
  ["NL", ["Holland"]],
  ["NZ", ["Aotearoa"]],
  ["PS", ["Palestine"]],
  ["SZ", ["Swaziland"]],
  ["TL", ["East Timor"]],
  ["TR", ["Turkey"]],
  ["US", ["USA", "America"]],
  ["VC", ["St Vincent and the Grenadines"]],
]);

const plain = (words: string): string =>
  words
    .normalize("NFD")
    .replace(/[\p{M}’'.]/gu, "")
    .replace(/[\p{Pd}\s]+/gu, " ")
    .replaceAll("&", "and")
    .toLowerCase()
    .trim()
    .replace(/^the /, "");

const bothSaints = (name: string): string[] => [
  name.replace(/^saint /, "st "),
  name.replace(/^st /, "saint "),
];

/** A country as a list offers it. */
export interface Place {
  code: string;
  name: string;
}

const PLACES = COUNTRY_CODES.map((code) => {
  const name = placeName(code);
  const others = [name, ...(OTHER_NAMES.get(code) ?? [])].map(plain).flatMap(bothSaints);
  return { code, name, own: plain(name), others };
}).toSorted((a, b) => a.name.localeCompare(b.name, "en"));

function rank({ own, others }: { own: string; others: readonly string[] }, typed: string): number {
  if (others.includes(typed)) return 5;
  if (own.startsWith(typed)) return 4;
  if (others.some((name) => name.startsWith(typed))) return 3;
  if (own.split(" ").some((word) => word.startsWith(typed))) return 2;
  return typed.length > 2 && own.includes(typed) ? 1 : 0;
}

/**
 * The countries a typed text can mean, the likeliest first: another name a
 * country goes by ("UK"), then names that start with it, then a later word that
 * does, then letters inside a name. Case, accents, periods and hyphens do not
 * matter, nor does "the" in front, and "Saint" is "St".
 * Every country, by name, while nothing is typed.
 */
export function searchPlaces(typed: string): readonly Place[] {
  const query = plain(typed);
  return PLACES.map((place) => ({ place, score: rank(place, query) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map(({ place: { code, name } }) => ({ code, name }));
}

/** The country a typed text is a whole name of ("UK", "the Netherlands"), or
 *  null when it is part of one, or of none, or could be two. */
export function placeCalled(typed: string): string | null {
  const query = plain(typed);
  const called = PLACES.filter((place) => place.others.includes(query));
  return called.length === 1 ? called[0]!.code : null;
}

const currencyNames = new Intl.DisplayNames([LOCALE], { type: "currency" });

/** "Australian Dollar", or the code for money this browser cannot name. */
export const currencyName = (code: string): string => currencyNames.of(code) ?? code;

/** "AUD Australian Dollar", as a list of currencies shows one: typing the code finds it. */
export function currencyLabel(code: string): string {
  const name = currencyName(code);
  return name === code ? code : `${code} ${name}`;
}

/** "Australian dollars (AUD)", or the code alone for money this browser cannot name. */
export function currencyWords(code: string): string {
  const name = new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: code,
    currencyDisplay: "name",
  })
    .formatToParts(2)
    .find((part) => part.type === "currency")?.value;
  return name && name !== code ? `${name} (${code})` : code;
}

/** Where a couple seem to be based, and what said so. */
export interface PlaceGuess {
  country: string;
  from: "time zone" | "language";
}

function regionOf(tag: string): string | undefined {
  try {
    return new Intl.Locale(tag).region;
  } catch {
    return undefined;
  }
}

/**
 * The country the browser's time zone is in, since the zone moves with the
 * person, or else the first of its languages that names one. Nothing is looked
 * up, and null means neither says.
 */
export function guessPlace(
  zone: string = browserTimeZone(),
  languages: readonly string[] = navigator.languages,
): PlaceGuess | null {
  const byZone = COUNTRY_BY_ZONE.get(zone);
  if (byZone !== undefined) return { country: byZone, from: "time zone" };
  for (const tag of languages) {
    const region = regionOf(tag);
    if (region !== undefined && isCountryCode(region)) return { country: region, from: "language" };
  }
  return null;
}

/**
 * The currency setup gives a wedding for its country: the country's own, US
 * dollars where this browser cannot print that, or the Australian dollars a new
 * wedding holds when there is no country.
 */
export function startCurrency(country: string | null): string {
  if (country === null) return NEW_WEDDING_CURRENCY;
  const own = currencyOf(country);
  return own !== null && Intl.supportedValuesOf("currency").includes(own)
    ? own
    : CURRENCY_WHERE_OWN_CANNOT_PRINT;
}
