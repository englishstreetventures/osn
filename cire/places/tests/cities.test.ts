import { describe, expect, it } from "bun:test";

import {
  type City,
  cityFiles,
  cityKey,
  foldCities,
  foldCity,
  readCityFile,
  searchCities,
} from "../src/cities";

const city = (name: string, country = "AU", region = "", zone = "Australia/Sydney"): City => ({
  name,
  country,
  region,
  zone,
});

const search = (cities: readonly City[], typed: string, limit?: number) =>
  searchCities(foldCities(cities), typed, limit);

const tsvOf = (cities: readonly City[]) =>
  cities.map((one) => `${one.name}\t${one.country}\t${one.region}\t${one.zone}\n`).join("");

const RICHMONDS = [
  city("Richmond Hill", "CA", "Ontario", "America/Toronto"),
  city("Richmond", "US", "Virginia", "America/New_York"),
  city("Richmond", "AU", "Victoria", "Australia/Melbourne"),
  city("Richmond", "AU", "New South Wales"),
];
const LONDONS = [
  city("London", "CA", "Ontario", "America/Toronto"),
  city("London", "GB", "England", "Europe/London"),
];
const BOSTONS = [
  city("Boston", "GB", "England", "Europe/London"),
  city("Boston", "US", "Massachusetts", "America/New_York"),
];
const PARISES = [
  city("Paris", "US", "Texas", "America/Chicago"),
  city("Paris", "FR", "Île-de-France", "Europe/Paris"),
];

describe("searchCities", () => {
  it.each([
    ["Łódź", "lodz"],
    ["Tromsø", "tromso"],
    ["Đà Nẵng", "da nang"],
    ["İzmir", "izmir"],
    ["'s-Hertogenbosch", "s-hertogenbosch"],
    ["‘Alīābād", "aliabad"],
    ["Kadıköy", "kadikoy"],
    ["Ærøskøbing", "aeroskobing"],
    ["Œuilly", "oeuilly"],
    ["Großenhain", "grossenhain"],
    ["Þorlákshöfn", "thorlakshofn"],
    ["Garðabær", "gardabaer"],
    ["Şəki", "seki"],
    ["Ħamrun", "hamrun"],
    ["Frankfurt (Oder)", "frankfurt oder"],
    ["Sainte-Maxime", "ste maxime"],
  ])("finds %s, typed as %s", (name, typed) => {
    const others = [city("Lodi"), city("Trompsburg"), city("Danang Hills"), city("Izmail")];
    expect(search([...others, city(name)], typed).map((one) => one.name)).toEqual([name]);
  });

  it("keeps the towns whose region or country each part after a comma starts or names", () => {
    expect(search(RICHMONDS, "richmond, vic")).toEqual([RICHMONDS[2]!]);
    expect(search(RICHMONDS, "Richmond, new, austral")).toEqual([RICHMONDS[3]!]);
    expect(search(PARISES, "paris, france")).toEqual([PARISES[1]!]);
    expect(search(PARISES, "paris, fr,")).toEqual([PARISES[1]!]);
    expect(search(LONDONS, "london, uk")).toEqual([LONDONS[1]!]);
    expect(search(BOSTONS, "boston, usa")).toEqual([BOSTONS[1]!]);
    expect(search(BOSTONS, "boston, us")).toEqual([BOSTONS[1]!]);
    expect(search(BOSTONS, "boston, vic")).toEqual([]);
  });

  it("puts whole names first, then keeps the list's order, up to the limit", () => {
    expect(search(RICHMONDS, "richmond")).toEqual([
      RICHMONDS[1]!,
      RICHMONDS[2]!,
      RICHMONDS[3]!,
      RICHMONDS[0]!,
    ]);
    expect(search(RICHMONDS, "richmond", 2)).toEqual([RICHMONDS[1]!, RICHMONDS[2]!]);
    expect(search(RICHMONDS, " , vic")).toEqual([]);
    const many = Array.from({ length: 60 }, (_, at) => city(`Newtown ${at}`));
    expect(search(many, "newtown")).toEqual(many.slice(0, 50));
  });
});

describe("cityKey", () => {
  it("is the file a name starts, or null where no town does", () => {
    expect(cityKey(foldCity("Jaipur"))).toBe("ja");
    expect(cityKey(foldCity("San Francisco"))).toBe("san_");
    expect(cityKey(foldCity("Santorini"))).toBe("sant");
    expect(cityKey(foldCity("Sa"))).toBe("sa_");
    expect(cityKey(foldCity("'s-Hertogenbosch"))).toBe("s_");
    expect(cityKey(foldCity("zx"))).toBeNull();
    expect(cityKey("")).toBeNull();
  });
});

describe("a city file", () => {
  it("gives back every row of the list, in order", () => {
    const cities = [
      ...RICHMONDS,
      city("Jaipur", "IN", "Rajasthan", "Asia/Kolkata"),
      city("Rio", "BR"),
    ];
    const files = cityFiles(tsvOf(cities));
    expect([...files.keys()]).toEqual(["ri", "ja"]);
    expect(readCityFile(JSON.parse(files.get("ri")!))).toEqual([...RICHMONDS, cities[5]!]);
    expect(readCityFile(JSON.parse(files.get("ja")!))).toEqual([cities[4]!]);
  });

  it("is not made of a row no file holds", () => {
    expect(() => cityFiles(tsvOf([city("Крукети")]))).toThrow("Крукети");
  });

  it.each([
    ["the dashboard's page", "<!doctype html><title>Cire</title>"],
    ["null", null],
    ["a list", []],
    ["no rows", { z: ["Asia/Kolkata"], r: [""] }],
    ["no zones", { r: [""], c: [] }],
    ["no regions", { z: ["Asia/Kolkata"], c: [] }],
    ["a zone that is not text", { z: [1], r: [""], c: [] }],
    ["zones not all text", { z: ["Asia/Kolkata", 1], r: [""], c: [] }],
    ["a region that is not text", { z: ["Asia/Kolkata"], r: [1], c: [] }],
    ["a row that is not a list", { z: ["Asia/Kolkata"], r: [""], c: [null] }],
    ["a zone out of range", { z: ["Asia/Kolkata"], r: [""], c: [["Jaipur", "IN", 0, 1]] }],
    ["a region out of range", { z: ["Asia/Kolkata"], r: [""], c: [["Jaipur", "IN", 1, 0]] }],
    ["a name that is not text", { z: ["Asia/Kolkata"], r: [""], c: [[1, "IN", 0, 0]] }],
    ["a country that is not text", { z: ["Asia/Kolkata"], r: [""], c: [["Jaipur", 1, 0, 0]] }],
  ])("is nothing when it is %s", (_, json) => {
    expect(readCityFile(json)).toBeNull();
  });
});
