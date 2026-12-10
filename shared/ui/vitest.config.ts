import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  allowRequests,
  emulateMedia,
  paintedBox,
  failRequests,
  holdKey,
  movePointer,
  pressPointer,
  releaseKey,
  releasePointer,
} from "./tests/test-support/browser-commands.ts";

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

const SUFFIXED = [
  "**/*.dom.test.{ts,tsx}",
  "**/*.jsdom.test.{ts,tsx}",
  "**/*.node.test.{ts,tsx}",
  "**/*.browser.test.{ts,tsx}",
];

const except = (own: string) => SUFFIXED.filter((pattern) => pattern !== own);

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [solid()],
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: ["**/node_modules/**", "**/dist/**", ...SUFFIXED],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solid()],
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: ["**/node_modules/**", "**/dist/**", ...except("**/*.dom.test.{ts,tsx}")],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solid(), tailwindcss()],
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          passWithNoTests: true,
          setupFiles: ["./tests/test-support/browser-setup.ts"],
          browser: {
            enabled: true,
            provider: playwright(executablePath ? { launchOptions: { executablePath } } : {}),
            headless: true,
            instances: [{ browser: "chromium" }],
            commands: {
              emulateMedia,
              paintedBox,
              movePointer,
              pressPointer,
              releasePointer,
              holdKey,
              releaseKey,
              failRequests,
              allowRequests,
            },
          },
        },
      },
    ],
  },
});
