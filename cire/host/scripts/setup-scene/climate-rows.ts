import { COUNTRY_CODES } from "@cire/places";

import { fourSeasons, yearOf } from "../../src/components/setup/scene/calendar";
import { placeName } from "../../src/lib/place-names";

const COUNTRIES = "https://api.worldbank.org/v2/country?format=json&per_page=400";
const rainfall = (record: string) =>
  `https://cckpapi.worldbank.org/cckp/v1/${record}/all_countries?_format=json`;
const RECORDS = [
  "cru-x0.5_climatology_pr_climatology_monthly_1991-2020_mean_historical_cru_ts4.07_mean",
  "era5-x0.25_climatology_pr_climatology_monthly_1991-2020_mean_historical_era5_x0.25_mean",
];

type Rain = Record<string, Record<string, number>>;

async function read<T>(address: string): Promise<T> {
  const res = await fetch(address);
  if (!res.ok) throw new Error(`${res.status} from ${address}`);
  return (await res.json()) as T;
}

const [, listed] = await read<[unknown, { id: string; iso2Code: string }[]]>(COUNTRIES);
const three = new Map(listed.map(({ iso2Code, id }) => [iso2Code, id]));
const records = await Promise.all(
  RECORDS.map(async (record) => (await read<{ data: Rain }>(rainfall(record))).data),
);

const MONTHS = Array.from({ length: 12 }, (_, i) => `1991-${String(i + 1).padStart(2, "0")}`);
const rows = new Map<string, string[]>();
const missing: string[] = [];
for (const country of COUNTRY_CODES) {
  if (fourSeasons(yearOf(country))) continue;
  const shares = records
    .map((record) => record[three.get(country) ?? ""])
    .filter((year) => year !== undefined)
    .map((year) => {
      const months = MONTHS.map((month) => year[month]!);
      const sum = months.reduce((a, b) => a + b);
      return months.map((rain) => (rain / sum) * 12);
    });
  if (shares.length === 0) {
    missing.push(country);
    continue;
  }
  const mean = MONTHS.map((_, i) => shares.reduce((a, year) => a + year[i]!, 0) / shares.length);
  const row = mean
    .map((rain, i) => (mean[(i + 11) % 12]! + 2 * rain + mean[(i + 1) % 12]!) / 4)
    .map((rain) => (rain > 1 ? "r" : "d"))
    .join("");
  rows.set(row, [...(rows.get(row) ?? []), country]);
}

for (const [row, countries] of [...rows].toSorted()) {
  process.stdout.write(`${row} ${countries.join(" ")}   ${countries.map(placeName).join(", ")}\n`);
}
process.stdout.write(
  `no data: ${missing.map((code) => `${code} ${placeName(code)}`).join(", ")}\n`,
);
