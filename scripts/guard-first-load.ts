#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";

const REPO_ROOT = process.env.BUNDLE_SIZE_BUDGETS_ROOT ?? resolve(import.meta.dir, "..");
const SIZES_FILE =
  process.env.BUNDLE_SIZE_BUDGETS_FILE ?? join(REPO_ROOT, "scripts/bundle-size-budgets.txt");
const LIMITS_FILE =
  process.env.FIRST_LOAD_BUDGETS_FILE ?? join(REPO_ROOT, "scripts/first-load-budgets.txt");

const MEASURES = ["first-load", "first-paint"] as const;
const ACTIONS = ["fail", "warn"] as const;
type Measure = (typeof MEASURES)[number];
type Mode = "worker" | "static";

interface Limit {
  readonly app: string;
  readonly page: string;
  readonly measure: Measure;
  readonly action: (typeof ACTIONS)[number];
  readonly bytes: number;
}

interface Chunk {
  readonly file: string;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
  readonly css?: readonly string[];
}
type Manifest = Readonly<Record<string, Chunk>>;

interface Build {
  readonly publicDir: string;
  readonly manifest: Manifest;
}

interface Page {
  readonly type: string;
  readonly label?: string;
  readonly html: string;
  readonly extraRoots?: readonly string[];
  readonly problems?: readonly string[];
}

interface Reading {
  readonly js: number;
  readonly css: number;
  readonly inline: number;
  readonly firstLoad: number;
  readonly firstPaint: number;
  readonly lazy: readonly string[];
}

class Refusal extends Error {}

const gzipped = (data: string | Uint8Array<ArrayBuffer>): number =>
  Bun.gzipSync(typeof data === "string" ? new TextEncoder().encode(data) : data, {
    level: 6,
    library: "zlib",
  }).byteLength;

const fileSizes = new Map<string, number>();
function fileSize(build: Build, file: string): number {
  const path = join(build.publicDir, file);
  const known = fileSizes.get(path);
  if (known !== undefined) return known;
  if (!existsSync(path)) throw new Refusal(`${file} is not in the build`);
  const size = gzipped(new Uint8Array(readFileSync(path)));
  fileSizes.set(path, size);
  return size;
}

function rowsOf(path: string): string[][] {
  if (!existsSync(path)) throw new Refusal(`${path} does not exist`);
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "")
    .map((line) => line.split(/\s+/));
}

function readApps(): Map<string, Mode> {
  const apps = new Map<string, Mode>();
  for (const [app = "", mode] of rowsOf(SIZES_FILE)) {
    if (mode !== "worker" && mode !== "static") {
      throw new Refusal(`${SIZES_FILE}: "${app}" has no worker or static mode`);
    }
    apps.set(app, mode);
  }
  return apps;
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function readLimits(apps: ReadonlyMap<string, Mode>): Limit[] {
  const limits: Limit[] = [];
  const seen = new Set<string>();
  for (const row of rowsOf(LIMITS_FILE)) {
    const [app = "", page = "", measureText, actionText, bytesText = ""] = row;
    const where = `${LIMITS_FILE}: "${row.join(" ")}"`;
    const measure = MEASURES.find((name) => name === measureText);
    const action = ACTIONS.find((name) => name === actionText);
    if (row.length !== 5 || !measure || !action || !/^[1-9]\d*$/.test(bytesText)) {
      throw new Refusal(
        `${where} is not <app|*> <page|*> <first-load|first-paint> <fail|warn> <bytes>`,
      );
    }
    if (app !== "*" && !apps.has(app)) throw new Refusal(`${where} names an app with no guard`);
    const key = `${app} ${page} ${measure}`;
    if (seen.has(key)) throw new Refusal(`${where} repeats a row`);
    seen.add(key);
    limits.push({ app, page, measure, action, bytes: Number(bytesText) });
  }
  if (limits.length === 0) throw new Refusal(`${LIMITS_FILE} holds no limit`);
  return limits;
}

function limitFor(
  limits: readonly Limit[],
  app: string,
  page: string,
  measure: Measure,
): Limit | undefined {
  const rank = (limit: Limit) => (limit.app === app ? 2 : 0) + (limit.page === page ? 1 : 0);
  return limits
    .filter(
      (limit) =>
        limit.measure === measure &&
        (limit.app === app || limit.app === "*") &&
        (limit.page === page || limit.page === "*"),
    )
    .toSorted((a, b) => rank(b) - rank(a))[0];
}

function openBuild(publicDir: string): Build {
  const path = join(publicDir, ".vite/manifest.json");
  if (!existsSync(path)) throw new Refusal(`no client manifest at ${path}; build the app first`);
  const manifest = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  return { publicDir, manifest };
}

interface Outline {
  readonly scripts: Set<string>;
  readonly blockingScripts: Set<string>;
  readonly headSheets: Set<string>;
  readonly bodySheets: Set<string>;
  readonly inline: string[];
  readonly importingStyles: string[];
  readonly critical: { readonly inHead: boolean; readonly content: string }[];
  readonly order: string[];
}

const SILENT_TAGS = new Set(["astro-island", "link", "script", "style", "template"]);
const CLASSIC_SCRIPT = /^(?:|text\/javascript|application\/javascript)$/i;
const STATIC_IMPORT = /(?:\bfrom|\bimport)\s*["']([^"']+)["']/g;
const IMPORT_CALL = /\bimport\s*\(\s*["']([^"']+)["']/g;
const PICTURE_SIZE = /^data:image\/svg\+xml,.*?\bwidth='(\d+)' height='(\d+)'/;
const UNCOUNTED_PIXELS = 32 * 32;
const PACK_BLOCK = /\[data-unlock-pack=["']?([\w-]+)["']?\]/g;
const DEFAULT_PACK = "classic";

function outlineOf(html: string): Outline {
  const outline: Outline = {
    scripts: new Set(),
    blockingScripts: new Set(),
    headSheets: new Set(),
    bodySheets: new Set(),
    inline: [],
    importingStyles: [],
    critical: [],
    order: [],
  };
  let inHead = false;
  let text = "";
  const addScript = (url: string | null) => {
    if (url) outline.scripts.add(url);
  };
  const addImports = (content: string, pattern: RegExp) => {
    for (const [, url] of content.matchAll(pattern)) addScript(url ?? null);
  };
  new HTMLRewriter()
    .on("body *", {
      element(element) {
        if (!SILENT_TAGS.has(element.tagName)) outline.order.push("markup");
      },
    })
    .on("body img", {
      element(element) {
        const size = PICTURE_SIZE.exec(element.getAttribute("src") ?? "");
        const takenOut =
          element.hasAttribute("hidden") ||
          /display:\s*none/.test(element.getAttribute("style") ?? "");
        if (!size || takenOut || element.getAttribute("loading") === "lazy") return;
        if (Number(size[1]) * Number(size[2]) > UNCOUNTED_PIXELS) outline.order.push("picture");
      },
    })
    .on("head", {
      element(element) {
        inHead = true;
        element.onEndTag(() => {
          inHead = false;
        });
      },
    })
    .on("link", {
      element(element) {
        const rel = (element.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
        const href = element.getAttribute("href");
        if (rel.includes("modulepreload")) addScript(href);
        if (!rel.includes("stylesheet") || !href) return;
        (inHead ? outline.headSheets : outline.bodySheets).add(href);
        if (!inHead) outline.order.push("sheet");
      },
    })
    .on("astro-island", {
      element(element) {
        for (const name of ["component-url", "renderer-url", "before-hydration-url"]) {
          addScript(element.getAttribute(name));
        }
        outline.order.push(`island ${element.getAttribute("component-url") ?? ""}`);
      },
    })
    .on("script, style", {
      element(element) {
        text = "";
        const src = element.getAttribute("src");
        addScript(src);
        const isScript = element.tagName === "script";
        const type = element.getAttribute("type") ?? "";
        const isModule = type === "module";
        const runsAtOnce = isScript && CLASSIC_SCRIPT.test(type);
        const isCritical = element.getAttribute("data-critical") !== null;
        const startsInHead = inHead;
        const waits = element.hasAttribute("defer") || element.hasAttribute("async");
        if (src && inHead && runsAtOnce && !waits) outline.blockingScripts.add(src);
        element.onEndTag(() => {
          const content = text.trim();
          if (isCritical) outline.critical.push({ inHead: startsInHead, content });
          if (content === "") return;
          outline.inline.push(content);
          if (!isScript && content.includes("@import")) outline.importingStyles.push(content);
          if (runsAtOnce) outline.order.push("script");
          if (isModule) addImports(content, STATIC_IMPORT);
          if (isModule || runsAtOnce) addImports(content, IMPORT_CALL);
        });
      },
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(html);
  return outline;
}

function sizesOf(build: Build, page: Page): Reading {
  const outline = outlineOf(page.html);
  if (outline.importingStyles.length > 0) {
    throw new Refusal("has an inline style with an @import, whose bytes this cannot count");
  }
  const keyOf = new Map(Object.entries(build.manifest).map(([key, chunk]) => [chunk.file, key]));
  const local = (url: string) => {
    const file = url.replace(/^\//, "").replace(/[?#].*$/, "");
    if (/^(?:[a-z]+:)?\/\//i.test(url)) throw new Refusal(`cannot size ${url}: another origin`);
    return file;
  };
  const chunkAt = (key: string): Chunk => {
    const chunk = build.manifest[key];
    if (!chunk) throw new Refusal(`the client manifest has no entry "${key}"`);
    return chunk;
  };
  const closure = (keys: Iterable<string>): Set<string> => {
    const reached = new Set<string>();
    const queue = [...keys];
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (reached.has(key)) continue;
      reached.add(key);
      queue.push(...(chunkAt(key).imports ?? []));
    }
    return reached;
  };

  const roots = [...outline.scripts].map((url) => {
    const key = keyOf.get(local(url));
    if (key === undefined) throw new Refusal(`the client manifest does not hold ${url}`);
    return key;
  });
  const loaded = closure([...roots, ...(page.extraRoots ?? [])]);
  const sheets = new Set([...outline.headSheets, ...outline.bodySheets].map(local));
  for (const key of loaded) for (const file of chunkAt(key).css ?? []) sheets.add(file);

  const sum = (files: Iterable<string>) =>
    [...files].reduce((total, file) => total + fileSize(build, file), 0);
  const filesOf = (keys: Iterable<string>) => new Set([...keys].map((key) => chunkAt(key).file));
  const js = sum(filesOf(loaded));
  const css = sum(sheets);
  const inline = outline.inline.length === 0 ? 0 : gzipped(outline.inline.join("\n"));

  const chunks = new Set([...loaded].flatMap((key) => chunkAt(key).dynamicImports ?? []));
  const lazy = [...chunks]
    .filter((key) => !loaded.has(key))
    .map((key) => ({
      name: basename(chunkAt(key).file),
      size: sum(filesOf([...closure([key])].filter((reached) => !loaded.has(reached)))),
    }))
    .toSorted((a, b) => b.size - a.size)
    .map(({ name, size }) => `${name} ${size}`);

  return {
    js,
    css,
    inline,
    firstLoad: js + css + inline,
    firstPaint:
      gzipped(page.html) +
      sum(new Set([...outline.headSheets, ...outline.blockingScripts].map(local))),
    lazy,
  };
}

function ownPackProblems(build: Build, html: string, pack: string): string[] {
  const files = new Set([...outlineOf(html).scripts].map((url) => url.replace(/^\//, "")));
  const reached = new Set<string>();
  const queue = Object.keys(build.manifest).filter((key) =>
    files.has(build.manifest[key]?.file ?? ""),
  );
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    if (reached.has(key)) continue;
    reached.add(key);
    const { imports = [], dynamicImports = [] } = build.manifest[key] ?? {};
    queue.push(...imports, ...dynamicImports);
  }
  const packs = new Set(packHeaders(build).map((header) => header.pack));
  return [...reached]
    .filter((key) => {
      const owner = /^src\/[^/]+\/([^/]+)\//.exec(key)?.[1];
      return owner !== undefined && owner !== pack && packs.has(owner);
    })
    .toSorted()
    .map((key) => `can load another frame's ${key}`);
}

function sheetProblems(build: Build, html: string, pack: string | null): string[] {
  const { headSheets, bodySheets } = outlineOf(html);
  const paths = [...headSheets, ...bodySheets].map((url) =>
    join(build.publicDir, url.replace(/[?#].*$/, "")),
  );
  const css = paths.filter((path) => existsSync(path)).map((path) => readFileSync(path, "utf8"));
  const found = css.flatMap((text) => [...text.matchAll(PACK_BLOCK)].map(([, name = ""]) => name));
  const named = [...new Set(found)].toSorted().join(", ");
  if (named === (pack ?? "")) return [];
  const links = `links a stylesheet for ${named || "no frame"}`;
  return [pack === null ? `${links}, and belongs to no frame` : `${links}, not ${pack} alone`];
}

function packHeaders(build: Build): { readonly pack: string; readonly file: string }[] {
  return Object.entries(build.manifest).flatMap(([key, chunk]) => {
    const pack = /^src\/[^/]+\/([^/]+)\/InviteHeader\.tsx$/.exec(key)?.[1];
    return pack ? [{ pack, file: chunk.file }] : [];
  });
}

function packProblems(html: string, header: string, keyed: boolean): string[] {
  const { critical, headSheets, bodySheets, order } = outlineOf(html);
  const problems: string[] = [];
  const [block] = critical;
  if (critical.length !== 1 || !block?.inHead || block.content === "") {
    problems.push(
      "needs one filled <style data-critical> in its head, or the hero paints unstyled",
    );
  }
  const hero = order.indexOf(`island /${header}`);
  const sheet = order.indexOf("sheet");
  if (hero === -1) problems.push(`does not load its own pack's ${header}`);
  if (headSheets.size > 0)
    problems.push("links a stylesheet in its head, which blocks first paint");
  if (bodySheets.size !== 1 || sheet < hero) {
    problems.push("needs one stylesheet link in its body, after the hero's island");
  } else if (order[sheet + 1] !== "script") {
    problems.push(
      "has no inline script right after its stylesheet, with nothing between, so a browser may paint what is below unstyled",
    );
  }
  const picture = order.indexOf("picture");
  if (picture === -1 || (sheet !== -1 && picture > sheet)) {
    problems.push(
      "has no inline picture of over 32 by 32 px ahead of its stylesheet, so Safari holds its first paint",
    );
  }
  if (/<html[^>]*\sdata-envelope-key=/.test(html) !== keyed) {
    problems.push(keyed ? "has no envelope key" : "has an envelope key");
  }
  return problems;
}

const SLUG = "cire-wedding";
const STORY =
  "We met in a queue for terrible coffee, argued about the coffee, and have been arguing happily ever since. Ten years, three cities and one very opinionated cat later, we would love you with us for the week we make it official.";

function fixtureInvite(frameId: string, envelopeId: string | null) {
  const image = `/api/invite/${SLUG}/image`;
  return {
    hero: {
      title: "Ada & Kit",
      subtitle: "25 November 2026 · Sydney",
      imageUrl: `${image}/hero?v=1766300000000`,
      imageCrop: { x: 0, y: 0.08, w: 1, h: 0.62 },
      imageCropMobile: { x: 0.22, y: 0, w: 0.56, h: 1 },
    },
    story: {
      eyebrow: "Our Story",
      heading: "How we got here",
      body: STORY,
      imageUrl: `${image}/story?v=1766300000000`,
      imageCrop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 },
    },
    details: { eyebrow: "Celebrate With Us", heading: "Your Events" },
    welcome: {
      message:
        "We are so glad you are here. Everything below is just for you — only the events you are invited to are shown.",
    },
    registry: { eyebrow: null, heading: null, body: null },
    footer: {
      message: "No boxed gifts, please. Your being there is the whole point.",
      imageUrl: `${image}/footer?v=1766300000000`,
      imageCrop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    },
    heroDisplay: { blur: 5, titleBackdrop: { opacity: 22, blur: 6 } },
    theme: {
      headingFont: "cormorant",
      bodyFont: "lato",
      headingSize: "large",
      headingWeight: "light",
      headingStyle: "default",
      bodyWeight: "regular",
      bodyStyle: "default",
      palettePreset: "fog",
      palette: {
        ground: "oklch(96.5% 0.004 250)",
        card: "oklch(99.2% 0.002 250)",
        ink: "oklch(29% 0.016 255)",
        gilt: "oklch(52% 0.042 250)",
        bloom: "oklch(50% 0.072 215)",
      },
      tones: {
        hero: "ground",
        story: "card",
        details: "card",
        welcome: "raised",
        registry: null,
      },
    },
    visibility: {
      hero: true,
      story: true,
      details: true,
      welcome: true,
      registry: true,
      footer: true,
    },
    inviteMessage: null,
    frameId,
    envelopeId,
  };
}

interface WorkerBindings {
  readonly ASSETS: { fetch(): Promise<Response> };
}

interface RequestContext {
  waitUntil(): void;
  passThroughOnException(): void;
  readonly props: Record<string, never>;
}

interface WorkerEntry {
  readonly default: {
    fetch(
      request: Request,
      env: WorkerBindings,
      context: RequestContext,
    ): Promise<Response> | Response;
  };
}

async function workerPages(appDir: string, build: Build): Promise<Page[]> {
  const entryPath = join(appDir, "dist/server/entry.mjs");
  if (!existsSync(entryPath)) throw new Refusal(`no dist/server/entry.mjs in ${appDir}; build it`);
  Bun.plugin({
    name: "cloudflare-workers",
    setup(plugin) {
      plugin.module("cloudflare:workers", () => ({
        exports: {
          env: {},
          exports: {},
          waitUntil() {},
          WorkerEntrypoint: function WorkerEntrypoint() {},
          DurableObject: function DurableObject() {},
        },
        loader: "object",
      }));
    },
  });

  let answer: () => Response = () => new Response(null, { status: 404 });
  let calls: string[] = [];
  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request =
      input instanceof Request ? new Request(input, init) : new Request(input.toString(), init);
    const { pathname } = new URL(request.url);
    calls.push(`${request.method} ${pathname}`);
    if (request.method !== "POST" || pathname !== "/api/invite/resolve") {
      throw new TypeError(`the fixture has no answer for ${pathname}`);
    }
    return answer();
  };
  globalThis.fetch = Object.assign(stub, { preconnect: fetch.preconnect });
  const worker = (await import(entryPath)) as WorkerEntry;

  const once = async (path: string, status: number): Promise<string> => {
    calls = [];
    const response = await worker.default.fetch(
      new Request(`https://invite.example${path}`),
      { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } },
      { waitUntil() {}, passThroughOnException() {}, props: {} },
    );
    const html = await response.text();
    const strange = calls.find((call) => call !== "POST /api/invite/resolve");
    if (strange)
      throw new Refusal(`${path} asked for ${strange}, which the fixture does not answer`);
    if (response.status !== status) {
      throw new Refusal(`${path} answered ${response.status}, not ${status}`);
    }
    return html;
  };
  const render = async (path: string, status: number, expected: readonly string[]) => {
    await once(path, status);
    const html = await once(path, status);
    if ((await once(path, status)) !== html) {
      throw new Refusal(`${path} gave different bytes on two renders, so its size means nothing`);
    }
    const text = html.replaceAll("&amp;", "&");
    if (!expected.every((part) => text.includes(part))) {
      throw new Refusal(`${path} does not show the fixture's invite; the page rendered defaults`);
    }
    return html;
  };

  const headers = packHeaders(build);
  if (headers.length === 0) {
    throw new Refusal("the client manifest holds no pack (src/<dir>/<pack>/InviteHeader.tsx)");
  }
  const scene = Object.keys(build.manifest).find((key) => key.endsWith("envelope/src/scene.ts"));
  if (!scene)
    throw new Refusal(
      "the client manifest holds no envelope scene (envelope/src/scene.ts); it must stay behind a dynamic import",
    );

  const invites = headers.flatMap(({ pack, file }) =>
    [null, "wax-seal"].map((envelopeId) => ({ pack, file, envelopeId })),
  );
  const pages: Page[] = await Array.fromAsync(invites, async ({ pack, file, envelopeId }) => {
    const type = envelopeId ? "premium-invite" : "basic-invite";
    answer = () => Response.json(fixtureInvite(pack, envelopeId));
    try {
      const html = await render(`/cire/invite?slug=${SLUG}`, 200, ["Ada & Kit", STORY]);
      const problems = [
        ...packProblems(html, file, envelopeId !== null),
        ...ownPackProblems(build, html, pack),
        ...sheetProblems(build, html, pack),
      ];
      return { type, label: pack, html, extraRoots: envelopeId ? [scene] : [], problems };
    } catch (error) {
      if (error instanceof Refusal) throw new Refusal(`${type} [${pack}]: ${error.message}`);
      throw error;
    }
  });
  const giftList = async (label: string, pack: string, expected: readonly string[]) => {
    const html = await render(`/cire/registry?slug=${SLUG}`, 200, expected);
    pages.push({ type: "gift-list", label, html, problems: sheetProblems(build, html, pack) });
  };
  for (const { pack } of headers) {
    answer = () => Response.json(fixtureInvite(pack, null));
    // oxlint-disable-next-line no-await-in-loop -- one Worker answers from one fixture at a time
    await giftList(pack, pack, ["Ada & Kit"]);
  }
  answer = () => new Response(null, { status: 500 });
  await giftList("no invite", DEFAULT_PACK, []);
  answer = () => new Response(null, { status: 404 });
  const missing = await render(`/cire/invite?slug=${SLUG}`, 404, []);
  pages.push({ type: "not-found", html: missing, problems: sheetProblems(build, missing, null) });
  return pages;
}

function builtPages(build: Build): Page[] {
  const { publicDir } = build;
  return readdirSync(publicDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted()
    .map((path) => {
      const html = readFileSync(path, "utf8");
      const type = `/${relative(publicDir, path)}`.replace(/\/index\.html$/, "/");
      return { type, html, problems: sheetProblems(build, html, null) };
    });
}

function reportPage(app: string, build: Build, page: Page, limits: readonly Limit[]): boolean {
  const name = `${app} ${page.type}${page.label ? ` [${page.label}]` : ""}`;
  const problems = [...(page.problems ?? [])];
  try {
    const reading = sizesOf(build, page);
    const lazy = reading.lazy.length > 0 ? `; lazy, not counted: ${reading.lazy.join(", ")}` : "";
    say(
      `${name} first load ${reading.firstLoad} B (JS ${reading.js} B, CSS ${reading.css} B, inline ${reading.inline} B), first paint ${reading.firstPaint} B${lazy}`,
    );
    const sizes = { "first-load": reading.firstLoad, "first-paint": reading.firstPaint };
    for (const kind of MEASURES) {
      const limit = limitFor(limits, app, page.type, kind);
      if (!limit || sizes[kind] <= limit.bytes) continue;
      const text = `${kind.replace("-", " ")} ${sizes[kind]} B is over its limit of ${limit.bytes} B (${basename(LIMITS_FILE)})`;
      if (limit.action === "fail") problems.push(text);
      else say(`::warning::${name} ${text}`);
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    problems.push(error.message);
  }
  for (const problem of problems) say(`::error::${name} ${problem}`);
  return problems.length === 0;
}

async function guardApp(app: string, mode: Mode, limits: readonly Limit[]): Promise<boolean> {
  const appDir = join(REPO_ROOT, app);
  const publicDir = join(appDir, mode === "worker" ? "dist/client" : "dist");
  if (!existsSync(publicDir)) throw new Refusal(`${publicDir} does not exist; build the app first`);
  const build = openBuild(publicDir);
  const pages = [
    ...(mode === "worker" ? await workerPages(appDir, build) : []),
    ...builtPages(build),
  ];
  if (pages.length === 0) throw new Refusal(`${publicDir} holds no page`);
  const stray = limits.find(
    (limit) =>
      limit.app === app && limit.page !== "*" && !pages.some(({ type }) => type === limit.page),
  );
  if (stray) throw new Refusal(`${LIMITS_FILE}: ${app} has no page "${stray.page}"`);

  const failures = pages.filter((page) => !reportPage(app, build, page, limits));
  return failures.length === 0;
}

async function main(target: string | undefined): Promise<number> {
  const apps = readApps();
  const limits = readLimits(apps);
  const chosen = target === "--all" ? [...apps.keys()] : [target ?? ""];
  const passes = await Array.fromAsync(chosen, async (app) => {
    try {
      const mode = apps.get(app);
      if (!mode) throw new Refusal(`no row in ${SIZES_FILE}; pass <package-dir> or --all`);
      return await guardApp(app, mode, limits);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      say(`::error::${app}: ${error.message}`);
      return false;
    }
  });
  return passes.every(Boolean) ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv[2]);
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  say(`::error::${error.message}`);
  process.exitCode = 1;
}
