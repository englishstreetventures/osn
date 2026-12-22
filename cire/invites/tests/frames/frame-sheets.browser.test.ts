import { FRAMES } from "@cire/invite-frames";
import { describe, expect, it } from "vitest";

import { TEST_ONLY_CLASS } from "../test-support/scan-probe";

import sharedCss from "../../src/styles/page.css?inline";
import sharedSource from "../../src/styles/page.css?raw";
import everyClassCss from "../test-support/every-class.css?inline";

const FRAME_CSS = import.meta.glob<string>("../../src/frames/*/page.css", {
  eager: true,
  query: "?inline",
  import: "default",
});
const SOURCES = import.meta.glob<string>("../../src/**/*.{ts,tsx,astro}", {
  eager: true,
  query: "?raw",
  import: "default",
});
const HAND_WRITTEN = import.meta.glob<string>("../../src/styles/*.css", {
  eager: true,
  query: "?raw",
  import: "default",
});
const PACKAGES = import.meta.glob<string>(
  [
    "../../../ui/src/**/*.{ts,tsx,astro}",
    "../../../../shared/{ui,toast,sortable}/src/**/*.{ts,tsx}",
    "../../../../osn/auth-ui/src/**/*.{ts,tsx}",
  ],
  { eager: true, query: "?raw", import: "default" },
);

const ids = FRAMES.map(({ id }) => id);

function classesOf(css: string): Set<string> {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css.replace(/@import[^;]+;/g, ""));
  const found = new Set<string>();
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        for (const [, name] of rule.selectorText.matchAll(/\.((?:\\.|[\w-])+)/g)) {
          found.add(name!.replace(/\\(.)/g, "$1"));
        }
      }
      if ("cssRules" in rule) visit(rule.cssRules as CSSRuleList);
    }
  };
  visit(sheet.cssRules);
  return found;
}

const blocksOf = (css: string) =>
  [...css.matchAll(/\[data-unlock-pack=["']?([\w-]+)["']?\]/g)].map(([, name]) => name);

const wordsIn = (texts: readonly string[]) =>
  new Set(texts.flatMap((text) => text.split(/[\s"'`]+/)));
const wordsUnder = (dir: string) =>
  wordsIn(
    Object.entries(SOURCES)
      .filter(([path]) => path.startsWith(`../../src/${dir}/`))
      .map(([, text]) => text),
  );

const shared = classesOf(sharedCss);
const everyClass = classesOf(everyClassCss);
const frames = ids.map((id) => {
  const css = FRAME_CSS[`../../src/frames/${id}/page.css`] ?? "";
  return { id, css, classes: classesOf(css), named: wordsUnder(`frames/${id}`) };
});

describe("each frame's stylesheet", () => {
  it("exists for every frame in the catalog and for nothing else", () => {
    expect(Object.keys(FRAME_CSS).toSorted()).toEqual(
      ids.map((id) => `../../src/frames/${id}/page.css`).toSorted(),
    );
  });

  it.each(frames)("$id holds its own unlock times and no other frame's", ({ id, css }) => {
    expect(blocksOf(css)).toEqual([id]);
  });

  it.each(frames)("$id adds only what its own folder names", ({ classes, named }) => {
    const added = [...classes].filter((name) => !shared.has(name));
    expect(added).not.toEqual([]);
    expect(added.filter((name) => !named.has(name))).toEqual([]);
  });

  it.each(frames)("$id holds every class its own folder names", ({ classes, named }) => {
    const wanted = [...everyClass].filter((name) => named.has(name));
    expect(wanted.length).toBeGreaterThan(20);
    expect(wanted.filter((name) => !classes.has(name))).toEqual([]);
  });

  it.each(frames)("$id holds everything the shared stylesheet does", ({ classes }) => {
    expect([...shared].filter((name) => !classes.has(name))).toEqual([]);
  });
});

describe("the shared stylesheet", () => {
  it("holds no frame's unlock times", () => {
    expect(blocksOf(sharedCss)).toEqual([]);
  });

  it("holds no class that frames alone name", () => {
    const elsewhere = wordsIn([
      ...Object.entries(SOURCES)
        .filter(([path]) => !path.startsWith("../../src/frames/"))
        .map(([, text]) => text),
      ...Object.values(PACKAGES),
    ]);
    const written = new Set(
      Object.values(HAND_WRITTEN).flatMap((css) =>
        [...css.matchAll(/\.([a-z][\w-]*)/g)].map(([, name]) => name!),
      ),
    );
    const framesOnly = [...everyClass].filter(
      (name) =>
        !elsewhere.has(name) && !written.has(name) && frames.some(({ named }) => named.has(name)),
    );
    expect(framesOnly.length).toBeGreaterThan(20);
    expect(framesOnly.filter((name) => shared.has(name))).toEqual([]);
  });

  it("scans every folder that ships classes but the frames'", () => {
    const folders = new Set(
      Object.keys(SOURCES).flatMap((path) => /^\.\.\/\.\.\/src\/([^/]+)\//.exec(path)?.[1] ?? []),
    );
    folders.delete("frames");
    const scanned = [...sharedSource.matchAll(/source(?:\(| )"\.\.\/([^"/]+)"/g)].map(
      ([, dir]) => dir,
    );
    expect(folders.size).toBeGreaterThan(2);
    expect(scanned.toSorted()).toEqual([...folders].toSorted());
  });
});

it("ships no class that only a test names", () => {
  expect(everyClass).toContain(TEST_ONLY_CLASS);
  expect(shared).not.toContain(TEST_ONLY_CLASS);
  for (const { classes } of frames) expect(classes).not.toContain(TEST_ONLY_CLASS);
});
