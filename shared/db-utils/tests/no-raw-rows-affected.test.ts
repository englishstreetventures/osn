import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const SCANNED = [
  "osn/api/src",
  "cire/api/src",
  "zap/api/src",
  "pulse/api/src",
  "shared/billing/src",
];

const WRANGLER_CONFIGS = ["*/*/wrangler.toml", "*/*/wrangler.jsonc", "*/*/wrangler.json"];

function tsFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...tsFiles(full));
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

function scrub(line: string): string {
  return line.replace(/\/\/.*$/, "").replace(/(['"`])(?:\\.|(?!\1).)*\1/g, "");
}

const BLOCK_COMMENT_LINE = /^\s*(?:\*|\/\*)/;

const MEMBER = /[\w)\]]\.(changes|rowsAffected)\b/;
const BRACKET = /\[\s*(['"`])(?:changes|rowsAffected)\1\s*\]/;
const DESTRUCTURE = /\{((?:[^{}]|\{[^{}]*\})*)\}\s*=(?![=>])\s*([^\n;]*)/g;
const NAMES = /\b(?:changes|rowsAffected)\b/;
const PLAIN_NAME = /^[A-Za-z_$][\w$]*(?:\s+as\s+[\w$.<>[\], ]+)?\s*$/;

function offendersIn(file: string): string[] {
  const where = relative(REPO_ROOT, file);
  const lines = readFileSync(file, "utf8").split("\n");
  const out: string[] = [];
  lines.forEach((raw, i) => {
    if (MEMBER.test(scrub(raw)) || BRACKET.test(raw.replace(/\/\/.*$/, ""))) {
      out.push(`${where}:${i + 1}  ${raw.trim()}`);
    }
  });
  const code = lines.map((raw) => (BLOCK_COMMENT_LINE.test(raw) ? "" : scrub(raw))).join("\n");
  for (const match of code.matchAll(DESTRUCTURE)) {
    const [whole, pattern = "", source = ""] = match;
    if (!NAMES.test(pattern) || PLAIN_NAME.test(source)) continue;
    const line = code.slice(0, match.index).split("\n").length;
    out.push(`${where}:${line}  ${whole.replaceAll(/\s+/g, " ").trim()}`);
  }
  return out;
}

describe("no raw rows-affected reads outside @shared/db-utils", () => {
  it("every affected-row read in a Worker src tree goes through rowsChanged()", () => {
    const offenders = SCANNED.flatMap((rel) => tsFiles(join(REPO_ROOT, rel)).flatMap(offendersIn));
    expect(
      offenders,
      `Use rowsChanged() from @shared/db-utils instead:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("every Worker whose Wrangler config binds D1 has its src tree scanned", () => {
    const bindsD1 = WRANGLER_CONFIGS.flatMap((pattern) => [
      ...new Bun.Glob(pattern).scanSync(REPO_ROOT),
    ])
      .filter((rel) => !rel.startsWith("node_modules/"))
      .filter((rel) => readFileSync(join(REPO_ROOT, rel), "utf8").includes("d1_databases"));
    expect(bindsD1).not.toEqual([]);
    expect(SCANNED).toEqual(expect.arrayContaining(bindsD1.map((rel) => `${dirname(rel)}/src`)));
  });

  it("every scanned tree and Wrangler config is an input of this package's test:repo task", () => {
    const turbo = Bun.JSONC.parse(
      readFileSync(join(REPO_ROOT, "shared/db-utils/turbo.json"), "utf8"),
    ) as { tasks: Record<string, { inputs?: string[]; dependsOn?: string[] }> };
    expect(turbo.tasks["test:repo"]?.inputs).toEqual(
      expect.arrayContaining([
        ...SCANNED.map((tree) => `$TURBO_ROOT$/${tree}/**`),
        ...WRANGLER_CONFIGS.map((pattern) => `$TURBO_ROOT$/${pattern}`),
      ]),
    );
    expect(turbo.tasks.test?.dependsOn).toContain("test:repo");
  });
});
