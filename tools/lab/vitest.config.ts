import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

const SUFFIXES = ["dom", "jsdom", "node", "browser"] as const;

const excludeSuffixesBut = (own?: (typeof SUFFIXES)[number]) => [
  "**/node_modules/**",
  "**/dist/**",
  ...SUFFIXES.filter((suffix) => suffix !== own).map((suffix) => `**/*.${suffix}.test.{ts,tsx}`),
];

export default defineConfig({
  plugins: [solid()],
  resolve: { dedupe: ["solid-js", "@solidjs/web"] },
  test: {
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: excludeSuffixesBut(),
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          server: { deps: { inline: [/[\\/]node_modules[\\/]@solid-primitives[\\/]/] } },
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: excludeSuffixesBut("dom"),
        },
      },
      {
        extends: true,
        test: {
          name: "unit-node",
          environment: "node",
          include: ["tests/**/*.node.test.{ts,tsx}"],
          exclude: excludeSuffixesBut("node"),
        },
      },
    ],
  },
});
