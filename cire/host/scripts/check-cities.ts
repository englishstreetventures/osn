import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { CITY_KEYS, readCityFile } from "@cire/places/cities";

const FOLDER = resolve(process.argv[2] ?? "dist", "cities");

async function holdsTowns(file: string): Promise<boolean> {
  try {
    return readCityFile(JSON.parse(await readFile(join(FOLDER, file), "utf8"))) !== null;
  } catch {
    return false;
  }
}

const built = await readdir(FOLDER).catch((): string[] => []);
const wanted = CITY_KEYS.map((key) => `${key}.json`);
const good = await Promise.all(built.map(holdsTowns));
const problems = [
  ...wanted.filter((file) => !built.includes(file)).map((file) => `${file} is missing`),
  ...built.filter((file) => !wanted.includes(file)).map((file) => `${file} is not on the list`),
  ...built.filter((_, at) => !good[at]).map((file) => `${file} cannot be read`),
];

if (problems.length > 0) {
  const shown = problems.slice(0, 10).map((problem) => `   ${problem}\n`);
  process.stderr.write(
    `check-cities: ${problems.length} of the list of towns' files are wrong in ${FOLDER}.\n${shown.join("")}`,
  );
  process.exit(1);
}
process.stdout.write(`check-cities: ${built.length} files hold the list of towns.\n`);
