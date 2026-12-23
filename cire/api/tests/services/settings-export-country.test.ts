import { expect, it } from "bun:test";

import { Effect } from "effect";

import { DbService } from "../../src/db";
import { createDb } from "../../src/db/setup";
import { settingsExportService } from "../../src/services/settings-export";
import { insertWedding } from "../test-helpers/wedding";

it.each([
  ["GB", "Where you are based,United Kingdom"],
  ["CI", "Where you are based,Côte d’Ivoire"],
  [null, "Where you are based,"],
])("wedding.csv names the country a couple is based in, for %j", async (country, line) => {
  const db = createDb(":memory:");
  insertWedding(db, { id: "wed", slug: "wed", displayName: "Amara & Sam", country });
  const csv = await Effect.runPromise(
    settingsExportService.weddingCsv("wed").pipe(Effect.provideService(DbService, db)),
  );
  expect(csv.split("\r\n")).toContain(line);
});
