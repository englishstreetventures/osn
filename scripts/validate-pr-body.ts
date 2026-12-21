#!/usr/bin/env bun

import { readFileSync } from "node:fs";

/** The six permitted top-level headings of a pull-request body, in order. */
export const PERMITTED_HEADINGS = [
  "Impact",
  "Summary",
  "Workspaces affected",
  "Issues",
  "Decisions",
  "Test plan",
] as const;

/** Inputs for validating a pull-request body and its surrounding metadata. */
export interface ValidatePrBodyInput {
  readonly body: string;
  readonly title?: string;
  readonly branch?: string;
  readonly commitMessages?: string;
  readonly changesetAndWikiAddedLines?: string;
  readonly draft?: boolean;
  readonly tracker?: boolean;
}

const FINDING_ID_PATTERN = /(^|[^A-Za-z0-9])([spc][-‐‑–][a-z][0-9]+)/gi;
const TRACKER_WORDING_PATTERN = /\b(?:down from|no longer|previously|used to|was exposed)\b|→|->/gi;
const HOLD_LINE_PATTERN = /^[ \t>*-]*\*\*do not merge until\b/i;
const RAW_GH_MARKDOWN_IMG = /!\[[^\]]*\]\(https:\/\/raw\.githubusercontent/g;
const HTML_IMG_TAG = /<img\b[^>]*>/gi;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const FENCED_BLOCK = /^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm;
const INLINE_CODE = /`[^`\n]+`/g;
const TRACKER_REF_PATTERN = /\b(?:englishstreetventures\/)?osn-tracker#[0-9]+\b/i;
const ISSUE_REF_PATTERN =
  /(^|[^A-Za-z0-9_./-])((?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|osn-tracker|osn)?#[0-9]+)\b/gi;

function stripFencedBlocks(text: string): string {
  return text.replace(FENCED_BLOCK, "");
}

function stripCodeAndComments(text: string): string {
  return stripFencedBlocks(text).replace(HTML_COMMENT, "").replace(INLINE_CODE, "");
}

/** Return any private-lens finding IDs matched in text. */
export function findFindingIds(text: string): readonly string[] {
  const hits: string[] = [];
  for (const match of text.matchAll(FINDING_ID_PATTERN)) {
    const token = match[2];
    if (token !== undefined) hits.push(token);
  }
  return hits;
}

/** Whether a pull-request body references a private tracker issue or marks itself tracked privately. */
export function isTrackerBody(body: string): boolean {
  const stripped = stripCodeAndComments(body);
  if (TRACKER_REF_PATTERN.test(stripped)) return true;
  const issuesSection = extractSection(body, "Issues");
  return (
    issuesSection !== null && /\bTracked privately\./.test(stripCodeAndComments(issuesSection))
  );
}

/** Return forbidden before-and-after wording matches outside fenced blocks and HTML comments. */
export function findTrackerWordingHits(text: string): readonly string[] {
  const cleaned = stripFencedBlocks(text).replace(HTML_COMMENT, "");
  const hits: string[] = [];
  for (const match of cleaned.matchAll(TRACKER_WORDING_PATTERN)) {
    hits.push(match[0]);
  }
  return hits;
}

/** Return screenshot formatting violations outside fenced code blocks. */
export function findScreenshotIssues(body: string): readonly string[] {
  const cleaned = stripFencedBlocks(body);
  const issues: string[] = [];
  for (const match of cleaned.matchAll(RAW_GH_MARKDOWN_IMG)) {
    issues.push(`markdown raw.githubusercontent image without HTML width: ${match[0]}`);
  }
  for (const match of cleaned.matchAll(HTML_IMG_TAG)) {
    const tag = match[0];
    if (!/\bwidth\s*=/i.test(tag)) {
      issues.push(`<img> tag missing width attribute: ${tag.replaceAll(/\s+/g, " ")}`);
    }
  }
  return issues;
}

function extractSection(body: string, heading: string): string | null {
  const lines = body.split(/\r?\n/);
  const target = `## ${heading}`;
  const start = lines.findIndex((line) => line.trimEnd() === target);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i]?.startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

function normalizeIssueRef(raw: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(raw) && /^#[0-9]{6}$/.test(raw)) {
    return null;
  }
  const lower = raw.toLowerCase();
  if (lower.startsWith("englishstreetventures/osn#")) {
    return `osn#${raw.slice("englishstreetventures/osn#".length)}`;
  }
  if (lower.startsWith("englishstreetventures/osn-tracker#")) {
    return `osn-tracker#${raw.slice("englishstreetventures/osn-tracker#".length)}`;
  }
  if (lower.startsWith("#")) {
    return `osn${raw}`;
  }
  return lower;
}

/** Return normalized issue references listed more than once across Issues and Out of scope. */
export function findDuplicateIssues(body: string): readonly string[] {
  const issuesSection = extractSection(body, "Issues") ?? "";
  const decisionsSection = extractSection(body, "Decisions") ?? "";
  const outOfScopeMatch = /^\*\*Out of scope\*\*[\s\S]*$/m.exec(decisionsSection);
  const scopeText = stripCodeAndComments(
    `${issuesSection}\n${outOfScopeMatch ? outOfScopeMatch[0] : ""}`,
  );

  const counts = new Map<string, number>();
  for (const match of scopeText.matchAll(ISSUE_REF_PATTERN)) {
    const token = match[2];
    if (token === undefined) continue;
    const normalized = normalizeIssueRef(token);
    if (normalized === null) continue;
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([ref]) => ref)
    .toSorted();
}

function findHoldParagraphs(text: string): readonly string[] {
  const lines = text.split(/\r?\n/);
  const paragraphs: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (!HOLD_LINE_PATTERN.test(line)) continue;
    const block: string[] = [line];
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j] ?? "";
      if (next.trim() === "" || next.startsWith("#")) break;
      block.push(next);
      i = j;
    }
    paragraphs.push(block.join("\n"));
  }
  return paragraphs;
}

/** Validate a pull-request body against every repository formatting and privacy rule. */
export function validatePrBody(input: ValidatePrBodyInput): readonly string[] {
  const errors: string[] = [];
  const lines = input.body.split(/\r?\n/);
  const rawHeadings = lines
    .filter((line) => line.startsWith("## "))
    .map((line) => line.slice(3).trimEnd());

  const permittedSet = new Set<string>(PERMITTED_HEADINGS);
  for (const heading of PERMITTED_HEADINGS) {
    if (!rawHeadings.includes(heading)) {
      errors.push(`missing required section heading: ## ${heading}`);
    }
  }
  for (const heading of rawHeadings) {
    if (!permittedSet.has(heading)) {
      errors.push(`unexpected top-level heading: ## ${heading}`);
    }
  }
  if (rawHeadings.length !== PERMITTED_HEADINGS.length) {
    errors.push(
      `expected exactly ${PERMITTED_HEADINGS.length} top-level headings, found ${rawHeadings.length}`,
    );
  } else if (rawHeadings.some((heading, idx) => heading !== PERMITTED_HEADINGS[idx])) {
    errors.push(`top-level headings are out of order: ${rawHeadings.join(", ")}`);
  }

  for (const heading of PERMITTED_HEADINGS) {
    const section = extractSection(input.body, heading);
    if (section === null) continue;
    const trimmed = section.trim();
    if (trimmed === "") {
      errors.push(`section ## ${heading} is blank (write None when empty)`);
      continue;
    }
    if (heading === "Impact") {
      if (/^none\.?$/i.test(trimmed)) {
        errors.push("## Impact must describe the effect and cannot be None");
      } else {
        const nonHoldLines = trimmed
          .split(/\r?\n/)
          .filter((line) => line.trim() !== "" && !HOLD_LINE_PATTERN.test(line));
        if (nonHoldLines.length === 0) {
          errors.push("## Impact must contain impact prose before any Do not merge until line");
        }
      }
    }
  }

  const findingSources: readonly (readonly [string, string | undefined])[] = [
    ["PR body", input.body],
    ["PR title", input.title],
    ["branch name", input.branch],
    ["commit messages", input.commitMessages],
  ];
  for (const [label, text] of findingSources) {
    if (text === undefined || text === "") continue;
    for (const id of findFindingIds(text)) {
      errors.push(`private finding ID in ${label}: ${id}`);
    }
  }

  const isTracker = input.tracker === true || isTrackerBody(input.body);
  if (isTracker) {
    for (const hit of findTrackerWordingHits(input.body)) {
      errors.push(`tracker before-and-after wording in PR body: ${hit}`);
    }
    if (input.commitMessages) {
      for (const hit of findTrackerWordingHits(input.commitMessages)) {
        errors.push(`tracker before-and-after wording in commit messages: ${hit}`);
      }
    }
    if (input.changesetAndWikiAddedLines) {
      for (const hit of findTrackerWordingHits(input.changesetAndWikiAddedLines)) {
        errors.push(`tracker before-and-after wording in changeset/wiki diff: ${hit}`);
      }
    }
  }

  for (const screenshotError of findScreenshotIssues(input.body)) {
    errors.push(screenshotError);
  }

  const impactSection = extractSection(input.body, "Impact") ?? "";
  const impactHolds = findHoldParagraphs(impactSection);
  const allHolds = findHoldParagraphs(stripFencedBlocks(input.body));
  if (allHolds.length > impactHolds.length) {
    errors.push("Do not merge until line must sit at the end of ## Impact");
  }
  for (const hold of allHolds) {
    if (/osn-tracker/i.test(hold)) {
      errors.push("Do not merge until line must never reference osn-tracker");
    }
  }
  if (input.draft === true && impactHolds.length === 0) {
    errors.push("draft pull request requires a Do not merge until line at the end of ## Impact");
  }

  for (const dup of findDuplicateIssues(input.body)) {
    errors.push(`duplicate issue reference across Issues / Out of scope: ${dup}`);
  }

  return errors;
}

function runGit(args: readonly string[]): string | null {
  const res = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  return res.success ? res.stdout.toString() : null;
}

function addedLinesFromDiff(patch: string): string {
  const kept: string[] = [];
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      continue;
    }
    if (inHunk && line.startsWith("+") && !line.startsWith("+++")) {
      kept.push(line.slice(1));
    }
  }
  return kept.join("\n");
}

interface CliOptions {
  readonly file: string;
  readonly title?: string;
  readonly branch?: string;
  readonly base?: string;
  readonly draft: boolean;
  readonly tracker: boolean;
  readonly noGit: boolean;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  let file = "PR-BODY.md";
  let title: string | undefined;
  let branch: string | undefined;
  let base: string | undefined;
  let draft = false;
  let tracker = false;
  let noGit = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--draft") {
      draft = true;
    } else if (arg === "--tracker") {
      tracker = true;
    } else if (arg === "--no-git") {
      noGit = true;
    } else if (arg === "--title") {
      title = argv[i + 1];
      i += 1;
    } else if (arg === "--branch") {
      branch = argv[i + 1];
      i += 1;
    } else if (arg === "--base") {
      base = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith("-")) {
      file = arg;
    }
  }

  return { file, title, branch, base, draft, tracker, noGit };
}

if (import.meta.main) {
  const opts = parseCliArgs(process.argv.slice(2));
  let body: string;
  try {
    body = readFileSync(opts.file, "utf8");
  } catch {
    process.stderr.write(`error: cannot read ${opts.file}\n`);
    process.exit(1);
  }

  let branch = opts.branch;
  let commitMessages: string | undefined;
  let changesetAndWikiAddedLines: string | undefined;

  if (!opts.noGit) {
    branch ??= runGit(["branch", "--show-current"])?.trim() ?? undefined;
    const baseRef = opts.base ?? "refs/remotes/origin/main";
    const fork = runGit(["merge-base", baseRef, "HEAD"])?.trim();
    if (fork) {
      commitMessages = runGit(["log", "--format=%B", `${fork}..HEAD`]) ?? undefined;
      const diffPatch = runGit(["diff", "-U0", fork, "--", ".changeset", "wiki"]) ?? "";
      changesetAndWikiAddedLines = addedLinesFromDiff(diffPatch);
    }
  }

  const errors = validatePrBody({
    body,
    title: opts.title,
    branch,
    commitMessages,
    changesetAndWikiAddedLines,
    draft: opts.draft,
    tracker: opts.tracker,
  });

  if (errors.length > 0) {
    process.stderr.write(`PR body validation failed (${errors.length} issue(s)):\n`);
    for (const error of errors) {
      process.stderr.write(`- ${error}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(`ok: ${opts.file} passed all checks.\n`);
}
