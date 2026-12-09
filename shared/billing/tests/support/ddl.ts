import { generateDrizzleJson, generateMigration } from "drizzle-kit/payload/sqlite";

import type { SqliteBillingStorageConfig } from "../../src/storage/sqlite";

/**
 * The CREATE statements `drizzle-kit generate` would write for these tables
 * into an empty database: the consumer's first migration and the test DDL come
 * from the same generator, so neither is a hand-written mirror.
 */
export async function billingDdl(schema: SqliteBillingStorageConfig["schema"]): Promise<string[]> {
  const empty = await generateDrizzleJson({});
  const current = await generateDrizzleJson({ ...schema });
  return generateMigration(empty, current);
}
