import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // WARNING: an `exclude` array replaces vitest's defaults unless it spreads `configDefaults.exclude`.
    exclude: [...configDefaults.exclude, "**/dist/**", "tests/d1/**"],
  },
});
