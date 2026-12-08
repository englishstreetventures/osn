import { defineConfig } from "drizzle-kit";

const LOCAL_D1 =
  "../api/.wrangler/state/v3/d1/miniflare-D1DatabaseObject/d3a96ac368f6f049b150e9ba40a04ca6858b02e9484c48067366aec03fd4bb9d.sqlite";

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations",
  dialect: "sqlite",
  dbCredentials: { url: process.env.CIRE_DATABASE_URL ?? LOCAL_D1 },
});
