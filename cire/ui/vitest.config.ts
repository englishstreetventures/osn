import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

import {
  emulateMedia,
  holdKey,
  pressPointer,
  releaseKey,
  releasePointer,
} from "./tests/test-support/browser-commands.ts";

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

export default defineConfig({
  test: {
    projects: [
      "./vitest.astro.config.ts",
      {
        plugins: [solid()],
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/*.browser.test.{ts,tsx}",
            "**/*.astro.test.ts",
            "**/*.dom.test.{ts,tsx}",
          ],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solid()],
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/*.browser.test.{ts,tsx}",
            "**/*.astro.test.ts",
          ],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solid(), tailwindcss()],
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          passWithNoTests: true,
          browser: {
            enabled: true,
            provider: playwright(executablePath ? { launchOptions: { executablePath } } : {}),
            headless: true,
            instances: [{ browser: "chromium" }],
            commands: { emulateMedia, pressPointer, releasePointer, holdKey, releaseKey },
          },
        },
      },
    ],
  },
});
