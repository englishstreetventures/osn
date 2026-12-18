import { describe, expect, test } from "bun:test";

import {
  decideStop,
  lockedTests,
  planChecks,
  removedLines,
  type StopIo,
  type StopState,
} from "../stop-check";

const ROOT = "/r/osn";

interface World {
  readonly branch?: string | null;
  readonly fingerprint?: string | null;
  readonly state?: StopState | null;
  readonly failures?: readonly string[];
}

interface Run {
  readonly io: StopIo;
  readonly written: Map<string, StopState>;
  readonly checksRun: () => number;
}

function world(w: World = {}): Run {
  const written = new Map<string, StopState>();
  let runs = 0;
  return {
    written,
    checksRun: () => runs,
    io: {
      toplevel: (dir) => (dir.startsWith(ROOT) ? ROOT : null),
      branch: () => (w.branch === undefined ? "feat/x" : w.branch),
      fingerprint: () => (w.fingerprint === undefined ? "fp-1" : w.fingerprint),
      readState: (key) => written.get(key) ?? w.state ?? null,
      writeState: (key, state) => {
        written.set(key, state);
      },
      runChecks: () => {
        runs += 1;
        return w.failures ?? [];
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

describe("hook: when it lets the stop through without checking", () => {
  test("1. input that is not an object, or lacks cwd or session_id", () => {
    const run = world({ failures: ["x"] });
    for (const input of [null, "text", 3, {}, { cwd: ROOT }, { session_id: "s1" }]) {
      expect(decideStop(input, run.io)).toEqual({});
    }
    expect(run.checksRun()).toBe(0);
  });

  test("2. a cwd outside any git worktree", () => {
    const run = world({ failures: ["x"] });
    expect(decideStop(stop({ cwd: "/tmp/elsewhere" }), run.io)).toEqual({});
    expect(run.checksRun()).toBe(0);
  });

  test("3. main, or a detached HEAD", () => {
    for (const branch of ["main", null]) {
      const run = world({ branch, failures: ["x"] });
      expect(decideStop(stop(), run.io)).toEqual({});
      expect(run.checksRun()).toBe(0);
    }
  });

  test("4. a subagent that writes no code", () => {
    for (const agent_type of ["reviewer", "explorer", "attacker", "shepherd", undefined]) {
      const run = world({ failures: ["x"] });
      const input = stop({ hook_event_name: "SubagentStop", agent_type, agent_id: "a1" });
      expect(decideStop(input, run.io)).toEqual({});
      expect(run.checksRun()).toBe(0);
    }
  });

  test("5. a tree unchanged since the last check, passed or failed", () => {
    const run = world({ state: { fingerprint: "fp-1", streak: 1 }, failures: ["x"] });
    expect(decideStop(stop(), run.io)).toEqual({});
    expect(run.checksRun()).toBe(0);
  });

  test("10. an unreadable fingerprint", () => {
    const run = world({ fingerprint: null, failures: ["x"] });
    expect(decideStop(stop(), run.io)).toEqual({});
  });
});

describe("hook: checking", () => {
  test("6. passing checks let the stop through and save the fingerprint", () => {
    const run = world({ state: { fingerprint: "old", streak: 2 } });
    expect(decideStop(stop({ stop_hook_active: true }), run.io)).toEqual({});
    expect(run.written.get("s1")).toEqual({ fingerprint: "fp-1", streak: 0 });
  });

  test("7. a failure on an ordinary stop blocks with every failure", () => {
    const run = world({ failures: ["lint: a.ts:1 bad", "typecheck: b.ts(2,3) TS2322"] });
    const verdict = decideStop(stop(), run.io);
    expect(verdict.block).toContain("lint: a.ts:1 bad");
    expect(verdict.block).toContain("typecheck: b.ts(2,3) TS2322");
    expect(run.written.get("s1")).toEqual({ fingerprint: "fp-1", streak: 1 });
  });

  test("8. a failure on a hook-driven retry blocks again and counts", () => {
    const run = world({ state: { fingerprint: "old", streak: 2 }, failures: ["x"] });
    expect(decideStop(stop({ stop_hook_active: true }), run.io).block).toBeDefined();
    expect(run.written.get("s1")).toEqual({ fingerprint: "fp-1", streak: 3 });
  });

  test("9. after three retries in a row it gives up, and an ordinary stop resets the count", () => {
    const tired = world({ state: { fingerprint: "old", streak: 3 }, failures: ["x"] });
    const verdict = decideStop(stop({ stop_hook_active: true }), tired.io);
    expect(verdict.block).toBeUndefined();
    expect(verdict.systemMessage).toContain("gave up");

    const fresh = world({ state: { fingerprint: "old", streak: 3 }, failures: ["x"] });
    expect(decideStop(stop({ stop_hook_active: false }), fresh.io).block).toBeDefined();
    expect(fresh.written.get("s1")?.streak).toBe(1);
  });

  test("a code-writing subagent is checked under its own key", () => {
    for (const agent_type of ["implementer", "mechanic", "designer", "design-mechanic"]) {
      const run = world({ failures: ["x"] });
      const input = stop({ hook_event_name: "SubagentStop", agent_type, agent_id: "a1" });
      expect(decideStop(input, run.io).block).toBeDefined();
      expect(run.written.has("s1.a1")).toBe(true);
    }
  });
});

describe("which checks run", () => {
  const has = (paths: readonly string[]) => (path: string) => paths.includes(path);

  test("no code, config or manifest changed: nothing runs", () => {
    const plan = planChecks(["wiki/a.md", "README.md", ".claude/skills/x/SKILL.md"], has([]));
    expect(plan).toEqual({ lint: [], typecheck: false, scripts: false, missingInstall: false });
  });

  test("code with no node_modules asks for an install instead", () => {
    expect(planChecks(["osn/api/src/a.ts"], has([])).missingInstall).toBe(true);
  });

  test("lint names changed code files, minus vendored trees; typecheck runs", () => {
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
    expect(plan.lint).toEqual(["osn/api/src/a.ts", "cire/web/src/b.tsx", "pulse/x.mjs"]);
    expect(plan.typecheck).toBe(true);
    expect(plan.missingInstall).toBe(false);
  });

  test("a manifest or tsconfig alone still typechecks", () => {
    expect(
      planChecks(["shared/typescript-config/base.json"], has(["node_modules"])).typecheck,
    ).toBe(true);
    expect(planChecks(["osn/api/tsconfig.json"], has(["node_modules"])).typecheck).toBe(true);
  });

  test("a scripts/ change adds the scripts typecheck", () => {
    expect(planChecks(["scripts/a.ts"], has(["node_modules"])).scripts).toBe(true);
    expect(planChecks(["osn/api/src/a.ts"], has(["node_modules"])).scripts).toBe(false);
  });
});

describe("locked tests", () => {
  test("reads the commit and the paths under it", () => {
    const text = [
      "# NEW-FEAT — feat/x",
      "",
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

  test("added lines pass; a removed or changed line counts", () => {
    const added = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,2 +1,3 @@", " a", "+b"].join(
      "\n",
    );
    const changed = ["--- a/x", "+++ b/x", "@@ -1 +1 @@", "-expect(1)", "+expect(2)"].join("\n");
    expect(removedLines(added)).toEqual([]);
    expect(removedLines(changed)).toEqual(["-expect(1)"]);
  });
});
