import { configDefaults, defineConfig } from "vitest/config";

const WORKERD_TIER = "tests/workerd/**";

export default defineConfig({
  test: {
    environment: "node",
    include: process.env.MUSUBI_WORKERD_TIER ? [`${WORKERD_TIER}.test.ts`] : ["tests/**/*.test.ts"],
    exclude: process.env.MUSUBI_WORKERD_TIER
      ? [...configDefaults.exclude]
      : [...configDefaults.exclude, WORKERD_TIER],
  },
});
