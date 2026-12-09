import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../guard-bundle-size.sh", import.meta.url).pathname;

async function runCli(
  budgetsFile: string,
  budgetsRoot: string,
  ...args: readonly string[]
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const proc = Bun.spawn(["bash", SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...Bun.env,
      BUNDLE_SIZE_BUDGETS_FILE: budgetsFile,
      BUNDLE_SIZE_BUDGETS_ROOT: budgetsRoot,
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

async function gzipSize(path: string): Promise<number> {
  const proc = Bun.spawn(["gzip", "-nc", path], { stdout: "pipe" });
  const [buf] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited]);
  return buf.byteLength;
}

function sourceMapJson(file: string, mappingsLength: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes = crypto.getRandomValues(new Uint8Array(mappingsLength));
  const mappings = Array.from(bytes, (b) => alphabet[b % 64]).join("");
  return JSON.stringify({ version: 3, file, sources: ["../src/entry.ts"], names: [], mappings });
}

async function withFixture(
  budgetsLines: readonly string[],
  run: (opts: {
    readonly pkgDir: string;
    readonly root: string;
    readonly budgetsFile: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const pkgDir = join(root, "fixture-app", "pkg");
    await mkdir(pkgDir, { recursive: true });
    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, budgetsLines.join("\n") + "\n");
    await run({ pkgDir, root, budgetsFile });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("exits 0 when the worker total is under the threshold", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("gzip total");
    expect(stdout).not.toContain("::warning::");
    expect(exitCode).toBe(0);
  });
});

test("warns and exits 0 when the worker total exceeds the threshold", async () => {
  await withFixture(["fixture-app/pkg worker 0"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("::warning::fixture-app/pkg dist/server gzip total");
    expect(stdout).toContain("exceeds the 0 byte guard");
    expect(stdout).not.toContain("::error::");
    expect(exitCode).toBe(0);
  });
});

test("exits non-zero when dist/server is missing", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("is missing");
    expect(exitCode).not.toBe(0);
  });
});

test("exits non-zero when dist/server holds only excluded files", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/wrangler.json"), "{}");

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("holds no deployable files");
    expect(exitCode).not.toBe(0);
  });
});

test("excluding a real source map is load-bearing: counting it would trip the threshold, excluding it does not", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const pkgDir = join(root, "fixture-app", "pkg");
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    const mapPath = join(pkgDir, "dist/server/entry.mjs.map");
    await writeFile(entryPath, "export default 1;\n");
    await writeFile(mapPath, sourceMapJson("entry.mjs", 20000));

    const entrySize = await gzipSize(entryPath);
    const mapSize = await gzipSize(mapPath);
    const threshold = entrySize + Math.floor(mapSize / 2);
    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, `fixture-app/pkg worker ${threshold}\n`);

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(`${entrySize} bytes`);
    expect(stdout).not.toContain("exceeds the");
    expect(exitCode).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prints the source maps' total beside the modules' and passes under Workers Free's 3 MiB", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    const mapPath = join(pkgDir, "dist/server/entry.mjs.map");
    await writeFile(entryPath, "export default 1;\n");
    await writeFile(mapPath, sourceMapJson("entry.mjs", 2000));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(
      `fixture-app/pkg dist/server gzip total: ${await gzipSize(entryPath)} bytes across 1 files`,
    );
    expect(stdout).toContain(
      `fixture-app/pkg dist/server source maps: ${await gzipSize(mapPath)} bytes gzip across 1 files`,
    );
    expect(stdout).not.toContain("::error::");
    expect(exitCode).toBe(0);
  });
});

test("refuses an upload whose modules and source maps together gzip past Workers Free's 3 MiB, though the modules alone are within budget", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    const mapPath = join(pkgDir, "dist/server/entry.mjs.map");
    await writeFile(entryPath, "export default 1;\n");
    await writeFile(mapPath, sourceMapJson("entry.mjs", 4_400_000));
    const entrySize = await gzipSize(entryPath);
    const mapSize = await gzipSize(mapPath);
    expect(entrySize + mapSize).toBeGreaterThan(3_145_728);

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("::error::");
    expect(stdout).toContain("Workers Free");
    expect(stdout).toContain(`${entrySize + mapSize} bytes`);
    expect(stdout).not.toContain("exceeds the");
    expect(exitCode).toBe(1);
  });
});

test("passes an upload of exactly Workers Free's 3 MiB and refuses one byte more", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    const server = join(pkgDir, "dist/server");
    await mkdir(server, { recursive: true });
    const entryPath = join(server, "entry.mjs");
    const mapPath = join(server, "entry.mjs.map");
    const fillerPath = join(server, "filler.bin");
    await writeFile(entryPath, "export default 1;\n");
    await writeFile(mapPath, sourceMapJson("entry.mjs", 3_900_000));
    const fixed = (await gzipSize(entryPath)) + (await gzipSize(mapPath));
    const noise = crypto.getRandomValues(new Uint8Array(400_000));
    const landOn = async (total: number): Promise<number> => {
      let length = total - fixed - 40;
      for (let tries = 0; tries < 20; tries++) {
        // eslint-disable-next-line no-await-in-loop
        await writeFile(fillerPath, noise.subarray(0, length));
        // eslint-disable-next-line no-await-in-loop
        const reached = fixed + (await gzipSize(fillerPath));
        if (reached === total) return reached;
        length += total - reached;
      }
      throw new Error(`no filler length gives an upload of ${total} bytes`);
    };

    expect(await landOn(3_145_728)).toBe(3_145_728);
    const at = await runCli(budgetsFile, root, pkgDir);
    expect(at.stdout).not.toContain("::error::");
    expect(at.exitCode).toBe(0);

    expect(await landOn(3_145_729)).toBe(3_145_729);
    const past = await runCli(budgetsFile, root, pkgDir);
    expect(past.stdout).toContain("Workers Free");
    expect(past.exitCode).toBe(1);
  });
});

test("exits non-zero when dist/client holds a source map", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(pkgDir, "dist/client/_astro"), { recursive: true });
    await writeFile(join(pkgDir, "dist/client/_astro/chunk.js.map"), "{}");

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("dist/client");
    expect(stdout).toContain("source map");
    expect(stdout).toContain("served publicly");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

const INLINE_MAP_BASE64 = btoa(
  JSON.stringify({ version: 3, sources: ["../src/client.ts"], names: [], mappings: "AAAA" }),
);

function withInlineMap(file: string, code: string): string {
  return file.endsWith(".css")
    ? `${code}/*# sourceMappingURL=data:application/json;base64,${INLINE_MAP_BASE64} */\n`
    : `${code}//# sourceMappingURL=data:application/json;charset=utf-8;base64,${INLINE_MAP_BASE64}\n`;
}

test.each([
  ["beside its chunk in dist/_astro", "dist/_astro/client.js.map"],
  ["outside dist/_astro, as a copy from public/ lands", "dist/vendor/lib.js.map"],
  ["named in upper case", "dist/_astro/CLIENT.JS.MAP"],
])("static mode exits non-zero on a source map file %s", async (_where, mapPath) => {
  await withFixture(["fixture-app/pkg static 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/_astro"), { recursive: true });
    await writeFile(join(pkgDir, "dist/_astro/client.js"), "console.log(1);\n");
    await mkdir(join(pkgDir, dirname(mapPath)), { recursive: true });
    await writeFile(join(pkgDir, mapPath), sourceMapJson("client.js", 200));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("::error::fixture-app/pkg dist holds 1 source map");
    expect(stdout).toContain(mapPath);
    expect(stdout).toContain("served publicly");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test.each([
  "dist/_astro/client.js",
  "dist/_astro/client.mjs",
  "dist/_astro/style.css",
  "dist/vendor/lib.js",
])("static mode exits non-zero on an inline source map in %s", async (file) => {
  await withFixture(["fixture-app/pkg static 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/_astro"), { recursive: true });
    await writeFile(join(pkgDir, "dist/_astro/other.js"), "console.log(0);\n");
    await mkdir(join(pkgDir, dirname(file)), { recursive: true });
    await writeFile(join(pkgDir, file), withInlineMap(file, "console.log(1);\n"));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(
      "::error::fixture-app/pkg dist holds 1 file(s) with an inline source map",
    );
    expect(stdout).toContain(file);
    expect(stdout).toContain("served publicly");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("worker mode exits non-zero on an inline source map in dist/client", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(pkgDir, "dist/client/_astro"), { recursive: true });
    const file = "dist/client/_astro/client.js";
    await writeFile(join(pkgDir, file), withInlineMap(file, "console.log(1);\n"));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(
      "::error::fixture-app/pkg dist/client holds 1 file(s) with an inline source map",
    );
    expect(stdout).toContain(file);
    expect(stdout).toContain("served publicly");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("worker mode reads an inline source map through a link in dist/client", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(pkgDir, "dist/client/_astro"), { recursive: true });
    const outside = join(root, "outside.js");
    await writeFile(outside, withInlineMap(outside, "console.log(1);\n"));
    await symlink(outside, join(pkgDir, "dist/client/_astro/linked.js"));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("holds 1 file(s) with an inline source map");
    expect(stdout).toContain("dist/client/_astro/linked.js");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("worker mode exits non-zero on a link in dist/client it cannot read", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(pkgDir, "dist/client/_astro"), { recursive: true });
    await symlink(join(root, "does-not-exist.js"), join(pkgDir, "dist/client/_astro/gone.js"));

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("::error::fixture-app/pkg could not read dist/client/_astro/gone.js");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("static mode passes a clean dist: pages, headers, chunks, styles and fonts, no source map", async () => {
  await withFixture(["fixture-app/pkg static 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/_astro/fonts"), { recursive: true });
    await writeFile(
      join(pkgDir, "dist/index.html"),
      '<!doctype html><script type="module" src="/_astro/client.js"></script>\n',
    );
    await writeFile(join(pkgDir, "dist/_headers"), "/*\n  X-Frame-Options: DENY\n");
    await writeFile(join(pkgDir, "dist/favicon.svg"), "<svg></svg>\n");
    await writeFile(join(pkgDir, "dist/_astro/client.js"), "console.log(1);\n");
    await writeFile(join(pkgDir, "dist/_astro/style.css"), "body{margin:0}\n");
    await writeFile(
      join(pkgDir, "dist/_astro/fonts/inter.woff2"),
      crypto.getRandomValues(new Uint8Array(2000)),
    );

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain("fixture-app/pkg dist/_astro gzip total");
    expect(stdout).not.toContain("::error::");
    expect(exitCode).toBe(0);
  });
});

async function expectMapCounted(mapName: string, mapContent: string | Uint8Array): Promise<void> {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    await writeFile(entryPath, "export default 1;\n");
    const mapPath = join(pkgDir, "dist/server", mapName);
    await writeFile(mapPath, mapContent);

    const expected = (await gzipSize(entryPath)) + (await gzipSize(mapPath));
    const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toBe("");
    expect(stdout).toContain(`gzip total: ${expected} bytes across 2 files`);
    expect(exitCode).toBe(0);
  });
}

test("a *.map with no chunk of the same name beside it is measured, even when it parses as a source map", async () => {
  await expectMapCounted("payload.map", sourceMapJson("payload", 2000));
});

test("a *.map named after a real chunk is measured when its content is not JSON", async () => {
  await expectMapCounted("entry.mjs.map", crypto.getRandomValues(new Uint8Array(2000)));
});

test.each([
  ["an empty object", "{}"],
  ["an array", "[]"],
  ["null", "null"],
  ["an object with no mappings", JSON.stringify({ version: 3, sources: [] })],
  ["an object with no sources", JSON.stringify({ version: 3, mappings: "AAAA" })],
  ["an object with no version", JSON.stringify({ sources: [], mappings: "AAAA" })],
  ["a string version", JSON.stringify({ version: "3", sources: [], mappings: "AAAA" })],
  ["a non-string mappings", JSON.stringify({ version: 3, sources: [], mappings: [1] })],
])(
  "a *.map named after a real chunk is measured when it is JSON but %s, not a source map",
  async (_label, content) => {
    await expectMapCounted("entry.mjs.map", content);
  },
);

test("a real source map beside a chunk whose name holds shell and JS metacharacters is still excluded", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    const chunkName = "weird $(touch pwned) ' \" `x` name.mjs";
    const chunkPath = join(pkgDir, "dist/server", chunkName);
    await writeFile(chunkPath, "export default 1;\n");
    await writeFile(
      join(pkgDir, "dist/server", `${chunkName}.map`),
      sourceMapJson(chunkName, 2000),
    );

    const expected = await gzipSize(chunkPath);
    const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toBe("");
    expect(stdout).toContain(`gzip total: ${expected} bytes across 1 files`);
    expect(exitCode).toBe(0);
    expect(await Bun.file(join(pkgDir, "pwned")).exists()).toBe(false);
    expect(await Bun.file(join(pkgDir, "dist/server/pwned")).exists()).toBe(false);
  });
});

const PATH_WITHOUT_BUN = "/usr/bin:/bin";
test.skipIf(Bun.which("bun", { PATH: PATH_WITHOUT_BUN }) !== null)(
  "worker mode exits non-zero, naming bun, when bun is not on PATH",
  async () => {
    await withFixture(
      ["fixture-app/pkg worker 999999999"],
      async ({ pkgDir, root, budgetsFile }) => {
        await mkdir(join(pkgDir, "dist/server"), { recursive: true });
        await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

        const proc = Bun.spawn(["/bin/bash", SCRIPT, pkgDir], {
          stdout: "pipe",
          stderr: "pipe",
          env: {
            PATH: PATH_WITHOUT_BUN,
            BUNDLE_SIZE_BUDGETS_FILE: budgetsFile,
            BUNDLE_SIZE_BUDGETS_ROOT: root,
          },
        });
        const [stdout, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          proc.exited,
        ]);
        expect(stdout).toContain("bun is not on PATH");
        expect(stdout).not.toContain("gzip total");
        expect(exitCode).not.toBe(0);
      },
    );
  },
);

test("a source-map-shaped *.map beside a directory of the same name is measured", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server/chunks"), { recursive: true });
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    await writeFile(entryPath, "export default 1;\n");
    const mapPath = join(pkgDir, "dist/server/chunks.map");
    await writeFile(mapPath, sourceMapJson("chunks", 2000));

    const expected = (await gzipSize(entryPath)) + (await gzipSize(mapPath));
    const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toBe("");
    expect(stdout).toContain(`gzip total: ${expected} bytes across 2 files`);
    expect(exitCode).toBe(0);
  });
});

test("only the top-level wrangler.json is skipped; one nested deeper is measured", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server/chunks"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/wrangler.json"), "{}");
    const entryPath = join(pkgDir, "dist/server/entry.mjs");
    await writeFile(entryPath, "export default 1;\n");
    const nestedPath = join(pkgDir, "dist/server/chunks/wrangler.json");
    await writeFile(nestedPath, JSON.stringify({ payload: "x".repeat(500) }));

    const expected = (await gzipSize(entryPath)) + (await gzipSize(nestedPath));
    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(`gzip total: ${expected} bytes across 2 files`);
    expect(exitCode).toBe(0);
  });
});

test.each([
  ["worker", "dist/server", "entry.mjs"],
  ["static", "dist/_astro", "client.js"],
] as const)(
  "%s mode exits non-zero, naming the link, when the measured directory holds a symlink",
  async (mode, dir, realName) => {
    await withFixture(
      [`fixture-app/pkg ${mode} 999999999`],
      async ({ pkgDir, root, budgetsFile }) => {
        await mkdir(join(pkgDir, dir), { recursive: true });
        await writeFile(join(pkgDir, dir, realName), "export default 1;\n");
        const outside = join(root, "payload.mjs");
        await writeFile(outside, "export const big = 1;\n");
        await symlink(outside, join(pkgDir, dir, "linked.mjs"));

        const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
        expect(stdout).toContain("symlink");
        expect(stdout).toContain(`${dir}/linked.mjs`);
        expect(stdout).not.toContain("gzip total");
        expect(exitCode).not.toBe(0);
      },
    );
  },
);

test("static mode counts only *.js and *.css, ignoring everything else in dist/_astro", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const pkgDir = join(root, "fixture-app", "pkg");
    await mkdir(join(pkgDir, "dist/_astro"), { recursive: true });
    const jsPath = join(pkgDir, "dist/_astro/client.js");
    await writeFile(jsPath, "console.log(1);\n");
    await writeFile(
      join(pkgDir, "dist/_astro/font.woff2"),
      crypto.getRandomValues(new Uint8Array(50000)),
    );

    const jsSize = await gzipSize(jsPath);
    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, `fixture-app/pkg static ${jsSize}\n`);

    const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
    expect(stdout).toContain(`${jsSize} bytes across 1 files`);
    expect(stdout).not.toContain("::warning::");
    expect(exitCode).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("exits non-zero for a package-dir with no row in the budgets file, naming the file", async () => {
  await withFixture(
    ["some-other-app/pkg worker 999999999"],
    async ({ pkgDir, root, budgetsFile }) => {
      await mkdir(join(pkgDir, "dist/server"), { recursive: true });

      const { exitCode, stderr } = await runCli(budgetsFile, root, pkgDir);
      expect(stderr).toContain("no budget recorded");
      expect(stderr).toContain(budgetsFile);
      expect(exitCode).not.toBe(0);
    },
  );
});

test("--all runs every row, resolved against BUNDLE_SIZE_BUDGETS_ROOT", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const appADir = join(root, "fixture-a", "pkg");
    const appBDir = join(root, "fixture-b", "pkg");
    await mkdir(join(appADir, "dist/server"), { recursive: true });
    await writeFile(join(appADir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(appBDir, "dist/_astro"), { recursive: true });
    await writeFile(join(appBDir, "dist/_astro/client.js"), "console.log(1);\n");

    const budgetsFile = join(root, "budgets.txt");
    await writeFile(
      budgetsFile,
      "fixture-a/pkg worker 999999999\nfixture-b/pkg static 999999999\n",
    );

    const { exitCode, stdout } = await runCli(budgetsFile, root, "--all");
    expect(stdout).toContain("fixture-a/pkg dist/server gzip total");
    expect(stdout).toContain("fixture-b/pkg dist/_astro gzip total");
    expect(exitCode).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("--all warns for the row over budget, reports both apps, and exits 0", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const appADir = join(root, "fixture-a", "pkg");
    const appBDir = join(root, "fixture-b", "pkg");
    await mkdir(join(appADir, "dist/server"), { recursive: true });
    await writeFile(join(appADir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(appBDir, "dist/_astro"), { recursive: true });
    await writeFile(join(appBDir, "dist/_astro/client.js"), "console.log(1);\n");

    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, "fixture-a/pkg worker 0\nfixture-b/pkg static 999999999\n");

    const { exitCode, stdout } = await runCli(budgetsFile, root, "--all");
    expect(stdout).toContain("::warning::fixture-a/pkg dist/server gzip total");
    expect(stdout).toContain("exceeds the");
    expect(stdout).toContain("fixture-b/pkg dist/_astro gzip total");
    expect(exitCode).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("--all exits non-zero when one row refuses, and still warns for a later row over budget", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const appADir = join(root, "fixture-a", "pkg");
    const appBDir = join(root, "fixture-b", "pkg");
    await mkdir(join(appADir, "dist/server"), { recursive: true });
    await writeFile(join(appADir, "dist/server/entry.mjs"), "export default 1;\n");
    await mkdir(join(appADir, "dist/client/_astro"), { recursive: true });
    await writeFile(join(appADir, "dist/client/_astro/chunk.js.map"), "{}");
    await mkdir(join(appBDir, "dist/server"), { recursive: true });
    await writeFile(join(appBDir, "dist/server/entry.mjs"), "export default 1;\n");

    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, "fixture-a/pkg worker 999999999\nfixture-b/pkg worker 0\n");

    const { exitCode, stdout } = await runCli(budgetsFile, root, "--all");
    expect(stdout).toContain("::error::fixture-a/pkg dist/client holds 1 source map");
    expect(stdout).toContain("::warning::fixture-b/pkg dist/server gzip total");
    expect(exitCode).not.toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("exits non-zero on a malformed row (wrong field count), naming the file and line", async () => {
  await withFixture(["fixture-app/pkg worker"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

    const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toContain(budgetsFile);
    expect(stderr).toContain(":1:");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("exits non-zero on a row with an unrecognised mode", async () => {
  await withFixture(["fixture-app/pkg bogus 999999999"], async ({ pkgDir, root, budgetsFile }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });

    const { exitCode, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toContain("must be 'worker' or 'static'");
    expect(exitCode).not.toBe(0);
  });
});

test("exits non-zero on a row with a non-numeric threshold", async () => {
  await withFixture(
    ["fixture-app/pkg worker not-a-number"],
    async ({ pkgDir, root, budgetsFile }) => {
      await mkdir(join(pkgDir, "dist/server"), { recursive: true });
      await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

      const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, pkgDir);
      expect(stderr).toContain("must be a positive integer");
      expect(stdout).not.toContain("gzip total");
      expect(exitCode).not.toBe(0);
    },
  );
});

test("exits non-zero when the budgets file does not exist, measuring nothing", async () => {
  await withFixture(["fixture-app/pkg worker 999999999"], async ({ pkgDir, root }) => {
    await mkdir(join(pkgDir, "dist/server"), { recursive: true });
    await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

    const { exitCode, stdout, stderr } = await runCli(
      join(root, "no-such-budgets.txt"),
      root,
      pkgDir,
    );
    expect(stderr).toContain("budgets file not found");
    expect(stdout).not.toContain("gzip total");
    expect(exitCode).not.toBe(0);
  });
});

test("blank lines and comment-only lines in the budgets file are ignored", async () => {
  await withFixture(
    ["", "# a full-line comment", "fixture-app/pkg worker 999999999   # measured 42", "   "],
    async ({ pkgDir, root, budgetsFile }) => {
      await mkdir(join(pkgDir, "dist/server"), { recursive: true });
      await writeFile(join(pkgDir, "dist/server/entry.mjs"), "export default 1;\n");

      const { exitCode, stdout } = await runCli(budgetsFile, root, pkgDir);
      expect(stdout).toContain("gzip total");
      expect(exitCode).toBe(0);
    },
  );
});

test("exits non-zero when the package directory itself was never created", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const pkgDir = join(root, "fixture-app", "pkg");
    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, "fixture-app/pkg worker 999999999\n");

    const { exitCode, stderr } = await runCli(budgetsFile, root, pkgDir);
    expect(stderr).toContain("does not exist");
    expect(stderr).toContain(pkgDir);
    expect(exitCode).not.toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("--all exits non-zero on a budgets file containing only comments and blank lines", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const budgetsFile = join(root, "budgets.txt");
    await writeFile(budgetsFile, "# nothing but comments\n\n   \n# still nothing\n");

    const { exitCode, stderr } = await runCli(budgetsFile, root, "--all");
    expect(stderr).toContain("has no records");
    expect(stderr).toContain(budgetsFile);
    expect(exitCode).not.toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("--all exits non-zero, naming the directory, when a row's package directory does not exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "guard-bundle-size-cli-"));
  try {
    const appBDir = join(root, "fixture-b", "pkg");
    await mkdir(join(appBDir, "dist/_astro"), { recursive: true });
    await writeFile(join(appBDir, "dist/_astro/client.js"), "console.log(1);\n");

    const budgetsFile = join(root, "budgets.txt");
    await writeFile(
      budgetsFile,
      "fixture-a/pkg worker 999999999\nfixture-b/pkg static 999999999\n",
    );

    const { exitCode, stdout, stderr } = await runCli(budgetsFile, root, "--all");
    expect(stderr).toContain("does not exist");
    expect(stderr).toContain(join(root, "fixture-a/pkg"));
    expect(stdout).toContain("fixture-b/pkg dist/_astro gzip total");
    expect(exitCode).not.toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
