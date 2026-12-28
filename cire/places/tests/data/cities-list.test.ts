import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { join } from "node:path";

import { hasHiddenCharacter, hasVisibleText } from "@cire/dietary";

import {
  type City,
  cityFiles,
  cityKey,
  foldCities,
  foldCity,
  readCityFile,
  searchCities,
} from "../../src/cities";
import { CITY_KEYS } from "../../src/city-keys";
import { isCountryCode } from "../../src/index";

setDefaultTimeout(60_000);

const MAX_FILE_BYTES = 40_000;
const MAX_NAME_LENGTH = 120;

const DATA = join(import.meta.dir, "..", "..", "data");
const LIST = new TextDecoder().decode(
  Bun.gunzipSync(new Uint8Array(await Bun.file(join(DATA, "cities.tsv.gz")).arrayBuffer())),
);
const OWN = await Bun.file(join(DATA, "more-cities.tsv")).text();

const rowsOf = (tsv: string): City[] =>
  tsv
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [name = "", country = "", region = "", zone = "", ...rest] = line.split("\t");
      if (rest.length > 0) throw new Error(`More than four cells: ${line}`);
      return { name, country, region, zone };
    });

const ROWS = rowsOf(LIST);
const OWN_ROWS = rowsOf(OWN);
const FILES = cityFiles(LIST);
const CITIES = new Map([...FILES].map(([key, json]) => [key, readCityFile(JSON.parse(json))]));

const find = (typed: string): City[] =>
  searchCities(foldCities(CITIES.get(cityKey(foldCity(typed.split(",")[0]!)) ?? "") ?? []), typed);

const resolves = (zone: string): boolean => {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).format(0) !== "";
  } catch {
    return false;
  }
};

describe("the list of towns", () => {
  it("gives each a country on the list, a zone, a name on one line, and a file", () => {
    expect(ROWS.length).toBeGreaterThan(150_000);
    const zones = new Set([...new Set(ROWS.map((row) => row.zone))].filter(resolves));
    const wrong = ROWS.filter(
      (row) =>
        !isCountryCode(row.country) ||
        !zones.has(row.zone) ||
        row.name.trim() !== row.name ||
        !hasVisibleText(row.name) ||
        row.name.length > MAX_NAME_LENGTH ||
        hasHiddenCharacter(row.name) ||
        cityKey(foldCity(row.name)) === null,
    );
    expect(wrong).toEqual([]);
  });

  it("holds no name that is a note of GeoNames' own, or damaged", () => {
    const marks = /[[\]?]|https?:|duplicate|ninguno|\(historical\)|\([^)]*$/i;
    expect(ROWS.filter((row) => marks.test(row.name)).map((row) => row.name)).toEqual([]);
  });

  it("comes back whole from its files, which are the ones the portal names, each under 40 KB", () => {
    expect([...FILES.keys()].toSorted()).toEqual([...CITY_KEYS].toSorted());
    const large = [...FILES].filter(([, json]) => Bun.gzipSync(json).length > MAX_FILE_BYTES);
    expect(large.map(([key]) => key)).toEqual([]);
    const byKey = new Map<string | null, City[]>();
    for (const row of ROWS) {
      const key = cityKey(foldCity(row.name));
      const rows = byKey.get(key);
      if (rows === undefined) byKey.set(key, [row]);
      else rows.push(row);
    }
    const lost = [...byKey].filter(
      ([key, rows]) => JSON.stringify(CITIES.get(key!)) !== JSON.stringify(rows),
    );
    expect(lost.map(([key]) => key)).toEqual([]);
  });

  it.each([
    ["bali", "ID"],
    ["goa", "IN"],
    ["bombay", "IN"],
    ["santorini", "GR"],
    ["san sebastian", "ES"],
    ["vitoria", "ES"],
  ])("gives our own row first for %s", (typed, country) => {
    expect(find(typed)[0]?.country).toBe(country);
    expect(OWN_ROWS).toContainEqual(find(typed)[0]!);
  });

  it("holds no town of our own that GeoNames names in that country", () => {
    expect(OWN_ROWS.length).toBeGreaterThan(30);
    const place = (row: City) => `${foldCity(row.name)}\t${row.country}`;
    const own = new Set(OWN_ROWS.map(place));
    expect(ROWS.slice(0, OWN_ROWS.length)).toEqual(OWN_ROWS);
    expect(ROWS.slice(OWN_ROWS.length).filter((row) => own.has(place(row)))).toEqual([]);
  });

  it.each([
    ["Byron Bay", "AU"],
    ["Daylesford", "AU"],
    ["Positano", "IT"],
    ["Ubud", "ID"],
    ["Udaipur", "IN"],
    ["Queenstown", "NZ"],
  ])("has %s", (name, country) => {
    expect(ROWS.some((row) => row.name === name && row.country === country)).toBe(true);
  });

  it.each([
    ["manly", "Manly", "New South Wales"],
    ["bondi beach", "Bondi Beach", "New South Wales"],
    ["toorak", "Toorak", "Victoria"],
    ["richmond, vic", "Richmond", "Victoria"],
  ])("finds the suburb typed as %s", (typed, name, region) => {
    expect(find(typed)).toContainEqual(expect.objectContaining({ name, country: "AU", region }));
  });

  it("finds a saint's town however the word is typed, Russia's St Petersburg first", () => {
    const [kilda] = find("st kilda, vic");
    expect(kilda).toMatchObject({ country: "AU", region: "Victoria" });
    expect(find("saint kilda, vic")[0]).toEqual(kilda!);
    expect(find("st. kilda, vic")[0]).toEqual(kilda!);
    expect(find("saint kilda")).toEqual(find("st kilda"));
    expect(find("st. kilda")).toEqual(find("st kilda"));
    expect(find("st petersburg")[0]).toMatchObject({ name: "Saint Petersburg", country: "RU" });
  });

  it("finds a town typed with its country, and more than one Richmond", () => {
    expect(find("paris, france")[0]).toMatchObject({ name: "Paris", country: "FR" });
    expect(find("london, uk")[0]).toMatchObject({ name: "London", region: "England" });
    expect(find("boston, usa")[0]).toMatchObject({ name: "Boston", region: "Massachusetts" });
    expect(find("richmond").filter((row) => row.name === "Richmond").length).toBeGreaterThan(1);
  });
});
