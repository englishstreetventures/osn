import solid from "@solidjs/vite-plugin";
import { configDefaults, defineConfig } from "vitest/config";

const SUFFIXED = [
  "tests/**/*.dom.test.{ts,tsx}",
  "tests/**/*.jsdom.test.{ts,tsx}",
  "tests/**/*.node.test.{ts,tsx}",
  "tests/**/*.browser.test.{ts,tsx}",
];

const except = (own: string) => SUFFIXED.filter((pattern) => pattern !== own);

export default defineConfig({
  plugins: [solid()],
  test: {
    setupFiles: ["../../shared/test-config/no-jest-dom.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          // WARNING: "node" here makes @solidjs/vite-plugin compile Solid for the server, where effects never re-run.
          environment: "happy-dom",
          include: ["tests/**/*.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...SUFFIXED],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: ["tests/**/*.dom.test.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...except("tests/**/*.dom.test.{ts,tsx}")],
        },
      },
    ],
  },
});
