import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Window } from "happy-dom";
import { afterAll, describe, expect, it } from "vitest";

const BRAND = join(import.meta.dirname, "../src/brand");
const FILES = ["lockup.svg", "monogram-small.svg", "monogram.svg"];

const ALLOWED = {
  svg: ["xmlns", "viewBox", "fill"],
  g: ["fill", "fill-rule", "clip-rule", "transform"],
  path: ["d", "fill", "fill-rule", "clip-rule", "transform"],
} as Record<string, string[]>;

const MAX_BYTES = {
  "lockup.svg": 6000,
  "monogram-small.svg": 3000,
  "monogram.svg": 6000,
} as Record<string, number>;

const SPACE = "[ \\t\\r\\n]";
const tagged = (tag: string) =>
  `<${tag}(?:${SPACE}+(?:${ALLOWED[tag]!.join("|")})="[^"<>&]*")*${SPACE}*`;
const PLAIN = new RegExp(
  `^(?:${tagged("svg")}>(?:${SPACE}|${tagged("g")}/?>|${tagged("path")}/?>|</(?:g|path)>)*(?:</svg>${SPACE}*)?)?`,
);

const STRAY = "markup beyond plain <svg>, <g> and <path> tags, from ";
const UNPAINTED = "a <path> not painted in currentColor";

function stray(source: string): string | undefined {
  const plain = PLAIN.exec(source)![0];
  if (plain.length < source.length) return source.slice(plain.length, plain.length + 40);
  return plain.trimEnd().endsWith("</svg>") ? undefined : "the end of the file";
}

const window = new Window();
afterAll(() => window.happyDOM.close());

function problems(source: string): string[] {
  const host = window.document.createElement("div");
  host.innerHTML = source;
  const found: string[] = [];
  const extra = stray(source);
  if (extra) found.push(STRAY + extra);
  const roots = [...host.children];
  if (roots.length !== 1 || roots[0]!.tagName.toLowerCase() !== "svg") found.push("not one <svg>");
  const box = roots[0]?.getAttribute("viewBox") ?? "";
  if (!/^0 0 [\d.]+ [\d.]+$/.test(box)) found.push(`viewBox "${box}"`);
  if (host.textContent!.trim() !== "") found.push("text");
  const shapes = [...host.querySelectorAll("*")];
  for (const el of shapes) {
    const tag = el.tagName.toLowerCase();
    const allowed = ALLOWED[tag];
    if (!allowed) {
      found.push(`<${tag}>`);
      continue;
    }
    for (const { name, value } of el.attributes) {
      if (!allowed.includes(name)) found.push(`<${tag} ${name}>`);
      if (name === "fill" && !["currentColor", "none"].includes(value ?? ""))
        found.push(`fill ${value}`);
    }
  }
  for (const shape of host.querySelectorAll("path")) {
    const fill = shape.closest("[fill]")?.getAttribute("fill");
    if (fill !== "currentColor") found.push(UNPAINTED);
  }
  const painted = shapes.some((el) => el.getAttribute("fill") === "currentColor");
  if (!painted) found.push("nothing painted in currentColor");
  return found;
}

const good =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path fill="currentColor" d="M0 0h4v4z"/></svg>';
const drawn = (inside: string, root = "") => `<svg viewBox="0 0 4 4"${root}>${inside}</svg>`;

describe("the brand artwork in src/brand", () => {
  it("is the three files the swap steps name", () => {
    expect(
      readdirSync(BRAND)
        .filter((name) => name.endsWith(".svg"))
        .toSorted(),
    ).toEqual(FILES);
  });

  it.each(FILES)("%s is one plain drawing in currentColor", (name) => {
    expect(problems(readFileSync(join(BRAND, name), "utf8"))).toEqual([]);
  });

  it.each(FILES)("%s stays under its byte ceiling", (name) => {
    expect(readFileSync(join(BRAND, name)).length).toBeLessThanOrEqual(MAX_BYTES[name]!);
  });

  it.each([
    ["the paint on its root", drawn('<path d="M0 0h4v4z"/>', ' fill="currentColor"')],
    ["the paint on a group", drawn('<g fill="currentColor"><path d="M0 0h4v4z"></path></g>')],
    ["fill none on its root", good.replace(" viewBox", ' fill="none" viewBox')],
    [
      "line breaks between its parts",
      good.replace(" viewBox", "\n  viewBox").replace("><", ">\n<"),
    ],
  ])("takes a file with %s", (_what, source) => {
    expect(problems(source)).toEqual([]);
  });

  it.each([
    ["a fixed colour", good.replace("currentColor", "#000"), "fill #000"],
    ["a fixed size", good.replace("viewBox", 'width="4" viewBox'), "<svg width>"],
    ["no viewBox", good.replace(' viewBox="0 0 4 4"', ""), 'viewBox ""'],
    ["an id", good.replace("<path", '<path id="a"'), "<path id>"],
    ["a title", good.replace("<path", "<title>Cire</title><path"), "<title>"],
    ["a script", good.replace("<path", "<script></script><path"), "<script>"],
    ["an event handler", good.replace("<path", '<path onload="a()"'), "<path onload>"],
    [
      "a shape with no paint",
      drawn('<path fill="currentColor" d="M0 0"/><path d="M0 0"/>'),
      UNPAINTED,
    ],
    [
      "a shape painted none",
      good.replace("</svg>", '<path fill="none" d="M0 0"/></svg>'),
      UNPAINTED,
    ],
  ])("refuses a file with %s", (_what, source, reason) => {
    expect(problems(good)).toEqual([]);
    expect(problems(source)).toContain(reason);
  });

  it.each([
    [
      "a script after <!-->",
      good.replace("<path", "<!--><script>a()</script><!-- --><path"),
      "<!-->",
    ],
    [
      "an image after <!-->",
      good.replace("<path", "<!--><img src=x onerror=a()><!-- --><path"),
      "<!-->",
    ],
    ["a half-open <svg> after its end", `${good}<svg onload="a()"-->`, "<svg onload"],
    ["a half-open <path> after its end", `${good}<path onload="a()"-->`, "<path onload"],
    ["a comment", good.replace("<path", "<!-- Jane Doe --><path"), "<!-- Jane Doe"],
    ["an XML declaration", `<?xml version="1.0"?>${good}`, "<?xml"],
    ["a DOCTYPE", `<!DOCTYPE svg>${good}`, "<!DOCTYPE"],
    ["an entity in a value", good.replace("M0 0", "M0&#32;0"), "<path"],
    ["no closing tag", good.replace("</svg>", ""), "the end of the file"],
  ])("refuses a file with %s, and names it", (_what, source, at) => {
    expect(problems(source).find((problem) => problem.startsWith(STRAY))).toContain(STRAY + at);
  });
});
