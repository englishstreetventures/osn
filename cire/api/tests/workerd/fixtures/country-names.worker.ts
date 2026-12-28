import { COUNTRY_CODES, countryCalled, countryName } from "@cire/places";

/** Which countries this runtime names in words `countryCalled` cannot read back. */
export interface CountryNamesAnswer {
  readonly countries: number;
  readonly lost: readonly string[];
}

export default {
  fetch: (): Response =>
    Response.json({
      countries: COUNTRY_CODES.length,
      lost: COUNTRY_CODES.filter(
        (code) => countryName(code) === code || countryCalled(countryName(code)) !== code,
      ),
    } satisfies CountryNamesAnswer),
};
