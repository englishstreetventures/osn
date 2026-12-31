import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, test } from "vitest";

const packageDir = fileURLToPath(new URL("..", import.meta.url));

const RUN_TIMEOUT_MS = 60_000;

type Script = "state:check" | "state:bootstrap";

const NO_CREDENTIALS = "Cloudflare CI credentials not found";

const DISCOVERY_FAILURES = [
  "Unknown state backend",
  "Skipping @alchemy.run/cloudflare",
  "Could not load cloudflare",
  "Could not import a provider module",
  "both contribute a state store",
];

const OPTIONAL_RECORD = "Cannot use `Schema.optionalKey`";

interface Run {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly output: string;
}

const runs = new Map<Script, Promise<Run>>();

function run(script: Script): Promise<Run> {
  const started = runs.get(script);
  if (started !== undefined) return started;
  const outcome = spawnScript(script);
  runs.set(script, outcome);
  return outcome;
}

async function spawnScript(script: Script): Promise<Run> {
  const envFiles = readdirSync(packageDir).filter((name) => name.startsWith(".env"));
  if (envFiles.length > 0) {
    throw new Error(
      `${envFiles.join(", ")} in ${packageDir}: Bun loads it into the script's environment, so this test will not run Alchemy while it is there`,
    );
  }
  const dir = mkdtempSync(join(tmpdir(), "state-cli-"));
  try {
    const home = join(dir, "home");
    mkdirSync(home);
    const emptyEnv = join(dir, "empty.env");
    writeFileSync(emptyEnv, "");
    const child = Bun.spawn(
      ["bun", "--no-env-file", "run", "--cwd", packageDir, script, "--", "--env-file", emptyEnv],
      {
        cwd: dir,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: home,
          DO_NOT_TRACK: "1",
          CLOUDFLARE_ACCOUNT_ID: "0".repeat(32),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, RUN_TIMEOUT_MS);
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    clearTimeout(timer);
    return { exitCode: child.exitCode, timedOut, output: `${stdout}${stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(async () => {
  await Promise.all([run("state:check"), run("state:bootstrap")]);
}, 2 * RUN_TIMEOUT_MS);

describe("state:check with no credentials", () => {
  test("SC1: stops at the missing Cloudflare token and fails", async () => {
    const { exitCode, output } = await run("state:check");
    expect(output).toContain(NO_CREDENTIALS);
    expect(exitCode).not.toBe(0);
  });

  test("SC2: finds the Cloudflare state backend and loads its provider", async () => {
    const { output } = await run("state:check");
    for (const failure of DISCOVERY_FAILURES) expect(output).not.toContain(failure);
  });

  test("SC3: loads no module that Effect refuses", async () => {
    expect((await run("state:check")).output).not.toContain(OPTIONAL_RECORD);
  });

  test("SC4: finishes inside the timeout", async () => {
    expect((await run("state:check")).timedOut).toBe(false);
  });
});

describe("state:bootstrap with no credentials", () => {
  test("SC5: runs the current bootstrap command and stops at the missing Cloudflare token", async () => {
    const { exitCode, output, timedOut } = await run("state:bootstrap");
    expect(timedOut).toBe(false);
    expect(output).not.toContain("has been moved");
    expect(output).not.toContain(OPTIONAL_RECORD);
    for (const failure of DISCOVERY_FAILURES) expect(output).not.toContain(failure);
    expect(output).toContain(NO_CREDENTIALS);
    expect(exitCode).not.toBe(0);
  });
});

const TREE_PACKAGE = /^(alchemy|@alchemy\.run\/[^/]+|@distilled\.cloud\/[^/]+)$/;

const TREE_ROOTS = ["alchemy", "@alchemy.run/cloudflare"];

const MODULE_FILE = /\.(?:[cm]?[jt]s|tsx)$/;

const EFFECT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']((effect|@effect\/[\w.-]+)(?:\/[^"']*)?)["']/gm;

function packageDirFrom(name: string, fromDir: string): string | undefined {
  for (let current = fromDir; ; current = dirname(current)) {
    const manifest = join(current, "node_modules", name, "package.json");
    if (existsSync(manifest)) return realpathSync(dirname(manifest));
    if (dirname(current) === current) return undefined;
  }
}

type TreeManifest = {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
};

function treePackages(): string[] {
  const found = new Set<string>();
  const pending = TREE_ROOTS.map((name) => {
    const dir = packageDirFrom(name, packageDir);
    if (dir === undefined) throw new Error(`${name} is not installed in ${packageDir}`);
    return dir;
  });
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    if (found.has(dir)) continue;
    found.add(dir);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as TreeManifest;
    const names = Object.keys({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    }).filter((name) => TREE_PACKAGE.test(name));
    for (const name of names) {
      const next = packageDirFrom(name, dir);
      if (next !== undefined) pending.push(next);
    }
  }
  return [...found].toSorted();
}

function moduleFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => MODULE_FILE.test(path) && !path.split("/").includes("node_modules"))
    .map((path) => join(dir, path));
}

describe("the installed Alchemy tree", () => {
  test("SC6: every Effect module its packages name, in any copy or declaration, exists in the installed Effect", () => {
    const packages = treePackages();
    const provider = packageDirFrom("@alchemy.run/cloudflare", packageDir) ?? "";
    expect(packages).toEqual(
      expect.arrayContaining(
        ["@distilled.cloud/cloudflare", "@distilled.cloud/core"].map((name) =>
          packageDirFrom(name, provider),
        ),
      ),
    );
    const missing: string[] = [];
    let checked = 0;
    for (const dir of packages) {
      const installed = new Map<string, boolean>();
      const resolves = new Map<string, boolean>();
      const isInstalled = (name: string): boolean => {
        let known = installed.get(name);
        if (known === undefined) {
          known = name === "effect" || packageDirFrom(name, dir) !== undefined;
          installed.set(name, known);
        }
        return known;
      };
      const resolvesFrom = (specifier: string): boolean => {
        let known = resolves.get(specifier);
        if (known === undefined) {
          try {
            Bun.resolveSync(specifier, dir);
            known = true;
          } catch {
            known = false;
          }
          resolves.set(specifier, known);
        }
        return known;
      };
      for (const file of moduleFiles(dir)) {
        for (const match of readFileSync(file, "utf8").matchAll(EFFECT_SPECIFIER)) {
          const specifier = match[1] ?? "";
          if (!isInstalled(match[2] ?? "")) continue;
          checked += 1;
          if (!resolvesFrom(specifier))
            missing.push(`${relative(dirname(dir), file)}: ${specifier}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

const providerDir = (): string => {
  const dir = packageDirFrom("@alchemy.run/cloudflare", packageDir);
  if (dir === undefined)
    throw new Error(`@alchemy.run/cloudflare is not installed in ${packageDir}`);
  return dir;
};

const awsSdkDir = (): string => {
  const dir = packageDirFrom("@distilled.cloud/aws", providerDir());
  if (dir === undefined) throw new Error("the provider reaches no @distilled.cloud/aws");
  return dir;
};

const s3ClientDir = (): string => {
  const dir = packageDirFrom("@distilled.cloud/s3", awsSdkDir());
  if (dir === undefined) throw new Error("the AWS SDK reaches no @distilled.cloud/s3");
  return dir;
};

const AWS_SPECIFIER = /["']@distilled\.cloud\/aws(?:\/([^"']*))?["']/g;

const S3_CLIENT_SPECIFIER = /["']@distilled\.cloud\/(?:s3|cloudflare\/layer-s3)(?:\/[^"']*)?["']/;

const S3_NAMESPACE =
  /\bimport\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*["']@distilled\.cloud\/aws\/s3["']/g;

const S3_OPERATIONS = ["abortMultipartUpload", "listMultipartUploads"];

const MULTIPART_COPIES = [
  "lib/R2/internal/MultipartUploads.js",
  "src/R2/internal/MultipartUploads.ts",
];

const IMPORT_LINE = /^import\b[^;]*;$/gm;

function runnableCode(file: string): { readonly imports: string; readonly body: string } {
  const code = new Bun.Transpiler({ loader: file.endsWith(".ts") ? "ts" : "js" }).transformSync(
    readFileSync(file, "utf8"),
  );
  return {
    imports: (code.match(IMPORT_LINE) ?? []).join("\n"),
    body: code.replace(IMPORT_LINE, ""),
  };
}

const MULTIPART_RUN = join(packageDir, "tests", "support", "r2-multipart-abort.ts");

describe("the AWS SDK in the installed Alchemy tree", () => {
  test("SC7: only the provider's multipart-upload module names the AWS SDK, it runs two S3 operations, and no Alchemy module names the S3 client under it", () => {
    const sdk = new Set([awsSdkDir(), s3ClientDir()]);
    const naming: string[] = [];
    const namingS3: string[] = [];
    for (const dir of treePackages()) {
      if (sdk.has(dir)) continue;
      const { name } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        readonly name: string;
      };
      for (const file of moduleFiles(dir)) {
        if (/\.d\.[cm]?ts$/.test(file)) continue;
        const text = readFileSync(file, "utf8");
        if (text.match(AWS_SPECIFIER) !== null) naming.push(`${name}/${relative(dir, file)}`);
        if (!name.startsWith("@distilled.cloud/") && S3_CLIENT_SPECIFIER.test(text)) {
          namingS3.push(`${name}/${relative(dir, file)}`);
        }
      }
    }
    expect(naming.toSorted()).toEqual(
      MULTIPART_COPIES.map((copy) => `@alchemy.run/cloudflare/${copy}`),
    );
    expect(namingS3).toEqual([]);

    for (const copy of MULTIPART_COPIES) {
      const { imports, body } = runnableCode(join(providerDir(), copy));
      expect({ [copy]: body.match(AWS_SPECIFIER) }).toEqual({ [copy]: null });
      const subpaths = [...imports.matchAll(AWS_SPECIFIER)].map((match) => match[1] ?? "");
      expect({ [copy]: subpaths.toSorted() }).toEqual({
        [copy]: ["Credentials", "Endpoint", "s3"],
      });
      const namespaces = [...imports.matchAll(S3_NAMESPACE)].map((match) => match[1] ?? "");
      expect({ [copy]: namespaces.length }).toEqual({ [copy]: 1 });
      const [namespace = ""] = namespaces;
      const uses = [
        ...body.matchAll(
          new RegExp(
            String.raw`(?<![\w$.])${namespace}(?![\w$])(?:\s*\.\s*([A-Za-z_$][\w$]*))?`,
            "g",
          ),
        ),
      ];
      expect({ [copy]: uses.filter((use) => use[1] === undefined).map((use) => use[0]) }).toEqual({
        [copy]: [],
      });
      expect({ [copy]: [...new Set(uses.map((use) => use[1]))].toSorted() }).toEqual({
        [copy]: S3_OPERATIONS,
      });
    }
  });

  test.each(MULTIPART_COPIES)(
    "SC8: %s lists and aborts an R2 bucket's multipart uploads through the AWS SDK Bun loads, on the installed Effect",
    async (copy) => {
      const dir = mkdtempSync(join(tmpdir(), "r2-multipart-"));
      let stdout: string;
      try {
        const child = Bun.spawn(["bun", "--no-env-file", MULTIPART_RUN, providerDir(), copy], {
          cwd: dir,
          env: { PATH: process.env.PATH ?? "", HOME: dir, DO_NOT_TRACK: "1" },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [out, stderr] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        expect({ exitCode: child.exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
        stdout = out;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      const { result, requests, loaded } = JSON.parse(stdout) as {
        readonly result: unknown;
        readonly requests: readonly string[];
        readonly loaded: readonly string[];
      };
      expect(result).toEqual({ aborted: 1 });
      expect(requests.filter((request) => !request.includes("/tokens/verify"))).toEqual([
        expect.stringMatching(/^GET \/cire-assets-dev\?.*uploads/),
        expect.stringMatching(
          /^DELETE \/cire-assets-dev\/weddings\/w1\/cover\.jpg\?.*uploadId=upload-1/,
        ),
      ]);
      expect(loaded).toContain(join(providerDir(), copy));
      const sdk = awsSdkDir();
      const sdkFiles = loaded
        .filter((file) => file.startsWith(`${sdk}/`))
        .map((file) => relative(sdk, file));
      expect(sdkFiles.filter((file) => /^(?:src|lib)\/services/.test(file))).toEqual([
        "src/services/s3.ts",
      ]);
      expect(sdkFiles.filter((file) => file.startsWith("lib/"))).toEqual([]);
    },
  );
});
