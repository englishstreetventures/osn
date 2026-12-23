const LOCALE = "en-AU";

const countryNames = new Intl.DisplayNames([LOCALE], { type: "region" });
const currencyNames = new Intl.DisplayNames([LOCALE], { type: "currency" });

/** "United Kingdom": the country's name on its own, as a list shows it. */
export const placeName = (code: string): string => countryNames.of(code) ?? code;

/** "Australian Dollar", or the code for money this browser cannot name. */
export const currencyName = (code: string): string => currencyNames.of(code) ?? code;

/** "AUD Australian Dollar", as a list of currencies shows one: typing the code finds it. */
export function currencyLabel(code: string): string {
  const name = currencyName(code);
  return name === code ? code : `${code} ${name}`;
}
