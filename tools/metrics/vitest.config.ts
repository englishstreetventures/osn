import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// Its own config, not `vite.config.ts`: that one is the dev server's, and the
// tests here need none of it. Mirrors `tools/lab/vitest.config.ts`, including
// the `no-jest-dom` marker that stops `@solidjs/vite-plugin` prepending a DOM
// matcher library this package never uses.
export default defineConfig({
  plugins: [solid()],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  test: {
    // Not "node": `@solidjs/vite-plugin` compiles a "node" project for
    // the server, where Solid's effects never re-run.
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
