import { join } from "node:path";

import { cityFiles, foldCity, keyOfLength } from "../src/cities";
import { isCountryCode } from "../src/codes";

const LOST_TOWNS = new Set(["PPLW", "PPLQ", "PPLH", "PPLCH"]);
const TRAILING_NOTE = /\s*\[[^[\]]*\]$/;
const NOTE_OR_DAMAGED = /\?|https?:|DUPLICATE|^Ninguno$|\(historical\)|\([^)]*$/;
const SHORTEST_KEY = 2;
const MAX_FILE_BYTES = 40_000;
const GZIP_OS_BYTE = 9;
const GZIP_OS_UNKNOWN = 255;

const PACKAGE = join(import.meta.dir, "..");

interface Town {
  readonly row: string;
  readonly name: string;
  readonly population: number;
}

const linesOf = async (path: string): Promise<string[]> =>
  (await Bun.file(path).text()).split("\n").filter((line) => line !== "");

function townOf(line: string, regions: ReadonlyMap<string, string>): Town | null {
  const cells = line.split("\t");
  const [, given = "", , , , , , feature = "", country = "", , admin = ""] = cells;
  const name = given.replace(TRAILING_NOTE, "").trim();
  if (
    LOST_TOWNS.has(feature) ||
    !isCountryCode(country) ||
    foldCity(name) === "" ||
    NOTE_OR_DAMAGED.test(name)
  ) {
    return null;
  }
  const region = regions.get(`${country}.${admin}`) ?? "";
  const row = [name, country, region, cells[17] ?? ""].join("\t");
  return { row, name, population: Number(cells[14]) };
}

const byPopulationThenName = (a: Town, b: Town): number =>
  b.population - a.population ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : a.row < b.row ? -1 : 1);

async function listFrom(folder: string): Promise<string> {
  const regions = new Map(
    (await linesOf(join(folder, "admin1CodesASCII.txt"))).map((line) => {
      const [code = "", name = ""] = line.split("\t");
      return [code, name] as const;
    }),
  );
  const towns = (await linesOf(join(folder, "cities1000.txt")))
    .map((line) => townOf(line, regions))
    .filter((town) => town !== null)
    .toSorted(byPopulationThenName);
  const own = await linesOf(join(PACKAGE, "data", "more-cities.tsv"));
  const rows = new Set([...own, ...towns.map((town) => town.row)]);
  return [...rows].map((row) => `${row}\n`).join("");
}

const gzipSize = (text: string): number => Bun.gzipSync(text).length;

function keysOf(tsv: string): string[] {
  const cut = new Set<string>();
  const keyOf = (folded: string): string => {
    let letters = SHORTEST_KEY;
    while (cut.has(keyOfLength(folded, letters))) letters += 1;
    return keyOfLength(folded, letters);
  };
  for (;;) {
    const files = cityFiles(tsv, keyOf);
    const tooLarge = [...files].filter(([, json]) => gzipSize(json) > MAX_FILE_BYTES);
    if (tooLarge.length === 0) return [...files.keys()].toSorted();
    for (const [key] of tooLarge) cut.add(key);
  }
}

const [folder] = Bun.argv.slice(2);
if (folder === undefined) {
  throw new Error("Give the folder that holds cities1000.txt and admin1CodesASCII.txt");
}

const tsv = await listFrom(folder);
const zipped = Bun.gzipSync(tsv, { level: 9 });
zipped.fill(0, 4, 8);
zipped[GZIP_OS_BYTE] = GZIP_OS_UNKNOWN;
await Bun.write(join(PACKAGE, "data", "cities.tsv.gz"), zipped);

const keys = keysOf(tsv);
await Bun.write(
  join(PACKAGE, "src", "city-keys.ts"),
  `/** The names of the city files, read by \`cityKey\`. Written by \`scripts/make-cities.ts\`. */
export const CITY_KEYS: readonly string[] =
  "${keys.join(" ")}".split(
    " ",
  );
`,
);
