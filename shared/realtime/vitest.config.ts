import solid from "vite-plugin-solid";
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
          environment: "node",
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
    ],
  },
});
