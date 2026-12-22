import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

function openingTag(text: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (depth === 0 && (ch === '"' || ch === "'")) {
      quote = ch;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    } else if (ch === ">" && depth === 0) {
      return text.slice(start, i + 1);
    }
  }
  return text.slice(start);
}

function fields(): Array<{ file: string; at: string; tag: string }> {
  const found: Array<{ file: string; at: string; tag: string }> = [];
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".tsx"),
  );
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    for (const m of text.matchAll(/<(Input|Select|FilterSearch|FilterSelect)(?=[\s/>])/g)) {
      const line = text.slice(0, m.index).split("\n").length;
      found.push({ file, at: `${file}:${line}`, tag: openingTag(text, m.index) });
    }
  }
  return found;
}

const FILTER_PARTS = ["components/FilterField.tsx:<Select"];

const SIZED_BY_CALLER = "components/VendorFields.tsx";

const FILTERS = [
  { file: "components/SeatingView.tsx", marker: "setEventId(" },
  { file: "components/SeatingView.tsx", marker: "openPlan(" },
  { file: "components/GuestTable.tsx", marker: "handleSearchInput(" },
  { file: "components/RsvpView.tsx", marker: "setQuery(" },
  { file: "components/RsvpView.tsx", marker: 'aria-label="Sort guests"' },
  { file: "components/DirectoryBrowseView.tsx", marker: "setCategory(" },
  { file: "components/DirectoryBrowseView.tsx", marker: "setQ(" },
  { file: "components/DirectoryBrowseView.tsx", marker: "setLocation(" },
];

describe("Input and Select", () => {
  it("carry the one form-field height, except the named filters", () => {
    const all = fields();
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((f) => /\bh-(8\.5|7)\b/.test(f.tag)).map((f) => f.at)).toEqual([]);
    const controls = all.filter((f) => /^<(Input|Select)\b/.test(f.tag));
    const without = controls.filter(
      (f) =>
        !/\bsize=(?:"form(?:-compact)?"|\{props\.compact \? "form-compact" : "form"\})/.test(f.tag) &&
        !(f.file === SIZED_BY_CALLER && f.tag.includes("size={props.size}")),
    );
    expect(without.map((f) => `${f.file}:${f.tag.match(/^<\w+/)![0]}`)).toEqual(FILTER_PARTS);
    expect(readFileSync(join(SRC, SIZED_BY_CALLER), "utf8")).toContain(
      '  size: "form" | "form-compact";',
    );
    expect(without.every((f) => /\bsize="sm"/.test(f.tag))).toBe(true);
    const filters = all.filter((f) => /^<Filter(Search|Select)\b/.test(f.tag));
    const named = filters.map((f) => {
      const filter = FILTERS.find((x) => x.file === f.file && f.tag.includes(x.marker));
      return filter ? `${filter.file} ${filter.marker}` : f.at;
    });
    expect(named.toSorted()).toEqual(FILTERS.map((x) => `${x.file} ${x.marker}`).toSorted());
    const search = readFileSync(join(SRC, "components", "FilterField.tsx"), "utf8");
    expect(search).toContain('controlClass("sm",');
    expect(search).toContain("CONTROL_HEIGHT.sm");
    expect(filters.filter((f) => /\bsize=/.test(f.tag)).map((f) => f.at)).toEqual([]);
  });

  it("keep each named filter on a filter part", () => {
    const parts = FILTERS.map((filter) => {
      const tag = fields().find((f) => f.file === filter.file && f.tag.includes(filter.marker));
      return `${filter.file} ${filter.marker}: ${/^<Filter(Search|Select)\b/.test(tag?.tag ?? "") ? "filter" : "not a filter"}`;
    });
    expect(parts).toEqual(FILTERS.map((x) => `${x.file} ${x.marker}: filter`));
  });
});
