import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { cancelButton } from "../../shared/ui/tests/test-support/browser-commands.ts";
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

const TOUCH = "tests/**/*.touch.browser.test.{ts,tsx}";

// WARNING: touch emulation switched off leaves a Linux page with no hover, so touch tests get a browser of their own.
function browserProject(name: string, include: string[], exclude: string[] = []) {
  return {
    plugins: plugins(),
    test: {
      name,
      include,
      exclude: ["**/node_modules/**", "**/dist/**", ...exclude],
      passWithNoTests: true,
      browser: {
        enabled: true,
        // WARNING: without this flag Chromium can lose a wake-up while it paints ahead of a scroll, and the page freezes for good.
        provider: playwright({
          launchOptions: { args: ["--disable-best-effort-tasks"], executablePath },
        }),
        headless: true,
        instances: [{ browser: "chromium" as const }],
        commands: {
          cancelButton,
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
  };
}

export default defineConfig({
  test: {
    projects: [
      {
        plugins: plugins(),
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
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
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          // WARNING: left to Node, UI SDK's plain modules load a second Solid, and a part cannot find its root's context.
          server: { deps: { inline: [/@ui-sdk/] } },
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
      browserProject("browser", ["tests/**/*.browser.test.{ts,tsx}"], [TOUCH]),
      browserProject("browser-touch", [TOUCH]),
    ],
  },
});
