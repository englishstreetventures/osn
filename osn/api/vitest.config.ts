import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { configDefaults, defineConfig } from "vitest/config";

const INCLUDE = "tests/**/*.test.ts";
const EXCLUDE = [...configDefaults.exclude, "**/dist/**", "tests/d1/**", "tests/laws/**"];

const LAWS = "tests/laws/**/*.test.ts";

const REPLACES_MODULES = /\bvi\.(?:doMock|mock|resetModules)\(/;
const root = import.meta.dirname;
const replacing = globSync(INCLUDE, {
  cwd: root,
  exclude: ["tests/d1/**", "tests/laws/**"],
}).filter((file) => REPLACES_MODULES.test(readFileSync(join(root, file), "utf8")));

const setupFiles = ["./tests/setup/reset-between-files.ts"];

export default defineConfig({
  test: {
    environment: "node",
    setupFiles,
    projects: [
      {
        extends: true,
        test: {
          name: "shared",
          isolate: false,
          include: [INCLUDE],
          exclude: [...EXCLUDE, ...replacing],
        },
      },
      ...(replacing.length > 0
        ? [{ extends: true, test: { name: "isolated", include: replacing, exclude: EXCLUDE } }]
        : []),
      { extends: true, test: { name: "laws", include: [LAWS] } },
    ],
  },
});
