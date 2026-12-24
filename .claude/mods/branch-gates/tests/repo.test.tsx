import { expect, test } from "claude-code/testing";

import {
  CLONE,
  GATES,
  HEAD,
  OPEN_PASSING,
  PANE,
  ROOT,
  START,
  commands,
  count,
  gitTable,
  texts,
  world,
} from "./world";
import type { Answer, Fake } from "./world";

type Mount = (target: typeof PANE & { surface: "terminal" }) => Promise<{
  findAll: (query: { type: string }) => Promise<readonly { text: string }[]>;
  unmount: () => Promise<void>;
}>;

const withRemote = (url: string) => {
  const git = gitTable();
  git.set("config --get remote.origin.url", url);
  return git;
};

test("outside this repository the mod opens nothing and registers nothing", async ($, on) => {
  const fake = world(on, { git: withRemote("https://github.com/someone/else.git") });
  await $.session.start(START);
  await fake.clock.settle();
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.advance(120_000);

  expect(fake.registered).toEqual([]);
  expect(fake.opened).toEqual([]);
  expect(commands(fake)).toEqual([
    "git rev-parse --show-toplevel",
    "git config --get remote.origin.url",
  ]);
});

const REMOTES = [
  ["https://github.com/englishstreetventures/osn", true],
  ["git@github.com:englishstreetventures/osn.git", true],
  ["ssh://git@github.com/englishstreetventures/osn.git", true],
  ["https://github.com/englishstreetventures/osn-tracker.git", false],
  ["https://github.com/someone/osn.git", false],
  ["https://gitlab.com/someone/englishstreetventures/osn.git", false],
  ["git@git.example.com:englishstreetventures/osn.git", false],
  ["/srv/git/englishstreetventures/osn", false],
] as const;

for (const [url, isOn] of REMOTES) {
  test(`origin ${url} turns the mod ${isOn ? "on" : "off"}`, async ($, on) => {
    const fake = world(on, { git: withRemote(url) });
    await $.session.start(START);
    await fake.clock.settle();

    expect(fake.registered).toEqual(isOn ? ["gates"] : []);
    expect(fake.opened).toEqual(isOn ? ["branch-gates"] : []);
  });
}

test("the root is pinned at start: after the session moves elsewhere every spawn still runs in it", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();

  fake.cwd = "/tmp/other-repository";
  await fake.clock.advance(70_000);
  await $.tool.call({ tool: "Bash", command: "cd /tmp/other-repository && git push" });
  await fake.clock.advance(70_000);
  await $.command.run(GATES);

  expect(count(fake, /^git --no-optional-locks status/)).toBeGreaterThanOrEqual(3);
  expect(count(fake, /^gh pr view/)).toBe(3);
  expect(count(fake, /^bash /)).toBeGreaterThanOrEqual(2);
  for (const spawn of fake.spawned) expect(spawn.cwd).toBe(ROOT);
});

test("a reload keeps the root and verdict it stored and asks git for them no more", async ($, on) => {
  on("state.get", { key: "repo" }, () => ({
    value: {
      value: {
        shape: "repo-3",
        value: { verdict: "on", root: ROOT, clone: "/clone.git", seen: ROOT },
      },
      version: 1,
    },
  }));
  const fake = world(on, { git: withRemote("https://github.com/someone/else.git") });

  await $.tool.call({ tool: "Bash", command: "ls" });
  await fake.clock.settle();

  expect(count(fake, /^git config/)).toBe(0);
  expect(count(fake, /^git rev-parse --show-toplevel/)).toBe(0);
  expect(count(fake, /^git --no-optional-locks status --porcelain$/)).toBe(1);
  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  expect(await texts(ui)).toContain("feat/example");
  await ui.unmount();

  const ran = await $.command.run(GATES);
  expect(ran.text).toMatch(/^Ran this checkout's/);
});

test("with the mod off, /gates passes through to the project's own command", async ($, on) => {
  on("command.run", () => ({ text: "the project's own /gates" }));
  const fake = world(on, { git: withRemote("https://github.com/someone/else.git") });
  await $.session.start(START);
  await fake.clock.settle();

  const ran = await $.command.run(GATES);
  expect(ran.text).toBe("the project's own /gates");
  expect(commands(fake)).toEqual([
    "git rev-parse --show-toplevel",
    "git config --get remote.origin.url",
  ]);
});

const WORKTREE = "/worktrees/fix-thing";
const TOPLEVEL = "git rev-parse --show-toplevel";

const moveTo = (fake: Fake, root: string, isListed = true) => {
  const git = gitTable();
  git.set("rev-parse --show-toplevel", root);
  git.set("rev-parse HEAD --abbrev-ref HEAD", `${HEAD}\nfix/thing`);
  fake.elsewhere.set(root, git);
  if (isListed) fake.worktrees.push(root);
  fake.sessionRoot = root;
};

const paneTexts = async ($: { ui: { mount: Mount } }) => {
  const ui = await $.ui.mount({ ...PANE, surface: "terminal" });
  const shown = await texts(ui);
  await ui.unmount();
  return shown;
};

const ranIn = (fake: Fake, cwd: string) =>
  fake.spawned.filter((spawn) => spawn.cwd === cwd).map((spawn) => spawn.argv.join(" "));

const ENTER = { tool: "EnterWorktree", name: "fix-thing" } as const;

test("entering a worktree of the clone moves the pane, its reads and /gates there", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();
  await $.command.run(GATES);

  moveTo(fake, WORKTREE);
  const before = fake.spawned.length;
  await $.tool.call(ENTER);
  await fake.clock.settle();

  const shown = await paneTexts($);
  expect(shown).toContain("fix/thing");
  expect(shown.some((line) => line.startsWith("Not run. Type /gates"))).toBe(true);
  expect(ranIn(fake, WORKTREE).filter((line) => line.startsWith("gh pr view"))).toHaveLength(1);
  const ran = await $.command.run(GATES);
  expect(ran.text).toContain(`on fix/thing in ${WORKTREE}, at `);
  for (const spawn of fake.spawned.slice(before)) expect([WORKTREE, CLONE]).toContain(spawn.cwd);
});

test("a move seen by a read-only call redraws the pane and stops the old folder's reads", async ($, on) => {
  const fake = world(on, { pull: { ...OPEN_PASSING, rollup: [] } });
  await $.session.start(START);
  await fake.clock.settle();
  await fake.clock.advance(10_000);
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.settle();

  moveTo(fake, WORKTREE);
  const before = ranIn(fake, ROOT).length;
  await $.tool.call({ tool: "Agent", prompt: "look", description: "look" });
  await fake.clock.settle();

  expect(await paneTexts($)).toContain("fix/thing");
  await fake.clock.advance(400_000);
  expect(ranIn(fake, ROOT).slice(before)).toEqual([]);
});

test("leaving the worktree brings the pane back", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();
  moveTo(fake, WORKTREE);
  await $.tool.call(ENTER);
  await fake.clock.settle();
  expect(await paneTexts($)).toContain("fix/thing");

  fake.sessionRoot = ROOT;
  fake.elsewhere.clear();
  await $.tool.call({ tool: "ExitWorktree", action: "remove" });
  await fake.clock.settle();

  expect(await paneTexts($)).toContain("feat/example");
});

test("a folder the clone does not list as a worktree gets one read that names it, once", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();

  moveTo(fake, "/other", false);
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.advance(120_000);
  await $.tool.call({ tool: "Bash", command: "git push" });
  await fake.clock.advance(120_000);
  await $.command.run(GATES);

  expect(ranIn(fake, "/other")).toEqual([TOPLEVEL]);
  expect(await paneTexts($)).toContain("feat/example");
});

for (const failing of [TOPLEVEL, "git worktree list --porcelain"]) {
  test(`a move whose \`${failing}\` fails once is followed at the next call`, async ($, on) => {
    let isFailing = false;
    const fake = world(on, {
      answer: (spawn): Answer =>
        isFailing && spawn.argv.join(" ") === failing ? { exitCode: 128 } : undefined,
    });
    await $.session.start(START);
    await fake.clock.settle();

    moveTo(fake, WORKTREE);
    isFailing = true;
    await $.tool.call(ENTER);
    isFailing = false;
    await $.tool.call({ tool: "Bash", command: "ls" });
    await fake.clock.settle();

    expect(await paneTexts($)).toContain("fix/thing");
  });
}

test("a clone read that failed at start is read again when the session moves", async ($, on) => {
  const git = gitTable();
  git.delete("rev-parse --path-format=absolute --git-common-dir");
  const fake = world(on, { git });
  await $.session.start(START);
  await fake.clock.settle();

  git.set("rev-parse --path-format=absolute --git-common-dir", CLONE);
  moveTo(fake, WORKTREE);
  await $.tool.call(ENTER);
  await fake.clock.settle();

  expect(await paneTexts($)).toContain("fix/thing");
});

test("calls made together follow a move once", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();

  moveTo(fake, WORKTREE);
  await Promise.all([1, 2, 3].map(() => $.tool.call({ tool: "Bash", command: "ls" })));
  await fake.clock.settle();

  expect(ranIn(fake, WORKTREE).filter((line) => line === TOPLEVEL)).toHaveLength(1);
});

test("a /gates run that a move overtakes leaves no rows in the new folder's pane", async ($, on) => {
  const fake = world(on, {
    answer: async (spawn, clock): Promise<Answer> => {
      if (spawn.argv.join(" ") !== "bun run fmt:check") return undefined;
      await clock.sleep(10_000);
      return { exitCode: 0 };
    },
  });
  await $.session.start(START);
  await fake.clock.settle();
  const run = $.command.run(GATES);
  await fake.clock.settle();

  moveTo(fake, WORKTREE);
  await $.tool.call(ENTER);
  await fake.clock.advance(20_000);
  await run;

  const shown = await paneTexts($);
  expect(shown).toContain("fix/thing");
  expect(shown.some((line) => line.startsWith("✓ lint"))).toBe(false);
});

test("a subagent's call never moves the pane", async ($, on) => {
  const fake = world(on);
  await $.session.start(START);
  await fake.clock.settle();

  moveTo(fake, WORKTREE);
  await $.tool.call({ tool: "Bash", command: "ls", agentId: "a1" });
  await fake.clock.advance(5_000);

  for (const spawn of fake.spawned) expect(spawn.cwd).toBe(ROOT);
});
