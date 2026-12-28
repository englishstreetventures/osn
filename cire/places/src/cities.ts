import { CITY_KEYS } from "./city-keys";
import { countryName } from "./country-name";
import { countryCalled } from "./names";

export { CITY_KEYS };

/** A town as the list holds it. `region` is empty where GeoNames names none. */
export interface City {
  name: string;
  country: string;
  region: string;
  zone: string;
}

type CityRow = readonly [name: string, country: string, region: number, zone: number];

interface CityFile {
  readonly z: readonly string[];
  readonly r: readonly string[];
  readonly c: readonly CityRow[];
}

const MOST_SHOWN = 50;

const PLAIN_LETTERS: ReadonlyMap<string, string> = new Map([
  ["ł", "l"],
  ["ø", "o"],
  ["đ", "d"],
  ["ı", "i"],
  ["æ", "ae"],
  ["œ", "oe"],
  ["ß", "ss"],
  ["þ", "th"],
  ["ð", "d"],
  ["ə", "e"],
  ["ħ", "h"],
]);

const KEYS: ReadonlySet<string> = new Set(CITY_KEYS);
const KEY_LENGTHS = [...new Set(CITY_KEYS.map((key) => key.length))];

/**
 * A town's name as someone without its keyboard types it: lower case, `a` to
 * `z` and digits, with no accents, quotes or full stops, and one space where
 * anything else stood, a hyphen among them. The words "saint" and "sainte" are
 * "st" and "ste", since GeoNames writes some towns one way and some the other.
 */
export const foldCity = (text: string): string =>
  text
    .normalize("NFD")
    .toLowerCase()
    .replace(/[\p{M}'"`´‘’“”ʻʼ.]/gu, "")
    .replace(/[^a-z0-9]/g, (letter) => PLAIN_LETTERS.get(letter) ?? letter)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bsaint\b/g, "st")
    .replace(/\bsainte\b/g, "ste")
    .trim();

/** The first `letters` of a folded name, as a file is named: a space, or a
 *  letter the name does not have, is `_`. */
export const keyOfLength = (folded: string, letters: number): string =>
  folded.replaceAll(" ", "_").padEnd(letters, "_").slice(0, letters);

/**
 * The name of the file that holds the towns a folded name starts, or null when
 * no town starts so.
 */
export function cityKey(folded: string): string | null {
  const keys = KEY_LENGTHS.map((letters) => keyOfLength(folded, letters));
  return keys.find((key) => KEYS.has(key)) ?? null;
}

function placeIn(list: string[], value: string): number {
  const at = list.indexOf(value);
  return at === -1 ? list.push(value) - 1 : at;
}

/**
 * The list cut into its files: each one's name, and its JSON for
 * {@link readCityFile}. Rows keep the list's order. `keyOf` names the file of a
 * folded name; a row it names none for throws, so no town is dropped unseen.
 */
export function cityFiles(
  tsv: string,
  keyOf: (folded: string) => string | null = cityKey,
): Map<string, string> {
  const files = new Map<string, { z: string[]; r: string[]; c: CityRow[] }>();
  for (const line of tsv.split("\n")) {
    if (line === "") continue;
    const [name = "", country = "", region = "", zone = ""] = line.split("\t");
    const key = keyOf(foldCity(name));
    if (key === null) throw new Error(`No city file holds "${name}"`);
    const file = files.get(key) ?? { z: [], r: [], c: [] };
    file.c.push([name, country, placeIn(file.r, region), placeIn(file.z, zone)]);
    files.set(key, file);
  }
  return new Map([...files].map(([key, file]) => [key, JSON.stringify(file satisfies CityFile)]));
}

const isText = (value: unknown): value is string => typeof value === "string";

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

/** The towns in one parsed file of {@link cityFiles}, or null for anything that
 *  is not one: the dashboard's page, say, which answers an unknown path. */
export function readCityFile(json: unknown): City[] | null {
  if (typeof json !== "object" || json === null) return null;
  if (!("z" in json && "r" in json && "c" in json)) return null;
  const { z, r, c } = json;
  if (!isTexts(z) || !isTexts(r) || !Array.isArray(c)) return null;
  const cities: City[] = [];
  for (const row of c) {
    if (!Array.isArray(row)) return null;
    const [name, country, regionAt, zoneAt] = row;
    const region = r[regionAt];
    const zone = z[zoneAt];
    if (!isText(name) || !isText(country) || !isText(region) || !isText(zone)) return null;
    cities.push({ name, country, region, zone });
  }
  return cities;
}

/** A town beside its name and its region as {@link foldCity} writes them. */
export interface FoldedCity {
  readonly city: City;
  readonly name: string;
  readonly region: string;
}

/** The towns of one file, folded for {@link searchCities}. Do it once, when the
 *  file is read: folding a file costs as much as many searches of it. */
export function foldCities(cities: readonly City[]): FoldedCity[] {
  const regions = new Map<string, string>();
  return cities.map((city) => {
    const region = regions.get(city.region) ?? foldCity(city.region);
    regions.set(city.region, region);
    return { city, name: foldCity(city.name), region };
  });
}

const foldedCountries = new Map<string, string>();

function foldedCountry(code: string): string {
  const name = foldedCountries.get(code) ?? foldCity(countryName(code));
  foldedCountries.set(code, name);
  return name;
}

/**
 * The towns a typed text can mean, whole names first and then the list's order.
 * A town's name starts with what stands before the first comma. Each part after
 * one starts its region's or its country's name, or is the country by
 * `countryCalled`: "richmond, vic", "london, uk".
 */
export function searchCities(
  cities: readonly FoldedCity[],
  typed: string,
  limit = MOST_SHOWN,
): City[] {
  const [name = "", ...places] = typed.split(",");
  const query = foldCity(name);
  if (query === "") return [];
  const wanted = places.map((part) => ({ start: foldCity(part), country: countryCalled(part) }));
  const isThere = ({ city, region }: FoldedCity) =>
    wanted.every(
      ({ start, country }) =>
        city.country === country ||
        region.startsWith(start) ||
        foldedCountry(city.country).startsWith(start),
    );
  const whole: City[] = [];
  const longer: City[] = [];
  for (const town of cities) {
    if (!town.name.startsWith(query) || !isThere(town)) continue;
    (town.name === query ? whole : longer).push(town.city);
  }
  return [...whole, ...longer].slice(0, limit);
}
