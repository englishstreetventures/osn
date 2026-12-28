import { COUNTRY_CODES } from "@cire/places";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currencyLabel, placeName } from "../../src/lib/place-names";
import {
  currencyWords,
  guessPlace,
  placeCalled,
  placeInSentence,
  searchPlaces,
  startCurrency,
} from "../../src/lib/place-words";

afterEach(() => vi.restoreAllMocks());

const codes = (typed: string) => searchPlaces(typed).map((place) => place.code);

describe("guessPlace", () => {
  it.each([
    ["Australia/Perth", "AU"],
    ["Europe/London", "GB"],
    ["Asia/Kolkata", "IN"],
    ["Asia/Calcutta", "IN"],
    ["America/Indiana/Knox", "US"],
  ])("reads %s as the time zone of %s", (zone, country) => {
    expect(guessPlace(zone, ["fr-FR"])).toEqual({ country, from: "time zone" });
  });

  it.each([
    ["Africa/Asmera", "ER"],
    ["Africa/Timbuktu", "ML"],
    ["America/Coral_Harbour", "CA"],
    ["America/Virgin", "VI"],
    ["Atlantic/Jan_Mayen", "SJ"],
    ["Pacific/Ponape", "FM"],
    ["Pacific/Truk", "FM"],
    ["Pacific/Yap", "FM"],
  ])("puts %s where it is, not where its clock is kept", (zone, country) => {
    expect(guessPlace(zone, [])).toEqual({ country, from: "time zone" });
  });

  it.each(["UTC", "Antarctica/Davis", "Not/A_Zone"])(
    "reads the language where %s names no country on the list",
    (zone) => {
      expect(guessPlace(zone, ["en-GB"])).toEqual({ country: "GB", from: "language" });
    },
  );

  it("takes the first language that names a country on the list", () => {
    expect(guessPlace("UTC", ["en", "not a tag", "en-AQ", "zh-Hant-TW", "en-US"])).toEqual({
      country: "TW",
      from: "language",
    });
  });

  it("guesses nothing from neither", () => {
    expect(guessPlace("UTC", ["en", "fr"])).toBeNull();
  });

  it("asks the browser when it is given nothing", () => {
    expect(guessPlace()).toEqual({ country: "AU", from: "time zone" });
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-BR"]);
    expect(guessPlace("UTC")).toEqual({ country: "BR", from: "language" });
  });
});

describe("placeCalled", () => {
  it.each([
    ["uk", "GB"],
    [" England ", "GB"],
    ["the netherlands", "NL"],
    ["Ivory Coast", "CI"],
    ["guinea", "GN"],
  ])("knows %s as a whole name", (typed, country) => {
    expect(placeCalled(typed)).toBe(country);
  });

  it.each(["", "united", "congo", "atlantis"])("knows no country called %j", (typed) => {
    expect(placeCalled(typed)).toBeNull();
  });
});

describe("startCurrency", () => {
  it("is the country's own, and Australian dollars with no country", () => {
    expect([startCurrency("GB"), startCurrency("FR"), startCurrency(null)]).toEqual([
      "GBP",
      "EUR",
      "AUD",
    ]);
  });

  it("is US dollars where this browser cannot print the country's own", () => {
    vi.spyOn(Intl, "supportedValuesOf").mockReturnValue(["AUD", "USD"]);
    expect([startCurrency("ZW"), startCurrency("AU")]).toEqual(["USD", "AUD"]);
  });
});

describe("the words for a place and its money", () => {
  it("names a country alone and inside a sentence", () => {
    expect([placeName("GB"), placeInSentence("GB")]).toEqual([
      "United Kingdom",
      "the United Kingdom",
    ]);
    expect([placeName("AU"), placeInSentence("AU")]).toEqual(["Australia", "Australia"]);
  });

  it.each([
    ["CD", "the Democratic Republic of the Congo"],
    ["CG", "the Republic of the Congo"],
    ["HK", "Hong Kong"],
    ["MO", "Macau"],
  ])("reads %s in a sentence as %s", (code, words) => {
    expect(placeInSentence(code)).toBe(words);
  });

  it("labels a currency by its code first, as a list is searched", () => {
    expect([currencyLabel("AUD"), currencyLabel("GBP")]).toEqual([
      "AUD Australian Dollar",
      "GBP British Pound",
    ]);
    expect(currencyLabel("QQQ")).toBe("QQQ");
  });

  it.each(["", "A$", "AUDX", "1A"])("shows a code the browser refuses, %j, as it is", (code) => {
    expect(currencyLabel(code)).toBe(code);
    expect(placeName(code)).toBe(code);
  });

  it("names a currency with its code, and an unknown one by its code alone", () => {
    expect(currencyWords("AUD")).toBe("Australian dollars (AUD)");
    expect(currencyWords("ZZZ")).toBe("ZZZ");
  });
});

describe("searchPlaces", () => {
  it("lists every country by name while nothing is typed, accents aside", () => {
    const names = searchPlaces("  ").map((place) => place.name);
    expect(names).toHaveLength(COUNTRY_CODES.length);
    expect(names.slice(0, 3)).toEqual(["Afghanistan", "Åland Islands", "Albania"]);
  });

  it.each([
    ["uk", "GB"],
    ["Scotland", "GB"],
    ["usa", "US"],
    ["Holland", "NL"],
    ["TURKEY", "TR"],
    ["ivory coast", "CI"],
    ["cote d'ivoire", "CI"],
    ["trinidad & tobago", "TT"],
    ["uae", "AE"],
    ["drc", "CD"],
    ["Republic of the Congo", "CG"],
    ["Cabo Verde", "CV"],
    ["Czech Republic", "CZ"],
    ["Korea", "KR"],
    ["Macedonia", "MK"],
    ["Aotearoa", "NZ"],
    ["Swaziland", "SZ"],
    ["East Timor", "TL"],
    ["timor leste", "TL"],
    ["st lucia", "LC"],
    ["saint lucia", "LC"],
    ["St. Lucia", "LC"],
    ["st kitts", "KN"],
    ["saint vincent", "VC"],
    ["Saint Vincent and the Grenadines", "VC"],
    ["st martin", "MF"],
    ["saint helena", "SH"],
    ["saint-barthelemy", "BL"],
    ["guinea bissau", "GW"],
    ["Guinea-Bissau", "GW"],
    ["palestine", "PS"],
    ["macau", "MO"],
    ["macao", "MO"],
    ["hong kong", "HK"],
    ["kinshasa", "CD"],
    ["Congo - Brazzaville", "CG"],
    ["the Democratic Republic of the Congo", "CD"],
    ["the netherlands", "NL"],
    ["the bahamas", "BS"],
    ["u.k.", "GB"],
  ])("finds the country meant by %s first", (typed, country) => {
    expect(codes(typed)[0]).toBe(country);
  });

  it("puts the whole name first, then names that start with it, then a later word", () => {
    expect(codes("guinea")).toEqual(["GN", "GW", "GQ", "PG"]);
  });

  it("puts another name's start after a name's own, and letters inside a name last", () => {
    expect(codes("ame")).toEqual(["AS", "US", "CM", "SR"]);
  });

  it("puts a later word that starts with it ahead of letters inside a word", () => {
    expect(codes("mar").filter((code) => ["DK", "MH", "SM"].includes(code))).toEqual([
      "MH",
      "SM",
      "DK",
    ]);
    expect(codes("ze")).toEqual(["NZ"]);
  });

  it.each(["st", "sai", "saint"])(
    "lists every saint for %s, however the name spells it",
    (typed) => {
      const saints = ["BL", "KN", "LC", "MF", "PM", "SH", "VC"];
      expect(codes(typed).slice(0, saints.length).toSorted()).toEqual(saints);
    },
  );

  it("looks inside a word only once three letters are typed", () => {
    expect(codes("gy")).toEqual([]);
    expect(codes("gyz")).toEqual(["KG"]);
  });

  it("finds nothing for a word no country has", () => {
    expect(codes("atlantis")).toEqual([]);
  });
});
