import { chromium, defineConfig } from "@playwright/test";

import { resolveChromium } from "./src/chromium";
import { TRACE_DIR } from "./src/config";

const NO_CLOUDFLARE_ANALYTICS =
  "--host-resolver-rules=MAP cloudflareinsights.com ~NOTFOUND, MAP *.cloudflareinsights.com ~NOTFOUND";

let bundled: string | undefined;
try {
  bundled = chromium.executablePath();
} catch {
  bundled = undefined;
}

export default defineConfig({
  testDir: "./tests/flows",
  testMatch: "*.flow.ts",
  outputDir: TRACE_DIR,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["./src/reporter.ts"]],
  use: {
    trace: "on",
    screenshot: "off",
    video: "off",
    timezoneId: "UTC",
    locale: "en-AU",
    navigationTimeout: 60_000,
    actionTimeout: 15_000,
    launchOptions: {
      executablePath: resolveChromium(process.env, bundled),
      args: [NO_CLOUDFLARE_ANALYTICS],
    },
  },
});
