import { describe, expect, it } from "vitest";

import { HELP_PAGE_KEYS, helpPageWords, parseHelpHash } from "../../src/lib/help-pages";

describe("the keys of the pages Help is asked from", () => {
  it("names each view in a key the API takes, and in words of its own", () => {
    expect(HELP_PAGE_KEYS).toEqual([
      "vendor/listings",
      "vendor/listing",
      "vendor/availability",
      "vendor/billing",
      "vendor/enquiries",
      "vendor/help",
    ]);
    for (const key of HELP_PAGE_KEYS) expect(key).toMatch(/^[a-z0-9/-]{1,64}$/);
    const words = HELP_PAGE_KEYS.map(helpPageWords);
    expect(new Set(words).size).toBe(HELP_PAGE_KEYS.length);
    expect(words).not.toContain("Cire");
  });

  it.each(["", "vendor/of-later", "host/guests/list", "constructor"])(
    "has words for %j, a key it does not know",
    (key) => {
      expect(helpPageWords(key)).toBe("Cire");
    },
  );
});

describe("the Help page's address", () => {
  it.each([
    ["#/help", { ticketId: undefined }],
    ["#/help/sup_1", { ticketId: "sup_1" }],
    ["#/help/a%2Fb", { ticketId: "a/b" }],
    ["#/help/%", { ticketId: undefined }],
    ["#/helpful", null],
    ["#/orgs/help", null],
    ["", null],
  ])("reads %s", (hash, route) => {
    expect(parseHelpHash(hash)).toEqual(route);
  });
});
