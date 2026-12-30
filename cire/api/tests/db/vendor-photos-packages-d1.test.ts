import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listMigrations, migrationStatements } from "../../../../scripts/migration-files";
import { Miniflare } from "../test-helpers/miniflare";

const MIGRATIONS_DIR = join(import.meta.dir, "..", "..", "..", "db", "migrations");
const MF_TIMEOUT_MS = 60_000;

describe.skipIf(process.env.CIRE_D1_TIER !== "1")(
  "a listing's photos and packages, on the migrated D1",
  () => {
    let mf: Miniflare;
    let d1: D1Database;

    beforeAll(async () => {
      mf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } };",
        d1Databases: { DB: ":memory:" },
      });
      d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
      for (const file of listMigrations(MIGRATIONS_DIR)) {
        for (const statement of migrationStatements(
          readFileSync(join(MIGRATIONS_DIR, file), "utf8"),
        )) {
          await d1.prepare(statement).run();
        }
      }
    }, MF_TIMEOUT_MS);

    afterAll(async () => {
      await mf?.dispose();
    }, MF_TIMEOUT_MS);

    it("go with their listing, and another listing keeps its own", async () => {
      for (const statement of [
        "INSERT INTO directory_vendors (id, name, created_at, updated_at) VALUES ('dv_gone', 'Gone', 1, 1), ('dv_kept', 'Kept', 1, 1)",
        "INSERT INTO directory_vendor_photos (id, directory_vendor_id, image_key, card_image_key, position, created_at) VALUES ('dvp_gone', 'dv_gone', 'g-full', 'g-card', 0, 1), ('dvp_kept', 'dv_kept', 'k-full', 'k-card', 0, 1)",
        "INSERT INTO directory_vendor_packages (id, directory_vendor_id, name, position) VALUES ('dvk_gone', 'dv_gone', 'Full day', 0), ('dvk_kept', 'dv_kept', 'Full day', 0)",
        "DELETE FROM directory_vendors WHERE id = 'dv_gone'",
      ]) {
        await d1.prepare(statement).run();
      }

      const ids = async (table: string) =>
        (await d1.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{ id: string }>()).results.map(
          (row) => row.id,
        );
      expect({
        photos: await ids("directory_vendor_photos"),
        packages: await ids("directory_vendor_packages"),
      }).toEqual({ photos: ["dvp_kept"], packages: ["dvk_kept"] });
    });
  },
);
