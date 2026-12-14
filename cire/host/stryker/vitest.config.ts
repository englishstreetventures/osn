import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import base from "../vitest.config.ts";

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    ...base.test,
    projects: base.test?.projects?.filter((project) => {
      if (typeof project !== "object" || !("test" in project)) return true;
      const name = project.test?.name;
      return typeof name !== "string" || !name.startsWith("browser");
    }),
  },
});
