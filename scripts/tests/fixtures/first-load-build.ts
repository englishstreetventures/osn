import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = new URL("../../guard-first-load.ts", import.meta.url).pathname;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function noise(length: number, seed: number): string {
  let state = seed;
  let out = "";
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    out += ALPHABET[(state >>> 16) % 64];
  }
  return out;
}

export const gz = (text: string) => Bun.gzipSync(Buffer.from(text), { level: 6 }).byteLength;

export interface Chunk {
  readonly file: string;
  readonly src?: string;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
}

const roots: string[] = [];

export function removeRoots(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

export function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "guard-first-load-"));
  roots.push(root);
  return root;
}

export function put(root: string, path: string, text: string): void {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

export async function run(root: string, ...args: readonly string[]) {
  const proc = Bun.spawn(["bun", SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...Bun.env,
      BUNDLE_SIZE_BUDGETS_ROOT: root,
      BUNDLE_SIZE_BUDGETS_FILE: join(root, "sizes.txt"),
      FIRST_LOAD_BUDGETS_FILE: join(root, "first-load.txt"),
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out: stdout + stderr, exitCode };
}

export const LIMITS = `# comment
guest basic-invite first-load fail 9000
guest basic-invite first-paint fail 3000
guest premium-invite first-load fail 40000
* * first-load warn 6000
`;

export const BODY = {
  runtime: noise(700, 1),
  shared: noise(900, 2),
  classic: noise(500, 3),
  gala: noise(600, 4),
  page: noise(400, 5),
  lazy: noise(2000, 6),
  scene: noise(9000, 7),
  sheet: noise(1500, 8),
} as const;

export const GUEST_MANIFEST: Record<string, Chunk> = {
  _runtime: { file: "_astro/runtime.js", imports: ["_shared"] },
  _shared: { file: "_astro/shared.js" },
  "src/packs/classic/InviteHeader.tsx": {
    file: "_astro/classic.js",
    src: "src/packs/classic/InviteHeader.tsx",
    imports: ["_shared"],
  },
  "src/packs/gala/InviteHeader.tsx": {
    file: "_astro/gala.js",
    src: "src/packs/gala/InviteHeader.tsx",
    imports: ["_shared"],
  },
  "src/packs/page.tsx": {
    file: "_astro/page.js",
    src: "src/packs/page.tsx",
    imports: ["_shared"],
    dynamicImports: ["src/lazy.tsx", "../envelope/src/scene.ts"],
  },
  "src/lazy.tsx": { file: "_astro/lazy.js", src: "src/lazy.tsx", imports: ["_shared"] },
  "../envelope/src/scene.ts": {
    file: "_astro/scene.js",
    src: "../envelope/src/scene.ts",
    imports: ["_shared"],
  },
};

export function picture(side: number, attributes = ""): string {
  const svg = `%3Csvg xmlns='http://www.w3.org/2000/svg' width='${side}' height='${side}'/%3E`;
  return `<img src="data:image/svg+xml,${svg}" alt=""${attributes}>`;
}

export const PACK_SHEETS = {
  classic: `[data-unlock-pack=classic]{--y:1px}/*${noise(1500, 40)}*/`,
  gala: `[data-unlock-pack="gala"]{--y:2px}/*${noise(1500, 41)}*/`,
} as const;

export const HTML = {
  critical: "<style data-critical>.hero{color:red}</style>",
  sheet: '<link rel="stylesheet" href="/_astro/%PACK%.css">',
  sharedSheet: '<link rel="stylesheet" href="/_astro/sheet.css">',
  picture: picture(33),
  script: "<script>/*visible*/start()</script>",
} as const;

interface PageParts {
  readonly head?: string;
  readonly picture?: string;
  readonly beforeHero?: string;
  readonly afterHero?: string;
  readonly tail?: string;
  readonly keyed?: boolean | "always";
  readonly status?: number;
  readonly prelude?: string;
  readonly packOf?: string;
  readonly giftPack?: string;
  readonly missing?: string;
}

function entry(parts: PageParts): string {
  const head = parts.head ?? HTML.critical;
  const afterHero = parts.afterHero ?? HTML.sheet + HTML.script;
  return `
import { env } from "cloudflare:workers";
void env;
let renders = 0;
export default {
  async fetch(request) {
    const url = new URL(request.url);
    let invite = null;
    ${parts.prelude ?? ""}
    try {
      const res = await fetch("https://api.example/api/invite/resolve", {
        method: "POST",
        body: JSON.stringify({ slug: url.searchParams.get("slug") }),
      });
      if (res.status === 404) return new Response(${JSON.stringify(parts.missing ?? "<html><head></head><body>missing</body></html>")}, { status: 404 });
      invite = await res.json();
    } catch {}
    renders++;
    const pack = ${parts.packOf ?? '(invite?.frameId ?? "classic")'};
    const keyed = ${JSON.stringify(parts.keyed ?? true)};
    const key = keyed === "always" || (keyed && invite?.envelopeId) ? ' data-envelope-key="k"' : "";
    if (url.pathname === "/cire/registry") {
      const giftPack = ${parts.giftPack ?? "pack"};
      return new Response('<html><head>${HTML.sheet}</head><body>'.replaceAll("%PACK%", giftPack) + (invite?.hero.title ?? "") + '</body></html>');
    }
    const island = (name) => '<astro-island component-url="/_astro/' + name + '.js" renderer-url="/_astro/runtime.js"></astro-island>';
    return new Response(
      ('<!DOCTYPE html><html' + key + '><head>' + ${JSON.stringify(head)} + '</head><body>' +
        ${JSON.stringify((parts.picture ?? HTML.picture) + (parts.beforeHero ?? ""))} + island(pack) + (invite?.hero.title ?? "Someone") + (invite?.story.body ?? "") +
        ${JSON.stringify(afterHero)} + island("page") + ${JSON.stringify(parts.tail ?? "")} + '</body></html>').replaceAll("%PACK%", pack),
      { status: ${parts.status ?? 200} },
    );
  },
};
`;
}

export interface GuestOptions extends PageParts {
  readonly manifest?: Record<string, Chunk> | null;
  readonly limits?: string;
  readonly bodies?: Partial<Record<keyof typeof BODY, string>>;
  readonly packSheets?: Partial<Record<keyof typeof PACK_SHEETS, string>>;
}

export function guest(options: GuestOptions = {}): string {
  const root = newRoot();
  put(root, "sizes.txt", "guest worker 100\n");
  put(root, "first-load.txt", options.limits ?? LIMITS);
  put(root, "guest/dist/server/entry.mjs", entry(options));
  const manifest = options.manifest === undefined ? GUEST_MANIFEST : options.manifest;
  if (manifest) {
    put(root, "guest/dist/client/.vite/manifest.json", JSON.stringify(manifest));
  }
  const bodies = { ...BODY, ...options.bodies };
  for (const [name, text] of Object.entries(bodies)) {
    if (name !== "sheet") put(root, `guest/dist/client/_astro/${name}.js`, text);
  }
  put(root, "guest/dist/client/_astro/sheet.css", bodies.sheet);
  for (const [name, text] of Object.entries({ ...PACK_SHEETS, ...options.packSheets })) {
    put(root, `guest/dist/client/_astro/${name}.css`, text);
  }
  put(
    root,
    "guest/dist/client/privacy/index.html",
    `<html><head>${HTML.sharedSheet}</head></html>`,
  );
  return root;
}

export function line(out: string, start: string): string {
  const found = out.split("\n").find((text) => text.startsWith(start));
  if (found === undefined) throw new Error(`no line starts with: ${start}\n${out}`);
  return found;
}
