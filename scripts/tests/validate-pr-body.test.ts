import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PERMITTED_HEADINGS,
  findDuplicateIssues,
  findFindingIds,
  findScreenshotIssues,
  findTrackerWordingHits,
  isTrackerBody,
  validatePrBody,
} from "../validate-pr-body";

const VALID_BODY = `## Impact

Organisers see accurate preflight verdicts in one command, down from six shell calls.

## Summary

Adds preflight and PR-body validation scripts.

## Workspaces affected

None (scripts/changeset-required.sh printed \`skip\`).

## Issues

Closes #2963

## Decisions

**Out of scope** — None.

## Test plan

| Gate | Command | Commit | Result |
|---|---|---|---|
| Script tests | \`bun run test:scripts\` | \`abc1234\` | 10 pass, 0 fail |
`;

const VALID_TRACKER_BODY = `## Impact

Guest sessions last 14 days.

## Summary

Sets the guest session cookie lifetime to 14 days.

## Workspaces affected

- \`@cire/api\` — patch changeset.

## Issues

Closes englishstreetventures/osn-tracker#8598

## Decisions

**Out of scope** — None.

## Test plan

| Gate | Command | Commit | Result |
|---|---|---|---|
| Tests | \`bun run --cwd cire/api test:run\` | \`abc1234\` | 10 pass, 0 fail |
`;

describe("validatePrBody", () => {
  test("passes on a valid six-section body", () => {
    const errors = validatePrBody({
      body: VALID_BODY,
      title: "Skills: cut per-PR shell round trips",
      branch: "chore/agent-token-efficiency",
      draft: false,
      tracker: false,
    });
    expect(errors).toEqual([]);
    expect(PERMITTED_HEADINGS).toEqual([
      "Impact",
      "Summary",
      "Workspaces affected",
      "Issues",
      "Decisions",
      "Test plan",
    ]);
  });

  test("fails when a required heading is missing", () => {
    const body = VALID_BODY.replace("## Decisions\n\n**Out of scope** — None.\n\n", "");
    const errors = validatePrBody({ body });
    expect(errors.some((e) => e.includes("Decisions"))).toBe(true);
  });

  test("fails when a seventh heading is added or a raw ## appears inside the body", () => {
    const extra = `${VALID_BODY}\n## Follow-ups\n\nNone\n`;
    expect(validatePrBody({ body: extra }).some((e) => e.includes("Follow-ups"))).toBe(true);

    const inFence = `${VALID_BODY}\n\`\`\`markdown\n## Extra inside fence\n\`\`\`\n`;
    expect(validatePrBody({ body: inFence }).length).toBeGreaterThan(0);
  });

  test("fails when headings are out of order", () => {
    const reordered = `## Summary

What changed.

## Impact

Why it matters.

## Workspaces affected

None

## Issues

Closes #1

## Decisions

None

## Test plan

None
`;
    const errors = validatePrBody({ body: reordered });
    expect(errors.some((e) => e.toLowerCase().includes("order"))).toBe(true);
  });

  test("fails when Impact is None, None., blank, or hold-line-only, and when any other section is blank", () => {
    const noneImpact = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "None",
    );
    expect(validatePrBody({ body: noneImpact }).some((e) => e.includes("Impact"))).toBe(true);

    const periodNone = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "None.",
    );
    expect(validatePrBody({ body: periodNone }).some((e) => e.includes("Impact"))).toBe(true);

    const holdOnly = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "**Do not merge until** the owner approves the release.",
    );
    expect(validatePrBody({ body: holdOnly, draft: true }).some((e) => e.includes("Impact"))).toBe(
      true,
    );

    const blankDecisions = VALID_BODY.replace("**Out of scope** — None.", "");
    expect(validatePrBody({ body: blankDecisions }).some((e) => e.includes("Decisions"))).toBe(
      true,
    );
  });

  test("fails on tracker finding IDs in body, title, branch, or commits (ASCII and Unicode hyphens, any case) and allows G-/U-/T- IDs", () => {
    expect(findFindingIds("Fixes S-H1 in claim route")).toHaveLength(1);
    expect(findFindingIds("Fixes s\u2010h1 and P\u2013W2 and c\u2011m3")).toHaveLength(3);
    expect(findFindingIds("Fixes G-M1, U-H2, and T-M1 coverage")).toEqual([]);

    expect(
      validatePrBody({
        body: VALID_BODY.replace("Adds preflight", "Fixes S-H1 and adds preflight"),
      }).some((e) => e.includes("S-H1")),
    ).toBe(true);

    expect(
      validatePrBody({
        body: VALID_BODY,
        title: "Cire API: fix P-W2 query loop",
      }).some((e) => e.includes("P-W2")),
    ).toBe(true);

    expect(
      validatePrBody({
        body: VALID_BODY,
        branch: "fix/c-m1-consent",
      }).some((e) => e.includes("c-m1")),
    ).toBe(true);

    expect(
      validatePrBody({
        body: VALID_BODY,
        commitMessages: "chore: harden route\n\nAddresses S-M2 in handler",
      }).some((e) => e.includes("S-M2")),
    ).toBe(true);
  });

  test("detects tracker bodies accurately and checks before-and-after wording without flagging Mermaid arrows or HTML comments", () => {
    expect(isTrackerBody(VALID_TRACKER_BODY)).toBe(true);
    expect(isTrackerBody(VALID_BODY.replace("Closes #2963", "Tracked privately."))).toBe(true);
    expect(
      isTrackerBody(
        VALID_BODY.replace(
          "Adds preflight",
          "Checks `englishstreetventures/osn-tracker#1` formatting inside code spans",
        ),
      ),
    ).toBe(false);

    const leakedBody = VALID_TRACKER_BODY.replace(
      "Guest sessions last 14 days.",
      "Guest sessions last 14 days, down from 30 days.",
    );
    expect(validatePrBody({ body: leakedBody }).some((e) => e.includes("down from"))).toBe(true);

    const mermaidWiki = [
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "  B -> C",
      "```",
      "<!-- harmless note -->",
      "Sessions last 14 days.",
    ].join("\n");
    expect(findTrackerWordingHits(mermaidWiki)).toEqual([]);
    expect(findTrackerWordingHits("<!-- down from 30 days -->")).toEqual(["down from"]);
    expect(findTrackerWordingHits("```mermaid\nflowchart LR\n  A --> B\n```\r\n")).toEqual([]);

    const leakedWiki = "Sessions were previously 30 days.\n";
    expect(findTrackerWordingHits(leakedWiki)).toHaveLength(1);

    expect(
      validatePrBody({
        body: VALID_BODY.replace("Adds preflight", "Handles `osn-tracker#1` in code spans cleanly"),
      }),
    ).toEqual([]);
  });

  test("checks screenshot width attributes across single-line, multiline, uppercase, and fenced blocks", () => {
    expect(
      findScreenshotIssues('<img src="https://example.com/a.png" alt="a" width="360">'),
    ).toEqual([]);
    expect(
      findScreenshotIssues('<img\n  src="https://example.com/a.png"\n  alt="a"\n  width="480"\n>'),
    ).toEqual([]);
    expect(findScreenshotIssues('<img src="https://example.com/a.png" alt="a">')).toHaveLength(1);
    expect(findScreenshotIssues('<IMG\n  src="https://example.com/a.png"\n>')).toHaveLength(1);
    expect(
      findScreenshotIssues(
        "![shot](https://raw.githubusercontent.com/englishstreetventures/osn/assets/x/a.png)",
      ),
    ).toHaveLength(1);
    expect(
      findScreenshotIssues('```html\n<img src="https://example.com/example.png">\n```'),
    ).toEqual([]);
  });

  test("validates Do not merge until placement, multiline tracker leakage, and draft pairing", () => {
    const validDraft = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "Organisers see accurate preflight verdicts.\n\n**Do not merge until** the owner chooses option A or B on #2963.",
    );
    expect(validatePrBody({ body: validDraft, draft: true })).toEqual([]);

    expect(
      validatePrBody({ body: VALID_BODY, draft: true }).some((e) =>
        e.includes("Do not merge until"),
      ),
    ).toBe(true);

    const wrongSection = VALID_BODY.replace(
      "Adds preflight and PR-body validation scripts.",
      "Adds preflight scripts.\n\n**Do not merge until** production migrates.",
    );
    expect(
      validatePrBody({ body: wrongSection, draft: true }).some((e) => e.includes("Impact")),
    ).toBe(true);

    const wrappedTrackerHold = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "Organisers see accurate preflight verdicts.\n\n**Do not merge until** the owner reviews\nenglishstreetventures/osn-tracker#9001.",
    );
    expect(
      validatePrBody({ body: wrappedTrackerHold, draft: true }).some((e) =>
        e.includes("osn-tracker"),
      ),
    ).toBe(true);
  });

  test("flags duplicate issue references with repo normalization while ignoring hex colors and code spans", () => {
    const dupPublic = VALID_BODY.replace(
      "Closes #2963",
      "Closes #2963\n\n**Raised against this branch**\n\n- englishstreetventures/osn#2963 — duplicate",
    );
    expect(findDuplicateIssues(dupPublic)).toContain("osn#2963");

    const dupShort = VALID_BODY.replace("**Out of scope** — None.", "**Out of scope** — osn#2963");
    expect(findDuplicateIssues(dupShort)).toContain("osn#2963");

    const dupTracker = VALID_TRACKER_BODY.replace(
      "Closes englishstreetventures/osn-tracker#8598",
      "Closes englishstreetventures/osn-tracker#8598\n\n**Raised against this branch**\n\n- osn-tracker#8598",
    );
    expect(findDuplicateIssues(dupTracker)).toContain("osn-tracker#8598");

    const hexAndCode = VALID_BODY.replace(
      "Closes #2963",
      "Closes #2963\n\nNote: colour `#000000` and `#000000` plus example `#2963` in code",
    );
    expect(findDuplicateIssues(hexAndCode)).toEqual([]);
  });

  test("CLI validates tracker wording across commit messages, changesets, and wiki diffs in a temp git repo", async () => {
    const dir = await mkdtemp(join(tmpdir(), "validate-pr-body-"));
    try {
      const git = (args: string[]) => {
        const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        if (!res.success) throw new Error(res.stderr.toString());
        return res.stdout.toString();
      };
      git(["init", "-b", "main"]);
      git(["config", "user.name", "Test"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "commit.gpgsign", "false"]);

      await mkdir(join(dir, "wiki"), { recursive: true });
      await writeFile(join(dir, "wiki", "auth.md"), "# Auth\n\nSessions expire.\n");
      git(["add", "."]);
      git(["commit", "-m", "init"]);

      git(["checkout", "-b", "fix/cire-session-lifetime"]);
      await writeFile(
        join(dir, "wiki", "auth.md"),
        "# Auth\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nSessions expire in 14 days.\n",
      );
      git(["add", "."]);
      git(["commit", "-m", "fix: set session lifetime to 14 days"]);

      const bodyPath = join(dir, "PR-BODY.md");
      await writeFile(bodyPath, VALID_TRACKER_BODY);

      const scriptPath = join(import.meta.dir, "..", "validate-pr-body.ts");
      const ok = Bun.spawnSync(
        [
          "bun",
          scriptPath,
          bodyPath,
          "--base",
          "main",
          "--title",
          "Cire API: set session lifetime",
        ],
        { cwd: dir, stdout: "pipe", stderr: "pipe" },
      );
      expect(ok.exitCode).toBe(0);

      await writeFile(
        join(dir, "wiki", "auth.md"),
        "# Auth\n\nSessions expire in 14 days, down from 30 days.\n",
      );
      git(["add", "."]);
      git(["commit", "-m", "docs: note session lifetime"]);

      const bad = Bun.spawnSync(
        [
          "bun",
          scriptPath,
          bodyPath,
          "--base",
          "main",
          "--title",
          "Cire API: set session lifetime",
        ],
        { cwd: dir, stdout: "pipe", stderr: "pipe" },
      );
      expect(bad.exitCode).toBe(1);
      expect(bad.stderr.toString()).toContain("down from");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects multiline hold-only Impact, prose after hold line, fenced hold example masking, and data-width on img", () => {
    const multilineHoldOnly = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "**Do not merge until** the owner approves\nthe production release.",
    );
    expect(
      validatePrBody({ body: multilineHoldOnly, draft: true }).some((e) => e.includes("Impact")),
    ).toBe(true);

    const proseAfterHold = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "Organisers see verdicts.\n\n**Do not merge until** approved.\n\nMore impact text after hold.",
    );
    expect(
      validatePrBody({ body: proseAfterHold, draft: true }).some((e) =>
        e.includes("end of ## Impact"),
      ),
    ).toBe(true);

    const fencedHoldMask = VALID_BODY.replace(
      "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
      "Organisers see verdicts.\n\n```markdown\n**Do not merge until** example\n```",
    );
    expect(
      validatePrBody({ body: fencedHoldMask, draft: true }).some((e) =>
        e.includes("Do not merge until"),
      ),
    ).toBe(true);

    expect(findScreenshotIssues('<img src="a.png" data-width="360">')).toHaveLength(1);
    expect(findScreenshotIssues("Inline `<img>` mention in docs.")).toEqual([]);
  });

  test("enforces tracker redaction on title, commitMessages, changeset/wiki diffs, and --tracker flag", () => {
    expect(
      validatePrBody({
        body: VALID_BODY.replace(
          "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
          "Sessions last 14 days.",
        ),
        title: "Cire API: sessions no longer last 30 days",
        tracker: true,
      }).some((e) => e.includes("PR title")),
    ).toBe(true);

    expect(
      validatePrBody({
        body: VALID_TRACKER_BODY,
        commitMessages: "fix: sessions previously lasted 30 days",
      }).some((e) => e.includes("commit messages")),
    ).toBe(true);

    expect(
      validatePrBody({
        body: VALID_BODY,
        changesetAndWikiFiles: ["Fixes S-H1 in auth handler"],
      }).some((e) => e.includes("S-H1")),
    ).toBe(true);

    const bareHex = VALID_BODY.replace(
      "Closes #2963",
      "Closes #2963\n\nColour #000000 and #000000",
    );
    expect(findDuplicateIssues(bareHex)).toEqual([]);
  });

  test("CLI fails closed on empty/bad --base, unknown flags, missing files, untracked changesets, and supports --no-git and --tracker", async () => {
    const dir = await mkdtemp(join(tmpdir(), "validate-pr-cli-edge-"));
    try {
      const git = (args: string[]) => {
        const res = Bun.spawnSync(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
        if (!res.success) throw new Error(res.stderr.toString());
        return res.stdout.toString();
      };
      git(["init", "-b", "main"]);
      git(["config", "user.name", "Test"]);
      git(["config", "user.email", "test@example.com"]);
      git(["config", "commit.gpgsign", "false"]);
      await writeFile(join(dir, "README.md"), "# repo\n");
      git(["add", "."]);
      git(["commit", "-m", "init"]);
      git(["checkout", "-b", "fix/tracker-edge"]);

      const bodyPath = join(dir, "PR-BODY.md");
      await writeFile(
        bodyPath,
        VALID_BODY.replace(
          "Organisers see accurate preflight verdicts in one command, down from six shell calls.",
          "Sessions last 14 days.",
        ),
      );
      const scriptPath = join(import.meta.dir, "..", "validate-pr-body.ts");

      expect(
        Bun.spawnSync(["bun", scriptPath, bodyPath, "--base", ""], { cwd: dir }).exitCode,
      ).toBe(1);
      expect(
        Bun.spawnSync(["bun", scriptPath, bodyPath, "--base", "no-such-ref"], { cwd: dir })
          .exitCode,
      ).toBe(1);
      expect(
        Bun.spawnSync(["bun", scriptPath, bodyPath, "--unknown-flag"], { cwd: dir }).exitCode,
      ).toBe(1);
      expect(
        Bun.spawnSync(["bun", scriptPath, join(dir, "missing.md"), "--no-git"], { cwd: dir })
          .exitCode,
      ).toBe(1);
      expect(Bun.spawnSync(["bun", scriptPath, bodyPath, "--no-git"], { cwd: dir }).exitCode).toBe(
        0,
      );

      await mkdir(join(dir, ".changeset"), { recursive: true });
      await writeFile(
        join(dir, ".changeset/untracked.md"),
        '---\n"@osn/api": patch\n---\n\nSessions used to last 30 days.\n',
      );
      const untrackedFail = Bun.spawnSync(
        ["bun", scriptPath, bodyPath, "--base", "main", "--tracker"],
        { cwd: dir, stdout: "pipe", stderr: "pipe" },
      );
      expect(untrackedFail.exitCode).toBe(1);
      expect(untrackedFail.stderr.toString()).toContain("used to");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
