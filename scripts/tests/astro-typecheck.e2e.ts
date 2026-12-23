import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname;
const SCRIPT = join(ROOT, "scripts/astro-typecheck.ts");
const ARTIFACT = join(ROOT, "test-artifacts/astro-typecheck.json");
const MAPPERS = [{ package: "@astrojs/ts-content-mapper", extensions: [".astro"] }];

setDefaultTimeout(30_000);

const runs: { page: string[]; stdout: string[]; stderr: string[]; exitCode: number }[] = [];
let site: string;

afterAll(async () => {
  await mkdir(join(ROOT, "test-artifacts"), { recursive: true });
  await writeFile(ARTIFACT, `${JSON.stringify(runs, null, 2)}\n`);
});

function recorded(text: string): string[] {
  return text
    .replaceAll(ROOT, "<root>/")
    .replaceAll(site, "<site>")
    .replace(/\[[\d.]+m?s\]/g, "[<time>]")
    .trimEnd()
    .split("\n");
}

beforeEach(async () => {
  site = await realpath(await mkdtemp(join(tmpdir(), "astro-typecheck-")));
  await mkdir(join(site, "src"));
  await mkdir(join(site, "bin"));
  await symlink(join(ROOT, "pulse/landing/node_modules"), join(site, "node_modules"));
  await writeFile(
    join(site, "package.json"),
    JSON.stringify({ name: "fixture", scripts: { typecheck: `bun "${SCRIPT}"` } }),
  );
  await writeTsconfig({ contentMappers: MAPPERS });
});

afterEach(async () => {
  await rm(site, { recursive: true, force: true });
});

async function writeTsconfig(extra: object): Promise<void> {
  await writeFile(
    join(site, "tsconfig.json"),
    JSON.stringify({
      extends: "@shared/typescript-config/solid.json",
      compilerOptions: {
        lib: ["ES2022", "DOM"],
        jsx: "preserve",
        jsxImportSource: "@solidjs/web",
        types: [],
      },
      include: ["src/**/*"],
      ...extra,
    }),
  );
}

async function writePage(lines: readonly string[]): Promise<void> {
  await writeFile(join(site, "src/page.astro"), `${lines.join("\n")}\n`);
}

async function typecheck(path = process.env.PATH ?? "") {
  const proc = Bun.spawn(["bun", "run", "typecheck"], {
    cwd: site,
    env: { PATH: path, HOME: process.env.HOME ?? "", TMPDIR: tmpdir() },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const page = await readFile(join(site, "src/page.astro"), "utf8");
  runs.push({ page: recorded(page), stdout: recorded(stdout), stderr: recorded(stderr), exitCode });
  return { stdout, stderr, exitCode };
}

const CLEAN = ["---", "const n: number = 1;", "---", "<p>{n}</p>"];

test("a clean site passes under bun check, and the file list is not printed", async () => {
  await writePage(CLEAN);
  const { stdout, stderr, exitCode } = await typecheck();
  expect(stderr).toContain("No type errors");
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

test("errors in the frontmatter, the template and a script each name their .astro line", async () => {
  await writePage([
    "---",
    'const n: number = "frontmatter";',
    "---",
    "<p title={n.nope}>{n}</p>",
    "<script>",
    "  const s: string = 5;",
    "  console.log(s);",
    "</script>",
  ]);
  const { stdout, exitCode } = await typecheck();
  expect(stdout.trimEnd().split("\n")).toEqual([
    "src/page.astro(2,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/page.astro(4,13): error TS2339: Property 'nope' does not exist on type 'number'.",
    "src/page.astro(6,9): error TS2322: Type 'number' is not assignable to type 'string'.",
  ]);
  expect(exitCode).toBe(1);
});

test("a site with no contentMappers fails and names the unchecked file", async () => {
  await writePage(CLEAN);
  await writeFile(join(site, "src/index.ts"), "export const ok = true;\n");
  await writeTsconfig({});
  const { stderr, exitCode } = await typecheck();
  expect(stderr).toContain("0 of 1 .astro files under src/ were type-checked");
  expect(stderr).toContain("not checked: src/page.astro");
  expect(exitCode).toBe(1);
});

test("the mapper starts on the Node that PATH names", async () => {
  await writePage(CLEAN);
  const node = Bun.which("node");
  if (node === null) throw new Error("no node on PATH");
  const log = join(site, "node.log");
  const shim = join(site, "bin/node");
  await writeFile(
    shim,
    `#!/bin/sh\n"${node}" -p '"bun=" + process.versions.bun' >>"${log}"\necho "$@" >>"${log}"\nexec "${node}" "$@"\n`,
  );
  await chmod(shim, 0o755);
  const { exitCode } = await typecheck(`${join(site, "bin")}:${process.env.PATH ?? ""}`);
  expect(exitCode).toBe(0);
  const started = await readFile(log, "utf8");
  expect(started).toContain("bun=undefined");
  expect(started).toContain("server.js");
});
