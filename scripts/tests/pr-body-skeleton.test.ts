import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PERMITTED_HEADINGS } from "../validate-pr-body";

const root = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const writePr = read(".claude/skills/write-pr/SKILL.md");
const prepPr = read(".claude/skills/prep-pr/SKILL.md");

function writePrSkeleton(): string[] {
  const step = writePr.slice(writePr.indexOf("## Step 1 — The skeleton, first"));
  const block = step.match(/```markdown\n([\s\S]*?)\n```/);
  if (!block) throw new Error("write-pr: no markdown skeleton block under Step 1");
  return headings(block[1] ?? "");
}

function prepPrSkeleton(): string[] {
  const block = prepPr.match(/cat > PR-BODY\.md <<'EOF'\n([\s\S]*?)\nEOF/);
  if (!block) throw new Error("prep-pr: no PR-BODY.md heredoc skeleton");
  return headings(block[1] ?? "");
}

function headings(text: string): string[] {
  return text.split("\n").filter((line) => line.startsWith("## "));
}

function shapeCheckHeadings(text: string): string[][] {
  const checks = [...text.matchAll(/grep -c '\^## \\\(([^)]*)\\\)\$'/g)];
  return checks.map((match) => (match[1] ?? "").split("\\|"));
}

const SIX = ["Impact", "Summary", "Workspaces affected", "Issues", "Decisions", "Test plan"];

describe("PR body skeleton", () => {
  test("write-pr's skeleton carries exactly the six permitted headings, in order", () => {
    expect(writePrSkeleton()).toEqual(SIX.map((name) => `## ${name}`));
  });

  test("prep-pr's skeleton carries exactly the same six headings, in order", () => {
    expect(prepPrSkeleton()).toEqual(writePrSkeleton());
  });

  test("validate-pr-body.ts carries the exact same six headings, in order", () => {
    expect<readonly string[]>(PERMITTED_HEADINGS).toEqual(SIX);
  });

  test("every shape check names the six headings, and the same six", () => {
    const checks = [...shapeCheckHeadings(writePr), ...shapeCheckHeadings(prepPr)];

    expect(checks.length).toBeGreaterThan(0);
    for (const names of checks) {
      expect(names).toEqual(SIX);
    }
  });

  test("the sentence that states the count agrees with the skeleton", () => {
    const counts = [...`${writePr}\n${prepPr}`.matchAll(/must print `(\d+)`/g)].map((m) => m[1]);

    expect(counts.length).toBeGreaterThan(0);
    for (const count of counts) {
      expect(count).toBe(String(SIX.length));
    }
  });
});
