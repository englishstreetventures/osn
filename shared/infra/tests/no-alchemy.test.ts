import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

const LOADED = `
await import("./src/no-alchemy.ts");
const packages = Object.keys(require.cache).map((path) => path.split("node_modules/").at(-1));
console.log(JSON.stringify(packages));
`;

test("the no-alchemy entry loads no module of Alchemy, its Cloudflare provider or Elysia", () => {
  const run = spawnSync("bun", ["-e", LOADED], { cwd: PACKAGE, encoding: "utf8" });
  expect(run.stderr).toBe("");
  const loaded = JSON.parse(run.stdout) as string[];
  expect(loaded.some((path) => path.startsWith("effect/"))).toBe(true);
  expect(
    loaded.filter((path) => /^(@alchemy\.run|alchemy|@distilled\.cloud|elysia)\//.test(path)),
  ).toEqual([]);
});
