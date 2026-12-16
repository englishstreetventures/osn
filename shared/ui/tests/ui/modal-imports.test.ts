import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");

function specifiers(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const from = [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s+"([^"]+)"/g)];
  const bare = [...source.matchAll(/(?:^|\n)\s*import\s+"([^"]+)"/g)];
  return [...from, ...bare].map((m) => m[1]!);
}

function local(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const base = resolve(dirname(from), specifier);
  return [`${base}.ts`, `${base}.tsx`, base].find((path) => existsSync(path));
}

function graph(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const walk = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    for (const specifier of specifiers(file)) {
      const next = local(file, specifier);
      if (next) walk(next);
      else if (!specifier.startsWith(".")) packages.add(specifier);
    }
  };
  walk(entry);
  return { files, packages };
}

describe.each(["ui/modal.tsx", "ui/modal-parts.tsx"])("%s's import graph", (entry) => {
  const { files, packages } = graph(resolve(SRC, entry));

  it("reaches no `dialog.tsx`, which loads UI SDK's dialog and the sheet drag", () => {
    expect([...files].map((f) => f.slice(SRC.length + 1))).not.toContain("ui/dialog.tsx");
    expect(files.size).toBeGreaterThan(0);
  });

  it("loads no Kobalte and no UI SDK dialog", () => {
    expect([...packages].filter((p) => p.startsWith("@kobalte"))).toEqual([]);
    expect([...packages].filter((p) => p.startsWith("@ui-sdk/solid/dialog"))).toEqual([]);
  });
});

describe("the walk itself", () => {
  it("does see `dialog.tsx`'s own UI SDK dialog import, so a pass means something", () => {
    const { packages } = graph(resolve(SRC, "ui/dialog.tsx"));
    expect([...packages].some((p) => p.startsWith("@ui-sdk/solid/dialog"))).toBe(true);
  });
});
