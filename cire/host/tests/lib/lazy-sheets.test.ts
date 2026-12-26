import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { HookParameters } from "astro";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import lazySheets from "../../src/lib/lazy-sheets";

const PAGE = '<link rel="stylesheet" href="/_astro/page.BoS46u_C.css">';
const SETUP = '<link rel="stylesheet" href="/_astro/Setup.CHaTi_Vg.css">';
const PRELOADS = '["_astro/Setup.Bx.js","_astro/Setup.CHaTi_Vg.css"]';

describe("lazySheets", () => {
  let dist: string;

  beforeEach(async () => {
    dist = await mkdtemp(join(tmpdir(), "host-lazy-sheets-"));
    await mkdir(join(dist, "_astro"));
    await mkdir(join(dist, "login"));
    await write("index.html", `<head>${PAGE}${SETUP}</head>`);
    await write("login/index.html", `<head>${PAGE}</head>`);
    await write("_astro/OrganiserApp.js", PRELOADS);
  });

  afterEach(() => rm(dist, { recursive: true, force: true }));

  const write = (path: string, contents: string) => writeFile(join(dist, path), contents);
  const read = (path: string) => readFile(join(dist, path), "utf8");

  async function build(...names: string[]): Promise<void> {
    const done = lazySheets(...names).hooks["astro:build:done"];
    await done?.({ dir: pathToFileURL(`${dist}/`) } as HookParameters<"astro:build:done">);
  }

  it("takes the lazy chunk's stylesheet out of the page, and no other", async () => {
    await build("Setup");
    expect(await read("index.html")).toBe(`<head>${PAGE}</head>`);
    expect(await read("login/index.html")).toBe(`<head>${PAGE}</head>`);
  });

  it("leaves a stylesheet whose name only begins the same", async () => {
    const other = '<link rel="stylesheet" href="/_astro/SetupNotes.CHaTi_Vg.css">';
    await write("index.html", `<head>${other}${SETUP}</head>`);
    await build("Setup");
    expect(await read("index.html")).toBe(`<head>${other}</head>`);
  });

  it("stops the build when no page links the stylesheet", async () => {
    await expect(build("Setup", "Wizard")).rejects.toThrow(/no page links Wizard/);
  });

  it("stops the build when no script fetches the stylesheet", async () => {
    await write("_astro/OrganiserApp.js", '["_astro/Setup.Bx.js"]');
    await expect(build("Setup")).rejects.toThrow(
      /no script fetches \/_astro\/Setup\.CHaTi_Vg\.css/,
    );
    expect(await read("index.html")).toContain(SETUP);
  });
});
