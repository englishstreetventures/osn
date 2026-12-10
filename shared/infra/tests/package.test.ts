import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { SECRET_INVENTORY } from "../src/secrets/inventory";
import config, { D1_TIER, READS_REPO, RUNS_ALCHEMY } from "../vitest.config";
import { ASSET_SITES, SOURCES } from "./support/asset-sites";

const AUDITED_ALCHEMY = "2.0.0-beta.85";

const ALCHEMY_PACKAGES = ["alchemy", "@alchemy.run/cloudflare"];

const PINNED = [
  "alchemy",
  "@alchemy.run/cloudflare",
  "effect",
  "@effect/platform-bun",
  "@effect/platform-node",
];

type Manifest = {
  readonly name?: string;
  readonly version?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly alchemy?: { readonly contributes?: readonly string[] };
};

const readManifest = (path: string): Manifest => JSON.parse(readFileSync(path, "utf8")) as Manifest;

function installed(
  name: string,
  fromDir: string,
): { readonly dir: string; readonly manifest: Manifest } {
  let dir = dirname(createRequire(join(fromDir, "index.js")).resolve(name));
  for (;;) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      const manifest = readManifest(candidate);
      if (manifest.name === name) return { dir, manifest };
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`no package.json for ${name} above ${fromDir}`);
    dir = parent;
  }
}

const packageDir = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = join(packageDir, "..", "..");
const own = readManifest(join(packageDir, "package.json"));

const stackDirs = readdirSync(repoRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(repoRoot, entry.name, "infra"))
  .filter((dir) => dir !== join(packageDir) && existsSync(join(dir, "package.json")));

const alchemyDirs = [join(packageDir), ...stackDirs];

const named = (dir: string): string => relative(repoRoot, dir);

function dependencyManifest(dir: string, name: string): Manifest | undefined {
  for (let current = dir; ; current = dirname(current)) {
    const candidate = join(current, "node_modules", name, "package.json");
    if (existsSync(candidate)) return readManifest(candidate);
    if (dirname(current) === current) return undefined;
  }
}

function providerPackages(dir: string): string[] {
  const names = new Set<string>();
  for (let current = dir; ; current = dirname(current)) {
    const manifestPath = join(current, "package.json");
    if (existsSync(manifestPath)) {
      const manifest = readManifest(manifestPath);
      for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
        names.add(name);
      }
    }
    const scope = join(current, "node_modules", "@alchemy.run");
    if (existsSync(scope))
      for (const entry of readdirSync(scope)) names.add(`@alchemy.run/${entry}`);
    if (dirname(current) === current) break;
  }
  return [...names]
    .filter((name) => (dependencyManifest(dir, name)?.alchemy?.contributes ?? []).length > 0)
    .toSorted();
}

describe("pinned Alchemy", () => {
  test("declares and installs the audited release of Alchemy and its Cloudflare provider", () => {
    for (const name of ALCHEMY_PACKAGES) {
      expect({ [name]: own.dependencies?.[name] }).toEqual({ [name]: AUDITED_ALCHEMY });
      expect({ [name]: installed(name, packageDir).manifest.version }).toEqual({
        [name]: AUDITED_ALCHEMY,
      });
    }
  });

  test("in this package and every stack, the Alchemy CLI and the Cloudflare provider it loads share one installed Alchemy", () => {
    for (const dir of alchemyDirs) {
      const cli = realpathSync(installed("alchemy", dir).dir);
      const provider = realpathSync(installed("@alchemy.run/cloudflare", dir).dir);
      expect({ [named(dir)]: realpathSync(installed("alchemy", provider).dir) }).toEqual({
        [named(dir)]: cli,
      });
      expect({
        [named(dir)]: realpathSync(join(dir, "node_modules", ".bin", "alchemy")),
      }).toEqual({ [named(dir)]: join(cli, "bin", "cli.js") });
    }
  });

  test("the lockfile resolves exactly one Effect, one Alchemy and one Cloudflare provider, the ones this package pins", () => {
    const lock = readFileSync(join(repoRoot, "bun.lock"), "utf8");
    for (const name of ["effect", ...ALCHEMY_PACKAGES]) {
      const literal = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      const versions = new Set(
        [...lock.matchAll(new RegExp(`"${literal}@([^"]+)"`, "g"))].map((match) => match[1]),
      );
      expect({ [name]: [...versions] }).toEqual({ [name]: [own.dependencies?.[name]] });
    }
  });

  test("the lockfile resolves every @effect/* package at the Effect version this package pins", () => {
    const lock = readFileSync(join(repoRoot, "bun.lock"), "utf8");
    const resolved = [...lock.matchAll(/"(@effect\/[\w.-]+)@([^"]+)"/g)].map(
      ([, name, version]) => `${name}@${version}`,
    );
    expect(resolved.length).toBeGreaterThan(0);
    expect(
      new Set(resolved.filter((entry) => !entry.endsWith(`@${own.dependencies?.effect}`))),
    ).toEqual(new Set());
  });

  test("the lockfile resolves neither of the provider's optional Alchemy peers", () => {
    const lock = readFileSync(join(repoRoot, "bun.lock"), "utf8");
    const barred = ["@alchemy.run/frontend-frameworks", "@alchemy.run/domain"];
    expect(barred.filter((name) => lock.includes(`"${name}@`))).toEqual([]);
  });

  test("the lockfile resolves one @distilled.cloud/aws, the one the provider pins, and nothing else depends on it", () => {
    type Declared = {
      readonly [
        field in "dependencies" | "devDependencies" | "peerDependencies" | "optionalDependencies"
      ]?: Readonly<Record<string, string>>;
    };
    const lock = Bun.JSONC.parse(readFileSync(join(repoRoot, "bun.lock"), "utf8")) as {
      readonly workspaces: Readonly<Record<string, Declared>>;
      readonly packages: Readonly<Record<string, readonly [string, string?, Declared?]>>;
    };
    const SDK = "@distilled.cloud/aws";
    const names = (declared: Declared): string[] =>
      Object.keys({
        ...declared.dependencies,
        ...declared.devDependencies,
        ...declared.peerDependencies,
        ...declared.optionalDependencies,
      });
    const entries = Object.values(lock.packages);
    const provider = `@alchemy.run/cloudflare@${AUDITED_ALCHEMY}`;
    expect(
      entries.filter(([, , meta]) => names(meta ?? {}).includes(SDK)).map(([id]) => id),
    ).toEqual([provider]);
    expect(
      Object.entries(lock.workspaces)
        .filter(([, workspace]) => names(workspace).includes(SDK))
        .map(([dir]) => dir),
    ).toEqual([]);
    const pinned = entries.find(([id]) => id === provider)?.[2]?.dependencies?.[SDK];
    expect(entries.filter(([id]) => id.startsWith(`${SDK}@`)).map(([id]) => id)).toEqual([
      `${SDK}@${pinned}`,
    ]);
  });

  test("Alchemy's CLI, started in this package or any stack, imports exactly one provider package, @alchemy.run/cloudflare", () => {
    expect(stackDirs.length).toBeGreaterThan(0);
    for (const dir of alchemyDirs) {
      expect({ [named(dir)]: providerPackages(dir) }).toEqual({
        [named(dir)]: ["@alchemy.run/cloudflare"],
      });
    }
  });

  test("every stack package pins Alchemy, its Cloudflare provider, Effect and both platform packages at this package's versions", () => {
    expect(stackDirs.length).toBeGreaterThan(0);
    for (const dir of stackDirs) {
      const stack = readManifest(join(dir, "package.json"));
      for (const name of PINNED) {
        expect({ [`${stack.name} ${name}`]: stack.dependencies?.[name] }).toEqual({
          [`${stack.name} ${name}`]: own.dependencies?.[name],
        });
      }
    }
  });
});

type Project = {
  readonly test: {
    readonly name: string;
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
  };
};

type Turbo = {
  readonly tasks: Readonly<
    Record<string, { readonly inputs?: readonly string[]; readonly dependsOn?: readonly string[] }>
  >;
};

const packageTurbo = (): Turbo =>
  Bun.JSONC.parse(readFileSync(join(packageDir, "turbo.json"), "utf8")) as Turbo;

describe("the vitest projects", () => {
  test("the repo project holds exactly the test files whose paths climb above this package, and the alchemy project exactly those that run one of its Alchemy scripts", () => {
    const files = readdirSync(join(packageDir, "tests"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".test.ts"))
      .map((path) => `tests/${path}`)
      .filter((file) => !D1_TIER.includes(file));
    const climbs = (file: string): boolean => {
      const source = readFileSync(join(packageDir, file), "utf8");
      const depth = file.split("/").length - 1;
      const ups = [...source.matchAll(/new URL\(\s*["'`]((?:\.\.\/)+)/g)].map(
        (match) => (match[1] ?? "").length / 3,
      );
      return ups.some((up) => up > depth) || /join\(packageDir,\s*"\.\.",\s*"\.\."/.test(source);
    };
    const supportOf = (file: string): string[] =>
      [
        ...readFileSync(join(packageDir, file), "utf8").matchAll(/from "\.\/support\/([\w-]+)"/g),
      ].map((match) => `tests/support/${match[1]}.ts`);
    const alchemyScripts = Object.entries(own.scripts ?? {})
      .filter(([, command]) => /\balchemy\s/.test(command))
      .map(([name]) => name);
    const runsAlchemy = (file: string): boolean => {
      const source = readFileSync(join(packageDir, file), "utf8");
      return alchemyScripts.some((name) => source.includes(`"${name}"`));
    };
    const reading = files.filter((file) => climbs(file) || supportOf(file).some(climbs));
    const running = files.filter(runsAlchemy);
    expect(running.filter((file) => reading.includes(file))).toEqual([]);
    expect(reading.toSorted()).toEqual(READS_REPO.toSorted());
    expect(running.toSorted()).toEqual(RUNS_ALCHEMY.toSorted());
  });

  test("each test file runs in exactly one project: package, repo, alchemy or d1", () => {
    const projects = (config.test?.projects ?? []) as unknown as readonly Project[];
    const byName = Object.fromEntries(projects.map((project) => [project.test.name, project.test]));
    expect(Object.keys(byName).toSorted()).toEqual(["alchemy", "d1", "package", "repo"]);
    expect(byName.package?.include).toEqual(["tests/**/*.test.ts"]);
    expect([...(byName.package?.exclude ?? [])].toSorted()).toEqual(
      [...READS_REPO, ...RUNS_ALCHEMY, ...D1_TIER].toSorted(),
    );
    expect([...(byName.repo?.include ?? [])].toSorted()).toEqual(READS_REPO.toSorted());
    expect([...(byName.alchemy?.include ?? [])].toSorted()).toEqual(RUNS_ALCHEMY.toSorted());
    expect([...(byName.d1?.include ?? [])].toSorted()).toEqual(D1_TIER.toSorted());
  });

  test("the D1 tier runs only under test:d1, and reruns when a migration, a Wrangler config or a stack's migration sources change", () => {
    expect(own.scripts?.["test:d1"]).toBe("INFRA_D1_TIER=1 bunx --bun vitest run --project d1");
    const task = (packageTurbo().tasks["test:d1"] ?? {}) as {
      readonly inputs?: readonly string[];
      readonly outputs?: readonly string[];
    };
    for (const input of [
      "$TURBO_DEFAULT$",
      "$TURBO_ROOT$/bun.lock",
      "$TURBO_ROOT$/patches/**",
      "$TURBO_ROOT$/cire/db/migrations/**",
      "$TURBO_ROOT$/cire/db/migrations-archive/**",
      "$TURBO_ROOT$/osn/db/drizzle/**",
      "$TURBO_ROOT$/zap/db/drizzle/**",
      "$TURBO_ROOT$/shared/billing-worker/migrations/**",
      "$TURBO_ROOT$/cire/api/wrangler.toml",
      "$TURBO_ROOT$/osn/api/wrangler.toml",
      "$TURBO_ROOT$/zap/api/wrangler.toml",
      "$TURBO_ROOT$/cire/infra/src/declaration.ts",
      "$TURBO_ROOT$/musubi/infra/src/declaration.ts",
      "$TURBO_ROOT$/zap/infra/src/declaration.ts",
    ]) {
      expect(task.inputs).toContain(input);
    }
    expect(task.outputs).toEqual(["d1-artifacts/**"]);
  });
});

describe("the repo project's cache", () => {
  test("PK1: every asset site's public directory, every stack declaration, and the source every Worker's secrets are read from, is a test:repo input", () => {
    const inputs = packageTurbo().tasks["test:repo"]?.inputs ?? [];
    expect(ASSET_SITES.length).toBeGreaterThan(0);
    for (const { publicDir } of ASSET_SITES)
      expect(inputs).toContain(`$TURBO_ROOT$/${publicDir}/**`);
    expect(SOURCES.length).toBeGreaterThan(0);
    for (const source of SOURCES) expect(inputs).toContain(`$TURBO_ROOT$/${source}`);
    expect(SECRET_INVENTORY.length).toBeGreaterThan(0);
    for (const { sourceDir } of SECRET_INVENTORY)
      expect(inputs).toContain(`$TURBO_ROOT$/${sourceDir}/**`);
  });
});

describe("the alchemy project's cache", () => {
  test("turbo's test task runs test:alchemy, which reruns whenever the installed Alchemy tree or this package can change", () => {
    const { tasks } = packageTurbo();
    expect(tasks.test?.dependsOn).toEqual(expect.arrayContaining(["test:repo", "test:alchemy"]));
    expect(own.scripts?.["test:alchemy"]).toBe("bunx --bun vitest run --project alchemy");
    const inputs = tasks["test:alchemy"]?.inputs ?? [];
    for (const input of [
      "$TURBO_DEFAULT$",
      "$TURBO_ROOT$/bun.lock",
      "$TURBO_ROOT$/package.json",
      "$TURBO_ROOT$/bunfig.toml",
      "$TURBO_ROOT$/patches/**",
      "$TURBO_ROOT$/.bun-version",
    ]) {
      expect(inputs).toContain(input);
    }
  });
});
