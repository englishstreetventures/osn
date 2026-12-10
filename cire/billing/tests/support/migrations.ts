import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../shared/billing-worker/migrations/", import.meta.url).href,
);

/**
 * Every statement of the billing Worker's migrations, in the order Alchemy
 * applies them (by leading number, then by name), so a test database holds
 * what Cire's D1 holds.
 */
export function migrationStatements(): string[] {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .toSorted((a, b) => {
      const byNumber = Number.parseInt(a, 10) - Number.parseInt(b, 10);
      return byNumber !== 0 ? byNumber : a.localeCompare(b);
    });
  return files.flatMap((name) =>
    readFileSync(join(MIGRATIONS_DIR, name), "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== ""),
  );
}
