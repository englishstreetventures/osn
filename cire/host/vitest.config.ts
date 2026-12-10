import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  dropRealtime,
  emulateMedia,
  pushRealtime,
  realtimeSocketCount,
  servePhotos,
  startRealtimeServer,
  stopRealtimeServer,
} from "./tests/test-support/browser-commands.ts";

const plugins = () => [solid(), tailwindcss()];

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

const unitExclude = ["**/node_modules/**", "**/dist/**", "**/*.browser.test.{ts,tsx}"];

// WARNING: under a UTC runner the zone tests also pass against a browserTimeZone that returns "UTC"; keep a non-UTC TZ.
const unitEnv = { TZ: "Australia/Sydney" };

export default defineConfig({
  test: {
    projects: [
      {
        plugins: plugins(),
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...unitExclude, "**/*.dom.test.{ts,tsx}", "**/*.node.test.{ts,tsx}"],
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: unitExclude,
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-node",
          environment: "node",
          include: ["tests/**/*.node.test.{ts,tsx}"],
          exclude: unitExclude,
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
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
            commands: {
              emulateMedia,
              servePhotos,
              startRealtimeServer,
              pushRealtime,
              dropRealtime,
              realtimeSocketCount,
              stopRealtimeServer,
            },
          },
        },
      },
    ],
  },
});
