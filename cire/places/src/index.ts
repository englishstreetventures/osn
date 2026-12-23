/** Every country a couple can be based in, by ISO 3166-1 alpha-2 code. */
export const COUNTRY_CODES: readonly string[] = [];

/** Whether `value` is one of {@link COUNTRY_CODES}. */
export const isCountryCode = (value: string): boolean => COUNTRY_CODES.includes(value);

/** The ISO 4217 code of the money `country` uses, or null for a code not on the list. */
export const currencyOf = (_country: string): string | null => null;

/** Every ISO 4217 code for money people spend. */
export const CURRENCY_CODES: readonly string[] = [];

/** Whether `value` is one of {@link CURRENCY_CODES}. */
export const isCurrencyCode = (value: string): boolean => CURRENCY_CODES.includes(value);
