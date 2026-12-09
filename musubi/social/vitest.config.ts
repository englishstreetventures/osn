import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  emulateMedia,
  failRequests,
  paintedBox,
  restoreRequests,
} from "./tests/test-support/browser-commands.ts";

const plugins = (options?: Parameters<typeof solid>[0]) => [solid(options), tailwindcss()];
// WARNING: happy-dom parses an unquoted `<a href=/>` as `href=""`; keep template attributes quoted under it.
const happyDomPlugins = () => plugins({ solid: { omitQuotes: false } });

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

const BUILD_DIRS = ["**/node_modules/**", "**/dist/**"];
const SETUP_FILES = ["../../shared/test-config/no-jest-dom.ts"];
const INLINE_DEPS = { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } };

export default defineConfig({
  test: {
    projects: [
      {
        plugins: happyDomPlugins(),
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
          server: INLINE_DEPS,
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
        plugins: happyDomPlugins(),
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          server: INLINE_DEPS,
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: BUILD_DIRS,
          setupFiles: SETUP_FILES,
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-node",
          environment: "node",
          include: ["tests/**/*.node.test.{ts,tsx}"],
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
