import { Temporal } from "@shared/temporal";
import { sql } from "drizzle-orm";

import type { TestDb } from "../../src/db/setup";

const GIVEN_AT = Temporal.Instant.from("2026-11-16T12:00:00.000Z");

/** A money gift on `weddingId`, made at `createdAt` or on 16 November 2026, from a family it adds once. */
export function gift(
  db: TestDb,
  weddingId: string,
  status: "pending" | "succeeded" | "disputed",
  opts: { createdAt?: Temporal.Instant; amountMinor?: number; currency?: string } = {},
): void {
  const s = Math.floor((opts.createdAt ?? GIVEN_AT).epochMilliseconds / 1000);
  const fam = `fam_${weddingId}`;
  db.run(
    sql`INSERT OR IGNORE INTO families (id, wedding_id, public_id, family_name, created_at, updated_at) VALUES (${fam}, ${weddingId}, ${`CODE-${weddingId}`}, 'Family', ${s}, ${s})`,
  );
  db.run(
    sql`INSERT INTO registry_contributions (id, wedding_id, family_id, status, amount_minor, currency, created_at, updated_at) VALUES (${`rcon_${weddingId}_${status}_${s}`}, ${weddingId}, ${fam}, ${status}, ${opts.amountMinor ?? 5000}, ${opts.currency ?? "AUD"}, ${s}, ${s})`,
  );
}
