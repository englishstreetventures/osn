import { COUNTRY_CODES, countryCalled, countryName } from "@cire/places";

/** Which countries this runtime names in words `countryCalled` cannot read back. */
export interface CountryNamesAnswer {
  readonly countries: number;
  readonly lost: readonly string[];
  /** The country each of the {@link SHORT_NAMES} is read as, whatever this runtime calls it. */
  readonly called: readonly (string | null)[];
}

const SHORT_NAMES = ["Hong Kong", "Macao", "Myanmar", "Burma"];

export default {
  fetch: (): Response =>
    Response.json({
      countries: COUNTRY_CODES.length,
      lost: COUNTRY_CODES.filter(
        (code) => countryName(code) === code || countryCalled(countryName(code)) !== code,
      ),
      called: SHORT_NAMES.map(countryCalled),
    } satisfies CountryNamesAnswer),
};
