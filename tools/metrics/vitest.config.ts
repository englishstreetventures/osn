import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  resolve: { dedupe: ["solid-js", "solid-js/web", "solid-js/store"] },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
