const LOCALE = "en-AU";

let regionNames: Intl.DisplayNames | undefined;

/** "United Kingdom": the country's name on its own, as a list shows it, or the
 *  code for one this runtime cannot name. */
export function countryName(code: string): string {
  regionNames ??= new Intl.DisplayNames([LOCALE], { type: "region" });
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}
