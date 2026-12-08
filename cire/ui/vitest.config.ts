/**
 * Two test projects, split by filename, as in `@shared/ui` and `@cire/host`.
 *
 * The `unit` project parses no stylesheet and computes no layout: it can
 * assert a class list and a DOM shape, but not that a class emitted CSS, won
 * the cascade, or painted anything. Whether a link wraps with its sentence,
 * whether its underline shows at rest, and what colour its focus ring paints
 * are all of that kind, so they run in the `browser` project, in Chromium.
 *
 * Browser tests are named `*.browser.test.ts(x)` and excluded from `unit` by
 * that name, so every file lands in exactly one project. A third project,
 * `astro`, renders the Astro components (`vitest.astro.config.ts`); its tests
 * are `*.astro.test.ts`. Stryker runs `unit` alone (`stryker/vitest.config.ts`).
 */

import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  emulateMedia,
  holdKey,
  pressPointer,
  releaseKey,
  releasePointer,
} from "./tests/test-support/browser-commands.ts";

/**
 * For environments that ship a prebuilt Chromium whose build number does not
 * match the pinned Playwright (dev containers and this repo's cloud sessions).
 * CI installs the matching browser and leaves this unset. Declared in
 * `turbo.json` under `passThroughEnv`.
 */
const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

export default defineConfig({
  test: {
    projects: [
      "./vitest.astro.config.ts",
      {
        plugins: [solid()],
        test: {
          name: "unit",
          // Not "node": `@solidjs/vite-plugin` compiles a "node" project for
          // the server, where Solid's effects never re-run.
          environment: "happy-dom",
          // `@solidjs/vite-plugin` leaves Kobalte's `@solid-primitives/*`
          // packages to Node, which loads them against `@solidjs/web`'s
          // server build: there `isServer` holds and they attach nothing
          // (Escape, the focus trap, the scroll lock). Vite takes them in with
          // the rest of Solid.
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.test.{ts,tsx}"],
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
        // Tailwind here and not in `unit`: the browser tier asserts painted
        // colour and layout, and without a real build every contract utility
        // resolves to nothing while every string assertion still passes.
        plugins: [solid(), tailwindcss()],
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          passWithNoTests: true,
          browser: {
            enabled: true,
            // `launchOptions` belongs to the provider, not to an entry in
            // `instances`, where it is accepted and ignored.
            provider: playwright(executablePath ? { launchOptions: { executablePath } } : {}),
            // At this level: inside `instances` it does not take effect
            // (vitest-dev/vitest#7661).
            headless: true,
            instances: [{ browser: "chromium" }],
            // A test flips `prefers-reduced-motion` or forced colours for
            // itself, and holds a real mouse button or key down so a press
            // reaches `:active`.
            commands: { emulateMedia, pressPointer, releasePointer, holdKey, releaseKey },
          },
        },
      },
    ],
  },
});
