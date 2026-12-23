import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import solid from "@solidjs/vite-plugin";
import { build, type Plugin, type Rollup } from "vite";
import { beforeAll, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SRC = join(ROOT, "src");
const BUILDER = "src/components/InviteBuilder.tsx";
const CATALOG = "@cire/invite-frames";

const PREVIEW_MARK = "p".repeat(20_000);
const DRAWING_MARK = "d".repeat(20_000);
const ENTRY = '{id:"dummy",name:"Dummy",tier:"free"},';

const PATCHES: readonly { file: RegExp; after: string; insert: string; append?: string }[] = [
  { file: /cire\/invite-frames\/src\/index\.ts$/, after: "FRAMES = [", insert: ENTRY },
  {
    file: /invite\/frames\/gallery\.tsx$/,
    after: "FRAME_PREVIEWS = {",
    insert: 'dummy: () => import("dummy-frame"),',
  },
  {
    file: /invite\/frames\/gallery\.tsx$/,
    after: "FRAME_DRAWINGS = {",
    insert: "dummy: DummyDrawing,",
    append: `\nfunction DummyDrawing() { return <svg><path d="${DRAWING_MARK}" /></svg>; }\n`,
  },
];

function addsAFrame(patched: Set<string>): Plugin {
  return {
    name: "a-dummy-frame",
    enforce: "pre",
    resolveId: (id) => (id === "dummy-frame" ? "\0dummy-frame" : undefined),
    load: (id) =>
      id === "\0dummy-frame" ? `export default { copy: "${PREVIEW_MARK}" };` : undefined,
    transform(code, id) {
      let next = code;
      for (const { file, after, insert, append = "" } of PATCHES) {
        if (!file.test(id) || !next.includes(after)) continue;
        next = next.replace(after, `${after}${insert}`) + append;
        patched.add(after);
      }
      return next === code ? undefined : { code: next, map: null };
    },
  };
}

const outside = (id: string) => !/^[./\0]/.test(id) && id !== CATALOG && id !== "dummy-frame";

async function bundle(plugins: Plugin[] = []) {
  const { output } = (await build({
    configFile: false,
    logLevel: "silent",
    root: ROOT,
    plugins: [...plugins, solid()],
    build: {
      write: false,
      minify: true,
      rollupOptions: { input: BUILDER, external: outside, preserveEntrySignatures: "strict" },
    },
  })) as Rollup.RollupOutput;
  const chunks = new Map(output.flatMap((o) => (o.type === "chunk" ? [[o.fileName, o]] : [])));
  const entry = [...chunks.values()].find((chunk) => chunk.isEntry)!;
  const first = new Set([entry]);
  for (const chunk of first) {
    for (const name of chunk.imports) {
      const next = chunks.get(name);
      if (next) first.add(next);
    }
  }
  const text = (list: Iterable<Rollup.OutputChunk>) => [...list].map(({ code }) => code).join("");
  return {
    first: text(first),
    later: text([...chunks.values()].filter((chunk) => !first.has(chunk))),
  };
}

type Bundle = Awaited<ReturnType<typeof bundle>>;

let before: Bundle;
let after: Bundle;
const patched = new Set<string>();

beforeAll(async () => {
  [before, after] = await Promise.all([bundle(), bundle([addsAFrame(patched)])]);
});

it("C1: a new frame adds its catalog line to the builder, and its preview and drawing load later", () => {
  expect([...patched].toSorted()).toEqual(PATCHES.map((patch) => patch.after).toSorted());
  expect(after.later).toContain(PREVIEW_MARK);
  expect(after.later).toContain(DRAWING_MARK);
  expect(after.first).toContain("Dummy");
  expect(after.first.length - before.first.length).toBeLessThanOrEqual(ENTRY.length);
});

const STATIC = [
  /^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+["'](\.[^"']+)["']/gm,
  /^import\s+["'](\.[^"']+)["']/gm,
];
const FRAMES_DIR = "components/invite/frames";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(?:tsx?|astro)$/.test(name) ? [path] : [];
  });
}

const ownFolder = (file: string) => /^components\/invite\/frames\/[^/]+\//.exec(file)?.[0];

it("C2: nothing in the portal imports a frame's preview, or the gallery, with its own code", () => {
  const files = sources(SRC);
  expect(files.length).toBeGreaterThan(100);
  const found = files.flatMap((file) => {
    const code = readFileSync(file, "utf8");
    return STATIC.flatMap((pattern) => Array.from(code.matchAll(pattern)))
      .map(([, target]) => relative(SRC, join(dirname(file), target!)).replace(/\.tsx?$/, ""))
      .filter((target) => /^components\/invite\/frames\/(?:gallery|[^/]+\/.+)$/.test(target))
      .filter((target) => !target.startsWith(ownFolder(relative(SRC, file)) ?? "/"))
      .map((target) => `${relative(SRC, file)} imports ${target}`);
  });
  expect(found).toEqual([`${FRAMES_DIR}/load.ts imports ${FRAMES_DIR}/classic/preview`]);
});
