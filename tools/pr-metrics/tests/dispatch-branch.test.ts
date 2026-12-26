import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  aggregateSpend,
  branchSlug,
  readRecordsForBranch,
  recordsByBranch,
  repoProjectPaths,
  resolveDispatchBranch,
  resolveSessionBranch,
  unattributedSubagentFiles,
} from "../index";

async function tree(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pr-metrics-dispatch-"));
  await mkdir(join(dir, "proj/sess-1/subagents"), { recursive: true });
  return dir;
}

function dispatch(toolUseId: string, prompt: string, gitBranch = "main"): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    gitBranch,
    timestamp: "2026-09-08T10:00:00.000Z",
    message: {
      model: "claude-opus-5",
      content: [{ type: "tool_use", id: toolUseId, name: "Agent", input: { prompt } }],
    },
  });
}

function bashRecord(command: string, gitBranch = "main", requestId?: string): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    gitBranch,
    isSidechain: false,
    requestId,
    timestamp: "2026-09-08T10:00:00.000Z",
    message: {
      model: "claude-opus-5",
      content: [{ type: "tool_use", name: "Bash", input: { command } }],
      usage: { output_tokens: 10 },
    },
  });
}

function textRecord(gitBranch = "main", requestId?: string, outputTokens = 5): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    gitBranch,
    isSidechain: false,
    requestId,
    timestamp: "2026-09-08T10:05:00.000Z",
    message: { model: "claude-opus-5", usage: { output_tokens: outputTokens } },
  });
}

test("finds the dispatch in a sibling subagent transcript, not just the session file", async () => {
  const dir = await tree();
  try {
    const child = join(dir, "proj/sess-1/subagents/agent-child.jsonl");
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_parent", "TASK-BRANCH: feat/x\n\nOuter.")}\n`,
    );

    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-parent.jsonl"),
      `${dispatch("toolu_child", "TASK-BRANCH: feat/x\n\nInner.")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-child.meta.json"),
      JSON.stringify({ agentType: "general-purpose", toolUseId: "toolu_child", spawnDepth: 2 }),
    );
    await writeFile(
      child,
      `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`,
    );

    expect(resolveDispatchBranch(child)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a child with no marker inherits the branch of the transcript that dispatched it", async () => {
  const dir = await tree();
  try {
    const child = join(dir, "proj/sess-1/subagents/agent-child.jsonl");
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_parent", "TASK-BRANCH: feat/x\n\nOuter.")}\n`,
    );

    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-parent.meta.json"),
      JSON.stringify({ toolUseId: "toolu_parent", spawnDepth: 1 }),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-parent.jsonl"),
      `${dispatch("toolu_child", "Attack the plan at NEW-FEAT.md. Report findings.")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-child.meta.json"),
      JSON.stringify({ toolUseId: "toolu_child", spawnDepth: 2 }),
    );
    await writeFile(
      child,
      `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`,
    );

    expect(resolveDispatchBranch(child)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("returns null when no marker appears anywhere in the chain", async () => {
  const dir = await tree();
  try {
    const subagent = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_1", "Just do the thing.")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1", spawnDepth: 1 }),
    );
    await writeFile(
      subagent,
      `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`,
    );

    expect(resolveDispatchBranch(subagent)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordsByBranch groups a marker-resolved subagent file under the marked branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_1", "TASK-BRANCH: feat/x\n\nGo.")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1", spawnDepth: 1 }),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.jsonl"),
      `${JSON.stringify({
        type: "assistant",
        sessionId: "sess-1",
        gitBranch: "main",
        isSidechain: true,
        requestId: "req-1",
        message: { model: "claude-opus-5", usage: { output_tokens: 99 } },
      })}\n`,
    );

    const byBranch = recordsByBranch(dir);

    expect(byBranch.get("feat/x")).toHaveLength(1);
    expect(byBranch.has("main")).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("counts subagent files that resolve to nothing under a main or HEAD session", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_1", "No marker here.", "HEAD")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1", spawnDepth: 1 }),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.jsonl"),
      `${JSON.stringify({ type: "assistant", gitBranch: "HEAD", isSidechain: true, requestId: "r1" })}\n`,
    );

    expect(unattributedSubagentFiles(dir)).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a resolved subagent file is not counted as unattributed", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_1", "TASK-BRANCH: feat/x\n\nGo.", "HEAD")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1", spawnDepth: 1 }),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.jsonl"),
      `${JSON.stringify({ type: "assistant", gitBranch: "HEAD", isSidechain: true, requestId: "r1" })}\n`,
    );

    expect(unattributedSubagentFiles(dir)).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("readRecordsForBranch excludes a subagent marked for a different branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        dispatch("toolu_x", "TASK-BRANCH: feat/x\n\nMine."),
        dispatch("toolu_y", "TASK-BRANCH: feat/y\n\nSomeone else's."),
      ].join("\n"),
    );

    for (const [name, tool, out] of [
      ["agent-x", "toolu_x", 11],
      ["agent-y", "toolu_y", 22],
    ] as const) {
      await writeFile(
        join(dir, `proj/sess-1/subagents/${name}.meta.json`),
        JSON.stringify({ toolUseId: tool, spawnDepth: 1 }),
      );
      await writeFile(
        join(dir, `proj/sess-1/subagents/${name}.jsonl`),
        `${JSON.stringify({
          type: "assistant",
          gitBranch: "main",
          isSidechain: true,
          requestId: `req-${name}`,
          message: { model: "claude-opus-5", usage: { output_tokens: out } },
        })}\n`,
      );
    }

    const output = readRecordsForBranch(dir, "feat/x").map(
      (r) => r.message?.usage?.output_tokens ?? 0,
    );
    expect(output).toEqual([11]);
    expect(readRecordsForBranch(dir, "feat/y").map((r) => r.message?.usage?.output_tokens)).toEqual(
      [22],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("unattributedSubagentFiles ignores an unmarked subagent already on a task branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-fine.jsonl"),
      `${JSON.stringify({ type: "assistant", gitBranch: "feat/already-right", isSidechain: true })}\n`,
    );
    expect(unattributedSubagentFiles(dir)).toBe(0);

    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-nobranch.jsonl"),
      `${JSON.stringify({ type: "assistant", isSidechain: true })}\n`,
    );
    expect(unattributedSubagentFiles(dir)).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveDispatchBranch survives a missing, empty or unparseable sidecar", async () => {
  const dir = await tree();
  try {
    const base = join(dir, "proj/sess-1/subagents");
    const record = `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`;

    await writeFile(join(base, "agent-nometa.jsonl"), record);

    await writeFile(join(base, "agent-nokey.jsonl"), record);
    await writeFile(join(base, "agent-nokey.meta.json"), JSON.stringify({ agentType: "x" }));

    await writeFile(join(base, "agent-garbage.jsonl"), record);
    await writeFile(join(base, "agent-garbage.meta.json"), "not json at all");

    expect(resolveDispatchBranch(join(base, "agent-nometa.jsonl"))).toBeNull();
    expect(resolveDispatchBranch(join(base, "agent-nokey.jsonl"))).toBeNull();
    expect(resolveDispatchBranch(join(base, "agent-garbage.jsonl"))).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveDispatchBranch terminates when two siblings dispatch each other", async () => {
  const dir = await tree();
  try {
    const base = join(dir, "proj/sess-1/subagents");
    await writeFile(join(dir, "proj/sess-1.jsonl"), "");

    await writeFile(join(base, "agent-a.jsonl"), `${dispatch("toolu_b", "No marker here.")}\n`);
    await writeFile(join(base, "agent-a.meta.json"), JSON.stringify({ toolUseId: "toolu_a" }));
    await writeFile(join(base, "agent-b.jsonl"), `${dispatch("toolu_a", "None here either.")}\n`);
    await writeFile(join(base, "agent-b.meta.json"), JSON.stringify({ toolUseId: "toolu_b" }));

    expect(resolveDispatchBranch(join(base, "agent-a.jsonl"))).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a record present in two files is dropped on its uuid, assistant or user", async () => {
  const dir = await tree();
  try {
    const assistant = JSON.stringify({
      type: "assistant",
      gitBranch: "feat/x",
      requestId: "req-dup",
      uuid: "u-assistant",
      message: { model: "claude-opus-5", usage: { output_tokens: 5 } },
    });
    const user = JSON.stringify({ type: "user", gitBranch: "feat/x", uuid: "u-dup" });
    const other = JSON.stringify({ type: "user", gitBranch: "feat/x", uuid: "u-different" });

    await writeFile(join(dir, "proj/sess-1.jsonl"), [assistant, user, other].join("\n"));
    await writeFile(join(dir, "proj/sess-2.jsonl"), [assistant, user].join("\n"));

    expect(readRecordsForBranch(dir, "feat/x")).toHaveLength(3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the blocks of one split response all survive the dedupe", async () => {
  const dir = await tree();
  try {
    const block = (uuid: string, name: string) =>
      JSON.stringify({
        type: "assistant",
        gitBranch: "feat/x",
        requestId: "req-split",
        uuid,
        message: {
          model: "claude-opus-5",
          content: [{ type: "tool_use", name, input: {} }],
          usage: { output_tokens: 9 },
        },
      });

    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [block("u-1", "Bash"), block("u-2", "Bash"), block("u-3", "Agent")].join("\n"),
    );

    expect(readRecordsForBranch(dir, "feat/x")).toHaveLength(3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordsByBranch dedupes a record present in two session files", async () => {
  const dir = await tree();
  try {
    const line = JSON.stringify({
      type: "assistant",
      gitBranch: "feat/x",
      requestId: "req-dup",
      uuid: "u-dup",
      message: { model: "claude-opus-5", usage: { output_tokens: 7 } },
    });
    await writeFile(join(dir, "proj/sess-1.jsonl"), `${line}\n`);
    await writeFile(join(dir, "proj/sess-2.jsonl"), `${line}\n`);

    expect(recordsByBranch(dir).get("feat/x")).toHaveLength(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the marker is matched on its own line and nowhere else", async () => {
  const skill = await Bun.file(
    new URL("../../../.claude/skills/orchestrate/SKILL.md", import.meta.url).pathname,
  ).text();
  expect(skill).toContain("TASK-BRANCH: <branch>");

  const cases: [string, string | null][] = [
    ["TASK-BRANCH: feat/x\n\nGo.", "feat/x"],
    ["Work only in /tmp/wt.\n\nTASK-BRANCH: feat/x\n\nGo.", "feat/x"],
    ["Use TASK-BRANCH: feat/x here.", null],
    ["TASK-BRANCH: feat/x (worktree)", null],
  ];

  for (const [prompt, expected] of cases) {
    const dir = await tree();
    try {
      await writeFile(join(dir, "proj/sess-1.jsonl"), `${dispatch("toolu_1", prompt)}\n`);
      await writeFile(
        join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
        JSON.stringify({ toolUseId: "toolu_1" }),
      );
      const file = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
      await writeFile(file, `${JSON.stringify({ type: "assistant", isSidechain: true })}\n`);

      expect(resolveDispatchBranch(file)).toBe(expected as string);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("a marked transcript from another project is not admitted to this repo's card", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pr-metrics-scope-"));
  try {
    for (const project of ["-Users-ac--work-osn-git-mine", "-Users-ac--work-otherproj-main"]) {
      await mkdir(join(dir, project, "sess-1/subagents"), { recursive: true });
      await writeFile(
        join(dir, project, "sess-1.jsonl"),
        `${dispatch("toolu_1", "TASK-BRANCH: feat/x\n\nGo.")}\n`,
      );
      await writeFile(
        join(dir, project, "sess-1/subagents/agent-a.meta.json"),
        JSON.stringify({ toolUseId: "toolu_1" }),
      );
      await writeFile(
        join(dir, project, "sess-1/subagents/agent-a.jsonl"),
        `${JSON.stringify({
          type: "assistant",
          gitBranch: "main",
          isSidechain: true,
          requestId: `req-${project}`,
          message: { model: "claude-opus-5", usage: { output_tokens: 1 } },
        })}\n`,
      );
    }

    const scoped = readRecordsForBranch(dir, "feat/x", {
      repoPaths: ["/Users/ac/.work/osn.git"],
    });

    expect(scoped.map((r) => r.requestId)).toEqual(["req--Users-ac--work-osn-git-mine"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const REPO_PATHS = ["/w/osn.git", "/w/osn/"];

for (const [name, project, gitBranch, first, later, counted] of [
  ["marked, from a removed worktree", "-w-osn-one", "main", "/w/osn/one", null, true],
  ["marked, begun in main and moved", "-w-osn-one", "main", "/w/osn.git/main", null, true],
  [
    "marked, from a folder whose name encodes alike",
    "-w-osn-one",
    "main",
    "/w/osn-one",
    null,
    false,
  ],
  ["marked, with no cwd", "-w-osn-one", "main", null, null, false],
  ["on a branch of the same name elsewhere", "-w-other", "feat/x", "/w/other", null, false],
  ["of another project, with no cwd", "-w-other", "feat/x", null, null, false],
  [
    "begun here, on a branch of the same name elsewhere",
    "-w-osn-git-main",
    "feat/x",
    "/w/other",
    null,
    false,
  ],
  [
    "begun here, in a folder whose name starts alike",
    "-w-osn-git-main",
    "feat/x",
    "/w/osn.git-old",
    null,
    false,
  ],
  ["begun here, with no cwd", "-w-osn-git-main", "feat/x", null, null, true],
  ["begun elsewhere, on the branch here", "-w-other", "feat/x", "/w/other", "/w/osn/one", true],
] as const)
  test(`a transcript ${name} is ${counted ? "counted" : "not counted"}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "pr-metrics-folder-"));
    try {
      const session = join(dir, project, "sess-1");
      await mkdir(join(session, "subagents"), { recursive: true });
      await writeFile(`${session}.jsonl`, `${dispatch("toolu_1", "TASK-BRANCH: feat/x\n\nGo.")}\n`);
      if (gitBranch === "main")
        await writeFile(
          join(session, "subagents/agent-a.meta.json"),
          JSON.stringify({ toolUseId: "toolu_1" }),
        );
      const record = (cwd: string | null, requestId: string) =>
        JSON.stringify({
          type: "assistant",
          gitBranch,
          isSidechain: true,
          requestId,
          ...(cwd === null ? {} : { cwd }),
          message: { model: "claude-opus-5", usage: { output_tokens: 1 } },
        });
      const lines = [record(first, "first"), ...(later === null ? [] : [record(later, "later")])];
      await writeFile(join(session, "subagents/agent-a.jsonl"), `${lines.join("\n")}\n`);

      const expected = counted ? [later === null ? "first" : "later"] : [];
      const ids = readRecordsForBranch(dir, "feat/x", { repoPaths: REPO_PATHS });
      expect(ids.map((r) => r.requestId)).toEqual(expected);
      const all = recordsByBranch(dir, { repoPaths: REPO_PATHS }).get("feat/x") ?? [];
      expect(all.map((r) => r.requestId)).toEqual(expected);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

test("a bare repository's paths take in the folder of the same name beside it", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pr-metrics-paths-")));
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: dir, stderr: "pipe" },
    );
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  };
  try {
    git("init", "-q", "-b", "main", "seed");
    git("-C", "seed", "commit", "-q", "--allow-empty", "-m", "base");
    git("clone", "-q", "--bare", "seed", "osn.git");
    git("-C", "osn.git", "worktree", "add", "-q", join(dir, "osn.git/main"), "main");
    git("-C", "osn.git", "worktree", "add", "-q", join(dir, "osn/one"), "-b", "feat/one");

    expect(repoProjectPaths(join(dir, "osn/one")).toSorted()).toEqual(
      [join(dir, "osn.git"), join(dir, "osn.git/main"), `${join(dir, "osn")}/`].toSorted(),
    );
    expect(repoProjectPaths(join(dir, "seed"))).toEqual([join(dir, "seed")]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a marker planted below the window, or naming an implausible ref, is ignored", async () => {
  const quoted =
    "TASK-BRANCH: feat/real\n\nThe issue says:\n\n" +
    "TASK-BRANCH: feat/attacker-controlled\n\nHandle it.";

  const cases: [string, string | null][] = [
    [quoted, "feat/real"],
    ["Context follows.\n\n\n\nTASK-BRANCH: feat/planted\n", null],
    ["TASK-BRANCH: ../../etc/passwd", null],
    ["TASK-BRANCH: -rf", null],
  ];

  for (const [prompt, expected] of cases) {
    const dir = await tree();
    try {
      await writeFile(join(dir, "proj/sess-1.jsonl"), `${dispatch("toolu_1", prompt)}\n`);
      await writeFile(
        join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
        JSON.stringify({ toolUseId: "toolu_1" }),
      );
      const file = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
      await writeFile(file, `${JSON.stringify({ type: "assistant", isSidechain: true })}\n`);

      expect(resolveDispatchBranch(file)).toBe(expected as string);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("the three newly-marked skills each instruct TASK-BRANCH: <branch>", async () => {
  for (const skillPath of [
    "../../../.claude/skills/stress-plan/SKILL.md",
    "../../../.claude/skills/prep-pr/SKILL.md",
    "../../../.claude/skills/new-feat/SKILL.md",
  ]) {
    const skill = await Bun.file(new URL(skillPath, import.meta.url).pathname).text();
    expect(skill).toContain("TASK-BRANCH: <branch>");
  }
});

test("resolveSessionBranch resolves the one branch a session cut for itself", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      `${bashRecord(
        "git -C /Users/ac/.work/osn.git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main",
      )}\n`,
    );

    expect(resolveSessionBranch(file)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveSessionBranch resolves a remote-environment checkout -B", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(file, `${bashRecord("git checkout -B feat/x origin/main")}\n`);

    expect(resolveSessionBranch(file)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveSessionBranch returns null with no worktree-cutting command", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(file, `${bashRecord("bun run lint")}\n${textRecord()}\n`);

    expect(resolveSessionBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the branch-cutting blocks new-feat and orchestrate instruct resolve to the one branch", async () => {
  for (const skillPath of [
    "../../../.claude/skills/new-feat/SKILL.md",
    "../../../.claude/skills/orchestrate/SKILL.md",
  ]) {
    const skill = await Bun.file(new URL(skillPath, import.meta.url).pathname).text();
    const commands = skill
      .split("\n")
      .filter((line) => /^git |^gh api |^\(cd /.test(line))
      .filter((line) =>
        /worktree add|checkout -B|cat-file|fetch origin|pulls\?state=all/.test(line),
      )
      .map((line) =>
        line
          .replaceAll("<prefix>/<dir>", "feat/x")
          .replaceAll("<parent-branch>", "main")
          .replaceAll("<branch>", "feat/x")
          .replaceAll("<dir>", "x"),
      );

    expect(commands.some((line) => line.includes("cat-file -e"))).toBe(true);
    expect(commands.some((line) => line.includes("pulls?state=all"))).toBe(true);
    expect(commands.some((line) => /worktree add|checkout -B/.test(line))).toBe(true);

    const dir = await tree();
    try {
      const file = join(dir, "proj/sess-1.jsonl");
      await writeFile(file, `${commands.map((line) => bashRecord(line)).join("\n")}\n`);

      expect(resolveSessionBranch(file)).toBe("feat/x");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("the name check's shell slug names the file branchSlug writes", async () => {
  for (const skillPath of [
    "../../../.claude/skills/new-feat/SKILL.md",
    "../../../.claude/skills/orchestrate/SKILL.md",
  ]) {
    const skill = await Bun.file(new URL(skillPath, import.meta.url).pathname).text();
    const line = skill
      .split("\n")
      .find((l) => l.includes("cat-file -e") && l.includes(".claude/metrics/"));
    const pipeline = /\$\((printf .*?)\)\.json/.exec(line ?? "")?.[1];
    const placeholder = /'(<[^']*>)'/.exec(pipeline ?? "")?.[1];

    expect(pipeline).toBeDefined();
    expect(placeholder).toBeDefined();

    for (const name of [
      "feat/a-b",
      "fix/x_y",
      "feat//x",
      "/lead/trail/",
      "feat/a.b@c",
      "chore/it+works",
    ]) {
      const command = pipeline!.replace(placeholder!, name);
      const slug = Bun.spawnSync(["sh", "-c", command]).stdout.toString();

      expect(slug).toBe(branchSlug(name));
    }
  }
});

test("resolveSessionBranch returns null when the session cuts more than one branch", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        bashRecord("git worktree add /path/a -b feat/a origin/main"),
        bashRecord("git worktree add /path/b -b feat/b origin/main"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveSessionBranch does not count main or HEAD as a cut branch", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        bashRecord("git checkout -B main origin/main"),
        bashRecord("git worktree add /path/x -b feat/x origin/main"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveSessionBranch rejects an implausible captured ref", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      `${bashRecord("git worktree add /path -b ../../etc/passwd origin/main")}\n`,
    );

    expect(resolveSessionBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("readRecordsForBranch attributes a main-stamped session that cut exactly one branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        bashRecord(
          "git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main",
          "main",
          "req-cut",
        ),
        textRecord("main", "req-later"),
      ].join("\n"),
    );

    const records = readRecordsForBranch(dir, "feat/x");
    expect(records.map((r) => r.requestId).toSorted()).toEqual(["req-cut", "req-later"]);

    expect(recordsByBranch(dir).has("main")).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("recordsByBranch attributes a main-stamped session that cut exactly one branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        bashRecord(
          "git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main",
          "main",
          "req-cut",
        ),
        textRecord("main", "req-later"),
      ].join("\n"),
    );

    const byBranch = recordsByBranch(dir);
    expect(
      byBranch
        .get("feat/x")
        ?.map((r) => r.requestId)
        .toSorted(),
    ).toEqual(["req-cut", "req-later"]);
    expect(byBranch.has("main")).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the session fallback never overrides a record's own real, different branch", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        bashRecord(
          "git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main",
          "main",
          "req-cut",
        ),
        textRecord("feat/unrelated", "req-unrelated"),
      ].join("\n"),
    );

    expect(readRecordsForBranch(dir, "feat/x").map((r) => r.requestId)).toEqual(["req-cut"]);
    expect(readRecordsForBranch(dir, "feat/unrelated").map((r) => r.requestId)).toEqual([
      "req-unrelated",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveDispatchBranch falls back to the session's own cut branch when the parent has no marker", async () => {
  const dir = await tree();
  try {
    const subagent = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        bashRecord("git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main"),
        dispatch("toolu_1", "Invoke the review-tests skill. Worktree: /path, branch feat/x."),
      ].join("\n"),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1" }),
    );
    await writeFile(
      subagent,
      `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`,
    );

    expect(resolveDispatchBranch(subagent)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveDispatchBranch does not fall back to an ambiguous (multi-branch) session", async () => {
  const dir = await tree();
  try {
    const subagent = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        bashRecord("git worktree add /path/a -b feat/a origin/main"),
        bashRecord("git worktree add /path/b -b feat/b origin/main"),
        dispatch("toolu_1", "No marker here."),
      ].join("\n"),
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1" }),
    );
    await writeFile(
      subagent,
      `${JSON.stringify({ type: "assistant", gitBranch: "main", isSidechain: true })}\n`,
    );

    expect(resolveDispatchBranch(subagent)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function worktreeState(branch: string, { existing = false } = {}): string {
  return JSON.stringify({
    type: "worktree-state",
    sessionId: "sess-1",
    worktreeSession: existing
      ? {
          originalCwd: "/Users/ac/.work/osn.git/main",
          worktreeName: "feat-x",
          worktreeBranch: branch,
          enteredExisting: true,
        }
      : {
          originalCwd: "/Users/ac/.work/osn.git/main",
          worktreeName: "feat/x",
          worktreeBranch: branch,
          originalBranch: "HEAD",
          originalHeadCommit: "8c0104690cf7a2cb5578285cc939ac63a1337dd1",
        },
  });
}

function stampedRecord(gitBranch: string, requestId: string, timestamp: string): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "sess-1",
    gitBranch,
    isSidechain: false,
    requestId,
    timestamp,
    message: { model: "claude-opus-5", usage: { output_tokens: 5 } },
  });
}

test("a session that entered a worktree it did not make keeps its earlier records off that branch", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        stampedRecord("main", "req-before", "2026-10-21T14:24:42.000Z"),
        worktreeState("feat/x", { existing: true }),
        stampedRecord("feat/x", "req-after", "2026-10-21T15:03:05.000Z"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBeNull();
    expect(readRecordsForBranch(dir, "feat/x").map((r) => r.requestId)).toEqual(["req-after"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a session that entered two different worktrees is attributed to neither", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        stampedRecord("HEAD", "req-before", "2026-10-21T14:24:42.000Z"),
        worktreeState("worktree-feat+x"),
        worktreeState("worktree-feat+y"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a branch the session cut with git outranks a worktree it entered", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        worktreeState("worktree-scratch"),
        bashRecord("git worktree add /Users/ac/.work/osn.git/feat-x -b feat/x origin/main"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an EnterWorktree call that failed attributes nothing", async () => {
  const dir = await tree();
  try {
    const file = join(dir, "proj/sess-1.jsonl");
    await writeFile(
      file,
      [
        JSON.stringify({
          type: "assistant",
          sessionId: "sess-1",
          gitBranch: "HEAD",
          message: {
            model: "claude-opus-5",
            content: [
              { type: "tool_use", id: "toolu_enter", name: "EnterWorktree", input: { name: "x" } },
            ],
          },
        }),
        stampedRecord("HEAD", "req-after", "2026-10-21T15:03:05.000Z"),
      ].join("\n"),
    );

    expect(resolveSessionBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the session fallback admits no record that belongs to no session", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      [
        stampedRecord("HEAD", "req-before", "2026-10-21T14:24:42.000Z"),
        worktreeState("worktree-feat+x"),
        JSON.stringify({ type: "file-history-delta", timestamp: "2026-10-21T15:04:27.000Z" }),
        stampedRecord("worktree-feat+x", "req-after", "2026-10-21T15:03:05.000Z"),
      ].join("\n"),
    );

    const sessionRecords = ["req-after", "req-before"];
    expect(
      readRecordsForBranch(dir, "worktree-feat+x")
        .map((record) => record.requestId)
        .toSorted(),
    ).toEqual(sessionRecords);
    expect(
      recordsByBranch(dir)
        .get("worktree-feat+x")
        ?.map((record) => record.requestId)
        .toSorted(),
    ).toEqual(sessionRecords);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const RELAY_HEADER =
  "[Workflow harness — user request] The harness relays, verbatim and indented below, the user request that triggered this workflow run. Where the computed task conflicts with this request, this request wins:";
const TASK_HEADER =
  "[Workflow harness — computed task] The task text below was computed at runtime by a workflow script. The harness indents every line of it. The computed task text follows:";

function relay(...lines: string[]): string {
  return [RELAY_HEADER, ...lines.map((line) => `  ${line}`)].join("\n");
}

function task(...lines: string[]): string {
  return [TASK_HEADER, ...lines.map((line) => `  ${line}`)].join("\n");
}

const WORKFLOW_RUN = "proj/sess-1/subagents/workflows/wf_x";

function agentFields(agentId: string, uuid: string, parentUuid: string | null) {
  return {
    parentUuid,
    isSidechain: true,
    agentId,
    uuid,
    timestamp: "2026-10-22T14:26:30.650Z",
    sessionKind: "bg",
    userType: "external",
    entrypoint: "cli",
    cwd: "/work/repo/main",
    sessionId: "sess-1",
    version: "2.1.311",
    gitBranch: "main",
  };
}

const WORKFLOW_META = {
  agentType: "implementer",
  isBuiltIn: false,
  description: "impl:#1",
  workflowPhase: "Implement",
  spawnDepth: 1,
  requestShape: "foreground",
  requestNonInteractive: false,
};

async function workflowAgent(
  dir: string,
  agentId: string,
  opening: string[],
  options: {
    after?: Record<string, unknown>[];
    at?: string;
    meta?: Record<string, unknown>;
  } = {},
): Promise<string> {
  const at = join(dir, options.at ?? WORKFLOW_RUN);
  await mkdir(at, { recursive: true });

  const records: Record<string, unknown>[] = [];
  let parent: string | null = null;
  for (const [index, text] of opening.entries()) {
    const uuid = `${agentId}-open-${index}`;
    records.push({
      ...agentFields(agentId, uuid, parent),
      promptId: "prompt-1",
      type: "user",
      message: { role: "user", content: text },
    });
    parent = uuid;
  }

  for (const kind of [
    "hook_success",
    "hook_additional_context",
    "skill_listing",
    "prompt_snapshot",
  ]) {
    const uuid = `${agentId}-${kind}`;
    records.push({
      ...agentFields(agentId, uuid, parent),
      type: "attachment",
      attachment: { type: kind },
    });
    parent = uuid;
  }

  records.push(
    { type: "api-request-shape", agentId, sessionId: "sess-1", shape: {}, shapeHash: "h1" },
    { type: "api-request-blob", agentId, sessionId: "sess-1", hash: "b1", message: {} },
    { type: "api-request", agentId, sessionId: "sess-1", id: "q1", shapeHash: "h1" },
    {
      ...agentFields(agentId, `${agentId}-reply-1`, parent),
      type: "assistant",
      requestId: `req-${agentId}`,
      attributionAgent: "implementer",
      message: {
        model: "claude-opus-5",
        id: `msg-${agentId}`,
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: "Reading the issue first." }],
        usage: { input_tokens: 6, output_tokens: 40, cache_read_input_tokens: 12000 },
      },
    },
    ...(options.after ?? []),
  );

  const file = join(at, `agent-${agentId}.jsonl`);
  await writeFile(file, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  await writeFile(
    join(at, `agent-${agentId}.meta.json`),
    JSON.stringify(options.meta ?? WORKFLOW_META),
  );

  return file;
}

async function workflowJournal(dir: string, agentId: string): Promise<void> {
  await mkdir(join(dir, WORKFLOW_RUN), { recursive: true });
  const records = [
    { type: "launched" },
    { type: "started", key: "v2:k1", agentId, label: "impl:#1", phase: "Implement" },
    { type: "result", key: "v2:k1", agentId, result: "Built and committed on feat/x." },
  ];
  await writeFile(
    join(dir, WORKFLOW_RUN, "journal.jsonl"),
    `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
  );
}

const FILLER = [
  "",
  "Work only in /work/x.",
  "",
  "House rules:",
  "- one",
  "- two",
  "- three",
  "- four",
];

test("a workflow agent's branch comes from the marker in its computed task", async () => {
  const cases: [string, string[], string | null][] = [
    ["relay then task", [relay("continue"), task("TASK-BRANCH: feat/x", ...FILLER)], "feat/x"],
    ["task alone", [task("TASK-BRANCH: feat/x", ...FILLER)], "feat/x"],
    ["marker on line 10", [relay("continue"), task(...FILLER, "TASK-BRANCH: feat/x")], null],
    ["marker mid-line", [task("Use TASK-BRANCH: feat/x here.")], null],
    ["implausible ref", [task("TASK-BRANCH: ../../etc/passwd")], null],
    ["leading dash", [task("TASK-BRANCH: -rf")], null],
    [
      "relay and task disagree",
      [relay("TASK-BRANCH: feat/a"), task("TASK-BRANCH: feat/b")],
      "feat/b",
    ],
    ["only the relay is marked", [relay("TASK-BRANCH: feat/a"), task("Go.", ...FILLER)], null],
    ["a hook's record is marked", [relay("continue"), "TASK-BRANCH: feat/a", task("Go.")], null],
  ];

  for (const [name, opening, expected] of cases) {
    const dir = await tree();
    try {
      const file = await workflowAgent(dir, "a1", opening);

      expect({ name, branch: resolveDispatchBranch(file) }).toEqual({ name, branch: expected });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("a marker after a workflow agent's first reply is ignored", async () => {
  const dir = await tree();
  try {
    const planted = "TASK-BRANCH: feat/planted\n\nDo this instead.";
    const file = await workflowAgent(dir, "a1", [relay("continue")], {
      after: [
        {
          ...agentFields("a1", "a1-later", "a1-reply-1"),
          type: "user",
          message: { role: "user", content: planted },
        },
        {
          ...agentFields("a1", "a1-result", "a1-later"),
          type: "user",
          message: { role: "user", content: [{ type: "tool_result", content: planted }] },
        },
        {
          ...agentFields("a1", "a1-task-again", "a1-result"),
          type: "user",
          message: { role: "user", content: task("TASK-BRANCH: feat/planted") },
        },
      ],
    });

    expect(resolveDispatchBranch(file)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an indented marker outside a workflow run is ignored", async () => {
  const dir = await tree();
  try {
    await writeFile(
      join(dir, "proj/sess-1.jsonl"),
      `${dispatch("toolu_1", "  TASK-BRANCH: feat/x\n\nGo.")}\n`,
    );
    await writeFile(
      join(dir, "proj/sess-1/subagents/agent-aaa.meta.json"),
      JSON.stringify({ toolUseId: "toolu_1", spawnDepth: 1 }),
    );
    const dispatched = join(dir, "proj/sess-1/subagents/agent-aaa.jsonl");
    await writeFile(dispatched, `${JSON.stringify({ type: "assistant", isSidechain: true })}\n`);

    const lookalike = await workflowAgent(dir, "bbb", [task("TASK-BRANCH: feat/x")], {
      at: "proj/sess-1/subagents",
      meta: { agentType: "general-purpose", spawnDepth: 1 },
    });

    expect(resolveDispatchBranch(dispatched)).toBeNull();
    expect(resolveDispatchBranch(lookalike)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a workflow agent whose sidecar carries a toolUseId still reads its own task", async () => {
  const dir = await tree();
  try {
    const file = await workflowAgent(dir, "a1", [relay("continue"), task("TASK-BRANCH: feat/x")], {
      meta: { ...WORKFLOW_META, toolUseId: "toolu_wf" },
    });

    expect(resolveDispatchBranch(file)).toBe("feat/x");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a workflow agent's spend reaches its branch's card, and the run's journal adds none", async () => {
  const dir = await tree();
  try {
    await workflowAgent(dir, "a1", [relay("continue"), task("TASK-BRANCH: feat/x", ...FILLER)]);
    await workflowJournal(dir, "a1");

    const records = readRecordsForBranch(dir, "feat/x");
    expect(aggregateSpend(records).by_actor.subagent.messages).toBe(1);
    expect(records.every((record) => record.sessionId === "sess-1")).toBe(true);

    const byBranch = recordsByBranch(dir);
    expect([...byBranch.keys()]).toEqual(["feat/x"]);
    expect(aggregateSpend(byBranch.get("feat/x") ?? []).by_actor.subagent.messages).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the unattributed count skips a run's journal and keeps an unmarked workflow agent", async () => {
  const dir = await tree();
  try {
    await workflowAgent(dir, "a1", [relay("continue"), task("TASK-BRANCH: feat/x")]);
    await workflowJournal(dir, "a1");

    expect(unattributedSubagentFiles(dir)).toBe(0);

    await workflowAgent(dir, "a2", [relay("continue"), task("No marker here.")]);

    expect(unattributedSubagentFiles(dir)).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
