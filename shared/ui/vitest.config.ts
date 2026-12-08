/**
 * Two test projects, deliberately separated — the same split `@cire/host`,
 * `@musubi/social` and `@pulse/web` run.
 *
 * The `unit` project parses no stylesheet and computes no layout, which for a
 * component library is a sharper limit than it sounds: it can assert a
 * component's class list and its DOM shape, but not that a class emitted CSS,
 * won the cascade, or painted anything.
 *
 * `Modal` is the case that forced the split. It is built on `<dialog>` +
 * `showModal()`, and essentially everything worth having about that is
 * unobservable in a DOM shim — the top layer, the focus trap, background
 * inertness, `::backdrop`, Escape. A shim assertion that the element exists
 * would pass just as happily against a `<div>` wearing the same classes.
 *
 * Browser tests are named `*.browser.test.ts(x)` and excluded from `unit` by
 * that name, so every file lands in exactly one project.
 */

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

/**
 * Escape hatch for environments that ship a prebuilt Chromium whose build number
 * doesn't match the pinned Playwright — dev containers and this repo's cloud
 * sessions both provide one under `$PLAYWRIGHT_BROWSERS_PATH` and set
 * `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`. CI installs the matching browser and
 * leaves this unset. Declared in `turbo.json` under `passThroughEnv`.
 */
const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

export default defineConfig({
  test: {
    projects: [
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
          exclude: ["**/node_modules/**", "**/dist/**", "**/*.browser.test.{ts,tsx}"],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        // Tailwind here and not in `unit`: the browser tier asserts painted
        // colour, and without a real build every contract utility resolves to
        // nothing while every string assertion still passes.
        plugins: [solid(), tailwindcss()],
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.{ts,tsx}"],
          passWithNoTests: true,
          // One `afterEach` for every file: unmount, close the top layer, let
          // Kobalte's queued `aria-hidden` writes land, put `<html>`, `<body>`,
          // scroll and media emulation back. A file's own hooks run first.
          setupFiles: ["./tests/test-support/browser-setup.ts"],
          browser: {
            enabled: true,
            // `launchOptions` belongs to the PROVIDER, not to an entry in
            // `instances` — passed there it is accepted and silently ignored.
            provider: playwright(executablePath ? { launchOptions: { executablePath } } : {}),
            // `headless` must sit at this level too: set inside `instances` it
            // does not take effect (vitest-dev/vitest#7661).
            headless: true,
            instances: [{ browser: "chromium" }],
            // Lets a test flip `prefers-reduced-motion` for itself instead of
            // running the whole suite twice under a second browser instance,
            // move the real pointer in steps, hold a real button or key down so
            // a press reaches `:active`, and fail a module's fetch the way a
            // dropped connection does.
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
