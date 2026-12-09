import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

export default defineConfig({
  ...base,
  testDir: "./tests/perf",
  timeout: 600_000,
  use: {
    ...base.use,
    trace: "off",
    viewport: { width: 1440, height: 900 },
  },
});
