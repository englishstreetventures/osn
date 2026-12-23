import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import { FRAMES } from "@cire/invite-frames";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MAPS = ["src/frames/registry", "src/frames/sheets"];
const WILDCARD = /[*?[{(]/;

const JS_PATHS = [
  /\b(?:import|export)\b(?!\s+type\b)[^;"'`()]*?["'`]([^"'`\n]+)["'`]/g,
  /\bimport\s*\(\s*["'`]([^"'`\n]+)["'`]/g,
  /\bnew URL\s*\(\s*["'`]([^"'`\n]+)["'`]\s*,\s*import\.meta\.url/g,
];
const GLOB_CALL = /\bimport\.meta\.glob\b[^(]*\(\s*(\[[^\]]*\]|["'`][^"'`]+["'`])/g;
const CSS_PATHS = [
  /@import\s+(?:url\()?\s*["']?([^"')\s;]+)/g,
  /\bsource\(\s*["']([^"']+)["']/g,
  /@source\s+["']([^"']+)["']/g,
  /\burl\(\s*["']?([^"')\s]+)/g,
];

const captures = (text: string, patterns: readonly RegExp[]) =>
  patterns.flatMap((pattern) => Array.from(text.matchAll(pattern), (match) => match[1]!));

function pathsIn(file: string, text: string): string[] {
  if (file.endsWith(".css")) {
    return captures(text.replace(/\/\*[\s\S]*?\*\//g, ""), CSS_PATHS);
  }
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const globs = captures(captures(code, [GLOB_CALL]).join("\n"), [/["'`]([^"'`\n]+)["'`]/g]);
  return [...captures(code, JS_PATHS), ...globs];
}

function resolved(file: string, path: string): string | null {
  const bare = path.replace(/[?#].*$/, "");
  if (bare.startsWith("/src/")) return bare.slice(1);
  if (!bare.startsWith(".")) return null;
  return posix.join(posix.dirname(file), bare);
}

function reached(target: string, ids: readonly string[]): string[] {
  const parts = target.split("/");
  const wild = parts.findIndex((part) => WILDCARD.test(part));
  const base = (wild === -1 ? parts : parts.slice(0, wild)).join("/").replace(/\/$/, "");
  return ids.filter((id) => {
    const folder = `src/frames/${id}`;
    return base === folder || base.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${base}/`);
  });
}

const FRONTMATTER = /^\s*---\n[\s\S]*?\n---/;

function crossings(files: ReadonlyMap<string, string>, ids: readonly string[]): string[] {
  return [...files].flatMap(([file, text]) => {
    const isMap = MAPS.some((map) => file === `${map}.ts`);
    const own = /^src\/frames\/([^/]+)\//.exec(file)?.[1];
    const frames = isMap
      ? []
      : pathsIn(file, text).flatMap((path) =>
          reached(resolved(file, path) ?? "outside", ids)
            .filter((id) => id !== own)
            .map((id) => `${file} reaches ${id} through ${path}`),
        );
    const client = file.endsWith(".astro") ? text.replace(FRONTMATTER, "") : text;
    const maps = pathsIn(file, client)
      .filter((path) => MAPS.includes((resolved(file, path) ?? "").replace(/\.ts$/, "")))
      .map((path) => `${file} loads ${path} in client code`);
    return frames.concat(maps);
  });
}

const IDS = ["classic", "gala"];
const PLANTED: readonly (readonly [string, string, string, string])[] = [
  [
    "a frame imports another's file",
    "src/frames/gala/InvitePage.tsx",
    'import { PANEL } from "../classic/login-panel";',
    "classic",
  ],
  [
    "a frame re-exports another's file over several lines",
    "src/frames/gala/faq.ts",
    'export {\n  FaqSection,\n} from "../classic/FaqSection";',
    "classic",
  ],
  [
    "a shared component imports a frame's file",
    "src/components/LoginSection.tsx",
    'import "../frames/gala/panel";',
    "gala",
  ],
  [
    "a shared component imports a frame's file when asked",
    "src/components/LoginSection.tsx",
    'const load = () => import("../frames/gala/panel");',
    "gala",
  ],
  [
    "a shared component globs the frames",
    "src/components/LoginSection.tsx",
    'const all = import.meta.glob<string>(["./a.ts", "../frames/*/panel.ts"]);',
    "gala",
  ],
  [
    "a frame names another's image",
    "src/frames/classic/art.ts",
    'const src = new URL("../gala/arch.svg", import.meta.url);',
    "gala",
  ],
  [
    "a page's client script imports a frame's file",
    "src/pages/index.astro",
    "---\nconst a = 1\n---\n<script>\n  import { go } from '../frames/gala/go'\n</script>",
    "gala",
  ],
  [
    "the shared stylesheet scans the frames",
    "src/styles/page.css",
    '@import "./global.css" source("../components");\n@source "../frames";',
    "gala",
  ],
  [
    "the shared stylesheet scans everything",
    "src/styles/page.css",
    '@import "./global.css" source("..");',
    "gala",
  ],
  [
    "a frame's stylesheet scans another's folder",
    "src/frames/classic/page.css",
    '@source "../gala";',
    "gala",
  ],
  [
    "a frame's stylesheet imports another's",
    "src/frames/classic/page.css",
    '@import "../gala/page.css";',
    "gala",
  ],
  [
    "a stylesheet names a frame's image",
    "src/styles/page.css",
    ".a { background: url(../frames/gala/arch.svg) }",
    "gala",
  ],
];

const ALLOWED: readonly (readonly [string, string, string])[] = [
  [
    "a frame's own files",
    "src/frames/gala/InvitePage.tsx",
    'import { PANEL } from "./login-panel"; const lazy = () => import("./FaqSection");',
  ],
  [
    "a frame's own stylesheet",
    "src/frames/gala/page.css",
    '@import "../../styles/page.css";\n@source "../gala";',
  ],
  [
    "a type, which ships nothing",
    "src/components/a.ts",
    'import type { Props } from "../frames/gala/types";',
  ],
  [
    "a comment that names a frame",
    "src/components/a.ts",
    '/* import "../frames/gala/panel" */\n// import "../frames/gala/panel"\nexport const a = 1;',
  ],
  [
    "the map in a page's frontmatter",
    "src/pages/[slug].astro",
    "---\nimport { registry } from '../frames/registry'\n---\n<p>{registry}</p>",
  ],
];

function sources(dir: string): Map<string, string> {
  return new Map(
    readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:tsx?|astro|css)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [posix.relative(ROOT, path), readFileSync(path, "utf8")]),
  );
}

describe("a frame's files are reached from its own folder alone", () => {
  it.each(PLANTED)("finds that %s", (_name, file, text, id) => {
    const found = crossings(new Map([[file, text]]), IDS);
    expect(found).toContainEqual(expect.stringContaining(`${file} reaches ${id} through `));
  });

  it.each(ALLOWED)("lets through %s", (_name, file, text) => {
    expect(crossings(new Map([[file, text]]), IDS)).toEqual([]);
  });

  it.each([
    ["a component", "src/components/a.tsx", 'import { registry } from "../frames/registry";'],
    ["a component, when asked", "src/lib/a.ts", 'void import("../frames/sheets.ts");'],
    [
      "a client script",
      "src/pages/a.astro",
      "---\n---\n<script>\n  import { frameSheets } from '../frames/sheets'\n</script>",
    ],
  ])("finds %s that loads the map of every frame", (_name, file, text) => {
    expect(crossings(new Map([[file, text]]), IDS)).toContainEqual(
      expect.stringMatching(/loads .* in client code/),
    );
  });

  it("holds for the whole of src/", () => {
    const files = sources("src");
    const ids = FRAMES.map(({ id }) => id);
    for (const id of ids) expect(files.has(`src/frames/${id}/Document.astro`)).toBe(true);
    const loaded = pathsIn("src/frames/registry.ts", files.get("src/frames/registry.ts") ?? "");
    expect(loaded.filter((path) => path.endsWith("/Document.astro"))).toHaveLength(ids.length);
    expect(crossings(files, ids)).toEqual([]);
  });
});
