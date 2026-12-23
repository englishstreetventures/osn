import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../guard-bundle-size.sh", import.meta.url).pathname;
const FRAME_SHARED_BYTES = 300;
const NOISE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function noise(length: number): string {
  const bytes = new Uint8Array(length);
  for (let at = 0; at < length; at += 65_536) {
    crypto.getRandomValues(bytes.subarray(at, at + 65_536));
  }
  return Array.from(bytes, (byte) => NOISE[byte % 64]).join("");
}

interface Chunk {
  readonly bytes: number;
  readonly sources?: readonly string[] | null;
  readonly mappings?: string;
}

const frame = (id: string, ...files: readonly string[]) =>
  files.map((file) => `../../../src/frames/${id}/${file}`);
const document = (id: string) => frame(id, "InvitePage.tsx", "Document.astro");

const SPLIT: Record<string, Chunk> = {
  "entry.mjs": { bytes: 3000, sources: ["../../src/pages/index.astro"] },
  "chunks/registry.mjs": { bytes: 100, sources: ["../../../src/frames/registry.ts"] },
  "chunks/a.mjs": { bytes: 900, sources: document("classic") },
  "chunks/b.mjs": { bytes: 1100, sources: document("gala") },
  "chunks/c.mjs": { bytes: 1000, sources: document("atelier") },
  "chunks/d.mjs": { bytes: 200, sources: frame("gala", "FaqSection.tsx") },
};

const FRAMES = ["classic", "gala", "atelier"];

function build(
  row: string,
  chunks: Record<string, Chunk>,
  frames: readonly string[],
): { root: string; pkg: string } {
  const root = mkdtempSync(join(tmpdir(), "guard-bundle-size-frames-"));
  roots.push(root);
  const pkg = join(root, "fixture-app/pkg");
  const put = (path: string, text: string) => {
    const full = join(pkg, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  writeFileSync(join(root, "budgets.txt"), `${row}\n`);
  for (const id of frames) put(`src/frames/${id}/Document.astro`, "");
  put("src/frames/registry.ts", "");
  for (const [name, { bytes, sources, mappings = "AAAA" }] of Object.entries(chunks)) {
    put(`dist/server/${name}`, noise(bytes));
    if (!sources) continue;
    put(`dist/server/${name}.map`, JSON.stringify({ version: 3, sources, names: [], mappings }));
  }
  return { root, pkg };
}

async function run(root: string, target: string) {
  const proc = Bun.spawn(["/bin/bash", SCRIPT, target], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...Bun.env,
      BUNDLE_SIZE_BUDGETS_ROOT: root,
      BUNDLE_SIZE_BUDGETS_FILE: join(root, "budgets.txt"),
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out: stdout + stderr, exitCode };
}

async function guard(row: string, chunks: Record<string, Chunk> = SPLIT, frames = FRAMES) {
  const { root, pkg } = build(row, chunks, frames);
  const size = (...names: readonly string[]) =>
    names.reduce(
      (total, name) =>
        total + Bun.spawnSync(["gzip", "-nc", join(pkg, "dist/server", name)]).stdout.byteLength,
      0,
    );
  return { ...(await run(root, pkg)), root, pkg, size };
}

test("counts each frame apart, and holds only the rest to the threshold", async () => {
  const { out, exitCode, size } = await guard("fixture-app/pkg worker 2000 99999");
  const shared = size("entry.mjs", "chunks/registry.mjs");
  expect(out).toContain(`frame classic: ${size("chunks/a.mjs")} bytes gzip`);
  expect(out).toContain(`frame gala: ${size("chunks/b.mjs", "chunks/d.mjs")} bytes gzip`);
  expect(out).toContain(`frame atelier: ${size("chunks/c.mjs")} bytes gzip`);
  expect(out).toContain(`shared by every frame: ${shared} bytes gzip`);
  expect(shared).toBeLessThan(2000 + 3 * FRAME_SHARED_BYTES);
  expect(size(...Object.keys(SPLIT))).toBeGreaterThan(2000 + 3 * FRAME_SHARED_BYTES);
  expect(out).not.toMatch(/::(warning|error)::/);
  expect(exitCode).toBe(0);
});

test("allows shared code its threshold and a fixed amount for each frame, and warns past it", async () => {
  const sizes = await guard("fixture-app/pkg worker 1 99999");
  const shared = sizes.size("entry.mjs", "chunks/registry.mjs");
  const limit = 1 + 3 * FRAME_SHARED_BYTES;
  expect(sizes.out).toContain(
    `::warning::fixture-app/pkg dist/server gzips to ${shared} bytes outside its frames, over its ${limit} byte limit`,
  );
  expect(sizes.exitCode).toBe(0);
});

test("warns for a frame over the per-frame limit, by name, and for no other", async () => {
  const { out, exitCode, size } = await guard("fixture-app/pkg worker 99999 900");
  expect(out).toContain(
    `::warning::fixture-app/pkg frame gala gzips to ${size("chunks/b.mjs", "chunks/d.mjs")} bytes, over the 900 byte limit for one frame`,
  );
  expect(out).not.toMatch(/::warning::.*(classic|atelier)/);
  expect(exitCode).toBe(0);
});

test("prints what is left of Workers Free's 3 MiB", async () => {
  const { out, size } = await guard("fixture-app/pkg worker 99999 99999");
  const names = Object.keys(SPLIT);
  const upload = size(...names, ...names.map((name) => `${name}.map`));
  expect(out).toContain(`upload: ${upload} of 3145728 bytes, ${3_145_728 - upload} left`);
});

const { "chunks/c.mjs": _own, ...withoutAtelier } = SPLIT;
const REFUSALS: readonly (readonly [string, Record<string, Chunk>, RegExp])[] = [
  ["one frame has no chunk", withoutAtelier, /::error::.*frame atelier has no chunk of its own/],
  [
    "one frame's chunk has no source map",
    { ...SPLIT, "chunks/c.mjs": { bytes: 1000, sources: null } },
    /::error::.*frame atelier has no chunk of its own/,
  ],
  [
    "one frame has only a chunk without its Document.astro",
    { ...SPLIT, "chunks/c.mjs": { bytes: 1000, sources: frame("atelier", "FaqSection.tsx") } },
    /::error::.*frame atelier has no chunk of its own/,
  ],
  [
    "one chunk holds every frame",
    {
      "entry.mjs": SPLIT["entry.mjs"]!,
      "chunks/all.mjs": {
        bytes: 3000,
        sources: [...document("classic"), ...document("gala"), ...document("atelier")],
      },
    },
    /::error::.*frame classic has no chunk of its own/,
  ],
];

test.each(REFUSALS)("refuses when %s", async (_name, chunks, reason) => {
  const { out, exitCode } = await guard("fixture-app/pkg worker 99999 99999", chunks);
  expect(out).toMatch(reason);
  expect(exitCode).toBe(1);
});

test("refuses a per-frame limit where no frame is found to hold to it", async () => {
  const { out, exitCode } = await guard("fixture-app/pkg worker 99999 99999", SPLIT, []);
  expect(out).toContain("has a per-frame limit and no src/frames/<id>/Document.astro");
  expect(exitCode).toBe(1);
});

test("holds the per-frame limit under --all, the form CI calls", async () => {
  const { root } = build("fixture-app/pkg worker 99999 99999", withoutAtelier, FRAMES);
  const { out, exitCode } = await run(root, "--all");
  expect(out).toMatch(/::error::.*frame atelier has no chunk of its own/);
  expect(exitCode).toBe(1);
});

test("allows a frame and the shared code exactly their limits, and not a byte more", async () => {
  const { root, pkg, size } = await guard("fixture-app/pkg worker 99999 99999");
  const largest = size("chunks/b.mjs", "chunks/d.mjs");
  const shared = size("entry.mjs", "chunks/registry.mjs") - 3 * FRAME_SHARED_BYTES;
  const withLimits = (threshold: number, perFrame: number) => {
    writeFileSync(join(root, "budgets.txt"), `fixture-app/pkg worker ${threshold} ${perFrame}\n`);
    return run(root, pkg);
  };
  expect((await withLimits(shared, largest)).out).not.toContain("::warning::");
  expect((await withLimits(shared - 1, largest)).out).toContain("bytes outside its frames");
  expect((await withLimits(shared, largest - 1)).out).toContain("frame gala gzips to");
});

test("counts a chunk that two frames share as shared, and names it", async () => {
  const both = [...frame("gala", "a.ts"), ...frame("atelier", "b.ts")];
  const { out, exitCode, size } = await guard("fixture-app/pkg worker 99999 99999", {
    ...SPLIT,
    "chunks/both.mjs": { bytes: 700, sources: both },
  });
  expect(out).toContain("chunks/both.mjs holds code of more than one frame (atelier gala)");
  expect(out).toContain(
    `shared by every frame: ${size("entry.mjs", "chunks/registry.mjs", "chunks/both.mjs")} bytes gzip`,
  );
  expect(out).toContain(`frame gala: ${size("chunks/b.mjs", "chunks/d.mjs")} bytes gzip`);
  expect(exitCode).toBe(0);
});

test("counts frames and their source maps against Workers Free's 3 MiB", async () => {
  const { out, exitCode } = await guard("fixture-app/pkg worker 99999999 99999999", {
    ...SPLIT,
    "chunks/c.mjs": { bytes: 1000, sources: document("atelier"), mappings: noise(4_400_000) },
  });
  expect(out).toMatch(/::error::.*Workers Free/);
  expect(out).not.toContain("frame atelier:");
  expect(exitCode).toBe(1);
});

test.each([
  ["a per-frame limit that is not a number", "worker 1 9e3", /per-frame limit must be a positive/],
  ["a per-frame limit of zero", "worker 1 0", /per-frame limit must be a positive/],
  ["a fifth field", "worker 1 2 3", /expected '<package-dir> <worker\|static> <threshold>/],
  ["a per-frame limit on a static app", "static 1 2", /per-frame limit needs worker mode/],
])("refuses %s", async (_name, row, reason) => {
  const { out, exitCode } = await guard(`fixture-app/pkg ${row}`);
  expect(out).toMatch(reason);
  expect(exitCode).toBe(1);
});

test("a row with no per-frame limit holds the whole Worker to the threshold", async () => {
  const { out, exitCode, size } = await guard("fixture-app/pkg worker 2000", {
    "entry.mjs": SPLIT["entry.mjs"]!,
  });
  expect(out).toContain(`gzip total ${size("entry.mjs")} bytes exceeds the 2000 byte guard`);
  expect(out).not.toMatch(/frame \w+:|shared by every frame/);
  expect(exitCode).toBe(0);
});
