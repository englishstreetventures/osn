import { HELP_PAGE, type HelpPageKey } from "./help";

const PAGE_WORDS = {
  "vendor/listings": "Listings",
  "vendor/listing": "Listing",
  "vendor/availability": "Availability",
  "vendor/billing": "Billing",
  "vendor/enquiries": "Enquiries",
  [HELP_PAGE]: "A general question",
} as const satisfies Record<HelpPageKey, string>;

/**
 * A view's key in the words the portal calls it by. A request outlives the view
 * it was sent from, so a key the portal does not know reads "Cire".
 */
export const helpPageWords = (key: string): string =>
  Object.hasOwn(PAGE_WORDS, key) ? PAGE_WORDS[key as HelpPageKey] : "Cire";
