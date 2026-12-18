import { describe, expect, test } from "bun:test";

import {
  decideStop,
  editedPaths,
  lockedTests,
  planChecks,
  removedLines,
  type StopIo,
  type StopState,
} from "../stop-check";

const ROOT = "/r/osn";
const MAIN_WT = "/r/osn-main";
const SIBLING = "/r/osn-sibling";

interface World {
  readonly branches?: Readonly<Record<string, string | null>>;
  readonly fingerprint?: string | null;
  readonly state?: StopState | null;
  readonly failures?: Readonly<Record<string, readonly string[]>>;
  readonly transcripts?: Readonly<Record<string, string>>;
}

interface Run {
  readonly io: StopIo;
  readonly written: Map<string, StopState>;
  readonly checked: string[];
}

const assistantEdit = (name: string, file_path: string) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", name, input: { file_path, old_string: "a" } }] },
  });

function world(w: World = {}): Run {
  const written = new Map<string, StopState>();
  const checked: string[] = [];
  const branches: Record<string, string | null> = {
    [ROOT]: "feat/x",
    [MAIN_WT]: "main",
    [SIBLING]: "feat/y",
    ...w.branches,
  };
  const rootOf = (dir: string) =>
    Object.keys(branches)
      .filter((r) => dir === r || dir.startsWith(`${r}/`))
      .toSorted((a, b) => b.length - a.length)[0] ?? null;
  return {
    written,
    checked,
    io: {
      toplevel: rootOf,
      ours: (root) => root.startsWith("/r/osn"),
      transcript: (path) => w.transcripts?.[path] ?? "",
      branch: (root) => branches[root] ?? null,
      fingerprint: (root) => (w.fingerprint === undefined ? `fp:${root}` : w.fingerprint),
      readState: (key) => written.get(key) ?? w.state ?? null,
      writeState: (key, state) => {
        written.set(key, state);
      },
      runChecks: (root) => {
        checked.push(root);
        return w.failures?.[root] ?? [];
      },
    },
  };
}

const stop = (extra: Record<string, unknown> = {}) => ({
  hook_event_name: "Stop",
  session_id: "s1",
  cwd: ROOT,
  stop_hook_active: false,
  ...extra,
});

const failing = { [ROOT]: ["lint: a.ts:1 bad"] };

describe("hook: when it lets the stop through without checking", () => {
  test("1. input that is not an object, or lacks cwd or session_id", () => {
    const run = world({ failures: failing });
    for (const input of [null, "text", 3, {}, { cwd: ROOT }, { session_id: "s1" }]) {
      expect(decideStop(input, run.io)).toEqual({});
    }
    expect(run.checked).toEqual([]);
  });

  test("2. a cwd outside any git worktree, with no edits elsewhere", () => {
    const run = world({ failures: failing });
    expect(decideStop(stop({ cwd: "/tmp/elsewhere" }), run.io)).toEqual({});
    expect(run.checked).toEqual([]);
  });

  test("3. main, or a detached HEAD", () => {
    const run = world({ failures: { [MAIN_WT]: ["x"] } });
    expect(decideStop(stop({ cwd: MAIN_WT }), run.io)).toEqual({});
    const detached = world({ branches: { [ROOT]: null }, failures: failing });
    expect(decideStop(stop(), detached.io)).toEqual({});
    expect([...run.checked, ...detached.checked]).toEqual([]);
  });

  test("4. a subagent that writes no code", () => {
    for (const agent_type of ["reviewer", "explorer", "attacker", "shepherd", undefined]) {
      const run = world({ failures: failing });
      const input = stop({ hook_event_name: "SubagentStop", agent_type, agent_id: "a1" });
      expect(decideStop(input, run.io)).toEqual({});
      expect(run.checked).toEqual([]);
    }
  });

  test("5. a tree unchanged since the last check, passed or failed", () => {
    const run = world({
      state: { fingerprint: `${ROOT}=fp:${ROOT}`, streak: 1, blocked: true },
      failures: failing,
    });
    expect(decideStop(stop(), run.io)).toEqual({});
    expect(run.checked).toEqual([]);
  });

  test("10. an unreadable fingerprint", () => {
    const run = world({ fingerprint: null, failures: failing });
    expect(decideStop(stop(), run.io)).toEqual({});
  });

  test("11. a main session waiting on background tasks", () => {
    const run = world({ failures: failing });
    expect(decideStop(stop({ background_tasks: [{ id: "t1" }] }), run.io)).toEqual({});
    expect(run.checked).toEqual([]);
  });
});

describe("hook: which worktrees it checks", () => {
  test("12. a session in main that edited a sibling worktree checks that worktree", () => {
    const run = world({
      failures: { [SIBLING]: ["lint: x"] },
      transcripts: { "/t/s1.jsonl": assistantEdit("Edit", `${SIBLING}/src/a.ts`) },
    });
    const verdict = decideStop(stop({ cwd: MAIN_WT, transcript_path: "/t/s1.jsonl" }), run.io);
    expect(run.checked).toEqual([SIBLING]);
    expect(verdict.block).toContain("lint: x");
  });

  test("13. a subagent's own transcript names its worktree", () => {
    const run = world({
      failures: { [SIBLING]: ["lint: x"] },
      transcripts: {
        "/t/s1.jsonl": assistantEdit("Edit", `${ROOT}/a.ts`),
        "/t/a1.jsonl": assistantEdit("Write", `${SIBLING}/b.ts`),
      },
    });
    const input = stop({
      hook_event_name: "SubagentStop",
      agent_type: "implementer",
      agent_id: "a1",
      cwd: MAIN_WT,
      transcript_path: "/t/s1.jsonl",
      agent_transcript_path: "/t/a1.jsonl",
    });
    expect(decideStop(input, run.io).block).toBeDefined();
    expect(run.checked).toEqual([SIBLING]);
  });
});

describe("hook: other repositories", () => {
  test("14. a worktree of another repository is never checked", () => {
    const run = world({
      branches: { "/tmp/foreign": "feat/z" },
      failures: { "/tmp/foreign": ["lint: x"] },
      transcripts: { "/t/s1.jsonl": assistantEdit("Edit", "/tmp/foreign/a.ts") },
    });
    expect(
      decideStop(stop({ cwd: "/tmp/foreign", transcript_path: "/t/s1.jsonl" }), run.io),
    ).toEqual({});
    expect(run.checked).toEqual([]);
  });
});

describe("hook: checking", () => {
  test("6. passing checks let the stop through and save the fingerprint", () => {
    const run = world({ state: { fingerprint: "old", streak: 2, blocked: true } });
    expect(decideStop(stop({ stop_hook_active: true }), run.io)).toEqual({});
    expect(run.written.get("s1")).toEqual({
      fingerprint: `${ROOT}=fp:${ROOT}`,
      streak: 0,
      blocked: false,
    });
  });

  test("7. a failure on an ordinary stop blocks with every failure", () => {
    const run = world({ failures: { [ROOT]: ["lint: a.ts:1 bad", "locked tests: 1 line"] } });
    const verdict = decideStop(stop(), run.io);
    expect(verdict.block).toContain("lint: a.ts:1 bad");
    expect(verdict.block).toContain("locked tests: 1 line");
    expect(run.written.get("s1")).toEqual({
      fingerprint: `${ROOT}=fp:${ROOT}`,
      streak: 1,
      blocked: true,
    });
  });

  test("8. a retry after this hook's own block counts", () => {
    const run = world({
      state: { fingerprint: "old", streak: 2, blocked: true },
      failures: failing,
    });
    expect(decideStop(stop({ stop_hook_active: true }), run.io).block).toBeDefined();
    expect(run.written.get("s1")?.streak).toBe(3);
  });

  test("8b. a continuation another hook forced does not count", () => {
    const run = world({
      state: { fingerprint: "old", streak: 3, blocked: false },
      failures: failing,
    });
    expect(decideStop(stop({ stop_hook_active: true }), run.io).block).toBeDefined();
    expect(run.written.get("s1")?.streak).toBe(1);
  });

  test("9. after three retries in a row it gives up; an ordinary stop resets the count", () => {
    const tired = world({
      state: { fingerprint: "old", streak: 3, blocked: true },
      failures: failing,
    });
    const verdict = decideStop(stop({ stop_hook_active: true }), tired.io);
    expect(verdict.block).toBeUndefined();
    expect(verdict.systemMessage).toContain("gave up");

    const fresh = world({
      state: { fingerprint: "old", streak: 3, blocked: true },
      failures: failing,
    });
    expect(decideStop(stop({ stop_hook_active: false }), fresh.io).block).toBeDefined();
    expect(fresh.written.get("s1")?.streak).toBe(1);
  });

  test("a code-writing subagent is checked under its own key", () => {
    for (const agent_type of ["implementer", "mechanic", "designer", "design-mechanic"]) {
      const run = world({ failures: failing });
      const input = stop({ hook_event_name: "SubagentStop", agent_type, agent_id: "a1" });
      expect(decideStop(input, run.io).block).toBeDefined();
      expect(run.written.has("s1.a1")).toBe(true);
      expect(run.written.has("s1")).toBe(false);
    }
  });
});

describe("edited paths from a transcript", () => {
  test("reads Edit, Write and NotebookEdit paths; skips reads, Bash and bad lines", () => {
    const lines = [
      assistantEdit("Edit", "/r/osn/a.ts"),
      assistantEdit("Write", "/r/osn/b.ts"),
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "NotebookEdit", input: { notebook_path: "/r/osn/c.ipynb" } },
          ],
        },
      }),
      assistantEdit("Read", "/r/osn/d.ts"),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Bash", input: { command: "x" } }] },
      }),
      '{not json "tool_use"',
      assistantEdit("Edit", "relative/e.ts"),
      assistantEdit("Edit", "/r/osn/a.ts"),
    ].join("\n");
    expect(editedPaths(lines)).toEqual(["/r/osn/a.ts", "/r/osn/b.ts", "/r/osn/c.ipynb"]);
  });
});

describe("which checks run", () => {
  const has = (paths: readonly string[]) => (path: string) => paths.includes(path);

  test("no code changed: nothing runs", () => {
    expect(planChecks(["wiki/a.md", "osn/api/package.json", "x/tsconfig.json"], has([]))).toEqual({
      lint: [],
      missingInstall: false,
    });
  });

  test("code with no node_modules asks for an install instead", () => {
    expect(planChecks(["osn/api/src/a.ts"], has([])).missingInstall).toBe(true);
  });

  test("lint names changed code files, minus vendored trees", () => {
    const plan = planChecks(
      [
        "osn/api/src/a.ts",
        "cire/web/src/b.tsx",
        "pulse/x.mjs",
        "shared/ui/vendor/orb.ts",
        "cire/waves/vendor/w.ts",
        ".agents/s/x.js",
        "osn/api/package.json",
      ],
      has(["node_modules"]),
    );
    expect(plan).toEqual({
      lint: ["osn/api/src/a.ts", "cire/web/src/b.tsx", "pulse/x.mjs"],
      missingInstall: false,
    });
  });
});

describe("locked tests", () => {
  test("reads the commit and the paths under it", () => {
    const text = [
      "## Locked tests",
      "",
      "Locked tests: 1d56ef631",
      "- `tools/e2e/tests/a.test.ts`",
      "- `osn/api/tests/b.test.ts`",
      "",
      "## Next",
      "- `not/a/lock.ts`",
    ].join("\n");
    expect(lockedTests(text)).toEqual({
      sha: "1d56ef631",
      paths: ["tools/e2e/tests/a.test.ts", "osn/api/tests/b.test.ts"],
    });
  });

  test("no lock line means nothing is locked", () => {
    expect(lockedTests("## Locked tests\n\n- `a.ts`\n")).toBeNull();
    expect(lockedTests("")).toBeNull();
  });

  test("a removed or changed assertion counts; added lines, imports and reflowed code do not", () => {
    const added = ["--- a/x", "+++ b/x", "@@ -1,2 +1,3 @@", "+  expect(b).toBe(2);"].join("\n");
    const imports = [
      "--- a/x",
      "+++ b/x",
      '-import { a } from "./a";',
      '+import { a, b } from "./a";',
      "-  const value = compute(1,",
      "+  const value = compute(1, 2);",
    ].join("\n");
    const changed = [
      "--- a/x",
      "+++ b/x",
      "@@ -1 +1 @@",
      "-  expect(total).toBe(3);",
      "+  expect(total).toBeGreaterThan(0);",
      '-test("rejects", () => {',
      '-  it.each(rows)("x", () => {})',
    ].join("\n");
    expect(removedLines(added)).toEqual([]);
    expect(removedLines(imports)).toEqual([]);
    expect(removedLines(changed)).toEqual([
      "-  expect(total).toBe(3);",
      '-test("rejects", () => {',
      '-  it.each(rows)("x", () => {})',
    ]);
  });
});
