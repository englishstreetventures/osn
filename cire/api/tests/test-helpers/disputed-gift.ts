import { sql } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";

/** A disputed money gift on `weddingId`, which keeps the purge from erasing the wedding once deleted. */
export function holdWithDisputedGift(db: TestDb, weddingId: string): void {
  const family = `fam_${weddingId}`;
  db.run(
    sql`INSERT INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (${family}, ${weddingId}, ${`CODE-${weddingId}`}, 'Family', 0, 0)`,
  );
  db.run(
    sql`INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES (${`rcon_${weddingId}`}, ${weddingId}, ${family}, 'disputed', 5000, 'AUD', 0, 0)`,
  );
}
