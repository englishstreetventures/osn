import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { TYPOGRAPHY_FALLBACKS, TYPOGRAPHY_VAR_NAMES, type TypographyKey } from "../src/index";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const SCANNED = [
  "cire/invites/src/frames",
  "cire/invites/src/components",
  "cire/invites/src/styles",
  "cire/host/src/components",
] as const;

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".css", ".astro"];

function filesUnder(relative: string): string[] {
  const absolute = `${REPO_ROOT}${relative}`;
  const stat = statSync(absolute);
  if (stat.isFile()) return [absolute];
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && SOURCE_EXTENSIONS.some((e) => entry.name.endsWith(e)))
    .map((entry) => `${entry.parentPath}/${entry.name}`);
}

interface VarReference {
  file: string;
  key: TypographyKey;
  fallback: string | null;
}

function typographyReferences(): VarReference[] {
  const byVarName = new Map<string, TypographyKey>(
    Object.entries(TYPOGRAPHY_VAR_NAMES).map(([key, name]) => [name, key as TypographyKey]),
  );
  const pattern = /var\(\s*(--invite-(?:heading|body)-[a-z-]+?)\s*(?:,\s*([^)]*?)\s*)?\)/g;
  const refs: VarReference[] = [];

  for (const relative of SCANNED) {
    for (const file of filesUnder(relative)) {
      if (file.includes(".test.")) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(pattern)) {
        const key = byVarName.get(match[1]!);
        if (!key) continue;
        refs.push({
          file: file.slice(REPO_ROOT.length),
          key,
          fallback: match[2] === undefined ? null : match[2],
        });
      }
    }
  }
  return refs;
}

describe("typography fallbacks stay in lockstep across packages", () => {
  const refs = typographyReferences();

  test("the scan actually finds the consumers", () => {
    expect(refs.length).toBeGreaterThanOrEqual(30);
    const files = new Set(refs.map((r) => r.file));
    expect([...files].some((f) => f.startsWith("cire/invites/src/frames/classic/"))).toBe(true);
    expect([...files].some((f) => f.startsWith("cire/invites/src/frames/gala/"))).toBe(true);
    expect([...files].some((f) => f.startsWith("cire/invites/src/frames/atelier/"))).toBe(true);
    expect(files).toContain("cire/invites/src/components/LoginSection.tsx");
    expect([...files].some((f) => f.startsWith("cire/host/"))).toBe(true);
    expect(files).toContain("cire/invites/src/styles/global.css");
  });

  test("every key is exercised somewhere", () => {
    for (const key of Object.keys(TYPOGRAPHY_FALLBACKS) as TypographyKey[]) {
      expect(refs.some((r) => r.key === key)).toBe(true);
    }
  });

  test("no reference omits its fallback", () => {
    const bare = refs.filter((r) => r.fallback === null);
    expect(bare.map((r) => `${r.file}: var(${TYPOGRAPHY_VAR_NAMES[r.key]})`)).toEqual([]);
  });

  test("every fallback matches the canonical value in @cire/theme", () => {
    const wrong = refs
      .filter((r) => r.fallback !== TYPOGRAPHY_FALLBACKS[r.key])
      .map(
        (r) =>
          `${r.file}: var(${TYPOGRAPHY_VAR_NAMES[r.key]}, ${r.fallback}) — expected ${TYPOGRAPHY_FALLBACKS[r.key]}`,
      );
    expect(wrong).toEqual([]);
  });
});
