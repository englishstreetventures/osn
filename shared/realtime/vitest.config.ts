import solid from "@solidjs/vite-plugin";
import { configDefaults, defineConfig } from "vitest/config";

const SUFFIXED = [
  "tests/**/*.dom.test.ts",
  "tests/**/*.jsdom.test.ts",
  "tests/**/*.node.test.ts",
  "tests/**/*.browser.test.ts",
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
          include: ["tests/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "tests/d1/**", ...SUFFIXED],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-dom",
          environment: "happy-dom",
          include: ["tests/**/*.dom.test.ts"],
          exclude: [...configDefaults.exclude, "tests/d1/**", ...except("tests/**/*.dom.test.ts")],
        },
      },
      {
        extends: true,
        test: {
          name: "unit-node",
          environment: "node",
          include: ["tests/**/*.node.test.ts"],
          exclude: [...configDefaults.exclude, "tests/d1/**", ...except("tests/**/*.node.test.ts")],
        },
      },
    ],
  },
});
