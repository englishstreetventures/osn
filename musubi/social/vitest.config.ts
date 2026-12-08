import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

import {
  emulateMedia,
  failRequests,
  paintedBox,
  restoreRequests,
} from "./tests/test-support/browser-commands.ts";

const plugins = () => [solid(), tailwindcss()];

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

const BUILD_DIRS = ["**/node_modules/**", "**/dist/**"];
const SETUP_FILES = ["../../shared/test-config/no-jest-dom.ts"];

export default defineConfig({
  test: {
    projects: [
      {
        plugins: plugins(),
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [
            ...BUILD_DIRS,
            "**/*.browser.test.{ts,tsx}",
            "**/*.dom.test.{ts,tsx}",
            "**/*.jsdom.test.{ts,tsx}",
            "**/*.node.test.{ts,tsx}",
          ],
          setupFiles: SETUP_FILES,
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: BUILD_DIRS,
          setupFiles: SETUP_FILES,
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          passWithNoTests: true,
          browser: {
            enabled: true,
            provider: playwright(executablePath ? { launchOptions: { executablePath } } : {}),
            headless: true,
            instances: [{ browser: "chromium" }],
            commands: { emulateMedia, failRequests, paintedBox, restoreRequests },
          },
        },
      },
    ],
  },
});
