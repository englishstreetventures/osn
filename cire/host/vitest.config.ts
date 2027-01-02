import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { cancelButton } from "../../shared/ui/tests/test-support/browser-commands.ts";
import {
  dropRealtime,
  emulateMedia,
  gateRealtime,
  pushRealtime,
  realtimeRefusals,
  realtimeSocketCount,
  servePhotos,
  startRealtimeServer,
  stopRealtimeServer,
} from "./tests/test-support/browser-commands.ts";

const plugins = () => [solid(), tailwindcss()];

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

/**
 * The test files that read another package's source: the contracts with
 * cire-api, the database schema and the guest site's FAQ, and the style rules
 * that also scan the other cire apps and `@cire/ui`.
 * They run as the `repo` project (`test:repo`, which turbo reruns when one of
 * those files changes, `turbo.json` here); every other unit file runs in a
 * `unit` project (`test`). `tests/repo-inputs.test.ts` holds this list and
 * those inputs to the paths the tests build out of the package.
 */
export const READS_REPO = [
  "tests/components/invite/faq-lockstep.contract.test.ts",
  "tests/components/setup/setup-pages.contract.test.ts",
  "tests/lib/agent-tools.contract.test.ts",
  "tests/lib/agent-tools.household-code.contract.test.ts",
  "tests/lib/csv-row-caps.contract.test.ts",
  "tests/lib/locked-exports.contract.test.ts",
  "tests/lib/seating-limits.contract.node.test.ts",
  "tests/lib/tiers.contract.test.ts",
  "tests/lib/wedding-roles.contract.node.test.ts",
  "tests/repo-inputs.test.ts",
  "tests/styles/checkbox-accent.test.ts",
  "tests/styles/focus-transition.test.ts",
  "tests/styles/readable-ink.test.ts",
];

const unitExclude = ["**/node_modules/**", "**/dist/**", "**/*.browser.test.{ts,tsx}"];

// WARNING: under a UTC runner the zone tests also pass against a browserTimeZone that returns "UTC"; keep a non-UTC TZ.
const unitEnv = { TZ: "Australia/Sydney" };

const TOUCH = "tests/**/*.touch.browser.test.{ts,tsx}";

const WEBMCP = "tests/**/*.webmcp.browser.test.{ts,tsx}";

// WARNING: touch emulation switched off leaves a Linux page with no hover, so touch tests get a browser of their own.
function browserProject(
  name: string,
  include: string[],
  exclude: string[] = [],
  args: string[] = [],
) {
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
          launchOptions: { args: ["--disable-best-effort-tasks", ...args], executablePath },
        }),
        headless: true,
        instances: [{ browser: "chromium" as const }],
        commands: {
          cancelButton,
          emulateMedia,
          servePhotos,
          startRealtimeServer,
          gateRealtime,
          realtimeRefusals,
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
          exclude: [
            ...unitExclude,
            ...READS_REPO,
            "**/*.dom.test.{ts,tsx}",
            "**/*.node.test.{ts,tsx}",
          ],
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          // WARNING: setup waits for the stylesheets it links. Without both settings Vitest blanks their URLs and happy-dom never says they loaded.
          css: { include: [/\/components\/setup\/.+\.css/] },
          environmentOptions: {
            happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true } },
          },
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
          exclude: [...unitExclude, ...READS_REPO],
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "repo",
          environment: "node",
          include: READS_REPO,
          env: unitEnv,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      browserProject("browser", ["tests/**/*.browser.test.{ts,tsx}"], [TOUCH, WEBMCP]),
      browserProject("browser-touch", [TOUCH]),
      browserProject("browser-webmcp", [WEBMCP], [], ["--enable-features=WebMCP"]),
    ],
  },
});
