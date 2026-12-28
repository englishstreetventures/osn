import { describe, expect, it } from "bun:test";

import { COUNTRY_CODES, countryCalled, countryName } from "../src/index";

describe("countryCalled", () => {
  it("reads back the name of every country, and its code in lower case", () => {
    expect(COUNTRY_CODES.length).toBeGreaterThan(200);
    const lost = COUNTRY_CODES.filter(
      (code) =>
        countryCalled(countryName(code)) !== code || countryCalled(code.toLowerCase()) !== code,
    );
    expect(lost).toEqual([]);
  });

  it.each([
    ["UK", "GB"],
    ["Holland", "NL"],
    ["Ivory Coast", "CI"],
    ["Hong Kong", "HK"],
    ["Macao", "MO"],
    ["Myanmar", "MM"],
    ["Burma", "MM"],
    ["Trinidad & Tobago", "TT"],
    ["Congo-Kinshasa", "CD"],
    ["Saint Lucia", "LC"],
    ["St. Lucia", "LC"],
  ])("knows %s by another name", (typed, code) => {
    expect(countryCalled(typed)).toBe(code);
  });

  it.each(["Congo", "Atlantis", "Easaint Timor", ""])("knows no one country called %j", (typed) => {
    expect(countryCalled(typed)).toBeNull();
  });
});
