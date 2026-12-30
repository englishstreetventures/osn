import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;

const ROUTERS = [
  ".claude/agents/designer.md",
  ".claude/skills/design-system/SKILL.md",
  ".claude/skills/review-design/SKILL.md",
];

const SKILL_FILE = /\.claude\/skills\/[a-z0-9-]+\/[A-Za-z0-9_./-]+\.md/g;

describe("skill files that routers open by path", () => {
  for (const router of ROUTERS) {
    test(`${router} names only files that exist`, () => {
      const text = readFileSync(join(ROOT, router), "utf8");
      const named = [...new Set(text.match(SKILL_FILE) ?? [])];
      const missing = named.filter((path) => !existsSync(join(ROOT, path)));
      expect(missing).toEqual([]);
    });
  }

  test("review-design opens review-animations, gestures, animation-performance and break-ui files", () => {
    const text = readFileSync(join(ROOT, ".claude/skills/review-design/SKILL.md"), "utf8");
    for (const path of [
      ".claude/skills/review-animations/STANDARDS.md",
      ".claude/skills/break-ui/CATALOG.md",
      ".claude/skills/gestures/SKILL.md",
      ".claude/skills/animation-performance/SKILL.md",
    ]) {
      expect(text).toContain(path);
    }
  });
});

describe("modern-web-guidance routing", () => {
  const PINNED = "DISABLE_TELEMETRY=1 npx -y modern-web-guidance@1.0.5";

  test("the design-system row holds the pinned, telemetry-off command", () => {
    const text = readFileSync(join(ROOT, ".claude/skills/design-system/SKILL.md"), "utf8");
    expect(text).toContain(PINNED);
    expect(text).not.toMatch(/npx -y modern-web-guidance@latest/);
  });

  test("every file that routes to the skill is installed and linked", () => {
    expect(existsSync(join(ROOT, ".agents/skills/modern-web-guidance/SKILL.md"))).toBe(true);
    expect(lstatSync(join(ROOT, ".claude/skills/modern-web-guidance")).isSymbolicLink()).toBe(true);
    for (const path of [
      ".claude/agents/designer.md",
      ".claude/agents/implementer.md",
      ".claude/agents/design-mechanic.md",
      ".claude/skills/design-system/SKILL.md",
      ".claude/skills/new-feat/references/skills-routing.md",
      ".claude/skills/review-design/SKILL.md",
    ]) {
      expect(readFileSync(join(ROOT, path), "utf8")).toContain("modern-web-guidance");
    }
  });
});

describe("modern-web-guidance CLI matches the installed skill", () => {
  const REVIEWED: Record<string, string> = {
    "1.0.1": "2026_11_10-47b4c80e",
    "1.0.2": "2026_11_16-268fb9ea",
    "1.0.5": "2026_12_03-43a3eefc",
  };

  test("the pinned CLI release bundles the guides the installed skill names", () => {
    const route = readFileSync(join(ROOT, ".claude/skills/design-system/SKILL.md"), "utf8");
    const cli = route.match(/npx -y modern-web-guidance@(\d+\.\d+\.\d+)/)?.[1] ?? "";
    const skill = readFileSync(join(ROOT, ".agents/skills/modern-web-guidance/SKILL.md"), "utf8");
    const installed = skill.match(/--skill-version (\S+)/)?.[1] ?? "";
    expect(cli).not.toBe("");
    expect(installed).not.toBe("");
    expect(REVIEWED[cli]).toBe(installed);
  });
});

describe("the afk and active skills", () => {
  for (const name of ["afk", "active"]) {
    test(`only the owner can start ${name}`, () => {
      const text = readFileSync(join(ROOT, `.claude/skills/${name}/SKILL.md`), "utf8");
      expect(text.split(/^---$/m)[1] ?? "").toMatch(/^disable-model-invocation: true$/m);
    });
  }
});

describe("third-party skill frontmatter", () => {
  const SKILLS = join(ROOT, ".agents/skills");
  const frontmatter = (name: string) =>
    readFileSync(join(SKILLS, name, "SKILL.md"), "utf8").split(/^---$/m)[1] ?? "";

  test("the skills that run only by the owner's call keep disable-model-invocation", () => {
    for (const name of ["review-animations", "prototype", "pick-ui-library"]) {
      expect(frontmatter(name)).toMatch(/^disable-model-invocation: true$/m);
    }
  });

  test("no third-party skill grants itself tools", () => {
    const granting = readdirSync(SKILLS, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(SKILLS, d.name, "SKILL.md")))
      .map((d) => d.name)
      .filter((name) => /^allowed-tools:/m.test(frontmatter(name)));
    expect(granting).toEqual([]);
  });
});
