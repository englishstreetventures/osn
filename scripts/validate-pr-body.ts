#!/usr/bin/env bun

import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
  readonly changesetAndWikiFiles?: readonly string[];
  readonly draft?: boolean;
  readonly tracker?: boolean;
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

const MAX_READ_BYTES = 5 * 1024 * 1024;
const LOCAL_TIMEOUT_MS = 15_000;
const FINDING_ID_PATTERN = /(^|[^A-Za-z0-9])([spc][-‐‑–—−][a-z][0-9]+)/gi;
const TRACKER_PROSE_PATTERN = /\b(?:down from|no longer|previously|used to|was exposed)\b/gi;
const TRACKER_ARROW_PATTERN = /→|->/g;
const HOLD_LINE_PATTERN = /^[ \t>*-]*\*\*do not merge until\b/i;
const RAW_GH_MARKDOWN_IMG = /!\[[^\]\n]*\]\(https:\/\/raw\.githubusercontent/g;
const INLINE_CODE = /`[^`\n]+`/g;
const TRACKER_REF_PATTERN = /\b(?:englishstreetventures\/)?osn-tracker#[0-9]+\b/i;
const ISSUE_REF_PATTERN =
  /(^|[^A-Za-z0-9_./-])((?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|osn-tracker|osn)?#[0-9]+)\b/gi;

interface LineClassification {
  readonly line: string;
  readonly inFence: boolean;
  readonly fenceLang: string;
}

function classifyLines(text: string): readonly LineClassification[] {
  const lines = text.split(/\r?\n/);
  const result: LineClassification[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  let fenceLang = "";

  for (const line of lines) {
    if (fenceChar === "") {
      const open = /^[ \t]*(`{3,}|~{3,})([ \t]*([^\s`~]*))?/.exec(line);
      if (open) {
        const marker = open[1]!;
        const rest = line.slice(open[0].length);
        if (!(marker[0] === "`" && rest.includes("`"))) {
          fenceChar = marker[0]!;
          fenceLen = marker.length;
          fenceLang = (open[3] ?? "").toLowerCase();
          result.push({ line, inFence: true, fenceLang });
          continue;
        }
      }
      result.push({ line, inFence: false, fenceLang: "" });
    } else {
      result.push({ line, inFence: true, fenceLang });
      const trimmed = line.trim();
      if (
        trimmed.length >= fenceLen &&
        trimmed[0] === fenceChar &&
        trimmed.split("").every((ch) => ch === fenceChar)
      ) {
        fenceChar = "";
        fenceLen = 0;
        fenceLang = "";
      }
    }
  }

  return result;
}

function stripFencedBlocks(text: string): string {
  return classifyLines(text)
    .filter((entry) => !entry.inFence)
    .map((entry) => entry.line)
    .join("\n");
}

function stripCode(text: string): string {
  return stripFencedBlocks(text).replace(INLINE_CODE, "");
}

function parseSections(body: string): ReadonlyMap<string, string> {
  const lines = body.split(/\r?\n/);
  const sections = new Map<string, string>();
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  for (const line of lines) {
    if (line.startsWith("## ")) {
      if (currentHeading !== null && !sections.has(currentHeading)) {
        sections.set(currentHeading, buffer.join("\n"));
      }
      currentHeading = line.slice(3).trimEnd();
      buffer = [];
    } else if (currentHeading !== null) {
      buffer.push(line);
    }
  }
  if (currentHeading !== null && !sections.has(currentHeading)) {
    sections.set(currentHeading, buffer.join("\n"));
  }
  return sections;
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
  const stripped = stripCode(body);
  if (TRACKER_REF_PATTERN.test(stripped)) return true;
  const issuesSection = parseSections(body).get("Issues");
  return issuesSection !== undefined && /\bTracked privately\b/i.test(stripCode(issuesSection));
}

/** Return forbidden before-and-after wording matches, allowing arrows only inside mermaid fences. */
export function findTrackerWordingHits(text: string): readonly string[] {
  const hits: string[] = [];
  for (const entry of classifyLines(text)) {
    const proseSource = entry.line;
    for (const match of proseSource.matchAll(TRACKER_PROSE_PATTERN)) {
      hits.push(match[0]);
    }
    if (entry.inFence && entry.fenceLang === "mermaid") continue;
    const withoutCommentDelimiters = entry.line.replaceAll("<!--", " ").replaceAll("-->", " ");
    for (const match of withoutCommentDelimiters.matchAll(TRACKER_ARROW_PATTERN)) {
      hits.push(match[0]);
    }
  }
  return hits;
}

/** Return screenshot formatting violations outside fenced blocks and inline code spans. */
export function findScreenshotIssues(body: string): readonly string[] {
  const cleaned = stripCode(body);
  const issues: string[] = [];
  for (const match of cleaned.matchAll(RAW_GH_MARKDOWN_IMG)) {
    issues.push(`markdown raw.githubusercontent image without HTML width: ${match[0]}`);
  }

  const lower = cleaned.toLowerCase();
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf("<img", cursor);
    if (start === -1) break;
    const afterName = lower[start + 4] ?? "";
    if (afterName !== "" && !/[\s/>]/.test(afterName)) {
      cursor = start + 4;
      continue;
    }
    const end = cleaned.indexOf(">", start + 4);
    if (end === -1) break;
    const tag = cleaned.slice(start, end + 1);
    if (!/(?:^|\s)width\s*=/i.test(tag)) {
      issues.push(`<img> tag missing width attribute: ${tag.replaceAll(/\s+/g, " ")}`);
    }
    cursor = end + 1;
  }

  return issues;
}

function normalizeIssueRef(raw: string): string | null {
  if (/^#[0-9]{6}$/.test(raw)) return null;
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
  const sections = parseSections(body);
  const issuesSection = sections.get("Issues") ?? "";
  const decisionsSection = sections.get("Decisions") ?? "";
  const outOfScopeMatch = /^\*\*Out of scope\*\*[\s\S]*$/m.exec(decisionsSection);
  const scopeText = stripCode(`${issuesSection}\n${outOfScopeMatch ? outOfScopeMatch[0] : ""}`);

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

function splitParagraphs(text: string): readonly string[] {
  const lines = text.split(/\r?\n/);
  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (line.trim() === "") {
      if (current.length > 0) {
        paragraphs.push(current.join("\n"));
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) paragraphs.push(current.join("\n"));
  return paragraphs;
}

function isHoldParagraph(paragraph: string): boolean {
  const firstLine = paragraph.split(/\r?\n/)[0] ?? "";
  return HOLD_LINE_PATTERN.test(firstLine);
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

  const sections = parseSections(input.body);
  for (const heading of PERMITTED_HEADINGS) {
    const section = sections.get(heading);
    if (section === undefined) continue;
    const trimmed = section.trim();
    if (trimmed === "") {
      errors.push(`section ## ${heading} is blank (write None when empty)`);
      continue;
    }
    if (heading === "Impact") {
      if (/^none\.?$/i.test(trimmed)) {
        errors.push("## Impact must describe the effect and cannot be None");
      } else {
        const impactParagraphs = splitParagraphs(stripFencedBlocks(section));
        const hasProse = impactParagraphs.some((p) => !isHoldParagraph(p));
        if (!hasProse) {
          errors.push("## Impact must contain impact prose before any Do not merge until line");
        }
        let sawHold = false;
        for (const paragraph of impactParagraphs) {
          if (isHoldParagraph(paragraph)) {
            sawHold = true;
          } else if (sawHold) {
            errors.push("Do not merge until line must sit at the end of ## Impact");
            break;
          }
        }
      }
    }
  }

  const diffChunks = [
    ...(input.changesetAndWikiFiles ?? []),
    ...(input.changesetAndWikiAddedLines ? [input.changesetAndWikiAddedLines] : []),
  ];
  const findingSources: readonly (readonly [string, string | undefined])[] = [
    ["PR body", input.body],
    ["PR title", input.title],
    ["branch name", input.branch],
    ["commit messages", input.commitMessages],
    ...diffChunks.map((chunk): readonly [string, string] => ["changeset/wiki diff", chunk]),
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
    if (input.title) {
      for (const hit of findTrackerWordingHits(input.title)) {
        errors.push(`tracker before-and-after wording in PR title: ${hit}`);
      }
    }
    if (input.commitMessages) {
      for (const hit of findTrackerWordingHits(input.commitMessages)) {
        errors.push(`tracker before-and-after wording in commit messages: ${hit}`);
      }
    }
    for (const chunk of diffChunks) {
      for (const hit of findTrackerWordingHits(chunk)) {
        errors.push(`tracker before-and-after wording in changeset/wiki diff: ${hit}`);
      }
    }
  }

  for (const screenshotError of findScreenshotIssues(input.body)) {
    errors.push(screenshotError);
  }

  const impactSection = sections.get("Impact") ?? "";
  const impactHolds = splitParagraphs(stripFencedBlocks(impactSection)).filter(isHoldParagraph);
  const allHolds = splitParagraphs(stripFencedBlocks(input.body)).filter(isHoldParagraph);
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
  const res = Bun.spawnSync(["git", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCAL_TIMEOUT_MS,
  });
  return res.success ? res.stdout.toString() : null;
}

function addedLinesByFile(patch: string): readonly string[] {
  const files: string[] = [];
  let current: string[] = [];
  let inHunk = false;

  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      if (current.length > 0) files.push(current.join("\n"));
      current = [];
      inHunk = false;
      continue;
    }
    if (line.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (inHunk && line.startsWith("+") && !line.startsWith("+++")) {
      current.push(line.slice(1));
    }
  }
  if (current.length > 0) files.push(current.join("\n"));
  return files;
}

function readSafeFile(path: string): string | null {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function readOptionValue(argv: readonly string[], idx: number, flag: string): string {
  const value = argv[idx + 1];
  if (value === undefined || value === "" || value.startsWith("-")) {
    process.stderr.write(`error: ${flag} requires a non-empty value\n`);
    process.exit(1);
  }
  return value;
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
      title = readOptionValue(argv, i, "--title");
      i += 1;
    } else if (arg === "--branch") {
      branch = readOptionValue(argv, i, "--branch");
      i += 1;
    } else if (arg === "--base") {
      base = readOptionValue(argv, i, "--base");
      i += 1;
    } else if (arg.startsWith("-")) {
      process.stderr.write(`error: unknown flag ${arg}\n`);
      process.exit(1);
    } else {
      file = arg;
    }
  }

  return { file, title, branch, base, draft, tracker, noGit };
}

if (import.meta.main) {
  const opts = parseCliArgs(process.argv.slice(2));
  const body = readSafeFile(opts.file);
  if (body === null) {
    process.stderr.write(`error: cannot read regular file ${opts.file} (max 5 MiB)\n`);
    process.exit(1);
  }

  let branch = opts.branch;
  let commitMessages: string | undefined;
  let changesetAndWikiFiles: string[] = [];

  if (!opts.noGit) {
    const resolvedBranch = branch ?? runGit(["branch", "--show-current"])?.trim();
    if (!resolvedBranch) {
      process.stderr.write("error: cannot resolve current branch; pass --branch or --no-git\n");
      process.exit(1);
    }
    branch = resolvedBranch;

    const baseRef = opts.base ?? "refs/remotes/origin/main";
    if (baseRef.startsWith("-")) {
      process.stderr.write(`error: invalid --base ref: ${baseRef}\n`);
      process.exit(1);
    }
    const verifiedBase = runGit([
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${baseRef}^{commit}`,
    ]);
    if (!verifiedBase) {
      process.stderr.write(
        `error: cannot resolve --base ref ${baseRef}; pass a valid --base or --no-git\n`,
      );
      process.exit(1);
    }
    const fork = runGit(["merge-base", "--end-of-options", baseRef, "HEAD"])?.trim();
    if (!fork) {
      process.stderr.write(`error: cannot compute merge-base against ${baseRef}\n`);
      process.exit(1);
    }

    commitMessages = runGit(["log", "--format=%B", `${fork}..HEAD`]) ?? undefined;
    const diffPatch =
      runGit([
        "diff",
        "-U0",
        "--no-color",
        "--no-ext-diff",
        "--end-of-options",
        fork,
        "--",
        ".changeset",
        "wiki",
      ]) ?? "";
    const diffFiles = [...addedLinesByFile(diffPatch)];

    const root = runGit(["rev-parse", "--show-toplevel"])?.trim();
    if (root) {
      const untrackedRaw =
        runGit(["ls-files", "-z", "--others", "--exclude-standard", "--", ".changeset", "wiki"]) ??
        "";
      for (const rel of untrackedRaw.split("\0").filter(Boolean)) {
        const text = readSafeFile(join(root, rel));
        if (text !== null) diffFiles.push(text);
      }
    }
    changesetAndWikiFiles = diffFiles;
  }

  const errors = validatePrBody({
    body,
    title: opts.title,
    branch,
    commitMessages,
    changesetAndWikiFiles,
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
