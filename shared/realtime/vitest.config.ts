import solid from "@solidjs/vite-plugin";
import { configDefaults, defineConfig } from "vitest/config";

// `tests/d1/` is the Miniflare tier: it imports `bun:test` and boots workerd,
// so it runs under `bun run test:d1` and is excluded here by path.
// `configDefaults.exclude` is spread because naming `exclude` replaces the
// default list. The Solid plugin is what makes `solid-js` resolve to its
// browser build, where effects run; the server build's effects never re-run,
// and the plugin picks the server build for a project whose environment is
// "node", so this one runs in happy-dom. The Worker tests under `tests/server/`
// name node on their first line: happy-dom's `Request` drops the `Upgrade`
// header a subscribe reads.
export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/d1/**"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
