import { expect, it } from "bun:test";

import { BOOTSTRAP_WEDDING_ID } from "@cire/db";
import { Effect } from "effect";

import { DbService } from "../../src/db";
import { EffectDbService, effectDbFor } from "../../src/db/effect-handle";
import { localD1Binding } from "../../src/db/local-d1";
import { createDb, seedDb } from "../../src/db/setup";
import { giftExportService } from "../../src/services/gift-export";

it("exports every gift when one row's stored time is no time", async () => {
  const db = createDb(":memory:");
  seedDb(db);
  const family = db.$client
    .query("SELECT id FROM families WHERE wedding_id = ? LIMIT 1")
    .get(BOOTSTRAP_WEDDING_ID) as { id: string };
  db.$client
    .query(
      `INSERT INTO registry_contributions
         (id, wedding_id, family_id, status, amount_minor, currency, thanked_at, created_at, updated_at)
       VALUES ('rct_bad', ?1, ?2, 'succeeded', 5000, 'AUD', 'not a time', 1700000001, 1700000001),
              ('rct_good', ?1, ?2, 'succeeded', 7000, 'AUD', 1700000002, 1700000000, 1700000000)`,
    )
    .run(BOOTSTRAP_WEDDING_ID, family.id);

  const csv = await Effect.runPromise(
    giftExportService
      .giftsCsv(BOOTSTRAP_WEDDING_ID)
      .pipe(
        Effect.provideService(DbService, db),
        Effect.provideService(EffectDbService, effectDbFor(localD1Binding(db.$client), "fetch")),
      ) as Effect.Effect<string>,
  );

  const [, bad, good] = csv.split("\r\n");
  expect(bad).toContain("2023-11-14T22:13:21.000Z");
  expect(bad).toContain("1970-01-01T00:00:00.000Z");
  expect(good).toContain("2023-11-14T22:13:20.000Z");
  expect(good).toContain("2023-11-14T22:13:22.000Z");
});
