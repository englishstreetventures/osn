import solidPlugin from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  emulateMedia,
  renderGuestFooter,
  serveImages,
} from "./tests/test-support/browser-commands.ts";

const plugins = () => [solidPlugin(), tailwindcss()];

const executablePath = process.env.VITEST_BROWSER_EXECUTABLE_PATH;

/**
 * Test projects, deliberately separated.
 *
 * ## Why a second tier exists at all
 *
 * jsdom computes **no CSS and no layout**. `getComputedStyle` returns roughly
 * what was set inline, `getBoundingClientRect` is all zeroes, and the app's
 * stylesheet is never even parsed. That makes a whole class of this app's bugs
 * structurally invisible to the `unit` project below — and they are not
 * hypothetical:
 *
 * - **#203** shipped the Add-to-Calendar popover at `z-90`, below the `z-100`
 *   modal it opens from, so it painted behind the backdrop: invisible and
 *   unclickable. `lib/z-index.test.ts` now guards the *numbers*, which is the
 *   most a jsdom test can do. It cannot check that the popover actually paints
 *   above the modal, that `.z-110` was emitted into the stylesheet at all, or
 *   that no ancestor introduced a stacking context that traps it.
 * - Tailwind v4's `scale-*` utilities set the standalone `scale` property, not
 *   `transform`, so a `transition-transform` that failed to list `scale` would
 *   animate nothing — silently.
 * - Two conflicting utilities on one element resolve by **stylesheet order**,
 *   not class-attribute order: a property of Tailwind's generated output that
 *   can invert under a version bump.
 * - The global `prefers-reduced-motion` clamp is load-bearing for accessibility
 *   and is asserted today only by regex-matching `global.css` as text.
 *
 * The existing answer to all of these is text-matching drift guards
 * (`styles/root-type-scale.test.ts`, `components/rsvp-saved.test.ts`,
 * `components/invite-theme.test.ts`). Those pin that the *source* says the
 * right thing. They can never pin that the *render* does. This project can.
 *
 * ## Why they are separate projects rather than one
 *
 * A real browser costs roughly an order of magnitude more to start than jsdom
 * and needs a downloaded Chromium. Keeping the fast tier fast is the point:
 * `bun run test` — and therefore CI's default path — runs the
 * `unit*` projects and `ssr` only. The browser tier is opt-in through `bun run test:browser`, with its own
 * CI step that installs the browser first, mirroring how `test:d1` is already
 * split out.
 *
 * ## Why an `ssr` project
 *
 * Every island here is server-rendered by the Worker before it hydrates, and
 * the `unit` project cannot see that render: it compiles JSX for the DOM and
 * resolves `solid-js` to the browser build, where `onSettled` runs and an
 * async memo never runs on a server. So a fetch an island makes DURING the
 * server render — a blocking Worker subrequest on the HTML's critical path —
 * passes every unit test. The `ssr` project runs in Node with
 * `environment: "node"`, so `@solidjs/vite-plugin` compiles JSX for the server
 * and `solid-js` resolves to its server build. It compiles with hydration keys
 * (`hydratable: true`, which the plugin turns off in tests unless asked), as
 * Astro's integration compiles islands, and a test renders an island through
 * Astro's own Solid renderer (`tests/test-support/astro-island.ts`): a stream
 * render that resolves once every async read has settled.
 *
 * ## Why a `unit-hydrate` project
 *
 * `unit` draws an island from nothing and `ssr` reads the server's HTML;
 * neither starts the island on that HTML, where Solid keeps the server's text
 * and attributes instead of writing its own. `unit-hydrate` compiles for the
 * DOM with hydration keys, as the shipped client is compiled, and its global
 * setup (`tests/test-support/server-islands.ts`) renders the HTML with the
 * server compile first. It is jsdom, not Chromium: hydration walks nodes and
 * sets attributes, and needs no CSS or layout.
 *
 * Browser tests are named `*.browser.test.ts(x)`, SSR tests
 * `*.ssr.test.ts(x)` and hydration tests `*.hydrate.test.ts(x)`; `unit`
 * excludes them by name and the others include only their own, so every file
 * lands in exactly one project and no glob can swallow another's files.
 */
export default defineConfig({
  test: {
    projects: [
      {
        plugins: plugins(),
        test: {
          name: "unit",
          environment: "jsdom",
          transformMode: { web: [/\.[jt]sx?$/] },
          passWithNoTests: true,
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/*.browser.test.{ts,tsx}",
            "**/*.ssr.test.{ts,tsx}",
            "**/*.hydrate.test.{ts,tsx}",
            "**/*.node.test.{ts,tsx}",
          ],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: plugins(),
        test: {
          name: "unit-node",
          environment: "node",
          transformMode: { web: [/\.[jt]sx?$/] },
          include: ["tests/**/*.node.test.{ts,tsx}"],
          passWithNoTests: true,
          exclude: ["**/node_modules/**", "**/dist/**", "**/*.browser.test.{ts,tsx}"],
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solidPlugin({ ssr: true, solid: { hydratable: true } })],
        test: {
          name: "ssr",
          environment: "node",
          include: ["tests/**/*.ssr.test.{ts,tsx}"],
          passWithNoTests: true,
          setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
        },
      },
      {
        plugins: [solidPlugin({ solid: { hydratable: true } })],
        test: {
          name: "unit-hydrate",
          environment: "jsdom",
          include: ["tests/**/*.hydrate.test.{ts,tsx}"],
          passWithNoTests: true,
          globalSetup: ["./tests/test-support/server-islands.ts"],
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
            commands: { emulateMedia, renderGuestFooter, serveImages },
          },
        },
      },
    ],
  },
});
