import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { beforeAll, expect, test } from "vitest";

import { buildMusubiWorker, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const REPO = resolve(INFRA, "../..");

interface Build {
  readonly dir: string;
  readonly built: BuiltWorker;
}

let first: Build;
let second: Build;

beforeAll(() => {
  const a = join(ARTIFACTS, "osn-api-k13-a");
  const b = join(ARTIFACTS, "osn-api-k13-b");
  first = { dir: a, built: buildMusubiWorker("OsnApi", "production", a, { twice: true }) };
  second = { dir: b, built: buildMusubiWorker("OsnApi", "production", b) };
}, 600_000);

const codeOf = (build: Build): string[] =>
  build.built.modules
    .filter((module) => !module.endsWith(".map"))
    .map((module) => readFileSync(join(build.dir, module), "utf8"));

test("K13: two builds of osn-api in one process and a third in another give the same bytes, and no emitted module names a path on this machine", () => {
  const code = codeOf(first);
  expect(codeOf(second)).toEqual(code);
  for (const text of code) {
    for (const machinePath of [REPO, "/Users/", "/home/"]) expect(text).not.toContain(machinePath);
  }
});
