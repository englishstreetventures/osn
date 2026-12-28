import { COUNTRY_CODES, isCountryCode } from "./codes";
import { countryName } from "./country-name";

const OTHER_NAMES: ReadonlyMap<string, readonly string[]> = new Map([
  ["AE", ["UAE", "Dubai"]],
  ["CD", ["DRC", "Democratic Republic of the Congo"]],
  ["CG", ["Republic of the Congo"]],
  ["CI", ["Ivory Coast"]],
  ["CV", ["Cabo Verde"]],
  ["CZ", ["Czech Republic"]],
  ["GB", ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"]],
  ["HK", ["Hong Kong"]],
  ["KR", ["Korea"]],
  ["MM", ["Myanmar", "Burma"]],
  ["MO", ["Macau", "Macao"]],
  ["NL", ["Holland"]],
  ["NZ", ["Aotearoa"]],
  ["PS", ["Palestine"]],
  ["SZ", ["Swaziland"]],
  ["TL", ["East Timor"]],
  ["TR", ["Turkey"]],
  ["US", ["USA", "America"]],
  ["VC", ["St Vincent and the Grenadines"]],
]);

let namesByCode: ReadonlyMap<string, readonly string[]> | undefined;
let codeByName: ReadonlyMap<string, string | null> | undefined;

/**
 * A country's name with nothing left in it that people type differently: no
 * case, accents, quotes or full stops, a hyphen as a space, "&" as "and", and
 * no "the" in front.
 */
export const plainPlace = (words: string): string =>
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

/**
 * Every name each country on the list goes by, as {@link plainPlace} writes it,
 * "Saint" also as "St". Made on first use, so importing this costs a Worker's
 * start-up nothing.
 */
export function plainCountryNames(): ReadonlyMap<string, readonly string[]> {
  namesByCode ??= new Map(
    COUNTRY_CODES.map((code) => [
      code,
      [countryName(code), ...(OTHER_NAMES.get(code) ?? [])].map(plainPlace).flatMap(bothSaints),
    ]),
  );
  return namesByCode;
}

function codesByPlainName(): ReadonlyMap<string, string | null> {
  const codes = new Map<string, string | null>();
  for (const [code, names] of plainCountryNames()) {
    for (const name of names) {
      const other = codes.get(name);
      codes.set(name, other === undefined || other === code ? code : null);
    }
  }
  return codes;
}

/** The country a text is a whole name of ("UK", "the Netherlands"), or null
 *  when it is part of one, or of none, or could be two. */
export function countryNamed(text: string): string | null {
  codeByName ??= codesByPlainName();
  return codeByName.get(plainPlace(text)) ?? null;
}

/** The country a text is the code of, in any case, or a whole name of, as
 *  {@link countryNamed} reads one. */
export function countryCalled(text: string): string | null {
  const code = text.trim().toUpperCase();
  return isCountryCode(code) ? code : countryNamed(text);
}
