import { describe, expect, it } from "vitest";

import type { HelpPageKey } from "../../src/lib/help";
import { helpPageWords } from "../../src/lib/help-words";

const WORDS = {
  "vendor/listings": "Listings",
  "vendor/listing": "Listing",
  "vendor/availability": "Availability",
  "vendor/billing": "Billing",
  "vendor/enquiries": "Enquiries",
  "vendor/help": "A general question",
} as const satisfies Readonly<Record<HelpPageKey, string>>;

describe("the keys of the pages Help is asked from", () => {
  it.each(Object.entries(WORDS))("names %s in words, and in a key the API takes", (key, words) => {
    expect(key).toMatch(/^[a-z0-9/-]{1,64}$/);
    expect(helpPageWords(key)).toBe(words);
  });

  it.each(["", "vendor/of-later", "host/guests/list", "constructor"])(
    "has words for %j, a key it does not know",
    (key) => {
      expect(helpPageWords(key)).toBe("Cire");
    },
  );
});
