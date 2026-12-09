import solidPlugin from "@solidjs/vite-plugin";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solidPlugin()],
  test: {
    environment: "jsdom",
    transformMode: { web: [/\.[jt]sx?$/] },
    passWithNoTests: true,
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [
            ...configDefaults.exclude,
            "**/*.browser.test.{ts,tsx}",
            "**/*.dom.test.{ts,tsx}",
            "**/*.jsdom.test.{ts,tsx}",
            "**/*.node.test.{ts,tsx}",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-node",
          environment: "node",
          include: ["**/*.node.test.{ts,tsx}"],
        },
      },
    ],
  },
});
