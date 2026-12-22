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

const window = new Window();
afterAll(() => window.happyDOM.close());

function problems(source: string): string[] {
  const host = window.document.createElement("div");
  host.innerHTML = source;
  const found: string[] = [];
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
  const painted = shapes.some((el) => el.getAttribute("fill") === "currentColor");
  if (!painted) found.push("nothing painted in currentColor");
  return found;
}

const good =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path fill="currentColor" d="M0 0h4v4z"/></svg>';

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

  it.each([
    ["a fixed colour", good.replace("currentColor", "#000"), "fill #000"],
    ["a fixed size", good.replace("viewBox", 'width="4" viewBox'), "<svg width>"],
    ["no viewBox", good.replace(' viewBox="0 0 4 4"', ""), 'viewBox ""'],
    ["an id", good.replace("<path", '<path id="a"'), "<path id>"],
    ["a title", good.replace("<path", "<title>Cire</title><path"), "<title>"],
    ["a script", good.replace("<path", "<script></script><path"), "<script>"],
    ["an event handler", good.replace("<path", '<path onload="a()"'), "<path onload>"],
  ])("refuses a file with %s", (_what, source, reason) => {
    expect(problems(good)).toEqual([]);
    expect(problems(source)).toContain(reason);
  });
});
