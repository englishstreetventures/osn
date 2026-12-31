import { afterEach, expect, test } from "bun:test";
import { dirname, join } from "node:path";

import { solidMutants } from "../src/solid-mutants.ts";

interface Instrumenter {
  instrument(
    files: readonly { name: string; mutate: boolean; content: string }[],
    options: object,
  ): Promise<{
    files: readonly { content: string }[];
    mutants: readonly { id: string; replacement: string }[];
  }>;
}

interface StrykerState {
  activeMutant?: string;
  currentTestId?: string;
  mutantCoverage?: { static: Record<string, number>; perTest: Record<string, object> };
}

const ROOT = join(import.meta.dir, "../../..");

function resolveThrough(from: string, ...packages: string[]): string {
  let at = join(ROOT, from);
  for (const name of packages) at = Bun.resolveSync(name, dirname(at));
  return at;
}

const { Instrumenter } = (await import(
  resolveThrough("package.json", "@stryker-mutator/core", "@stryker-mutator/instrumenter")
)) as { Instrumenter: new (logger: object) => Instrumenter };
const { transform } = (await import(
  resolveThrough("cire/host/package.json", "@solidjs/vite-plugin", "@solidjs/compiler")
)) as { transform: (code: string, options: object) => { code: string } };

const { resolveConfig } = (await import(resolveThrough("cire/host/package.json", "vite"))) as {
  resolveConfig: (
    config: object,
    command: "serve",
  ) => Promise<{ plugins: readonly { name: string }[] }>;
};

interface MutationConfig {
  test: { projects: readonly { plugins: readonly object[]; test: { name: string } }[] };
}

const quiet = { debug() {}, info() {}, warn() {}, error() {}, isDebugEnabled: () => false };

async function instrument(content: string) {
  const { files, mutants } = await new Instrumenter(quiet).instrument(
    [{ name: "/a.tsx", mutate: true, content }],
    { plugins: null, excludedMutations: [], ignorers: [] },
  );
  return { code: files[0]!.content, mutants };
}

function rewritten(code: string, id = "/a.tsx"): string {
  const result = solidMutants().transform(code, id);
  if (!result) throw new Error("left alone");
  return result.code;
}

const compiled = (code: string) => transform(code, { filename: "/a.tsx", generate: "dom" }).code;
const memos = (code: string) => code.match(/_\$memo\(/g)?.length ?? 0;

const state = globalThis as { __stryker__?: StrykerState };

function evaluate(code: string, stryker: StrykerState): unknown {
  state.__stryker__ = stryker;
  return new Function(`${code}\nreturn result;`)();
}

afterEach(() => {
  delete state.__stryker__;
});

test("M1: a mutant in a prop adds no memo, so an onSettled can read the prop", async () => {
  for (const prop of [
    "name={`${id}-mode`}",
    "checked={!isOpen(task())}",
    "label={'Mode'}",
    "checked={isOpen() ? count > 2 : false}",
  ]) {
    const source = `const view = <Part ${prop} />;`;
    const { code, mutants } = await instrument(source);
    expect(mutants.length, prop).toBeGreaterThan(0);
    expect(memos(compiled(source)), prop).toBe(0);
    expect(memos(compiled(code)), `${prop}, without the plugin`).toBeGreaterThan(0);
    expect(memos(compiled(rewritten(code))), prop).toBe(0);
  }
});

const COMPARE = "const at = 2; const result = at <= 2 ? 'in' : 'out';";

test("M2, M5: at module level too, the active mutant and no other changes the result", async () => {
  const { code, mutants } = await instrument(COMPARE);
  const results = (source: string) =>
    [undefined, ...mutants.map(({ id }) => id)].map((activeMutant) =>
      evaluate(source, { activeMutant }),
    );
  expect(results(rewritten(code))).toEqual(results(code));
  expect(new Set(results(code))).toEqual(new Set(["in", "out", ""]));
});

test("M3: each mutant is counted under the test that ran it, as Stryker counts it", async () => {
  const { code, mutants } = await instrument(COMPARE);
  const coverage = (source: string) => {
    const stryker: StrykerState = { currentTestId: "T1" };
    evaluate(source, stryker);
    return stryker.mutantCoverage;
  };
  expect(coverage(rewritten(code))).toEqual(coverage(code));
  expect(code).toMatch(/stryCov_\w+\("\d+", "\d+"/);
  expect(Object.keys(coverage(rewritten(code))!.perTest.T1!).length).toBeGreaterThan(2);
  expect(mutants.length).toBeGreaterThan(2);
});

test("M4: a module with no mutants, or whose file is not .tsx, is left as it is", async () => {
  const { code } = await instrument(COMPARE);
  const { transform: apply } = solidMutants();
  expect(apply("const view = <Part />;", "/a.tsx")).toBeUndefined();
  expect(apply(code, "/a.ts")).toBeUndefined();
  expect(apply(code, "/a.tsx?v=1")).toBeDefined();
});

test("M6: every project of the real configs runs the plugin before Solid's", async () => {
  for (const pkg of ["cire/host", "cire/vendor"]) {
    const root = join(ROOT, pkg);
    const config = (await import(join(root, "stryker/vitest.config.ts"))) as {
      default: MutationConfig;
    };
    const { projects } = config.default.test;
    expect(projects.length, pkg).toBeGreaterThan(2);
    for (const { plugins, test: project } of projects) {
      const resolved = await resolveConfig({ configFile: false, root, plugins }, "serve");
      const names = resolved.plugins.map(({ name }) => name);
      const at = `${pkg} ${project.name}`;
      expect(names, at).toContain("solid-mutants");
      expect(names, at).toContain("solid");
      expect(names.indexOf("solid-mutants"), at).toBeLessThan(names.indexOf("solid"));
    }
  }
});
