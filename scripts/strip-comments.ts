#!/usr/bin/env bun
/**
 * Deletes every comment `landmines-style/no-comments` reports under the given
 * paths, using the rule's own spans.
 *
 *   bun scripts/strip-comments.ts [--root <dir>] [--dry-run <report.tsv>] <path>...
 *
 * The rule runs from a temporary config written beside `<root>/oxlintrc.json`
 * (default: the repository root), because oxlint matches `ignorePatterns`
 * relative to the config file. Files the root config ignores stay untouched.
 * A reported `@vitest-environment` or `@refresh` pragma changes behaviour when
 * deleted: the run then exits 1, lists those files and writes nothing.
 * `--dry-run` writes `file<TAB>line<TAB>first line of text` rows instead.
 */
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const RULE = "landmines-style/no-comments";
const JSX_RULE = "strip-comments/empty-jsx-container";
const JSX_PLUGIN = `export default {
  meta: { name: "strip-comments" },
  rules: {
    "empty-jsx-container": {
      create(context) {
        return {
          JSXExpressionContainer(node) {
            if (node.expression.type === "JSXEmptyExpression") context.report({ node, message: "empty" });
          },
        };
      },
    },
  },
};
`;
const OPTIONS = { allow: ["WARNING", "DEFER"] };
const PRAGMA = /@vitest-environment\b|@refresh\b/;
const REPO_ROOT = resolve(import.meta.dir, "..");
const OXLINT = join(REPO_ROOT, "node_modules/oxlint/bin/oxlint");

type Span = { readonly start: number; readonly end: number };
type Report = { readonly file: string; readonly spans: Span[]; readonly containers: Span[] };

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

type Args = {
  readonly root: string;
  readonly dryRun: string | undefined;
  readonly paths: readonly string[];
};

function parseArgs(argv: readonly string[]): Args {
  let root = REPO_ROOT;
  let dryRun: string | undefined;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root")
      root = realpathSync(resolve(argv[++i] ?? fail("--root needs a directory")));
    else if (arg === "--dry-run") dryRun = resolve(argv[++i] ?? fail("--dry-run needs a file"));
    else if (arg !== undefined) paths.push(arg);
  }
  if (paths.length === 0)
    fail("usage: strip-comments.ts [--root <dir>] [--dry-run <tsv>] <path>...");
  return { root, dryRun, paths };
}

function readIgnorePatterns(root: string): readonly string[] {
  const parsed: unknown = Bun.JSONC.parse(readFileSync(join(root, "oxlintrc.json"), "utf8"));
  const patterns = fieldsOf(parsed).get("ignorePatterns");
  return Array.isArray(patterns) ? patterns.filter((p): p is string => typeof p === "string") : [];
}

function fieldsOf(value: unknown): ReadonlyMap<string, unknown> {
  return new Map(typeof value === "object" && value !== null ? Object.entries(value) : []);
}

function lint(root: string, paths: readonly string[]): Report[] {
  const config = join(root, ".strip-comments.oxlintrc.json");
  const plugin = join(root, ".strip-comments-plugin.mjs");
  const result = join(root, ".strip-comments-result.json");
  writeFileSync(plugin, JSX_PLUGIN);
  writeFileSync(
    config,
    JSON.stringify({
      plugins: [],
      categories: { correctness: "off" },
      ignorePatterns: readIgnorePatterns(root),
      jsPlugins: [
        {
          name: "landmines-style",
          specifier: Bun.resolveSync("@interfere/landmines/style", REPO_ROOT),
        },
        { name: "strip-comments", specifier: plugin },
      ],
      rules: { [RULE]: ["error", OPTIONS], [JSX_RULE]: "error" },
    }),
  );
  try {
    const run = Bun.spawnSync(["bun", "--bun", OXLINT, "-c", config, "-f", "json", ...paths], {
      cwd: root,
      stdout: Bun.file(result),
    });
    const output: unknown = JSON.parse(readFileSync(result, "utf8"));
    const diagnostics = fieldsOf(output).get("diagnostics");
    if (!Array.isArray(diagnostics)) {
      fail(`oxlint gave no diagnostics list:\n${run.stderr.toString()}`);
    }
    const byFile = new Map<string, Report>();
    for (const diagnostic of diagnostics) {
      const filename = fieldsOf(diagnostic).get("filename");
      const code = fieldsOf(diagnostic).get("code");
      if (typeof filename !== "string" || typeof code !== "string") continue;
      const isComment = code.includes("no-comments");
      const isContainer = code.includes("empty-jsx-container");
      if (!isComment && !isContainer) continue;
      const labels = fieldsOf(diagnostic).get("labels");
      const span = fieldsOf(Array.isArray(labels) ? labels[0] : undefined).get("span");
      const offset = fieldsOf(span).get("offset");
      const length = fieldsOf(span).get("length");
      if (typeof offset !== "number" || typeof length !== "number") {
        fail(`no span on a ${code} report in ${filename}`);
      }
      const report = byFile.get(filename) ?? {
        file: filename,
        spans: [],
        containers: [],
      };
      (isComment ? report.spans : report.containers).push({ start: offset, end: offset + length });
      byFile.set(filename, report);
    }
    return [...byFile.values()].filter((report) => report.spans.length > 0);
  } finally {
    rmSync(config, { force: true });
    rmSync(plugin, { force: true });
    rmSync(result, { force: true });
  }
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

function lineStartOf(text: string, index: number): number {
  return text.lastIndexOf("\n", index - 1) + 1;
}

function lineEndOf(text: string, index: number): number {
  const end = text.indexOf("\n", index);
  return end === -1 ? text.length : end;
}

function removeOne(text: string, span: Span): string {
  const lineStart = lineStartOf(text, span.start);
  const lineEnd = lineEndOf(text, span.end);
  const before = text.slice(lineStart, span.start);
  const after = text.slice(span.end, lineEnd);
  if (isBlank(before) && isBlank(after)) {
    const next = Math.min(lineEnd + 1, text.length);
    const head = text.slice(0, lineStart);
    const tail = text.slice(next);
    const blankAbove = /(^|\n)[ \t]*\r?\n$/.test(head);
    const blankBelow = /^[ \t]*\r?\n/.test(tail);
    return (blankAbove || head === "") && blankBelow
      ? head + tail.replace(/^[ \t]*\r?\n/, "")
      : head + tail;
  }
  if (isBlank(after)) {
    return text.slice(0, span.start).replace(/[ \t]+$/, "") + text.slice(span.end);
  }
  return text.slice(0, span.start) + text.slice(span.end).replace(/^[ \t]+/, "");
}

function charSpans(bytes: Buffer, spans: readonly Span[]): Span[] {
  const toChar = (offset: number): number => bytes.subarray(0, offset).toString("utf8").length;
  return spans.map((s) => ({ start: toChar(s.start), end: toChar(s.end) }));
}

function firstLine(comment: string): string {
  const line = comment.split("\n")[0] ?? "";
  return line
    .replace(/^\s*(\{\s*)?(\/\/+|\/\*+)\s*/, "")
    .replace(/\*\/\s*\}?\s*$/, "")
    .trim();
}

const { root, dryRun, paths } = parseArgs(process.argv.slice(2));
const reports = lint(root, paths);
type Planned = {
  readonly file: string;
  readonly path: string;
  readonly text: string;
  readonly spans: readonly Span[];
  readonly removals: readonly Span[];
};

function within(outer: Span, inner: Span): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

function plan(report: Report): Planned {
  const path = join(root, report.file);
  const bytes = readFileSync(path);
  const spans = charSpans(bytes, report.spans);
  const containers = charSpans(bytes, report.containers).filter((c) =>
    spans.some((s) => within(c, s)),
  );
  const loose = spans.filter((s) => !containers.some((c) => within(c, s)));
  return {
    file: report.file,
    path,
    text: bytes.toString("utf8"),
    spans,
    removals: [...containers, ...loose],
  };
}

const files = reports.map(plan);

const refused = files.filter((f) => f.spans.some((s) => PRAGMA.test(f.text.slice(s.start, s.end))));
if (refused.length > 0) {
  process.stderr.write(
    `Move these pragmas out of comments first:\n${refused.map((f) => `  ${f.file}`).join("\n")}\n`,
  );
  process.exit(1);
}

if (dryRun !== undefined) {
  const rows = files.flatMap((f) =>
    f.spans
      .toSorted((a, b) => a.start - b.start)
      .map((s) => {
        const line = f.text.slice(0, s.start).split("\n").length;
        return `${f.file}\t${line}\t${firstLine(f.text.slice(s.start, s.end))}\n`;
      }),
  );
  writeFileSync(dryRun, rows.join(""));
} else {
  for (const f of files) {
    if (!existsSync(f.path)) continue;
    const sorted = f.removals.toSorted((a, b) => b.start - a.start);
    writeFileSync(f.path, sorted.reduce(removeOne, f.text));
  }
}
process.stdout.write(
  `${dryRun === undefined ? "stripped" : "found"} ${files.reduce((n, f) => n + f.spans.length, 0)} comments in ${files.length} files\n`,
);
