import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// Its own config, not `vite.config.ts`: that one is the dev server's, and the
// tests here need none of it.
//
// `@solidjs/vite-plugin` is here so the story smoke test can import `.tsx` story
// files and render them. The plugin also prepends
// `@testing-library/jest-dom/vitest` to `setupFiles` unless an existing entry's
// path already contains `jest-dom`, which is what the marker file is for: this
// package tests two pure functions and a render pass, and has no use for a DOM
// matcher library.
export default defineConfig({
  plugins: [solid()],
  // Bun installs solid-js into each workspace's own node_modules rather than
  // hoisting it, so a story imported from `pulse/web` resolves a *second* copy
  // of the runtime. Two Solid instances do not share a reactive graph, and a
  // story that renders fine in the dev server then throws here. Same dedupe as
  // `vite.config.ts`, for the same reason.
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  test: {
    // happy-dom for every file, the pure-function tests too: the plugin reads
    // only this setting, never a file's `// @vitest-environment` pragma, and
    // compiles a "node" project for the server, where Solid's effects never
    // re-run.
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
