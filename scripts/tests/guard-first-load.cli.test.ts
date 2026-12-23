import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  BODY,
  gz,
  guest,
  GUEST_MANIFEST,
  type GuestOptions,
  HTML,
  LIMITS,
  line,
  newRoot,
  noise,
  PACK_SHEETS,
  picture,
  put,
  removeRoots,
  run,
} from "./fixtures/first-load-build";

const CI = new URL("../../.github/workflows/ci.yml", import.meta.url).pathname;

afterEach(removeRoots);

function site(root: string, name: string, js: string): void {
  put(
    root,
    `${name}/dist/index.html`,
    '<html><head></head><body><script type="module" src="/_astro/a.js"></script></body></html>',
  );
  put(root, `${name}/dist/_astro/a.js`, js);
  put(root, `${name}/dist/.vite/manifest.json`, JSON.stringify({ a: { file: "_astro/a.js" } }));
}

const packs = ["classic", "gala"] as const;
const staticJs = (pack: (typeof packs)[number]) =>
  gz(BODY.runtime) + gz(BODY.shared) + gz(BODY[pack]) + gz(BODY.page);

test("reports each pack's basic and premium invite apart, counting every static file once", async () => {
  const { out, exitCode } = await run(guest(), "guest");
  expect(exitCode).toBe(0);
  for (const pack of packs) {
    const basic = line(out, `guest basic-invite [${pack}]`);
    expect(basic).toContain(`JS ${staticJs(pack)} `);
    expect(basic).toContain(`CSS ${gz(PACK_SHEETS[pack])} `);
    const premium = line(out, `guest premium-invite [${pack}]`);
    expect(premium).toContain(`JS ${staticJs(pack) + gz(BODY.scene)} `);
  }
  expect(line(out, "guest /privacy/")).toContain(`CSS ${gz(BODY.sheet)} `);
  expect(line(out, "guest gift-list")).toContain(`CSS ${gz(PACK_SHEETS.classic)} `);
  expect(line(out, "guest not-found")).toContain("first load");
});

test("names the lazy chunks a page leaves out, with their sizes, and does not add them", async () => {
  const { out } = await run(guest(), "guest");
  const basic = line(out, "guest basic-invite [classic]");
  expect(basic).toContain(`lazy.js ${gz(BODY.lazy)}`);
  expect(basic).toContain(`scene.js ${gz(BODY.scene)}`);
  expect(line(out, "guest premium-invite [classic]")).not.toContain("scene.js");
});

test("fails when a basic invite's first load is over its limit", async () => {
  const { out, exitCode } = await run(guest({ bodies: { page: noise(9000, 9) } }), "guest");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*guest basic-invite \[classic\].*first load.*9000/);
});

test("fails when a chunk becomes a static import of a basic invite", async () => {
  const manifest = {
    ...GUEST_MANIFEST,
    _shared: { file: "_astro/shared.js", imports: ["../envelope/src/scene.ts"] },
  };
  const { out, exitCode } = await run(guest({ manifest }), "guest");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*guest basic-invite \[gala\].*first load/);
});

test("fails when HTML with its inline CSS is over the first-paint limit", async () => {
  const head = `<style data-critical>${noise(4500, 10)}</style>`;
  const { out, exitCode } = await run(guest({ head }), "guest");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*guest basic-invite \[classic\].*first paint.*3000/);
});

test("adds a stylesheet linked in the head to first paint, and one in the body only to first load", async () => {
  const inBody = await run(guest(), "guest");
  const inHead = await run(
    guest({ head: HTML.critical + HTML.sheet, afterHero: HTML.script }),
    "guest",
  );
  const paint = (out: string) =>
    Number(/first paint (\d+)/.exec(line(out, "guest basic-invite [classic]"))?.[1]);
  expect(paint(inHead.out) - paint(inBody.out)).toBeGreaterThan(gz(PACK_SHEETS.classic) - 60);
  expect(inHead.exitCode).toBe(1);
});

test("holds the premium invite to its own limit and to no other", async () => {
  const passing = await run(guest(), "guest");
  expect(passing.exitCode).toBe(0);
  expect(passing.out).not.toMatch(/::(warning|error)::.*premium-invite/);
  const limits = LIMITS.replace("40000", "9000");
  const failing = await run(guest({ limits }), "guest");
  expect(failing.exitCode).toBe(1);
  expect(failing.out).toMatch(/::error::.*guest premium-invite \[classic\].*first load.*9000/);
  expect(failing.out).not.toMatch(/::error::.*basic-invite/);
});

test("warns, naming the page and its size, for a static page over the shared limit", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "heavy static 1\nlight static 1\n");
  put(root, "first-load.txt", "* * first-load warn 6000\n");
  const js = noise(12000, 11);
  site(root, "heavy", js);
  site(root, "light", "x");
  const { out, exitCode } = await run(root, "--all");
  expect(exitCode).toBe(0);
  expect(out).toMatch(new RegExp(`::warning::.*heavy / .*first load ${gz(js)} `));
  expect(out).not.toMatch(/::warning::.*light/);
});

test("--all checks every app after one fails, and still exits 1", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "first static 1\nsecond static 1\n");
  put(root, "first-load.txt", "* * first-load warn 6000\n");
  put(root, "first/package.json", "{}");
  site(root, "second", "x");
  const { out, exitCode } = await run(root, "--all");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*first/);
  expect(line(out, "second /")).toContain("first load");
});

const REFUSALS: readonly (readonly [string, GuestOptions, RegExp])[] = [
  ["no client manifest", { manifest: null }, /manifest/],
  ["no pack in the manifest", { manifest: { x: { file: "_astro/runtime.js" } } }, /pack/],
  [
    "a root the manifest does not hold",
    { tail: '<script type="module" src="/_astro/unknown.js"></script>' },
    /unknown\.js/,
  ],
  [
    "a stylesheet that is not in the build",
    { tail: '<link rel="stylesheet" href="/_astro/gone.css">' },
    /gone\.css/,
  ],
  ["a page that is not a 200", { status: 500 }, /500/],
  ["a pack that renders another pack", { packOf: '"classic"' }, /gala/],
  ["a premium page with no envelope key", { keyed: false }, /envelope/],
  [
    "a build with no scene",
    {
      manifest: Object.fromEntries(
        Object.entries(GUEST_MANIFEST)
          .filter(([key]) => !key.endsWith("scene.ts"))
          .map(([key, chunk]) => [key, { ...chunk, dynamicImports: [] }]),
      ),
    },
    /scene/,
  ],
  [
    "bytes that change between two renders",
    { prelude: "globalThis.__n = (globalThis.__n ?? 0) + 1;", tail: "" },
    /two renders/,
  ],
  [
    "an API call the fixture does not answer, though the page answers 200",
    { prelude: 'await fetch("https://api.example/api/other").catch(() => {});' },
    /api\/other/,
  ],
  ["no critical block", { head: "" }, /critical/],
  ["an empty critical block", { head: "<style data-critical></style>" }, /critical/],
  ["no page stylesheet after the hero", { afterHero: HTML.script }, /stylesheet/],
  [
    "a page stylesheet before the hero",
    { beforeHero: HTML.sheet, afterHero: HTML.script },
    /stylesheet/,
  ],
  ["nothing that waits for the stylesheet", { afterHero: HTML.sheet }, /inline script/],
  ["another pack's hero, by name", { packOf: '"classic"' }, /\[gala\].*own pack's/],
  ["a critical block outside the head", { head: "", tail: HTML.critical }, /critical/],
  ["two critical blocks", { head: HTML.critical + HTML.critical }, /critical/],
  ["a basic page with an envelope key", { keyed: "always" }, /basic-invite.*has an envelope key/],
  [
    "the page stylesheet in the head as well as the body",
    { head: HTML.critical + HTML.sheet },
    /links a stylesheet in its head/,
  ],
  [
    "a page stylesheet and its script before the hero",
    { beforeHero: HTML.sheet + HTML.script, afterHero: "" },
    /after the hero's island/,
  ],
  [
    "two page stylesheets",
    {
      afterHero: HTML.sheet + HTML.script,
      tail: '<link rel="stylesheet" href="/_astro/sheet.css?two">',
    },
    /needs one stylesheet link/,
  ],
  [
    "markup between the stylesheet and the script that waits for it",
    { afterHero: `${HTML.sheet}<section>code form</section>${HTML.script}` },
    /inline script right after/,
  ],
  [
    "a data block in place of the script that waits",
    { afterHero: `${HTML.sheet}<script type="application/json">{"a":1}</script>` },
    /inline script right after/,
  ],
  [
    "a module script in place of the script that waits",
    { afterHero: `${HTML.sheet}<script type="module">start()</script>` },
    /inline script right after/,
  ],
  ["no picture for Safari to paint with", { picture: "" }, /picture/],
  ["a picture of 32 by 32 px, which Safari does not count", { picture: picture(32) }, /picture/],
  [
    "a picture after the stylesheet",
    { picture: "", afterHero: HTML.sheet + HTML.script + HTML.picture },
    /picture/,
  ],
  ["a picture that waits to load", { picture: picture(33, ' loading="lazy"') }, /picture/],
  ["a picture that is not laid out", { picture: picture(33, " hidden") }, /picture/],
  [
    "a picture that its style takes out of the layout",
    { picture: picture(33, ' style="display: none"') },
    /picture/,
  ],
  [
    "a picture the browser has to fetch",
    { picture: '<img src="/clear.svg" width="33" height="33" alt="">' },
    /picture/,
  ],
  [
    "a stylesheet on another origin",
    { tail: '<link rel="stylesheet" href="https://fonts.example/a.css">' },
    /another origin/,
  ],
  [
    "an inline style that imports a stylesheet",
    { head: '<style data-critical>@import url("/_astro/sheet.css");.hero{color:red}</style>' },
    /@import/,
  ],
];

for (const [name, options, reason] of REFUSALS) {
  test(`refuses ${name}`, async () => {
    const root = guest(options);
    if (name.startsWith("bytes")) {
      const path = join(root, "guest/dist/server/entry.mjs");
      const source = readFileSync(path, "utf8");
      writeFileSync(
        path,
        source.replace(
          `+ '</body></html>').replaceAll`,
          `+ globalThis.__n + '</body></html>').replaceAll`,
        ),
      );
    }
    const { out, exitCode } = await run(root, "guest");
    expect(exitCode).toBe(1);
    expect(
      out
        .split("\n")
        .filter((text) => text.startsWith("::error::"))
        .join("\n"),
    ).toMatch(reason);
  });
}

test("refuses a page of defaults that never read the invite", async () => {
  const root = guest();
  const path = join(root, "guest/dist/server/entry.mjs");
  const source = readFileSync(path, "utf8");
  writeFileSync(path, source.replace("invite = await res.json();", "await res.json();"));
  const { out, exitCode } = await run(root, "guest");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*fixture/);
});

test("refuses a static app that holds no page", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "empty static 1\n");
  put(root, "first-load.txt", "* * first-load warn 6000\n");
  put(root, "empty/dist/.vite/manifest.json", "{}");
  const { out, exitCode } = await run(root, "empty");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*no page/);
});

test("counts every way a page asks for a file, and its inline code, in first load", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "site static 1\n");
  put(root, "first-load.txt", "* * first-load warn 90000\n");
  const files = {
    "root.js": noise(500, 20),
    "preloaded.js": noise(600, 21),
    "imported.js": noise(700, 22),
    "called.js": noise(800, 23),
    "hydrator.js": noise(900, 24),
    "chunk.css": noise(1000, 25),
    "linked.css": noise(1100, 26),
  };
  for (const [name, text] of Object.entries(files)) put(root, `site/dist/_astro/${name}`, text);
  const manifest = {
    root: { file: "_astro/root.js", css: ["_astro/chunk.css"] },
    preloaded: { file: "_astro/preloaded.js" },
    imported: { file: "_astro/imported.js" },
    called: { file: "_astro/called.js" },
    hydrator: { file: "_astro/hydrator.js" },
  };
  put(root, "site/dist/.vite/manifest.json", JSON.stringify(manifest));
  const style = `.a{content:"${noise(300, 27)}"}`;
  const module = 'import"/_astro/imported.js";import("/_astro/called.js");';
  const html = `<html><head><link rel="modulepreload" href="/_astro/preloaded.js"><link rel="stylesheet" href="/_astro/linked.css"><style>${style}</style></head><body><script type="module">${module}</script><astro-island component-url="/_astro/root.js" before-hydration-url="/_astro/hydrator.js"></astro-island></body></html>`;
  put(root, "site/dist/index.html", html);
  const { out, exitCode } = await run(root, "site");
  expect(exitCode).toBe(0);
  const js = ["root.js", "preloaded.js", "imported.js", "called.js", "hydrator.js"] as const;
  const jsBytes = js.reduce((total, name) => total + gz(files[name]), 0);
  const cssBytes = gz(files["chunk.css"]) + gz(files["linked.css"]);
  const inlineBytes = gz(`${style}\n${module}`);
  expect(line(out, "site /")).toContain(
    `first load ${jsBytes + cssBytes + inlineBytes} B (JS ${jsBytes} B, CSS ${cssBytes} B, inline ${inlineBytes} B)`,
  );
});

test("adds a script that blocks the head to first paint, and not one that waits", async () => {
  const paint = async (attributes: string) => {
    const root = newRoot();
    put(root, "sizes.txt", "site static 1\n");
    put(root, "first-load.txt", "* * first-load warn 90000\n");
    put(root, "site/dist/_astro/a.js", noise(3000, 28));
    put(root, "site/dist/.vite/manifest.json", JSON.stringify({ a: { file: "_astro/a.js" } }));
    const html = `<html><head><script ${attributes} src="/_astro/a.js"></script></head><body></body></html>`;
    put(root, "site/dist/index.html", html);
    const { out } = await run(root, "site");
    return Number(/first paint (\d+)/.exec(line(out, "site /"))?.[1]) - gz(html);
  };
  expect(await paint("")).toBe(gz(noise(3000, 28)));
  for (const waits of ["defer", "async", 'type="module"']) expect(await paint(waits)).toBe(0);
});

test("the most specific limit wins, wherever its row is", async () => {
  const first = await run(
    guest({
      limits: `* * first-load warn 1\n${LIMITS.replace(/^\* .*$/m, "")}`.replace("9000", "100"),
    }),
    "guest",
  );
  expect(first.exitCode).toBe(1);
  expect(first.out).toMatch(/::error::guest basic-invite \[classic\] first load .* limit of 100 B/);
  const both = await run(
    guest({ limits: "* basic-invite first-load fail 1\nguest * first-load warn 2\n" }),
    "guest",
  );
  expect(both.exitCode).toBe(0);
  expect(both.out).toMatch(/::warning::guest basic-invite \[classic\] first load .* limit of 2 B/);
});

test("a page exactly at its limit passes, and one byte over fails", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "site static 1\n");
  site(root, "site", noise(4000, 29));
  const size = gz(noise(4000, 29));
  put(root, "first-load.txt", `site / first-load fail ${size}\n`);
  expect((await run(root, "site")).exitCode).toBe(0);
  put(root, "first-load.txt", `site / first-load fail ${size - 1}\n`);
  expect((await run(root, "site")).exitCode).toBe(1);
});

test("refuses a missing dist", async () => {
  const root = newRoot();
  put(root, "sizes.txt", "guest worker 1\n");
  put(root, "first-load.txt", LIMITS);
  put(root, "guest/package.json", "{}");
  const { out, exitCode } = await run(root, "guest");
  expect(exitCode).toBe(1);
  expect(out).toMatch(/::error::.*dist/);
});

const BAD_LIMITS: readonly (readonly [string, string])[] = [
  ["a missing field", "guest basic-invite first-load 9000\n"],
  ["an extra field", "guest basic-invite first-load fail 9000 9000\n"],
  ["an unknown measure", "guest basic-invite size fail 9000\n"],
  ["an unknown action", "guest basic-invite first-load stop 9000\n"],
  ["a size that is not a whole number", "guest basic-invite first-load fail 9e3\n"],
  ["the same row twice", `${LIMITS}guest basic-invite first-load fail 9000\n`],
  [
    "a row for a page the app does not have",
    `${LIMITS}guest basic-invitation first-load fail 9000\n`,
  ],
  ["a row for an app that is not guarded", `${LIMITS}gone * first-load warn 9000\n`],
  ["no rows", "# nothing\n"],
];

for (const [name, limits] of BAD_LIMITS) {
  test(`refuses a limits file with ${name}`, async () => {
    const { out, exitCode } = await run(guest({ limits }), "guest");
    expect(exitCode).toBe(1);
    expect(out).toMatch(/::error::.*first-load\.txt/);
  });
}

test("refuses no argument and an app with no row in the size budgets", async () => {
  const root = guest();
  expect((await run(root)).exitCode).toBe(1);
  const unknown = await run(root, "scripts");
  expect(unknown.exitCode).toBe(1);
  expect(unknown.out).toMatch(/::error::.*scripts/);
});

test("CI runs the guard on every app after the builds it reads", () => {
  const ci = readFileSync(CI, "utf8");
  const call = ci.indexOf("run: bun run scripts/guard-first-load.ts --all");
  expect(call).toBeGreaterThan(ci.search(/run: bun run build\b/));
  expect(ci.search(/run: bun run build\b/)).toBeGreaterThan(0);
});

test("the CI step that runs the guard can fail the job", () => {
  const ci = Bun.YAML.parse(readFileSync(CI, "utf8")) as {
    jobs: Record<
      string,
      { steps?: { run?: string; if?: string; "continue-on-error"?: boolean }[] }
    >;
  };
  const jobs = Object.values(ci.jobs).map(({ steps = [] }) => steps);
  const steps =
    jobs.find((all) => all.some(({ run: r }) => r?.includes("guard-first-load.ts"))) ?? [];
  const guard = steps.findIndex(({ run: r }) => r?.includes("guard-first-load.ts"));
  expect(steps[guard]?.run?.trim()).toBe("bun run scripts/guard-first-load.ts --all");
  expect(steps[guard]?.if).toBeUndefined();
  expect(steps[guard]?.["continue-on-error"]).toBeUndefined();
  expect(steps.slice(0, guard).some(({ run: r }) => /^bun run build\b/m.test(r ?? ""))).toBe(true);
});

test("the committed limits hold a basic invite to the owner's 150 KB and 14 KB", () => {
  const limits = readFileSync(new URL("../first-load-budgets.txt", import.meta.url), "utf8");
  expect(limits).toMatch(/^cire\/invites\s+basic-invite\s+first-load\s+fail\s+150000\b/m);
  expect(limits).toMatch(/^cire\/invites\s+basic-invite\s+first-paint\s+fail\s+14000\b/m);
  expect(limits).toMatch(/^cire\/invites\s+premium-invite\s+first-load\s+fail\s+\d+\b/m);
  expect(limits).toMatch(/^\*\s+\*\s+first-load\s+warn\s+150000\b/m);
});
