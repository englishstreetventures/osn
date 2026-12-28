import { COUNTRY_CODES } from "@cire/places";
import { describe, expect, it } from "vitest";

import { rowsOfYears, seasonOf, yearOf } from "../../../../src/components/setup/scene/calendar";
import { type Lch, lightsOf } from "../../../../src/components/setup/scene/seasons";

const YEARS = [...new Set([...COUNTRY_CODES.map(yearOf), yearOf(null)])];
const NAMED = "AU ID US GB IN CN VN CA DE FR JP AE MX IT GR ES DO JM TH".split(" ");
const LEAST_APART = 0.018;

const lab = ([l, c, h]: Lch) => [
  l,
  c * Math.cos((h * Math.PI) / 180),
  c * Math.sin((h * Math.PI) / 180),
];
const apart = (one: Lch, other: Lch) => {
  const to = lab(other);
  return Math.hypot(...lab(one).map((v, i) => v - to[i]!));
};

describe("the season table", () => {
  it("has each country a wedding can be in once, and no other", () => {
    const listed = rowsOfYears().flatMap(({ countries }) => countries);
    expect(listed.toSorted()).toEqual([...COUNTRY_CODES].toSorted());
  });

  it("gives each row twelve months, all of them known", () => {
    for (const { row } of rowsOfYears()) expect(row).toMatch(/^[WPSACGHNKTMFRDcdhr]{12}$/);
  });

  it.each(YEARS)("lays no two neighbouring months of %s on the same cloth", (year) => {
    const lights = lightsOf(year);
    expect(lights).toHaveLength(12);
    lights.forEach((light, month) => {
      const next = lights[(month + 1) % 12]!;
      expect(apart(light.cloth, next.cloth), `month ${month + 1}`).toBeGreaterThanOrEqual(
        LEAST_APART,
      );
    });
    const things = lights.map(({ loose }) => loose);
    const repeated = things.filter((one, month) => one && one === things[(month + 1) % 12]);
    expect(repeated).toEqual([]);
  });

  it.each(NAMED)("names every month of %s, checked by hand", (country) => {
    for (let month = 0; month < 12; month += 1) expect(seasonOf(country, month)).toBeTruthy();
  });

  it("names no season where nobody has checked the name", () => {
    expect(seasonOf("KE", 3)).toBeNull();
    expect(seasonOf("SG", 0)).toBeNull();
  });

  it("puts winter in July south of the equator, and calls autumn fall in America", () => {
    expect([seasonOf("AU", 6), seasonOf("GB", 6)]).toEqual(["Winter", "Summer"]);
    expect([seasonOf("US", 9), seasonOf("GB", 9)]).toEqual(["Fall", "Autumn"]);
  });
});
