import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// `tests/d1/` boots workerd through Miniflare and imports `bun:test`; only
// `test:d1` runs it. `cloudflare:workers` exists only on workerd: the tests
// that load `src/entry.ts` get the stand-in in `tests/support/`.
export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:workers": fileURLToPath(
        new URL("./tests/support/cloudflare-workers.ts", import.meta.url),
      ),
    },
  },
  test: { environment: "node", include: ["tests/**/*.test.ts"], exclude: ["tests/d1/**"] },
});
