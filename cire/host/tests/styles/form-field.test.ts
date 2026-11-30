import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Every form field is the portal's one height, 34px: the shared control's
 * `form` size, or `form-compact` in a narrow cell (DESIGN.md §4, "One
 * form-field height"). A field added without one renders at 36px beside 34px
 * neighbours and nothing on screen says so, so this reads every `<Input` and
 * `<Select` tag under `src/` and names those without it. The only one is the
 * filter part in `FilterField.tsx`, `size="sm"`, 28px with round ends, in the
 * track's look, beside its search box, the shared `sm` box on a native input; every filter is one of them (`<FilterSearch`, `<FilterSelect`),
 * found by its file and a marker in its own handler, not by line number. A
 * height class on a field would fight its size, so none carries `h-8.5` or
 * `h-7`.
 *
 * Static: a tag runs from its name to the first `>` outside braces and quotes,
 * so an arrow function's `=>` inside a prop cannot end it early.
 */
const SRC = join(import.meta.dirname, "..", "..", "src");

/** The opening tag at `start` (`<Input` or `<Select`), through its closing `>`. */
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

/**
 * The filter parts: `FilterSelect`'s `<Select`, the one `sm` field by tag, and
 * `FilterSearch`'s native input, which draws the shared control's `sm` box
 * itself so its magnifier has room.
 */
const FILTER_PARTS = ["components/FilterField.tsx:<Select"];

/** Each filter: the file it is in and text unique to its own tag. */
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
    // A scan that found nothing would pass whatever the source says.
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter((f) => /\bh-(8\.5|7)\b/.test(f.tag)).map((f) => f.at)).toEqual([]);
    const controls = all.filter((f) => /^<(Input|Select)\b/.test(f.tag));
    const without = controls.filter((f) => !/\bsize="form(-compact)?"/.test(f.tag));
    expect(without.map((f) => `${f.file}:${f.tag.match(/^<\w+/)![0]}`)).toEqual(FILTER_PARTS);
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
    // A filter part takes its size from itself, never from its caller.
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
