import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

const SUFFIXES = ["dom", "jsdom", "node", "browser"] as const;

const excludeSuffixesBut = (own?: (typeof SUFFIXES)[number]) => [
  "**/node_modules/**",
  "**/dist/**",
  ...SUFFIXES.filter((suffix) => suffix !== own).map((suffix) => `**/*.${suffix}.test.{ts,tsx}`),
];

export default defineConfig({
  plugins: [solid()],
  resolve: { dedupe: ["solid-js", "solid-js/web", "solid-js/store"] },
  test: {
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: excludeSuffixesBut(),
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: excludeSuffixesBut("dom"),
        },
      },
    ],
  },
});
