import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import base from "../vitest.config.ts";

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL("..", import.meta.url)),
  server: { fs: { strict: false } },
  test: {
    ...base.test,
    projects: base.test?.projects?.filter(
      (project) =>
        typeof project !== "object" || !("test" in project) || project.test?.name !== "browser",
    ),
  },
});
