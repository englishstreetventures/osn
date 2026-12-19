import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "..", "src");

const GOLD_FILL = /^((?:[\w-]+:)*)bg-gold$/;

const LABEL_ELSEWHERE = new Set(["components/EventCard.tsx"]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(tsx|ts|astro)$/.test(entry) && !entry.includes(".test.")) out.push(path);
  }
  return out;
}

function stripComments(source: string): string {
  return source
    .replaceAll(/\{[ \t]*\/\*[\s\S]*?\*\/[ \t]*\}/g, "")
    .replaceAll(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
    .replaceAll(/^\s*\/\/[^\n]*$/gm, "");
}

function strings(source: string): string[] {
  return [...source.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? "",
  );
}

interface GoldFill {
  file: string;
  variant: string;
  labels: string[];
}

function goldFillsIn(file: string, source: string): GoldFill[] {
  return strings(stripComments(source)).flatMap((classes) => {
    const tokens = classes.split(/\s+/);
    return tokens.flatMap((token) => {
      const match = GOLD_FILL.exec(token);
      if (!match) return [];
      const variant = match[1] ?? "";
      const labels = tokens.filter(
        (t) => t.startsWith(`${variant}text-`) && !t.slice(variant.length + 5).includes(":"),
      );
      return [{ file, variant, labels }];
    });
  });
}

const goldFills = (): GoldFill[] =>
  sourceFiles(SRC).flatMap((path) =>
    goldFillsIn(path.slice(SRC.length + 1).replaceAll("\\", "/"), readFileSync(path, "utf8")),
  );

describe("labels on a gold fill", () => {
  it("never writes the page colour on gold, in any state", () => {
    const offenders = goldFills().filter((fill) => fill.labels.includes(`${fill.variant}text-bg`));
    expect(offenders).toEqual([]);
  });

  it("writes every gold fill's label in the on-gold ink, in the same state", () => {
    const offenders = goldFills().filter(
      (fill) =>
        !LABEL_ELSEWHERE.has(fill.file) && !fill.labels.includes(`${fill.variant}text-on-gold`),
    );
    expect(offenders).toEqual([]);
  });

  it("finds the gold fills it is meant to be checking, in any state", () => {
    expect(goldFills().map((fill) => fill.file)).toContain("components/EventCard.tsx");
    expect(
      goldFillsIn("a.tsx", 'class="text-gold-ink hover:bg-gold hover:text-bg focus:text-on-gold"'),
    ).toEqual([{ file: "a.tsx", variant: "hover:", labels: ["hover:text-bg"] }]);
  });
});
