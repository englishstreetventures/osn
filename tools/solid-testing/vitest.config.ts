import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// The `no-jest-dom` marker stops `@solidjs/vite-plugin` prepending a DOM matcher
// library these tests never use (`scripts/check-jest-dom-markers.sh`).
export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
