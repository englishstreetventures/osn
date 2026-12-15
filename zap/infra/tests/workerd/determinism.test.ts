import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { beforeAll, expect, test } from "vitest";

import { buildZapApi, type BuiltWorker } from "./build";

const INFRA = resolve(import.meta.dirname, "../..");
const ARTIFACTS = join(INFRA, "e2e-artifacts");
const REPO = resolve(INFRA, "../..");

function bytesOf(outdir: string, modules: readonly string[]): string[] {
  return modules.map((module) => readFileSync(join(outdir, module), "utf8"));
}

let first: { readonly dir: string; readonly built: BuiltWorker };
let second: { readonly dir: string; readonly built: BuiltWorker };

beforeAll(() => {
  const a = join(ARTIFACTS, "bundle-k13-a");
  const b = join(ARTIFACTS, "bundle-k13-b");
  first = { dir: a, built: buildZapApi("production", a, { twice: true }) };
  second = { dir: b, built: buildZapApi("production", b) };
}, 300_000);

const codeOf = (build: { readonly dir: string; readonly built: BuiltWorker }): string[] =>
  bytesOf(
    build.dir,
    build.built.modules.filter((module) => !module.endsWith(".map")),
  );

test("K13: two builds in one process and a third in another give the same bytes, and no emitted module names a path on this machine", () => {
  const code = codeOf(first);
  expect(codeOf(second)).toEqual(code);
  for (const text of code) {
    for (const machinePath of [REPO, "/Users/", "/home/"]) expect(text).not.toContain(machinePath);
  }
});
