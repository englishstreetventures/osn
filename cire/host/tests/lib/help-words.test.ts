import { describe, expect, it } from "vitest";

import { MODULE_SUBS, MODULES } from "../../src/lib/dashboard-route";
import { HELP_PAGE, helpPageKey } from "../../src/lib/help";
import { helpPageWords } from "../../src/lib/help-words";

const PAGES = MODULES.flatMap((module) => MODULE_SUBS[module].map((sub) => ({ module, sub })));
const UNKNOWN = helpPageWords("host/some-page/of-later");

describe("the keys of the pages Help is asked from", () => {
  it.each(PAGES)("names $module/$sub in a key the API takes, and in words", ({ module, sub }) => {
    const key = helpPageKey(module, sub);
    expect(key).toBe(`host/${module}/${sub}`);
    expect(key).toMatch(/^[a-z0-9/-]{1,64}$/);
    expect(helpPageWords(key)).not.toBe(UNKNOWN);
  });

  it("gives each page words of its own", () => {
    const words = PAGES.map(({ module, sub }) => helpPageWords(helpPageKey(module, sub)));
    expect(new Set(words).size).toBe(PAGES.length);
    expect(helpPageWords("host/guests/rsvps")).toBe("Guests: RSVPs");
    expect(helpPageWords("host/overview/index")).toBe("Overview");
  });

  it("has words for a request about no page, and for a key it does not know", () => {
    expect(helpPageWords(HELP_PAGE)).toBe("A general question");
    expect(UNKNOWN).toBe("Cire");
    for (const key of ["", "host", "host/guests/of-later", "host/constructor/index", "vendor/x"]) {
      expect(helpPageWords(key)).toBe("Cire");
    }
  });
});
