import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../guard-bundle-size.sh", import.meta.url).pathname;
const HOST_FRAME_SHARED_BYTES = 250;
const FRAMES_DIR = "src/components/invite/frames";
const NOISE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function noise(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => NOISE[byte % 64]).join("");
}

interface Entry {
  readonly file: string;
  readonly css?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

type Manifest = Record<string, Entry>;

const preview = (id: string) => `${FRAMES_DIR}/${id}/preview.tsx`;
const GALLERY = `${FRAMES_DIR}/gallery.tsx`;

const FILES: Record<string, number> = {
  "app.js": 3000,
  "app.css": 500,
  "gallery.js": 400,
  "gala.js": 900,
  "gala.css": 300,
  "gala-arch.js": 250,
  "atelier.js": 700,
};

const MANIFEST: Manifest = {
  "src/components/InviteBuilder.tsx": { file: "_astro/app.js", dynamicImports: [GALLERY] },
  [GALLERY]: {
    file: "_astro/gallery.js",
    dynamicImports: [preview("gala"), preview("atelier")],
  },
  [preview("gala")]: {
    file: "_astro/gala.js",
    css: ["_astro/gala.css"],
    dynamicImports: [`${FRAMES_DIR}/gala/arch.tsx`],
  },
  [`${FRAMES_DIR}/gala/arch.tsx`]: { file: "_astro/gala-arch.js" },
  [preview("atelier")]: { file: "_astro/atelier.js" },
};

const FRAMES = ["classic", "gala", "atelier"];
const GALA = ["gala.js", "gala.css", "gala-arch.js"];
const SHARED = ["app.js", "app.css", "gallery.js"];

function build(
  limits: string,
  manifest: Manifest | null = MANIFEST,
  frames: readonly string[] = FRAMES,
) {
  const root = mkdtempSync(join(tmpdir(), "guard-bundle-size-host-frames-"));
  roots.push(root);
  const pkg = join(root, "fixture-app/pkg");
  const put = (path: string, text: string) => {
    const full = join(pkg, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const row = (next: string) =>
    writeFileSync(join(root, "budgets.txt"), `fixture-app/pkg static ${next}\n`);
  row(limits);
  for (const id of frames) put(preview(id), "");
  put(GALLERY, "");
  for (const [name, bytes] of Object.entries(FILES)) put(`dist/_astro/${name}`, noise(bytes));
  if (manifest) put("dist/.vite/manifest.json", JSON.stringify(manifest));
  const size = (...names: readonly string[]) =>
    names.reduce(
      (sum, name) =>
        sum + Bun.spawnSync(["gzip", "-nc", join(pkg, "dist/_astro", name)]).stdout.byteLength,
      0,
    );
  return { root, pkg, row, size };
}

async function run(root: string, target: string, path = Bun.env.PATH) {
  const proc = Bun.spawn(["/bin/bash", SCRIPT, target], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...Bun.env,
      PATH: path,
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

test("H1: counts each frame's own files apart, and holds only the rest to the threshold", async () => {
  const { root, pkg, size } = build("4000 99999");
  const { out, exitCode } = await run(root, pkg);
  expect(out).toContain(`frame gala: ${size(...GALA)} bytes gzip of 99999`);
  expect(out).toContain(`frame atelier: ${size("atelier.js")} bytes gzip of 99999`);
  expect(out).toContain("frame classic is the default, so it ships with the shared code");
  const limit = 4000 + FRAMES.length * HOST_FRAME_SHARED_BYTES;
  expect(out).toContain(`shared by every frame: ${size(...SHARED)} bytes gzip of ${limit}`);
  expect(size(...Object.keys(FILES))).toBeGreaterThan(limit);
  expect(out).not.toMatch(/::(warning|error)::/);
  expect(exitCode).toBe(0);
});

test("H2: allows a frame and the shared code exactly their limits, and not a byte more", async () => {
  const { root, pkg, row, size } = build("1 1");
  const shared = size(...SHARED) - FRAMES.length * HOST_FRAME_SHARED_BYTES;
  const largest = size(...GALA);
  const withLimits = (threshold: number, perFrame: number) => {
    row(`${threshold} ${perFrame}`);
    return run(root, pkg);
  };
  expect((await withLimits(shared, largest)).out).not.toContain("::warning::");

  const overShared = await withLimits(shared - 1, largest);
  expect(overShared.out).toContain(
    `::warning::fixture-app/pkg dist/_astro gzips to ${size(...SHARED)} bytes outside its frames`,
  );
  expect(overShared.exitCode).toBe(0);

  const overFrame = await withLimits(shared, largest - 1);
  expect(overFrame.out).toContain(
    `::warning::fixture-app/pkg frame gala gzips to ${largest} bytes`,
  );
  expect(overFrame.out).toContain(`Check what ${FRAMES_DIR}/gala/ imports`);
  expect(overFrame.out).not.toMatch(/::warning::.*(classic|atelier)/);
  expect(overFrame.exitCode).toBe(0);
});

test("H7: counts a file that two frames load as shared, in neither frame's bytes", async () => {
  const { root, pkg, size } = build("99999 99999", {
    ...MANIFEST,
    [preview("atelier")]: { file: "_astro/atelier.js", css: ["_astro/gala.css"] },
  });
  const { out, exitCode } = await run(root, pkg);
  expect(out).toContain(`frame gala: ${size("gala.js", "gala-arch.js")} bytes gzip of`);
  expect(out).toContain(`frame atelier: ${size("atelier.js")} bytes gzip of`);
  expect(out).toContain(`shared by every frame: ${size(...SHARED, "gala.css")} bytes gzip of`);
  expect(exitCode).toBe(0);
});

const { [preview("atelier")]: _own, ...withoutAtelier } = MANIFEST;
const REFUSALS: readonly (readonly [string, Manifest | null, readonly string[], RegExp])[] = [
  ["the build wrote no manifest", null, FRAMES, /dist\/\.vite\/manifest\.json/],
  [
    "a frame has no file of its own",
    withoutAtelier,
    FRAMES,
    /frame atelier has no file of its own/,
  ],
  [
    "a frame's file is loaded by no import()",
    { ...MANIFEST, [GALLERY]: { file: "_astro/gallery.js", dynamicImports: [preview("gala")] } },
    FRAMES,
    /frame atelier has no file of its own/,
  ],
  [
    "a frame's preview is folded into the builder and another of its files is not",
    {
      ...MANIFEST,
      [GALLERY]: {
        file: "_astro/gallery.js",
        dynamicImports: [preview("atelier"), `${FRAMES_DIR}/gala/arch.tsx`],
      },
    },
    FRAMES,
    /frame gala has no file of its own/,
  ],
  [
    "the manifest names a file the build does not hold",
    { ...MANIFEST, [preview("atelier")]: { file: "_astro/gone.js" } },
    FRAMES,
    /_astro\/gone\.js/,
  ],
  [
    "the manifest names a file this guard does not measure",
    { ...MANIFEST, [preview("atelier")]: { file: ".vite/manifest.json" } },
    FRAMES,
    /names \.vite\/manifest\.json for frame atelier, outside _astro/,
  ],
  [
    "there is no frame to hold to the limit",
    MANIFEST,
    [],
    /has a per-frame limit and no src\/components\/invite\/frames\/<id>\/preview\.tsx/,
  ],
];

test.each(REFUSALS)("H3: refuses when %s", async (_name, manifest, frames, reason) => {
  const { root, pkg } = build("99999 99999", manifest, frames);
  const { out, exitCode } = await run(root, pkg);
  const errors = out.split("\n").filter((line) => line.startsWith("::error::"));
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatch(reason);
  expect(exitCode).toBe(1);
});

test("H4: holds the per-frame limit under --all, the form CI calls", async () => {
  const { root } = build("99999 99999", withoutAtelier);
  const { out, exitCode } = await run(root, "--all");
  expect(out).toMatch(/::error::.*frame atelier has no file of its own/);
  expect(exitCode).toBe(1);
});

test.skipIf(existsSync("/usr/bin/bun") || existsSync("/bin/bun"))(
  "H5: refuses a per-frame limit it cannot check, with bun missing",
  async () => {
    const { root, pkg } = build("99999 99999");
    const { out, exitCode } = await run(root, pkg, "/usr/bin:/bin");
    expect(out).toMatch(/::error::.*bun is not on PATH/);
    expect(exitCode).toBe(1);
  },
);

test("H6: a static row with no per-frame limit still holds the whole app to the threshold", async () => {
  const { root, pkg, size } = build("2000", null);
  const { out, exitCode } = await run(root, pkg);
  expect(out).toContain(
    `gzip total ${size(...Object.keys(FILES))} bytes exceeds the 2000 byte guard`,
  );
  expect(out).not.toMatch(/frame \w+:|shared by every frame/);
  expect(exitCode).toBe(0);
});
