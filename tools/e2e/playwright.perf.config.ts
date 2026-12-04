import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

// The guests-speed timing run (`src/perf-launcher.ts`): its one flow, alone,
// in the window the timings were first taken in. Playwright's own trace is
// off: it records every action and would slow each step it times. The flow
// times some 65 steps, each a Chrome trace written and read.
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
