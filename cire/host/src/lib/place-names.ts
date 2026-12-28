import { countryName } from "@cire/places";

const LOCALE = "en-AU";

const currencyNames = new Intl.DisplayNames([LOCALE], { type: "currency" });

/** "United Kingdom": the country's name on its own, as a list shows it, or the
 *  code for one this browser cannot name. */
export const placeName = countryName;

/** "Australian Dollar", or the code for money this browser cannot name. */
export function currencyName(code: string): string {
  try {
    return currencyNames.of(code) ?? code;
  } catch {
    return code;
  }
}

/** "AUD Australian Dollar", as a list of currencies shows one: typing the code finds it. */
export function currencyLabel(code: string): string {
  const name = currencyName(code);
  return name === code ? code : `${code} ${name}`;
}
