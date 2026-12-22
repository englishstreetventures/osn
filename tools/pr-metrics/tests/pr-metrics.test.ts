import { expect, test } from "bun:test";

import {
  aggregateInteraction,
  aggregateSpend,
  aggregateWindow,
  branchCards,
  branchSlug,
  type Card,
  classifyPath,
  type ContentBlock,
  costOf,
  declaredFromLabels,
  emptyTokens,
  IDLE_CAP_SECONDS,
  isFileWritingCommand,
  isHumanTurn,
  otherPullRequest,
  parseNumstat,
  rateKeyFor,
  readUsage,
  recordsInWindow,
  recordWindow,
  type SessionRecord,
  skillCommandsIn,
  unknownQueuedOrigins,
} from "../index";

function assistant(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    type: "assistant",
    sessionId: "s1",
    gitBranch: "feat/x",
    timestamp: "2026-09-07T10:00:00.000Z",
    message: { role: "assistant", model: "claude-opus-5", content: [], usage: {} },
    ...overrides,
  };
}

function usage(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    ...fields,
  };
}

function toolUse(name: string, input: Record<string, unknown> = {}) {
  return { type: "tool_use", name, input };
}

test("readUsage splits cache creation by TTL", () => {
  const tokens = readUsage(
    usage({
      input_tokens: 10,
      output_tokens: 20,
      cache_creation_input_tokens: 1000,
      cache_read_input_tokens: 500,
      cache_creation: { ephemeral_1h_input_tokens: 700, ephemeral_5m_input_tokens: 300 },
      output_tokens_details: { thinking_tokens: 7 },
    }),
  );

  expect(tokens).toEqual({
    input: 10,
    output: 20,
    thinking: 7,
    cache_write_5m: 300,
    cache_write_1h: 700,
    cache_read: 500,
  });
});

test("readUsage treats an absent TTL breakdown as all 5m", () => {
  const tokens = readUsage(usage({ cache_creation_input_tokens: 900 }));

  expect(tokens.cache_write_5m).toBe(900);
  expect(tokens.cache_write_1h).toBe(0);
});

test("readUsage of a missing usage object is all zeroes", () => {
  expect(readUsage(undefined)).toEqual(emptyTokens());
});

test("costOf applies the input, output and cache multipliers", () => {
  const cost = costOf(
    {
      input: 1_000_000,
      output: 1_000_000,
      thinking: 0,
      cache_write_5m: 1_000_000,
      cache_write_1h: 1_000_000,
      cache_read: 1_000_000,
    },
    "claude-opus-5",
  );

  expect(cost).toBeCloseTo(46.75, 6);
});

test("costOf does not bill thinking tokens on top of output", () => {
  const withThinking = costOf(
    { ...emptyTokens(), output: 1_000_000, thinking: 900_000 },
    "claude-opus-5",
  );

  expect(withThinking).toBeCloseTo(25, 6);
});

test("costOf rates an unknown model at zero rather than guessing", () => {
  expect(costOf({ ...emptyTokens(), output: 5_000_000 }, "claude-nextgen-9")).toBe(0);
});

test("costOf prices a dated model id at its bare rates", () => {
  const tokens = { ...emptyTokens(), output: 1_000_000 };

  expect(costOf(tokens, "claude-haiku-4-5-20251001")).toBe(costOf(tokens, "claude-haiku-4-5"));
  expect(costOf(tokens, "claude-haiku-4-5-20251001")).toBeCloseTo(5, 6);
});

test("rateKeyFor keeps an unknown model unpriced, dated or not", () => {
  expect(rateKeyFor("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5");
  expect(rateKeyFor("claude-nextgen-9-20260101")).toBeNull();
  expect(rateKeyFor("constructor")).toBeNull();
});

test("rateKeyFor prices Claude Opus 5.5", () => {
  expect(rateKeyFor("claude-opus-5-5")).toBe("claude-opus-5-5");
  expect(costOf({ ...emptyTokens(), cache_read: 1_000_000 }, "claude-opus-5-5")).toBeCloseTo(
    0.4,
    6,
  );
});

test("rateKeyFor prices Claude Sonnet 5.5 and Claude Haiku 5.5", () => {
  const tokens = { ...emptyTokens(), output: 1_000_000 };

  expect(rateKeyFor("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
  expect(rateKeyFor("claude-haiku-5-5")).toBe("claude-haiku-5-5");
  expect(costOf(tokens, "claude-sonnet-5-5")).toBeCloseTo(10, 6);
  expect(costOf(tokens, "claude-haiku-5-5")).toBeCloseTo(0.5, 6);
  expect(costOf({ ...emptyTokens(), cache_read: 1_000_000 }, "claude-sonnet-5-5")).toBeCloseTo(
    0.2,
    6,
  );
});

test("rateKeyFor and costOf price Claude Opus 5.6 and Sonnet 5.6 with 0.05x cache reads", () => {
  expect(rateKeyFor("claude-opus-5-6")).toBe("claude-opus-5-6");
  expect(rateKeyFor("claude-opus-5-6-20261221")).toBe("claude-opus-5-6");
  expect(rateKeyFor("claude-sonnet-5-6")).toBe("claude-sonnet-5-6");
  expect(rateKeyFor("claude-sonnet-5-6-20261221")).toBe("claude-sonnet-5-6");

  expect(costOf({ ...emptyTokens(), input: 1_000_000 }, "claude-opus-5-6")).toBeCloseTo(4, 6);
  expect(costOf({ ...emptyTokens(), output: 1_000_000 }, "claude-opus-5-6")).toBeCloseTo(20, 6);
  expect(costOf({ ...emptyTokens(), cache_write_5m: 1_000_000 }, "claude-opus-5-6")).toBeCloseTo(
    5,
    6,
  );
  expect(costOf({ ...emptyTokens(), cache_write_1h: 1_000_000 }, "claude-opus-5-6")).toBeCloseTo(
    8,
    6,
  );
  expect(costOf({ ...emptyTokens(), cache_read: 1_000_000 }, "claude-opus-5-6")).toBeCloseTo(
    0.2,
    6,
  );

  expect(costOf({ ...emptyTokens(), input: 1_000_000 }, "claude-sonnet-5-6")).toBeCloseTo(2, 6);
  expect(costOf({ ...emptyTokens(), output: 1_000_000 }, "claude-sonnet-5-6")).toBeCloseTo(10, 6);
  expect(costOf({ ...emptyTokens(), cache_write_5m: 1_000_000 }, "claude-sonnet-5-6")).toBeCloseTo(
    2.5,
    6,
  );
  expect(costOf({ ...emptyTokens(), cache_write_1h: 1_000_000 }, "claude-sonnet-5-6")).toBeCloseTo(
    4,
    6,
  );
  expect(costOf({ ...emptyTokens(), cache_read: 1_000_000 }, "claude-sonnet-5-6")).toBeCloseTo(
    0.1,
    6,
  );
});

test("aggregateSpend names unpriced models so the gap is visible", () => {
  const spend = aggregateSpend([
    assistant({ message: { model: "claude-nextgen-9", usage: usage({ output_tokens: 10 }) } }),
  ]);

  expect(spend.unpriced_models).toEqual(["claude-nextgen-9"]);
  expect(spend.usd_equivalent).toBe(0);
  expect(spend.tokens.output).toBe(10);
});

test("aggregateSpend ignores user records", () => {
  const spend = aggregateSpend([
    { type: "user", message: { content: "hello", usage: usage({ output_tokens: 999 }) } },
  ]);

  expect(spend.tokens.output).toBe(0);
});

test("aggregateWindow caps each idle gap but keeps the raw span", () => {
  const window = aggregateWindow([
    assistant({ timestamp: "2026-09-07T10:00:00.000Z" }),
    assistant({ timestamp: "2026-09-07T10:01:00.000Z" }),
    assistant({ timestamp: "2026-09-07T12:00:00.000Z" }),
  ]);

  expect(window.span_seconds).toBe(7200);
  expect(window.active_seconds).toBe(60 + IDLE_CAP_SECONDS);
});

test("aggregateWindow sums active time per session, not across them", () => {
  const window = aggregateWindow([
    assistant({ sessionId: "a", timestamp: "2026-09-07T10:00:00.000Z" }),
    assistant({ sessionId: "a", timestamp: "2026-09-07T10:00:30.000Z" }),
    assistant({ sessionId: "b", timestamp: "2026-09-08T10:00:00.000Z" }),
    assistant({ sessionId: "b", timestamp: "2026-09-08T10:00:10.000Z" }),
  ]);

  expect(window.sessions).toBe(2);
  expect(window.active_seconds).toBe(40);
});

test("aggregateWindow survives records with no timestamps", () => {
  const window = aggregateWindow([assistant({ timestamp: undefined })]);

  expect(window.first_ts).toBeNull();
  expect(window.active_seconds).toBe(0);
});

test("isHumanTurn rejects the machinery that also arrives as role user", () => {
  expect(isHumanTurn({ type: "user", message: { content: "fix the auth bug" } })).toBe(true);
  expect(isHumanTurn({ type: "user", message: { content: "<system-reminder>x" } })).toBe(false);
  expect(isHumanTurn({ type: "user", message: { content: "   " } })).toBe(false);
  expect(isHumanTurn({ type: "user", isSidechain: true, message: { content: "go" } })).toBe(false);
  expect(isHumanTurn({ type: "user", message: { content: [{ type: "tool_result" }] } })).toBe(
    false,
  );
});

test("isHumanTurn reads a prompt queued while the agent was working", () => {
  expect(
    isHumanTurn({
      type: "attachment",
      attachment: { type: "queued_command", prompt: "put it under tools instead" },
    }),
  ).toBe(true);

  expect(isHumanTurn({ type: "attachment", attachment: { type: "file", prompt: "x" } })).toBe(
    false,
  );
  expect(
    isHumanTurn({ type: "attachment", attachment: { type: "queued_command", prompt: "  " } }),
  ).toBe(false);
});

test("isHumanTurn reads a queued record as a person's only when the harness says so", () => {
  const queued = (fields: Record<string, unknown>): SessionRecord => ({
    type: "attachment",
    attachment: { type: "queued_command", prompt: "2 background agents were stopped", ...fields },
  });

  expect(isHumanTurn(queued({ origin: { kind: "human" }, commandMode: "prompt" }))).toBe(true);
  expect(isHumanTurn(queued({ origin: { kind: "task-notification" } }))).toBe(false);
  expect(isHumanTurn(queued({ origin: { kind: "peer" }, commandMode: "prompt" }))).toBe(false);
  expect(isHumanTurn(queued({ origin: {} }))).toBe(false);
  expect(isHumanTurn(queued({ origin: { kind: "some-later-kind" }, commandMode: "prompt" }))).toBe(
    false,
  );
  expect(isHumanTurn(queued({ origin: { kind: "some-later-kind" }, humanTurn: true }))).toBe(true);

  expect(isHumanTurn(queued({ commandMode: "task-notification" }))).toBe(false);
  expect(isHumanTurn(queued({ commandMode: "some-later-mode" }))).toBe(false);
  expect(isHumanTurn(queued({ commandMode: "prompt" }))).toBe(true);
  expect(isHumanTurn(queued({}))).toBe(true);
});

test("unknownQueuedOrigins names a sender outside the known set, once", () => {
  const queued = (kind: string, extra: Record<string, unknown> = {}): SessionRecord => ({
    type: "attachment",
    attachment: { type: "queued_command", prompt: "x", origin: { kind }, ...extra },
  });

  expect(
    unknownQueuedOrigins([
      queued("human"),
      queued("task-notification"),
      queued("peer"),
      queued("coordinator"),
      queued("remote-human"),
      queued("remote-human"),
      queued("accepted-anyway", { humanTurn: true }),
      { ...queued("subagent-only"), isSidechain: true },
    ]),
  ).toEqual(["remote-human"]);
});

test("aggregateInteraction counts a harness notice queued mid-turn as no turn at all", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "run the batch" } },
    assistant({
      timestamp: "…02",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…03",
      attachment: {
        type: "queued_command",
        commandMode: "task-notification",
        prompt: '2 background agents were stopped by the user: "a", "b"',
      },
    },
  ]);

  expect(interaction.user_turns).toBe(1);
  expect(interaction.corrective_turns).toBe(0);
});

test("isHumanTurn rejects harness-injected user records", () => {
  for (const content of [
    "Stop hook feedback:\n[~/.claude/stop-hook-git-check.sh]: There are untracked files",
    'Another Claude session sent a message:\n<agent-message from="a1">done</agent-message>',
  ]) {
    expect(isHumanTurn({ type: "user", isMeta: true, message: { content } })).toBe(false);
  }
  expect(isHumanTurn({ type: "user", message: { content: "Build the harness" } })).toBe(true);
});

test("isHumanTurn rejects a queued record that is machinery, not a prompt", () => {
  expect(
    isHumanTurn({
      type: "attachment",
      attachment: {
        type: "queued_command",
        prompt: '<agent-message from="a584b9a5">\n[Subagent hand-back] …',
      },
    }),
  ).toBe(false);

  expect(
    isHumanTurn({
      type: "attachment",
      attachment: { type: "queued_command", prompt: "<task-notification>\n<task-id>b2x</task-id>" },
    }),
  ).toBe(false);

  expect(
    isHumanTurn({
      type: "attachment",
      attachment: { type: "queued_command", prompt: "the <task-notification> block is wrong" },
    }),
  ).toBe(true);
});

test("isHumanTurn rejects a turn from a session a program drove", () => {
  const prompt = "Review this change for security vulnerabilities.";

  expect(isHumanTurn({ type: "user", entrypoint: "sdk-py", message: { content: prompt } })).toBe(
    false,
  );
  expect(isHumanTurn({ type: "user", entrypoint: "sdk-cli", message: { content: prompt } })).toBe(
    false,
  );
  expect(isHumanTurn({ type: "user", entrypoint: "cli", message: { content: prompt } })).toBe(true);
  expect(isHumanTurn({ type: "user", message: { content: prompt } })).toBe(true);
});

test("aggregateInteraction does not score background notifications as corrections", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "run the reviews" } },
    assistant({
      timestamp: "…02",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…03",
      attachment: {
        type: "queued_command",
        prompt: '<agent-message from="a1">report</agent-message>',
      },
    },
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…04",
      attachment: { type: "queued_command", prompt: "<task-notification>done</task-notification>" },
    },
  ]);

  expect(interaction.user_turns).toBe(1);
  expect(interaction.corrective_turns).toBe(0);
});

test("aggregateInteraction ignores a headless session sharing the directory", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "build it" } },
    assistant({
      timestamp: "…02",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    {
      type: "user",
      sessionId: "s2",
      entrypoint: "sdk-py",
      timestamp: "…03",
      message: { content: "Review this change for security vulnerabilities." },
    },
  ]);

  expect(interaction.user_turns).toBe(1);
  expect(interaction.corrective_turns).toBe(0);
});

test("aggregateInteraction collapses a queued prompt echoed as a user record", () => {
  const interaction = aggregateInteraction([
    assistant({
      timestamp: "…01",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…02",
      attachment: { type: "queued_command", prompt: "use tools/" },
    },
    { type: "user", sessionId: "s1", timestamp: "…03", message: { content: "use tools/" } },
  ]);

  expect(interaction.user_turns).toBe(1);
  expect(interaction.corrective_turns).toBe(1);
});

test("aggregateInteraction collapses only a user record that follows its queued twin", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "build it" } },
    { type: "user", sessionId: "s1", timestamp: "…02", message: { content: "continue" } },
    assistant({
      timestamp: "…03",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…04",
      attachment: { type: "queued_command", prompt: "continue" },
    },
  ]);

  expect(interaction.user_turns).toBe(3);
  expect(interaction.corrective_turns).toBe(1);
});

test("aggregateInteraction does not collapse two identical typed turns", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "continue" } },
    assistant({
      timestamp: "…02",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    { type: "user", sessionId: "s1", timestamp: "…03", message: { content: "continue" } },
  ]);

  expect(interaction.user_turns).toBe(2);
});

test("aggregateInteraction collapses only the next human record after a queued prompt", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "build it" } },
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…02",
      attachment: { type: "queued_command", prompt: "continue" },
    },
    assistant({
      timestamp: "…03",
      message: { model: "claude-opus-5", content: [toolUse("Read")], usage: usage({}) },
    }),
    { type: "user", sessionId: "s1", timestamp: "…04", message: { content: "now the docs" } },
    { type: "user", sessionId: "s1", timestamp: "…05", message: { content: "continue" } },
  ]);

  expect(interaction.user_turns).toBe(4);
  expect(interaction.corrective_turns).toBe(1);
});

test("aggregateInteraction counts a queued prompt that lands before any tool call", () => {
  const interaction = aggregateInteraction([
    { type: "user", sessionId: "s1", timestamp: "…01", message: { content: "build the thing" } },
    {
      type: "attachment",
      sessionId: "s1",
      timestamp: "…02",
      attachment: { type: "queued_command", prompt: "in tools/, not scripts/" },
    },
  ]);

  expect(interaction.user_turns).toBe(2);
  expect(interaction.corrective_turns).toBe(1);
});

test("aggregateInteraction banks a session's exploration only once it edits", () => {
  const interaction = aggregateInteraction([
    assistant({
      sessionId: "a",
      timestamp: "…01",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Edit", { file_path: "a.ts" })],
        usage: usage({ output_tokens: 10 }),
      },
    }),
    assistant({
      sessionId: "b",
      timestamp: "…02",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Grep")],
        usage: usage({ output_tokens: 70 }),
      },
    }),
  ]);

  expect(interaction.tokens_before_first_edit).toBe(10);
  expect(interaction.sessions_with_observed_edit).toBe(1);
});

test("aggregateInteraction records skills, subagents and edit churn", () => {
  const interaction = aggregateInteraction([
    assistant({
      timestamp: "…01",
      message: {
        model: "claude-opus-5",
        content: [
          toolUse("Skill", { skill: "prep-pr" }),
          toolUse("Agent", { subagent_type: "Explore" }),
          toolUse("Edit", { file_path: "a.ts" }),
          toolUse("Edit", { file_path: "a.ts" }),
          toolUse("Edit", { file_path: "a.ts" }),
          toolUse("Edit", { file_path: "b.ts" }),
        ],
        usage: usage({}),
      },
    }),
  ]);

  expect(interaction.skills).toEqual({ "prep-pr": 1 });
  expect(interaction.subagents).toEqual({ Explore: 1 });
  expect(interaction.edit_churn).toEqual({ files_edited_3plus: 1, max_edits_one_file: 3 });
  expect(interaction.tool_calls.Edit).toBe(4);
});

test("classifyPath puts generated files ahead of every other bucket", () => {
  expect(classifyPath("bun.lock")).toBe("generated");
  expect(classifyPath(".changeset/nervous-pugs-cheer.md")).toBe("generated");
  expect(classifyPath("cire/db/drizzle/0003_add_vendors.sql")).toBe("generated");
  expect(classifyPath("osn/api/tests/auth.test.ts")).toBe("test");
  expect(classifyPath("wiki/osn/sessions.md")).toBe("docs");
  expect(classifyPath("README.md")).toBe("docs");
  expect(classifyPath(".github/workflows/ci.yml")).toBe("config");
  expect(classifyPath("osn/api/src/routes/auth.ts")).toBe("source");
});

test("parseNumstat buckets lines and collects packages", () => {
  const diff = parseNumstat(
    [
      "312\t88\tosn/api/src/routes/auth.ts",
      "140\t0\tosn/api/tests/auth.test.ts",
      "210\t40\twiki/osn/sessions.md",
      "800\t60\tbun.lock",
      "12\t2\tshared/crypto/src/index.ts",
    ].join("\n"),
    6,
  );

  expect(diff.loc.source).toEqual({ added: 324, deleted: 90 });
  expect(diff.loc.test).toEqual({ added: 140, deleted: 0 });
  expect(diff.loc.generated).toEqual({ added: 800, deleted: 60 });
  expect(diff.files.source).toBe(2);
  expect(diff.packages).toEqual(["osn/api", "shared/crypto"]);
  expect(parseNumstat("1\t0\ttools/pr-metrics/index.ts", 1).packages).toEqual(["tools/pr-metrics"]);
  expect(diff.commits).toBe(6);
});

test("parseNumstat counts a binary file without inventing lines", () => {
  const diff = parseNumstat("-\t-\tcire/invites/public/hero.webp", 1);

  expect(diff.files.source).toBe(1);
  expect(diff.loc.source).toEqual({ added: 0, deleted: 0 });
});

test("parseNumstat flags a migration", () => {
  expect(parseNumstat("5\t0\tcire/db/drizzle/0004_x.sql", 1).touches_migration).toBe(true);
  expect(parseNumstat("5\t0\tosn/api/src/a.ts", 1).touches_migration).toBe(false);
});

test("declaredFromLabels marks an unconfirmed rating", () => {
  expect(declaredFromLabels(["complexity:5", "complexity:unconfirmed"])).toEqual({
    declared: 5,
    method: "unconfirmed",
  });
});

test("declaredFromLabels returns none when no rating is present", () => {
  expect(declaredFromLabels(["product:osn-core", "area:ops"])).toEqual({
    declared: null,
    method: "none",
  });
});

test("declaredFromLabels rejects a rating outside the Fibonacci scale", () => {
  expect(declaredFromLabels(["complexity:4"]).declared).toBeNull();
  expect(declaredFromLabels(["complexity:13"]).declared).toBeNull();
});

test("declaredFromLabels treats two ratings as unrated", () => {
  expect(declaredFromLabels(["complexity:2", "complexity:5"]).declared).toBeNull();
});

test("declaredFromLabels ignores the unconfirmed marker on its own", () => {
  expect(declaredFromLabels(["complexity:unconfirmed"])).toEqual({
    declared: null,
    method: "none",
  });
});

test("branchSlug flattens a branch into one filename", () => {
  expect(branchSlug("feat/pr-session-metrics")).toBe("feat-pr-session-metrics");
  expect(branchSlug("fix/osn-api/bot~traffic")).toBe("fix-osn-api-bot-traffic");
  expect(branchSlug("///")).toBe("unknown");
});

function cardFor(number: unknown): Card {
  return { pr: { number } } as unknown as Card;
}

test("otherPullRequest names the pull request that owns a card it must not replace", () => {
  expect(otherPullRequest(cardFor(984), 1375)).toBe(984);
  expect(otherPullRequest(cardFor(984), null)).toBe(984);
});

test("otherPullRequest lets a run replace a card that is its own or names nobody", () => {
  expect(otherPullRequest(null, 1375)).toBeNull();
  expect(otherPullRequest(cardFor(1375), 1375)).toBeNull();
  expect(otherPullRequest(cardFor(null), 1375)).toBeNull();
  expect(otherPullRequest(cardFor(null), null)).toBeNull();
  expect(otherPullRequest(cardFor("984"), 1375)).toBeNull();
});

test("branchCards reads this branch name's cards and leaves a slug neighbour's out", () => {
  const dir = require("node:fs").mkdtempSync(
    `${require("node:os").tmpdir()}/branch-cards-`,
  ) as string;
  const write = (file: string, branch: string, number: number) =>
    require("node:fs").writeFileSync(
      `${dir}/${file}`,
      JSON.stringify({ pr: { number, branch }, spend: {}, interaction: {} }),
    );

  try {
    write("feat-x.json", "feat/x", 1);
    write("feat-x-2.json", "feat/x", 2);
    write("feat-x-12.json", "feat/x-12", 12);
    write("feat-xy.json", "feat/xy", 3);
    require("node:fs").writeFileSync(`${dir}/feat-x-3.json`, "{ truncated");

    expect(branchCards(dir, "feat/x").map(({ file }) => file)).toEqual([
      "feat-x-2.json",
      "feat-x.json",
    ]);
    expect(branchCards(`${dir}/missing`, "feat/x")).toEqual([]);
  } finally {
    require("node:fs").rmSync(dir, { recursive: true, force: true });
  }
});

const MERGED_984 = { number: 984, mergedAt: "2026-09-10T04:12:16Z", state: "MERGED" as const };

test("recordWindow starts a later pull request after the earlier merge", () => {
  expect(recordWindow({ mergedAt: null }, [MERGED_984])).toEqual({
    kind: "window",
    after: MERGED_984.mergedAt,
    until: null,
  });
  expect(recordWindow({ mergedAt: "2026-10-07T00:00:00Z" }, [MERGED_984])).toEqual({
    kind: "window",
    after: MERGED_984.mergedAt,
    until: null,
  });
});

test("recordWindow takes the nearest merge on each side of a middle pull request", () => {
  const third = { number: 1500, mergedAt: "2026-11-01T00:00:00Z", state: "MERGED" as const };
  const second = "2026-10-07T00:00:00Z";

  expect(recordWindow({ mergedAt: second }, [third, MERGED_984])).toEqual({
    kind: "window",
    after: MERGED_984.mergedAt,
    until: second,
  });
});

test("recordWindow starts after the latest earlier merge", () => {
  const first = { number: 1, mergedAt: "2026-09-01T00:00:00Z", state: "MERGED" as const };
  const second = { number: 2, mergedAt: "2026-09-10T00:00:00Z", state: "MERGED" as const };
  const expected = { kind: "window" as const, after: second.mergedAt, until: null };

  expect(recordWindow({ mergedAt: null }, [first, second])).toEqual(expected);
  expect(recordWindow({ mergedAt: null }, [second, first])).toEqual(expected);
});

test("recordWindow will not place this pull request when its own merge time is not a date", () => {
  expect(recordWindow({ mergedAt: "yesterday" }, [MERGED_984])).toEqual({
    kind: "unplaceable",
    pull: null,
    reason: "unknown",
  });
});

test("recordWindow will not place a pull request it cannot put on the line", () => {
  expect(
    recordWindow({ mergedAt: null }, [{ number: 7, mergedAt: null, state: "CLOSED" }]),
  ).toEqual({ kind: "unplaceable", pull: 7, reason: "closed" });
  expect(recordWindow({ mergedAt: null }, [{ number: 7, mergedAt: null, state: null }])).toEqual({
    kind: "unplaceable",
    pull: 7,
    reason: "unknown",
  });
  expect(
    recordWindow({ mergedAt: null }, [{ number: 7, mergedAt: "not a date", state: "MERGED" }]),
  ).toEqual({ kind: "unplaceable", pull: 7, reason: "unknown" });
});

test("recordsInWindow returns every record when the window is open", () => {
  const records = [assistant({ timestamp: undefined }), assistant()];

  expect(recordsInWindow(records, { after: null, until: null })).toBe(records);
});

test("recordsInWindow compares instants, not strings, and drops what it cannot place", () => {
  const at = (timestamp: string | undefined) => assistant({ timestamp, uuid: timestamp });
  const records = [
    at("2026-09-07T10:00:00.000Z"),
    at("2026-09-07T10:00:45.000Z"),
    at("2026-09-07T10:00:45.500Z"),
    at("2026-09-07T10:01:00.000Z"),
    at("2026-09-07T10:02:00.000Z"),
    at("2026-09-07T10:02:00.500Z"),
    at(undefined),
  ];

  const kept = recordsInWindow(records, {
    after: "2026-09-07T10:00:45Z",
    until: "2026-09-07T10:02:00Z",
  });

  expect(kept.map((r) => r.timestamp)).toEqual([
    "2026-09-07T10:00:45.500Z",
    "2026-09-07T10:01:00.000Z",
    "2026-09-07T10:02:00.000Z",
  ]);
});

test("isFileWritingCommand sees the shell forms that write files", () => {
  expect(isFileWritingCommand("sed -i '' 's/a/b/' src/x.ts")).toBe(true);
  expect(isFileWritingCommand("cat > src/x.ts <<'EOF'")).toBe(true);
  expect(isFileWritingCommand("echo hi >> notes.md")).toBe(true);
  expect(isFileWritingCommand("printf '%s' x | tee config.json")).toBe(true);
  expect(isFileWritingCommand("mv old.ts new.ts")).toBe(true);
});

test("isFileWritingCommand ignores redirects that write nothing", () => {
  expect(isFileWritingCommand("bun test 2>&1 | tail -5")).toBe(false);
  expect(isFileWritingCommand("command -v gh >/dev/null")).toBe(false);
  expect(isFileWritingCommand("ls -la")).toBe(false);
  expect(isFileWritingCommand("grep -rn 'x' src/")).toBe(false);
});

test("aggregateInteraction treats a shell write as the first edit", () => {
  const interaction = aggregateInteraction([
    assistant({
      timestamp: "…01",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Grep")],
        usage: usage({ output_tokens: 100 }),
      },
    }),
    assistant({
      timestamp: "…02",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Bash", { command: "sed -i '' 's/a/b/' src/x.ts" })],
        usage: usage({ output_tokens: 20 }),
      },
    }),
    assistant({
      timestamp: "…03",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Bash", { command: "bun test" })],
        usage: usage({ output_tokens: 9000 }),
      },
    }),
  ]);

  expect(interaction.tokens_before_first_edit).toBe(120);
});

test("aggregateInteraction reports null when no edit was ever observed", () => {
  const interaction = aggregateInteraction([
    assistant({
      timestamp: "…01",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Read"), toolUse("Grep")],
        usage: usage({ output_tokens: 5000 }),
      },
    }),
  ]);

  expect(interaction.tokens_before_first_edit).toBeNull();
  expect(interaction.sessions_with_observed_edit).toBe(0);
});

test("skillCommandsIn ignores the CLI's own commands", () => {
  for (const name of ["/compact", "/clear", "/config", "/exit", "/login", "/model"]) {
    expect(
      skillCommandsIn({
        type: "user",
        message: { content: `<command-name>${name}</command-name>` },
      }),
    ).toEqual([]);
  }
});

test("skillCommandsIn tolerates a name written without the slash", () => {
  expect(
    skillCommandsIn({
      type: "user",
      message: { content: "<command-name>review-deps</command-name>" },
    }),
  ).toEqual(["review-deps"]);
});

test("skillCommandsIn returns nothing for an ordinary turn", () => {
  expect(skillCommandsIn({ type: "user", message: { content: "fix the auth bug" } })).toEqual([]);
  expect(
    skillCommandsIn({ type: "user", message: { content: [{ type: "tool_result" }] } }),
  ).toEqual([]);
});

test("aggregateInteraction counts both invocation routes", () => {
  const interaction = aggregateInteraction([
    {
      type: "user",
      sessionId: "s1",
      timestamp: "…01",
      message: { content: "<command-name>/prep-pr</command-name>" },
    },
    assistant({
      timestamp: "…02",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Skill", { skill: "prep-pr" })],
        usage: usage({}),
      },
    }),
  ]);

  expect(interaction.skills).toEqual({ "prep-pr": 2 });
});

test("aggregateInteraction does not count a slash command as a turn", () => {
  const interaction = aggregateInteraction([
    {
      type: "user",
      sessionId: "s1",
      timestamp: "…01",
      message: { content: "<command-name>/review-deps</command-name>" },
    },
  ]);

  expect(interaction.user_turns).toBe(0);
  expect(interaction.skills).toEqual({ "review-deps": 1 });
});

test("aggregateSpend prices a split response once, not once per block", () => {
  const split = (content: ContentBlock[]) =>
    assistant({
      requestId: "req-split",
      message: {
        model: "claude-opus-5",
        content,
        usage: usage({ input_tokens: 1000, output_tokens: 200 }),
      },
    });

  const spend = aggregateSpend([split([toolUse("Bash")]), split([toolUse("Agent")])]);

  expect(spend.tokens.output).toBe(200);
  expect(spend.tokens.input).toBe(1000);
  expect(spend.by_actor.main.messages).toBe(1);
});

test("aggregateInteraction counts every block of a split response", () => {
  const split = (content: ContentBlock[]) =>
    assistant({
      requestId: "req-split",
      message: { model: "claude-opus-5", content, usage: usage({ output_tokens: 300 }) },
    });

  const interaction = aggregateInteraction([
    split([toolUse("Bash")]),
    split([toolUse("Bash")]),
    split([toolUse("Agent", { subagent_type: "implementer" })]),
    assistant({
      requestId: "req-split",
      message: {
        model: "claude-opus-5",
        content: [toolUse("Edit", { file_path: "a.ts" })],
        usage: usage({ output_tokens: 300 }),
      },
    }),
  ]);

  expect(interaction.tool_calls.Bash).toBe(2);
  expect(interaction.subagents.implementer).toBe(1);
  expect(interaction.tokens_before_first_edit).toBe(300);
});
