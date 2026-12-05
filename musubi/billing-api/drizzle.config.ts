import { defineConfig } from "drizzle-kit";

// `bun run db:generate -- --name <snake_case>` writes one flat
// `migrations/<YYYYMMDDHHMMSS>_<name>.sql` through scripts/db-generate.ts. The
// musubi stack hands this directory to Alchemy, which migrates the Worker's D1.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./migrations",
  dialect: "sqlite",
});
