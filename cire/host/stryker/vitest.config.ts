import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import base from "../vitest.config.ts";

const projects = base.test?.projects?.filter((project) => {
  if (typeof project !== "object" || !("test" in project)) return true;
  const name = project.test?.name;
  return typeof name !== "string" || !name.startsWith("browser");
});

for (const project of projects ?? []) {
  if (typeof project === "object" && "test" in project && project.test) {
    project.test.env = { ...project.test.env, CIRE_MUTATION_RUN: "1" };
  }
}

export default defineConfig({
  ...base,
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: { ...base.test, projects },
});
