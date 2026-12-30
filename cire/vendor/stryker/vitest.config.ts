import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import { solidMutants } from "../../../tools/stryker/src/solid-mutants.ts";
import base from "../vitest.config.ts";

const projects = base.test?.projects?.filter(
  (project) =>
    typeof project !== "object" || !("test" in project) || project.test?.name !== "browser",
);

for (const project of projects ?? []) {
  if (typeof project === "object" && "test" in project && project.test) {
    project.plugins = [solidMutants(), ...(project.plugins ?? [])];
  }
}

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: { ...base.test, projects },
});
