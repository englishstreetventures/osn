import { expect, test } from "claude-code/testing";

import { OPEN_PASSING, PANE, START, count, prJson, texts, world } from "./world";
import type { Answer, PullFixture } from "./world";

test("an open pull request with failing checks and two unresolved threads", async ($, on) => {
  const fake = world(on, {
    pull: {
      ...OPEN_PASSING,
      reviewDecision: "CHANGES_REQUESTED",
      rollup: [
        { kind: "run", status: "COMPLETED", conclusion: "SUCCESS" },
        { kind: "run", status: "COMPLETED", conclusion: "FAILURE" },
      ],
      threads: [false, true, false],
    },
  });
  await $.session.start(START);
  await fake.clock.settle();

  const graphql = fake.spawned.find((spawn) => spawn.argv[1] === "api");
  expect(graphql?.argv.slice(0, 3)).toEqual(["gh", "api", "graphql"]);
  expect(graphql?.argv.slice(5)).toEqual([
    "-f",
    "owner=englishstreetventures",
    "-f",
    "name=osn",
    "-F",
    "number=42",
  ]);

  for (const surface of ["terminal", "desktop"] as const) {
    const ui = await $.ui.mount({ ...PANE, surface });
    const shown = await texts(ui);
    expect(shown).toContain("#42 open · CI failing · 2 unresolved");
    expect(shown).toContain("review: changes requested");
    await ui.unmount();
  }
});

test("an empty rollup reads CI pending", async ($, on) => {
  const fake = world(on, { pull: { ...OPEN_PASSING, rollup: [] } });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await texts(ui)).toContain("#42 open · CI pending · 0 unresolved");
  await ui.unmount();
});

test("a gh failure shows its first stderr line, control characters removed", async ($, on) => {
  const fake = world(on, {
    answer: (spawn): Answer =>
      spawn.argv[0] === "gh" && spawn.argv[1] === "pr"
        ? {
            exitCode: 1,
            stderr: "HTTP 502\u001b[31m\nsecond line\n",
          }
        : undefined,
  });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("gh: HTTP 502[31m");
  await ui.unmount();
});

test("a gh that cannot start reads gh not installed", async ($, on) => {
  const fake = world(on, {
    answer: (spawn): Answer => (spawn.argv[0] === "gh" ? "refuse" : undefined),
  });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  const shown = await texts(ui);
  expect(shown).toContain("gh not installed");
  expect(shown).toContain("Issue #412");
  await ui.unmount();
});

test("a gh that outlives its timeout reads gh timed out", async ($, on) => {
  const fake = world(on, {
    answer: async (spawn, clock): Promise<Answer> => {
      if (spawn.argv[0] !== "gh" || spawn.argv[1] !== "pr") return undefined;
      await clock.sleep(spawn.timeoutMs ?? 0);
      return "refuse";
    },
  });
  await $.session.start(START);
  await fake.clock.settle();
  await fake.clock.advance(30_000);

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("gh timed out");
  await ui.unmount();
});

for (const [state, word] of [
  ["MERGED", "merged"],
  ["CLOSED", "closed"],
] as const) {
  test(`a ${word} pull request reads as ${word}`, async ($, on) => {
    const fake = world(on, { pull: { ...OPEN_PASSING, state } });
    await $.session.start(START);
    await fake.clock.settle();

    const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
    const shown = await texts(ui);
    expect(shown).toContain(`#42 ${word}`);
    expect(shown.some((line) => /open/.test(line))).toBe(false);
    await ui.unmount();
    expect(count(fake, /^gh api graphql/)).toBe(0);
  });
}

test("pushes refresh the pull request at most once a minute, with one trailing refresh", async ($, on) => {
  const fake = world(on);
  const views = () => count(fake, /^gh pr view/);

  await $.tool.call({ tool: "Bash", command: "git push -u origin feat/example" });
  await fake.clock.settle();
  expect(views()).toBe(1);
  expect(count(fake, /^gh api graphql/)).toBe(1);

  await fake.clock.advance(10_000);
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.settle();
  expect(views()).toBe(1);

  await fake.clock.advance(50_000);
  expect(views()).toBe(2);

  await fake.clock.advance(120_000);
  expect(views()).toBe(2);
});

const ROLLUPS: readonly (readonly [string, PullFixture["rollup"], string])[] = [
  [
    "SKIPPED and NEUTRAL pass",
    [
      { kind: "run", status: "COMPLETED", conclusion: "SKIPPED" },
      { kind: "run", status: "COMPLETED", conclusion: "NEUTRAL" },
      { kind: "context", state: "SUCCESS" },
    ],
    "CI passing",
  ],
  [
    "IN_PROGRESS is pending",
    [
      { kind: "run", status: "COMPLETED", conclusion: "SUCCESS" },
      { kind: "run", status: "IN_PROGRESS", conclusion: "" },
    ],
    "CI pending",
  ],
  ["a PENDING status is pending", [{ kind: "context", state: "PENDING" }], "CI pending"],
  [
    "FAILURE fails",
    [
      { kind: "run", status: "IN_PROGRESS", conclusion: "" },
      { kind: "run", status: "COMPLETED", conclusion: "FAILURE" },
    ],
    "CI failing",
  ],
  ["an ERROR status fails", [{ kind: "context", state: "ERROR" }], "CI failing"],
  ...["TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].map(
    (conclusion) =>
      [
        `${conclusion} fails`,
        [{ kind: "run", status: "COMPLETED", conclusion }],
        "CI failing",
      ] as const,
  ),
];

for (const [name, rollup, verdict] of ROLLUPS) {
  test(`rollup: ${name}`, async ($, on) => {
    const fake = world(on, { pull: { ...OPEN_PASSING, rollup } });
    await $.session.start(START);
    await fake.clock.settle();

    const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
    expect(await texts(ui)).toContain(`#42 open · ${verdict} · 0 unresolved`);
    await ui.unmount();
  });
}

test("a full page of 100 unresolved threads reads 100+", async ($, on) => {
  const fake = world(on, {
    pull: { ...OPEN_PASSING, threads: Array.from({ length: 100 }, () => false) },
  });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await texts(ui)).toContain("#42 open · CI passing · 100+ unresolved");
  await ui.unmount();
});

test("a failing GraphQL call reads threads unknown, never zero", async ($, on) => {
  const fake = world(on, {
    answer: (spawn): Answer =>
      spawn.argv[1] === "api" ? { exitCode: 1, stderr: "HTTP 403" } : undefined,
  });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "desktop" });
  expect(await texts(ui)).toContain("#42 open · CI passing · threads unknown");
  await ui.unmount();
});

test("a pull request URL that is not a github.com pull URL makes no GraphQL call", async ($, on) => {
  const fake = world(on, {
    pull: {
      ...OPEN_PASSING,
      url: "https://evil.example/github.com/englishstreetventures/osn/pull/42",
    },
  });
  await $.session.start(START);
  await fake.clock.settle();

  expect(count(fake, /^gh api/)).toBe(0);
  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("#42 open · CI passing · threads unknown");
  await ui.unmount();
});

const TRIGGERS = [
  ["ls", 0],
  ['git commit -m "fix the push button"', 0],
  ["bun test", 0],
  ["gh pr create --fill", 1],
  ["git -C /repo push origin feat/example", 1],
] as const;

for (const [command, reads] of TRIGGERS) {
  test(`Bash \`${command}\` makes ${reads} pull-request read`, async ($, on) => {
    const fake = world(on);
    await $.tool.call({ tool: "Bash", command });
    await fake.clock.advance(120_000);

    expect(count(fake, /^gh pr view/)).toBe(reads);
  });
}

test("a branch with no pull request says so, not a gh error", async ($, on) => {
  const fake = world(on, {
    answer: (spawn): Answer =>
      spawn.argv[1] === "pr"
        ? { exitCode: 1, stderr: 'no pull requests found for branch "feat/example"\n' }
        : undefined,
  });
  await $.session.start(START);
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  const shown = await texts(ui);
  expect(shown).toContain("No pull request yet");
  expect(shown.some((line) => line.startsWith("gh:"))).toBe(false);
  await ui.unmount();
});

const PENDING: PullFixture = { ...OPEN_PASSING, rollup: [{ kind: "context", state: "PENDING" }] };

test("pending CI is read again every 3 minutes until it ends", async ($, on) => {
  const setup = { pull: PENDING };
  const fake = world(on, setup);
  const views = () => count(fake, /^gh pr view/);
  await $.session.start(START);
  await fake.clock.settle();
  expect(views()).toBe(1);

  await fake.clock.advance(180_000);
  expect(views()).toBe(2);

  setup.pull = OPEN_PASSING;
  await fake.clock.advance(180_000);
  expect(views()).toBe(3);
  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("#42 open · CI passing · 0 unresolved");
  await ui.unmount();

  await fake.clock.advance(1_800_000);
  expect(views()).toBe(3);
});

test("CI that never ends is read 20 more times, then left until the next push", async ($, on) => {
  const fake = world(on, { pull: PENDING });
  const views = () => count(fake, /^gh pr view/);
  await $.session.start(START);
  await fake.clock.settle();
  for (let at = 0; at < 30; at += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each timer is set by the read before it
    await fake.clock.advance(180_000);
  }
  expect(views()).toBe(21);

  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.settle();
  expect(views()).toBe(22);
  await fake.clock.advance(180_000);
  expect(views()).toBe(23);
});

test("a push while CI is pending still gets its read within the minute", async ($, on) => {
  const fake = world(on, { pull: PENDING });
  await $.session.start(START);
  await fake.clock.settle();
  await fake.clock.advance(10_000);
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.advance(50_000);
  expect(count(fake, /^gh pr view/)).toBe(2);
  await fake.clock.advance(120_000);
  expect(count(fake, /^gh pr view/)).toBe(2);
  await fake.clock.advance(60_000);
  expect(count(fake, /^gh pr view/)).toBe(3);
});

test("a failed poll keeps the pending line and polls again", async ($, on) => {
  let isFailing = false;
  const fake = world(on, {
    pull: PENDING,
    answer: (spawn): Answer =>
      isFailing && spawn.argv[1] === "pr" ? { exitCode: 1, stderr: "HTTP 502" } : undefined,
  });
  await $.session.start(START);
  await fake.clock.settle();
  isFailing = true;
  await fake.clock.advance(180_000);
  isFailing = false;

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("#42 open · CI pending · 0 unresolved");
  await ui.unmount();
  await fake.clock.advance(180_000);
  expect(count(fake, /^gh pr view/)).toBe(3);
});

test("a merged pull request is not polled, whatever its checks say", async ($, on) => {
  const fake = world(on, { pull: { ...PENDING, state: "MERGED" } });
  await $.session.start(START);
  await fake.clock.settle();
  await fake.clock.advance(600_000);
  expect(count(fake, /^gh pr view/)).toBe(1);
});

test("a branch read that fails once is no branch switch", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();

  const refs = "rev-parse HEAD --abbrev-ref HEAD";
  const held = fake.git.get(refs) ?? "";
  fake.git.delete(refs);
  await fake.clock.advance(3_000);
  await $.tool.call({ tool: "Bash", command: "ls" });
  await fake.clock.settle();
  fake.git.set(refs, held);
  await fake.clock.advance(3_000);
  await $.tool.call({ tool: "Bash", command: "ls" });
  await fake.clock.settle();

  expect(count(fake, /^gh pr view/)).toBe(1);
});

test("a branch switch clears the old pull request while the new one is read", async ($, on) => {
  let isSlow = false;
  const fake = world(on, {
    answer: async (spawn, clock): Promise<Answer> => {
      if (isSlow && spawn.argv[1] === "pr") await clock.sleep(15_000);
      return undefined;
    },
  });
  await $.session.start(START);
  await fake.clock.settle();

  isSlow = true;
  fake.git.set("rev-parse HEAD --abbrev-ref HEAD", "abc1234\nfix/other");
  await fake.clock.advance(3_000);
  await $.tool.call({ tool: "Bash", command: "git switch fix/other" });
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("Reading the pull request…");
  await ui.unmount();
});

test("a branch switch reads the new pull request, and a slow old read never replaces it", async ($, on) => {
  let isFirst = true;
  const setup = {
    pull: OPEN_PASSING,
    answer: async (
      spawn: { argv: readonly string[] },
      clock: { sleep: (ms: number) => Promise<void> },
    ): Promise<Answer> => {
      if (spawn.argv[1] !== "pr" || !isFirst) return undefined;
      isFirst = false;
      await clock.sleep(15_000);
      return { exitCode: 0, stdout: prJson({ ...OPEN_PASSING, number: 7 }) };
    },
  };
  const fake = world(on, setup);
  await $.session.start(START);
  await fake.clock.settle();

  fake.git.set("rev-parse HEAD --abbrev-ref HEAD", "abc1234\nfix/other");
  await fake.clock.advance(3_000);
  await $.tool.call({ tool: "Bash", command: "git switch fix/other" });
  await fake.clock.settle();

  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("#42 open · CI passing · 0 unresolved");
  await fake.clock.advance(20_000);
  expect(await texts(ui)).toContain("#42 open · CI passing · 0 unresolved");
  await ui.unmount();
});
