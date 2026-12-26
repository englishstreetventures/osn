const LOCALE = "en-AU";

const countryNames = new Intl.DisplayNames([LOCALE], { type: "region" });
const currencyNames = new Intl.DisplayNames([LOCALE], { type: "currency" });

function nameIn(names: Intl.DisplayNames, code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** "United Kingdom": the country's name on its own, as a list shows it, or the
 *  code for one this browser cannot name. */
export const placeName = (code: string): string => nameIn(countryNames, code);

/** "Australian Dollar", or the code for money this browser cannot name. */
export const currencyName = (code: string): string => nameIn(currencyNames, code);

/** "AUD Australian Dollar", as a list of currencies shows one: typing the code finds it. */
export function currencyLabel(code: string): string {
  const name = currencyName(code);
  return name === code ? code : `${code} ${name}`;
}
