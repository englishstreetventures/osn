import solidPlugin from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solidPlugin()],
  test: {
    environment: "jsdom",
    transformMode: { web: [/\.[jt]sx?$/] },
    passWithNoTests: true,
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
  },
});
