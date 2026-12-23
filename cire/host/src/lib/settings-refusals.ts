/** Money gifts are on, so the wedding's currency cannot change. */
export const CURRENCY_LOCKED = "currency_locked_by_cash_gifts";

/** The month sent is over everywhere on earth. */
export const MONTH_PASSED = "wedding_month_in_past";

/** What is said of a month that has passed, by the portal's clock or the API's. */
export const MONTH_PASSED_WORDS = "That month has passed. Choose a later one.";

/** What is said of a country that is not on the list, or of text that names none. */
export const COUNTRY_UNKNOWN_WORDS = "Choose a country from the list.";

/** What setup and Settings both say when the API refuses one answer of a save. */
export const ANSWER_REFUSALS: ReadonlyMap<unknown, string> = new Map([
  [MONTH_PASSED, MONTH_PASSED_WORDS],
  ["unknown_country", COUNTRY_UNKNOWN_WORDS],
  ["unknown_currency", "Choose a currency from the list."],
]);
