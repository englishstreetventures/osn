import { describe, expect, test } from "bun:test";

import { decide, GITHUB_WRITE, toolArgs, type GuardIo, type HookInput } from "../agent-guard";

const ROOT = "/r/osn";
const FEATURE = `${ROOT}`;
const MAIN_WT = "/r/osn-main";

interface World {
  readonly files?: Readonly<Record<string, string>>;
  readonly branches?: Readonly<Record<string, string>>;
  readonly dirty?: Readonly<Record<string, { tracked?: boolean; untracked?: boolean }>>;
}

function io(world: World = {}): GuardIo {
  const files: Record<string, string> = {
    [`${ROOT}/bun.lock`]: "",
    [`${ROOT}/osn/api/package.json`]: "{}",
    [`${ROOT}/cire/a/package.json`]: "{}",
    [`${MAIN_WT}/bun.lock`]: "",
    [`${MAIN_WT}/osn/api/package.json`]: "{}",
    "/tmp/x/package.json": "{}",
    "/tmp/other-repo/pkg/package.json": "{}",
    ...world.files,
  };
  const branches: Record<string, string> = {
    [FEATURE]: "feat/x",
    [MAIN_WT]: "main",
    ...world.branches,
  };
  const inside = (dir: string, root: string) => dir === root || dir.startsWith(`${root}/`);
  return {
    branch: (dir) => {
      const root = Object.keys(branches)
        .filter((r) => inside(dir, r))
        .toSorted((a, b) => b.length - a.length)[0];
      return root === undefined ? null : (branches[root] ?? null);
    },
    read: (path) => files[path] ?? null,
    exists: (path) =>
      path in files || Object.keys(files).some((file) => file.startsWith(`${path}/`)),
    commonDir: (dir) =>
      inside(dir, ROOT) || inside(dir, MAIN_WT) || inside(dir, "/r/osn-other")
        ? "/r/osn.git"
        : null,
    changes: (dir, untracked) => {
      const root = [...Object.keys(branches), ...Object.keys(world.dirty ?? {})]
        .filter((r) => inside(dir, r))
        .toSorted((a, b) => b.length - a.length)[0];
      if (root === undefined) return null;
      const state = world.dirty?.[root];
      return state?.tracked === true || (untracked && state?.untracked === true);
    },
  };
}

const call = (tool_name: string, args: unknown, cwd = FEATURE): HookInput => ({
  tool_name,
  tool_input: toolArgs(args),
  cwd,
});

const bash = (command: string, cwd = FEATURE): HookInput => call("Bash", { command }, cwd);

const refused = (input: HookInput, world?: World) => decide(input, io(world), ROOT) !== null;

describe("1-2. installs", () => {
  test("a bare install is refused in a tree with bun.lock", () => {
    expect(refused(bash("bun install"))).toBe(true);
    expect(refused(bash("bun i"))).toBe(true);
    expect(refused(bash("cd osn/api && bun install"))).toBe(true);
    expect(refused(bash("FOO=1 bun install"))).toBe(true);
    expect(refused(bash("(cd osn/api && bun install)"))).toBe(true);
    expect(refused(bash("bun update"))).toBe(true);
  });

  test("bun add --filter is refused", () => {
    expect(refused(bash("bun add zod --filter @osn/api"))).toBe(true);
    expect(refused(bash("bun add zod --filter=@osn/api"))).toBe(true);
  });

  test("11. frozen, global, add --cwd and bunx pass", () => {
    expect(refused(bash("bun install --frozen-lockfile"))).toBe(false);
    expect(refused(bash("(cd osn/api && bun install --frozen-lockfile)"))).toBe(false);
    expect(refused(bash("bun install -g lefthook"))).toBe(false);
    expect(refused(bash("bun install --global lefthook"))).toBe(false);
    expect(refused(bash("bun add zod --cwd osn/api"))).toBe(false);
    expect(refused(bash("bunx --bun tsc -p scripts/tsconfig.json"))).toBe(false);
  });

  test("11. an install with no bun.lock above it passes", () => {
    expect(refused(bash("bun install", "/tmp/scratch"))).toBe(false);
  });
});

describe("3. heredoc inside $(…)", () => {
  test("a heredoc in a command substitution is refused", () => {
    expect(refused(bash("git commit -m \"$(cat <<'EOF'\nfeat: x\nEOF\n)\""))).toBe(true);
    expect(refused(bash('git commit -m "`cat <<EOF\nfeat: x\nEOF\n`"'))).toBe(true);
    expect(refused(bash("x=$( (cat <<EOF\nhi\nEOF\n) )"))).toBe(true);
  });

  test("a <<- heredoc ends at its tab-indented delimiter", () => {
    expect(refused(bash("cat <<-EOF\n\tbody\n\tEOF\ngit push origin main"))).toBe(true);
  });

  test("12. a plain heredoc, arithmetic, a here-string and a quoted pattern pass", () => {
    const body = "cat > f <<'EOF'\nbun install\ngit push origin main\ndon't\nEOF";
    expect(refused(bash(body))).toBe(false);
    expect(refused(bash("echo $((1<<2))"))).toBe(false);
    expect(refused(bash("x=$(tr a b <<<abc)"))).toBe(false);
    expect(refused(bash("grep '$(cat <<EOF' f"))).toBe(false);
  });
});

describe("4-5. main", () => {
  test("commit and push on main are refused", () => {
    expect(refused(bash("git commit -m x", MAIN_WT))).toBe(true);
    expect(refused(bash("git push", MAIN_WT))).toBe(true);
    expect(refused(bash(`cd ${MAIN_WT} && git commit -m x`))).toBe(true);
    expect(refused(bash(`git -C ${MAIN_WT} commit -m x`))).toBe(true);
    expect(refused(bash("git -c user.name=x commit -m x", MAIN_WT))).toBe(true);
    expect(refused(bash("git checkout main && git push"))).toBe(true);
    expect(refused(bash("git rebase origin/main main && git push"))).toBe(true);
    expect(refused(bash("git -C ../osn-main commit -m x"))).toBe(true);
  });

  test("a push naming main is refused from a feature branch", () => {
    for (const ref of ["main", "HEAD:main", "+main", '"main"', "refs/heads/main"]) {
      expect(refused(bash(`git push origin ${ref}`))).toBe(true);
    }
    expect(refused(bash("git push -u origin main"))).toBe(true);
  });

  test("a push of every branch, a mirror or a glob refspec is refused", () => {
    for (const command of [
      "git push --all",
      "git push --all origin",
      "git push origin --all",
      "git push --branches origin",
      "git push --mirror origin",
      "git push origin 'refs/heads/*:refs/heads/*'",
      "git push origin 'refs/heads/*'",
      "git push origin '+refs/heads/feat/*:refs/heads/*'",
    ]) {
      expect(`${command}: ${refused(bash(command))}`).toBe(`${command}: true`);
    }
    expect(refused(bash("git push --tags origin"))).toBe(false);
  });

  test("a push whose config or destination can still reach main is refused", () => {
    for (const command of [
      "git push origin HEAD:heads/main",
      "git -c push.default=upstream push",
      "git -c push.default=tracking push origin",
      "git -c push.default=matching push",
      "git -c remote.origin.push=HEAD:main push",
      "git -c remote.origin.push=HEAD:main push origin",
    ]) {
      expect(`${command}: ${refused(bash(command))}`).toBe(`${command}: true`);
    }
    expect(refused(bash("git -c push.default=upstream push origin feat/x"))).toBe(false);
    expect(refused(bash("git -c push.default=current push"))).toBe(false);
  });

  test("13. feature pushes and branch changes pass", () => {
    expect(refused(bash("git push -u origin feat/x"))).toBe(false);
    expect(refused(bash("git push origin fix/main-nav"))).toBe(false);
    expect(refused(bash("git push origin mainline"))).toBe(false);
    expect(refused(bash("git status", MAIN_WT))).toBe(false);
    expect(refused(bash("git switch -c chore/x origin/main && git commit -m x", MAIN_WT))).toBe(
      false,
    );
    expect(refused(bash(`cd ${FEATURE} && git commit -m x`, MAIN_WT))).toBe(false);
    expect(refused(bash('cd "$WT" && git commit -m x', MAIN_WT))).toBe(false);
    expect(refused(bash("git rebase main && git push"))).toBe(false);
    expect(refused(bash("git checkout main -- f && git commit -m x"))).toBe(false);
    expect(refused(bash(`(cd ${MAIN_WT} && git log); git commit -m x`))).toBe(false);
  });
});

describe("6. tracker IDs in public text", () => {
  const world: World = {
    files: {
      [`${ROOT}/sub/rel.txt`]: "fix: closes S-Q9",
      [`${ROOT}/PR-BODY.md`]: "Fixes P-Q1 in claims",
      [`${ROOT}/f`]: "body with C-Q2",
      [`${ROOT}/f.json`]: '{"body":"S-Q3"}',
      [`${ROOT}/closes.md`]: "Closes englishstreetventures/osn-tracker#12\n\nAlso S-Q4.",
      [`${ROOT}/m`]: "S-Q9",
    },
  };
  const refusedHere = (command: string) => refused(bash(command), world);

  test("commit messages", () => {
    expect(refusedHere('git commit -m "fix S-Q9 timing"')).toBe(true);
    expect(refusedHere('git commit -am "fix S-Q9 timing"')).toBe(true);
    expect(refusedHere('git commit --message="fix S-Q9"')).toBe(true);
    expect(refusedHere("cd sub && git commit -F rel.txt")).toBe(true);
    expect(refusedHere("git commit -F - <<'EOF'\nfix S-Q9\nEOF")).toBe(true);
  });

  test("gh api, pr, issue and merge text", () => {
    expect(
      refusedHere("gh api repos/englishstreetventures/osn/pulls -f title=t -F body=@PR-BODY.md"),
    ).toBe(true);
    expect(
      refusedHere('gh api -X PATCH repos/englishstreetventures/osn/pulls/1 -f body="S-Q9"'),
    ).toBe(true);
    expect(refusedHere("gh api repos/englishstreetventures/osn/issues --input f.json")).toBe(true);
    expect(refusedHere("gh pr edit 1 -F f")).toBe(true);
    expect(refusedHere("gh pr edit 1 --body-file f")).toBe(true);
    expect(refusedHere('gh pr merge 1 --squash --subject "fix S-Q9"')).toBe(true);
    expect(
      refusedHere("gh issue create -R englishstreetventures/osn --title t --body-file f"),
    ).toBe(true);
    expect(refusedHere("gh pr edit 1 --body-file closes.md")).toBe(true);
  });

  test("every text flag is read", () => {
    expect(refusedHere('gh pr create -t "fix S-Q9" -b body')).toBe(true);
    expect(refusedHere('gh pr create --title "fix S-Q9" --body body')).toBe(true);
    expect(refusedHere('gh pr comment 1 -b "S-Q9"')).toBe(true);
    expect(refusedHere('gh issue comment 1 --body "S-Q9"')).toBe(true);
    expect(refusedHere('gh issue close 1 -c "S-Q9"')).toBe(true);
    expect(refusedHere('gh pr reopen 1 --comment "S-Q9"')).toBe(true);
    expect(refusedHere("gh api repos/englishstreetventures/osn/issues --raw-field body=S-Q9")).toBe(
      true,
    );
    expect(refusedHere("gh api repos/englishstreetventures/osn/issues --field body=S-Q9")).toBe(
      true,
    );
    expect(refusedHere("gh api repos/englishstreetventures/osn/issues -F body=S-Q9")).toBe(true);
    expect(refusedHere('git commit --message "fix S-Q9"')).toBe(true);
    expect(refusedHere("cd sub && git commit --file=rel.txt")).toBe(true);
  });

  test("14. tracker targets, bare references and placeholders pass", () => {
    expect(
      refusedHere('gh issue create -R englishstreetventures/osn-tracker --title t --body "C-Q1"'),
    ).toBe(false);
    expect(
      refusedHere('gh issue create --repo englishstreetventures/osn-tracker --body "C-Q1"'),
    ).toBe(false);
    expect(
      refusedHere('gh api repos/englishstreetventures/osn-tracker/issues -f body="S-Q9"'),
    ).toBe(false);
    expect(refusedHere('git commit -m "Closes englishstreetventures/osn-tracker#12"')).toBe(false);
    expect(refusedHere('git commit -m "IDs look like S-C/H/M/L"')).toBe(false);
    expect(refusedHere("printf 'x' > m && git commit -F m")).toBe(false);
  });
});

describe("7. GitHub MCP writes", () => {
  const mcp = (tool: string, input: object): HookInput =>
    call(`mcp__github__${tool}`, { owner: "englishstreetventures", repo: "osn", ...input });

  test("an ID in any string of a public write is refused", () => {
    expect(refused(mcp("create_pull_request", { title: "t", body: "fixes S-Q9" }))).toBe(true);
    expect(refused(mcp("issue_write", { method: "create", body: "S-Q9" }))).toBe(true);
    expect(refused(mcp("add_issue_comment", { body: "S-Q9" }))).toBe(true);
    expect(refused(mcp("update_pull_request", { title: "S-Q9" }))).toBe(true);
    expect(
      refused(mcp("push_files", { files: [{ path: "a.md", content: "S-Q9" }], message: "m" })),
    ).toBe(true);
  });

  test("each write tool the guard matches is read", () => {
    for (const tool of [
      "merge_pull_request",
      "pull_request_review_write",
      "sub_issue_write",
      "delete_file",
    ]) {
      expect(GITHUB_WRITE.test(`mcp__github__${tool}`)).toBe(true);
      expect(refused(mcp(tool, { commit_message: "S-Q9" }))).toBe(true);
    }
  });

  test("14. the tracker and reads pass", () => {
    expect(refused(mcp("issue_write", { repo: "osn-tracker", body: "S-Q9" }))).toBe(false);
    expect(refused(mcp("search_issues", { query: "S-Q9" }))).toBe(false);
    expect(
      refused(mcp("create_pull_request", { body: "Closes englishstreetventures/osn-tracker#3" })),
    ).toBe(false);
  });

  const fileWrites = ["push_files", "create_or_update_file", "delete_file"];
  const prefixes = ["mcp__github__", "mcp__plugin_github_github__"];
  const write = (name: string, branch?: string) =>
    call(name, {
      owner: "englishstreetventures",
      repo: "osn",
      path: "a.md",
      content: "x",
      message: "m",
      ...(branch === undefined ? {} : { branch }),
    });

  test("a file write to main, or to no named branch, is refused under either prefix", () => {
    for (const prefix of prefixes) {
      for (const tool of fileWrites) {
        for (const branch of ["main", "refs/heads/main", "", undefined]) {
          const decision = decide(write(`${prefix}${tool}`, branch), io(), ROOT);
          expect(`${prefix}${tool} ${branch}: ${decision ?? "passed"}`).toContain("`main`");
        }
      }
    }
  });

  test("a file write to a feature branch, or to the tracker, passes", () => {
    for (const prefix of prefixes) {
      for (const tool of fileWrites) {
        expect(refused(write(`${prefix}${tool}`, "feat/x"))).toBe(false);
        expect(refused(write(`${prefix}${tool}`, "mainline"))).toBe(false);
        expect(
          refused(call(`${prefix}${tool}`, { owner: "o", repo: "osn-tracker", branch: "main" })),
        ).toBe(false);
      }
    }
  });
});

describe("8. test location", () => {
  const write = (file_path: string) => call("Write", { file_path, content: "x" });
  const edit = (file_path: string) => call("Edit", { file_path, old_string: "a", new_string: "b" });

  test("a test under a workspace's src/ is refused, in any worktree of the repo", () => {
    expect(refused(write(`${ROOT}/osn/api/src/routes/a.test.ts`))).toBe(true);
    expect(refused(edit(`${ROOT}/cire/a/src/b/C.Spec.tsx`))).toBe(true);
    expect(refused(write(`${ROOT}/osn/api/src/x_test.go`))).toBe(true);
    expect(refused(write(`${MAIN_WT}/osn/api/src/a.test.ts`))).toBe(true);
  });

  test("15. tests/, ordinary names, non-workspaces and other repos pass", () => {
    expect(refused(write(`${ROOT}/osn/api/tests/routes/a.test.ts`))).toBe(false);
    expect(refused(write(`${ROOT}/osn/api/src/contest.ts`))).toBe(false);
    expect(refused(write(`${ROOT}/wiki/src/a.test.ts`))).toBe(false);
    expect(refused(write("/tmp/other-repo/pkg/src/x.test.ts"))).toBe(false);
  });
});

describe("9. Agent", () => {
  const agent = (subagent_type?: string) =>
    call("Agent", { description: "d", prompt: "p", ...(subagent_type ? { subagent_type } : {}) });

  test("an Agent call with no subagent_type is refused", () => {
    expect(refused(agent())).toBe(true);
    expect(refused(call("Agent", { description: "d", prompt: "p", subagent_type: "" }))).toBe(true);
  });

  test("16. a named type passes, general-purpose included", () => {
    expect(refused(agent("general-purpose"))).toBe(false);
    expect(refused(agent("reviewer"))).toBe(false);
    expect(refused(agent("fork"))).toBe(false);
  });
});

describe("10b. wrappers", () => {
  test("a command run through a wrapper or by full path is judged like the bare command", () => {
    const commands = [
      "env gh pr merge 1 --admin",
      "env -u X FOO=1 gh pr merge 1 --admin",
      "command gh pr merge 1 --admin",
      "exec gh pr merge 1 --admin",
      "nohup bun run clean",
      "time git push origin main",
      "/opt/homebrew/bin/gh pr merge 1 --admin",
      "command git push origin HEAD:main",
      "/usr/bin/git push origin main",
      "bash -c 'gh pr merge 1 --admin'",
      'sh -lc "git push origin main"',
      "zsh -c 'bun run clean'",
      "eval 'git push origin main'",
      "echo 1 | xargs gh pr merge --admin",
      "xargs -n 1 -I {} gh pr merge {} --admin",
    ];
    expect(commands.map((command) => `${command}: ${refused(bash(command))}`)).toEqual(
      commands.map((command) => `${command}: true`),
    );
  });

  test.each([
    "bash scripts/heavy.sh gh pr merge 1 --admin",
    "bash scripts/heavy.sh --low env X=1 gh pr merge 1 --admin",
    "./scripts/heavy.sh bun run clean",
    "bash -x scripts/heavy.sh gh pr merge 1 --admin",
    "bash -- scripts/heavy.sh git push origin main",
    "source scripts/heavy.sh git push origin main",
    "nice bash scripts/heavy.sh git push origin main",
    "bun scripts/heavy.ts run gh pr merge 1 --admin",
    "bun scripts/heavy.ts run --low bun install",
    "bash scripts/heavy.sh bash scripts/retry.sh 2 60 git push origin main",
    "bash scripts/retry.sh 2 60 gh pr merge 1 --admin",
    "bash scripts/retry.sh -k 5 2 60 gh pr merge 1 --admin",
    "bash scripts/e2e-with-retry.sh 2 1080 git push origin main",
    "bash scripts/e2e-with-retry.sh --run f git push origin main",
    "bash scripts/test-with-retry.sh 2 300 Unit git push origin main",
    'bash scripts/heavy.sh timeout 60 bash -c "gh pr merge 1 --admin"',
    'bash scripts/heavy.sh nice sh -c "git push origin main"',
    'bash scripts/heavy.sh caffeinate -i bash -c "bun install"',
    'bash scripts/heavy.sh timeout 60 bash -c "wrangler d1 execute cire-db --env production --command x"',
  ])("a command given to a runner script is judged as itself: %s", (command) => {
    expect(refused(bash(command))).toBe(true);
  });

  test("a runner script around an allowed command passes, and a cd inside one moves nothing", () => {
    for (const command of [
      "bash scripts/heavy.sh",
      "bash scripts/heavy.sh bun run test:run",
      "bash scripts/heavy.sh bun scripts/repeat-changed-tests.ts --tier unit --base origin/main",
      "bun scripts/heavy.ts status",
      "git add scripts/heavy.sh scripts/retry.sh",
    ]) {
      expect(`${command}: ${refused(bash(command))}`).toBe(`${command}: false`);
    }
    expect(refused(bash("bash scripts/heavy.sh cd ../feat && git commit -m x", MAIN_WT))).toBe(
      true,
    );
    expect(
      refused(bash("bash scripts/heavy.sh echo git switch feat; git commit -m x", MAIN_WT)),
    ).toBe(true);
    expect(refused(bash("bash scripts/heavy.sh git switch main && git commit -m x"))).toBe(true);
    expect(refused(bash("bash scripts/heavy.sh git switch feat && git commit -m x"))).toBe(false);
  });

  test("a wrapper around an allowed command passes", () => {
    for (const command of [
      "env FOO=1 ls",
      "command -v gh",
      "bash -c 'git push origin feat/x'",
      "bash scripts/x.sh main",
      "nohup bun run dev",
    ]) {
      expect(`${command}: ${refused(bash(command))}`).toBe(`${command}: false`);
    }
    expect(refused(bash("env git commit -m x", MAIN_WT))).toBe(true);
  });
});

describe("10. quotes", () => {
  test("text inside quotes is not a command", () => {
    expect(refused(bash('grep -E "heredoc|bun install" f'))).toBe(false);
    expect(refused(bash('echo "bun install"'))).toBe(false);
    expect(refused(bash("rg 'a;bun i' ."))).toBe(false);
    expect(refused(bash('echo "git commit"', MAIN_WT))).toBe(false);
    expect(refused(bash("echo 'git push origin main'"))).toBe(false);
  });
});

describe("18. production database reads", () => {
  const refusals = [
    "bunx wrangler d1 execute cire-db --env production --remote --command 'SELECT 1'",
    "cd cire/api && bunx --bun wrangler d1 execute osn-db --env=production",
    "wrangler d1 export cire-db -e production --remote --output x.sql",
    "wrangler d1 execute osn-db -e=production",
    "wrangler d1 execute osn-db -eproduction",
    "wrangler d1 execute cire-db --remote --command 'SELECT 1'",
    "wrangler d1 execute cire-db --remote=true --command 'SELECT 1'",
    "wrangler d1 execute cire-db --command 'SELECT 1'",
    "wrangler d1 execute osn-db --remote",
    "wrangler d1 execute osn-db-prod --remote --command 'SELECT 1'",
    "wrangler d1 export zap-db-prod --remote --output x.sql",
    "wrangler d1 execute pulse-db-prod --remote --command 'SELECT 1'",
    "bunx wrangler@4.x d1 execute osn-db-prod --remote",
    "npx wrangler d1 execute zap-db-prod",
    "./node_modules/.bin/wrangler d1 execute cire-db --remote",
    "bunx wrangler --config wrangler.toml d1 execute cire-db --remote",
    "wrangler --env production d1 execute osn-db --command 'SELECT 1'",
    "wrangler d1 execute DB --remote --command 'SELECT 1'",
    "wrangler d1 execute DB --env production",
    "CLOUDFLARE_ENV=production wrangler d1 execute cire-db-dev --remote",
    "WRANGLER_ENV=production bunx wrangler d1 execute cire-db-dev --remote",
    "env CLOUDFLARE_ENV=production wrangler d1 execute cire-db-dev --remote",
    "wrangler d1 execute cire-db --env dev --remote --command 'SELECT 1'",
    "wrangler d1 execute osn-db-prod --env=dev --remote",
    "wrangler d1 execute cire-db-dev --env production --remote",
    "wrangler d1 execute $DB --remote",
    "wrangler d1 execute cire-db-dev --remote --config other.toml",
    "wrangler d1 execute cire-db-dev --remote --config=other.toml",
    "wrangler d1 execute cire-db-dev --remote -c other.toml",
    "wrangler d1 execute cire-db-dev --remote -cother.toml",
    "wrangler --cwd cire/api d1 execute cire-db-dev --remote",
    "wrangler d1 execute cire-db-dev --remote --cwd=osn/api",
    "wrangler d1 execute cire-db-dev --remote --env-file .env.production",
    "wrangler d1 execute --database cire-db cire-db-dev --remote",
    "wrangler d1 execute --unknown cire-db-dev --remote",
    "wrangler d1 execute -v cire-db-dev --remote",
    "wrangler d1 execute cire-db-dev cire-db --remote",
    "wrangler d1 execute cire-db-dev osn-db-dev --remote",
    "wrangler d1 execute cire-db-dev --remote --command 'SELECT 1' cire-db",
    "wrangler d1 execute cire-db-dev --remote --file osn-db-prod",
    "wrangler d1 execute cire-db-dev --remote --file zap-db-prod",
    "wrangler d1 execute cire-db-dev --remote --file billing-db-prod",
    "wrangler d1 execute billing-db-prod --remote --command 'SELECT 1'",
    "wrangler d1 execute musubi-ai-db-prod --remote --command 'SELECT 1'",
    "wrangler d1 execute cire-db-dev --remote --file musubi-ai-db-prod",
    "wrangler d1 execute musubi-support-db-prod --remote --command 'SELECT 1'",
    "wrangler d1 execute cire-db-dev --remote --file musubi-support-db-prod",
    "wrangler d1 execute cire-db-dev --remote --envFile .env.production",
    "wrangler d1 execute cire-db-dev --remote --unknown value",
    "wrangler d1 execute cire-db-dev --remote -yc other.toml",
    "wrangler d1 execute cire-db-dev --remote --persistTo /tmp/x",
  ];
  test.each(refusals)("refuses %s", (command) => {
    expect(refused(bash(command))).toBe(true);
  });

  const allowed = [
    "bunx wrangler d1 execute cire-db-dev --remote --command 'SELECT 1'",
    "bunx wrangler d1 execute osn-db-dev --remote --command 'SELECT 1'",
    "bunx wrangler d1 execute billing-db-dev --remote --command 'SELECT 1'",
    "bunx wrangler d1 execute zap-db-dev --env dev --remote",
    "bunx wrangler d1 execute zap-db-dev --remote --json --yes",
    "bunx wrangler d1 execute zap-db-dev --persist-to /tmp/x --remote",
    "bunx wrangler d1 export cire-db-dev --remote --output /tmp/x.sql",
    "bunx wrangler d1 execute cire-db --local --command 'SELECT 1'",
    "bunx wrangler d1 execute osn-db-prod --local --command 'SELECT 1'",
    "bunx wrangler d1 execute DB --local --command 'SELECT 1'",
    "bunx wrangler d1 list",
    "bunx wrangler secret put X --env production",
    "echo 'wrangler d1 execute cire-db --env production'",
  ];
  test.each(allowed)("lets through %s", (command) => {
    expect(refused(bash(command))).toBe(false);
  });
});

describe("18b. Wrangler's migrator against a deployed database", () => {
  const refusals = [
    "bunx wrangler d1 migrations apply cire-db --env production --remote",
    "bunx wrangler d1 migrations apply zap-db-prod --env production --remote",
    "cd osn/api && bunx wrangler d1 migrations apply osn-db-prod --env=production --remote",
    "bunx wrangler --config ../api/wrangler.toml d1 migrations apply osn-db-prod --env production --remote",
    "wrangler d1 migrations apply cire-db --remote",
    "wrangler d1 migrations list cire-db --env production --remote",
    "wrangler d1 migrations apply cire-db-dev --env production --remote",
    "wrangler d1 migrations apply cire-db-dev --remote --config other.toml",
    "wrangler d1 migrations apply cire-db --env production --remote --local false",
    "wrangler d1 migrations apply cire-db --env production --local --no-local",
    "wrangler d1 migrations apply cire-db --env production --local=false",
    "wrangler d1 execute cire-db --env production --local false --command 'SELECT 1'",
    "wrangler d1 execute cire-db --env production --local --no-local --command 'SELECT 1'",
    "wrangler d1 export cire-db --env production --local=0 --output x.sql",
  ];
  test.each(refusals)("refuses %s", (command) => {
    expect(refused(bash(command))).toBe(true);
  });

  const allowed = [
    "bunx wrangler d1 migrations apply cire-db --local",
    "bunx wrangler --config ../api/wrangler.toml d1 migrations apply osn-db --local",
    "bunx wrangler d1 migrations list zap-db-dev --remote",
    "bunx wrangler d1 migrations create cire-db add_thing",
  ];
  test.each(allowed)("lets through %s", (command) => {
    expect(refused(bash(command))).toBe(false);
  });
});

describe("18c. what counts as --local", () => {
  const refusals = [
    "wrangler d1 execute cire-db --env production --local --local --command 'SELECT 1'",
    "wrangler d1 execute cire-db --local --remote --env production --local false",
    "wrangler d1 migrations apply cire-db --env production --local --remote --local=false",
    "wrangler d1 execute cire-db --env production --local 'false' --command 'SELECT 1'",
    'wrangler d1 execute cire-db --env production --local "no" --command "SELECT 1"',
    "wrangler d1 execute cire-db --env production --local FALSE",
    "wrangler d1 execute cire-db --env production --local true",
    "wrangler d1 execute --local cire-db --env production --remote --command 'SELECT 1'",
    "wrangler d1 execute cire-db --env production --remote --local=true",
    "wrangler d1 execute cire-db --env production '--local=false' --command 'SELECT 1'",
    "wrangler d1 execute cire-db --env production --remote -l",
    "wrangler d1 execute cire-db --env production --remote -- --local",
    "wrangler d1 migrations apply cire-db --env production -- --local",
    "wrangler d1 execute cire-db --env production --local --preview --command 'SELECT 1'",
  ];
  test.each(refusals)("refuses %s", (command) => {
    expect(refused(bash(command))).toBe(true);
  });

  const allowed = [
    "bunx wrangler d1 execute cire-db --local",
    "bunx wrangler d1 execute cire-db --local --persist-to /tmp/x --command 'SELECT 1'",
    "bunx wrangler d1 execute cire-db --env production --local --command 'SELECT 1'",
    "bunx wrangler d1 migrations apply cire-db --local --persist-to /tmp/x",
  ];
  test.each(allowed)("lets through %s", (command) => {
    expect(refused(bash(command))).toBe(false);
  });
});

describe("19. discarding uncommitted work", () => {
  const tracked: World = { dirty: { [FEATURE]: { tracked: true } } };
  const untracked: World = { dirty: { [FEATURE]: { untracked: true } } };
  const other = "/r/osn-other";
  const otherDirty: World = {
    branches: { [other]: "feat/y" },
    dirty: { [other]: { tracked: true } },
  };

  test("reset --hard on tracked changes is refused", () => {
    expect(refused(bash("git reset --hard"), tracked)).toBe(true);
    expect(refused(bash("git reset --hard origin/main"), tracked)).toBe(true);
    expect(refused(bash("git reset -q --hard HEAD~1"), tracked)).toBe(true);
  });

  test("reset --hard on a clean tree, or with only untracked files, passes", () => {
    expect(refused(bash("git reset --hard abc123"))).toBe(false);
    expect(refused(bash("git reset --hard"), untracked)).toBe(false);
  });

  test("git -C reads the named worktree, not the cwd", () => {
    expect(refused(bash(`git -C ${other} reset --hard`), otherDirty)).toBe(true);
    expect(refused(bash(`git -C ${other} reset --hard`), tracked)).toBe(false);
    expect(refused(bash(`cd ${other} && git reset --hard`), otherDirty)).toBe(true);
  });

  test("resets that keep the work tree pass", () => {
    for (const command of [
      "git reset",
      "git reset --soft HEAD~1",
      "git reset --mixed",
      "git reset --keep HEAD~1",
      "git reset HEAD a.ts",
    ]) {
      expect(refused(bash(command), tracked)).toBe(false);
    }
  });

  test("clean -f with untracked files is refused; with none, or a dry run, it passes", () => {
    expect(refused(bash("git clean -f"), untracked)).toBe(true);
    expect(refused(bash("git clean -fd"), untracked)).toBe(true);
    expect(refused(bash("git clean --force -d"), untracked)).toBe(true);
    expect(refused(bash("git clean -fd"))).toBe(false);
    expect(refused(bash("git -c clean.requireForce=false clean -d"), untracked)).toBe(true);
    expect(refused(bash("git clean -i"), untracked)).toBe(true);
    expect(refused(bash("git clean -nd"), untracked)).toBe(false);
    expect(refused(bash("git clean --dry-run -d"), untracked)).toBe(false);
  });

  test("clean -x or -X is refused whatever the tree holds", () => {
    for (const command of [
      "git clean -fdx",
      "git clean -x -f",
      "git clean -fX",
      "git clean -fdxn",
      "git -C /r/osn clean -xdf",
    ]) {
      expect(refused(bash(command))).toBe(true);
    }
  });

  test("whole-tree checkout and restore on changes are refused", () => {
    for (const command of [
      "git checkout .",
      "git checkout -- .",
      "git restore .",
      "git restore --worktree .",
      "git restore -SW .",
      "git checkout HEAD -- .",
      "git restore :/",
    ]) {
      expect(refused(bash(command), tracked)).toBe(true);
    }
  });

  test("path-named checkout and restore, and unstaging, pass", () => {
    for (const command of [
      "git checkout -- a.ts",
      "git checkout HEAD -- src/a.ts",
      "git restore a.ts",
      "git restore --staged .",
      "git restore -S .",
    ]) {
      expect(refused(bash(command), tracked)).toBe(false);
    }
  });

  test("forced branch changes on changes are refused; a plain switch passes", () => {
    for (const command of [
      "git checkout -f main",
      "git checkout --force feat/y",
      "git switch --discard-changes feat/y",
      "git switch -f feat/y",
    ]) {
      expect(refused(bash(command), tracked)).toBe(true);
    }
    expect(refused(bash("git checkout feat/y"), tracked)).toBe(false);
    expect(refused(bash("git switch -c feat/z"), tracked)).toBe(false);
    expect(refused(bash("git checkout -f main"))).toBe(false);
  });

  test("worktree remove --force reads the worktree it removes", () => {
    expect(refused(bash(`git worktree remove --force ${other}`), otherDirty)).toBe(true);
    expect(refused(bash(`git worktree remove -f ${other}`), otherDirty)).toBe(true);
    expect(refused(bash(`git worktree remove --force ${other}`), tracked)).toBe(false);
    expect(refused(bash(`git worktree remove ${other}`), otherDirty)).toBe(false);
  });

  test("a worktree of another repository is never read", () => {
    const foreign: World = {
      branches: { "/tmp/foreign": "x" },
      dirty: { "/tmp/foreign": { tracked: true, untracked: true } },
    };
    expect(refused(bash("git -C /tmp/foreign reset --hard"), foreign)).toBe(false);
    expect(refused(bash("git -C /tmp/foreign clean -fd"), foreign)).toBe(false);
    expect(refused(bash("git worktree remove --force /tmp/foreign"), foreign)).toBe(false);
  });

  test("a tree git cannot read passes", () => {
    expect(refused(bash("git -C /nowhere reset --hard"))).toBe(false);
    expect(refused(bash("cd $DIR && git reset --hard"), tracked)).toBe(false);
  });

  test("stash drop passes", () => {
    expect(refused(bash("git stash drop stash@{0}"), tracked)).toBe(false);
  });

  test("a git command that discards nothing reads no git state", () => {
    const calls: string[] = [];
    const base = io(tracked);
    const counting: GuardIo = {
      ...base,
      commonDir: (dir) => {
        calls.push(`commonDir ${dir}`);
        return base.commonDir(dir);
      },
      changes: (dir, withUntracked) => {
        calls.push(`changes ${dir}`);
        return base.changes(dir, withUntracked);
      },
    };
    for (const command of [
      "git status",
      "git log --oneline -5",
      "git diff HEAD",
      "git add -A && git commit -m x && git push -u origin feat/x",
      "git checkout feat/y",
      "git reset --soft HEAD~1",
      "git restore --staged .",
      "git clean -n",
      "git worktree remove /r/osn-other",
    ]) {
      expect(decide(bash(command), counting, ROOT)).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  test("a discard reads the project's repository once", () => {
    const calls: string[] = [];
    const base = io(untracked);
    const counting: GuardIo = {
      ...base,
      commonDir: (dir) => {
        calls.push(dir);
        return base.commonDir(dir);
      },
    };
    const command = "git reset --hard && git checkout . && git clean -n && git clean -f";
    expect(decide(bash(command, other), counting, ROOT)).toBeNull();
    expect(calls.filter((dir) => dir === ROOT)).toHaveLength(1);
    expect(calls.filter((dir) => dir === other)).toHaveLength(3);
  });
});

describe("20. merging past the ruleset", () => {
  test("an admin merge, a PUT to the merge endpoint and the mergePullRequest mutation are refused", () => {
    for (const command of [
      "gh pr merge 12 --admin --squash",
      "gh pr merge --admin",
      "FOO=1 gh pr merge 12 --squash --admin --repo englishstreetventures/osn",
      "gh api -X PUT repos/englishstreetventures/osn/pulls/12/merge -f merge_method=squash",
      "gh api --method PUT /repos/englishstreetventures/osn/pulls/12/merge",
      "gh pr merge 12 --admin=true",
      "gh api -XPUT repos/englishstreetventures/osn/pulls/12/merge",
      "gh api --method=put repos/englishstreetventures/osn/pulls/12/merge?x=1",
      "gh api repos/englishstreetventures/osn/pulls/12/merge -f merge_method=squash",
      "gh api -H 'Accept: x' repos/englishstreetventures/osn/pulls/12/merge/ -X POST",
      "gh api repos/englishstreetventures/osn/pulls/12/merge -fmerge_method=squash",
      "gh api repos/englishstreetventures/osn/pulls/12/merge --raw-field=merge_method=squash",
      "gh api -X=PUT repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -iXPUT repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -X GET repos/x/y/pulls/12/merge -X PUT",
      "gh api -f -XGET repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -H -XGET repos/englishstreetventures/osn/pulls/12/merge",
      "gh api --input -XGET repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -iH -XGET -f a=b repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -X GET -f merge_method=squash repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -H 'X-HTTP-Method-Override: PUT' repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -X GET repos/englishstreetventures/osn/pulls/12/merge repos/englishstreetventures/osn/pulls/13/merge",
      "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    ]) {
      expect(refused(bash(command))).toBe(true);
    }
  });

  const each = (commands: readonly string[], world?: World) =>
    commands.map((command) => `${command}: ${refused(bash(command), world)}`);
  const all = (commands: readonly string[], verdict: boolean) =>
    commands.map((command) => `${command}: ${verdict}`);

  test("an admin merge is refused whatever flags come before merge", () => {
    const commands = [
      "gh pr -R englishstreetventures/osn merge 12 --admin",
      "gh pr --repo englishstreetventures/osn merge 12 --squash --admin",
      "gh pr --repo=englishstreetventures/osn merge 12 --admin",
      "gh pr -Renglishstreetventures/osn merge 12 --admin",
    ];
    expect(each(commands)).toEqual(all(commands, true));
  });

  test("any gh api call naming pulls/<n>/merge is refused, a read included", () => {
    const commands = [
      "gh api repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -X GET repos/englishstreetventures/osn/pulls/12/merge",
      "gh api --method=get repos/englishstreetventures/osn/pulls/12/merge",
      "gh api -i --silent repos/englishstreetventures/osn/pulls/12/merge --jq .merged",
      'gh api -X PUT "repos/englishstreetventures/osn/pulls/$PR/merge"',
      "gh api -X PUT repos/englishstreetventures/osn/pulls/{pull_number}/merge",
    ];
    expect(each(commands)).toEqual(all(commands, true));
  });

  test("merging a branch or writing a ref through the REST API is refused", () => {
    const commands = [
      "gh api repos/englishstreetventures/osn/merges -f base=main -f head=feat/x",
      "gh api -X POST /repos/englishstreetventures/osn/merges --input body.json",
      "gh api -X PATCH repos/englishstreetventures/osn/git/refs/heads/main -f sha=abc -F force=true",
      "gh api --method DELETE repos/englishstreetventures/osn/git/refs/heads/main",
      "gh api repos/englishstreetventures/osn/git/refs -f ref=refs/heads/main -f sha=abc",
      "gh api -X PATCH repos/englishstreetventures/osn/git/refs/heads/feat/x -f sha=abc",
    ];
    expect(each(commands)).toEqual(all(commands, true));
  });

  test("a contents write to main, or to the default branch, is refused", () => {
    const commands = [
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md -f message=m -f content=eA== -f branch=main",
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md -f message=m -fbranch=refs/heads/main",
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md --raw-field=branch=main -f message=m",
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md -f message=m -f content=eA==",
      "gh api -X DELETE repos/englishstreetventures/osn/contents/a.md -f message=m -f sha=abc",
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md --input body.json",
    ];
    expect(each(commands)).toEqual(all(commands, true));
  });

  test("a ref or branch mutation through GraphQL is refused in any field form", () => {
    const commands = [
      "gh api graphql -fquery='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
      "gh api graphql --raw-field=query='mutation { mergePullRequest(input: {}) { x } }'",
      "gh api graphql -Fquery='mutation { mergePullRequest(input: {}) { x } }'",
      "gh api graphql --field query='mutation { mergeBranch(input: {}) { x } }'",
      "gh api graphql -f query='mutation { updateRef(input: {}) { x } }'",
      "gh api graphql -f query='mutation { updateRefs(input: {}) { x } }'",
      "gh api graphql -f query='mutation { deleteRef(input: {}) { x } }'",
      "gh api graphql -f query='mutation { createCommitOnBranch(input: {}) { x } }'",
      "gh api graphql -F query=@q.graphql",
      "gh api graphql -Fquery=@q.graphql",
      "gh api graphql --field=query=@q.graphql",
      "gh api graphql --input q.json",
      "gh api graphql --input=q.json",
      "gh api graphql --input - <<'EOF'\n{}\nEOF",
      "gh api /graphql -f query='mutation { mergePullRequest(input: {}) { x } }'",
      "gh api https://api.github.com/graphql -f query='mutation { mergeBranch(input: {}) { x } }'",
      "gh api --method POST graphql -f query='mutation { deleteRef(input: {}) { x } }'",
      'gh api graphql -f query="$(cat q.graphql)"',
      'gh api graphql -f query="$Q"',
      "gh api /graphql -F query=@q.graphql",
      "gh api https://api.github.com/graphql --input q.json",
      'gh api /api/graphql -f query="$Q"',
      "gh api repos/o/r/issues -f q='mutation { updateRef(input: {}) { x } }'",
    ];
    expect(
      each(commands, { files: { [`${ROOT}/q.graphql`]: "query { viewer { login } }" } }),
    ).toEqual(all(commands, true));
  });

  test("switching the ruleset or the default branch off is refused", () => {
    const commands = [
      "gh api -X DELETE repos/englishstreetventures/osn/rulesets/13921406",
      "gh api -X PUT repos/englishstreetventures/osn/rulesets/13921406 --input r.json",
      "gh api -X PATCH orgs/englishstreetventures/rulesets/1 -f enforcement=disabled",
      "gh api -X DELETE repos/englishstreetventures/osn/branches/main/protection",
      "gh api repos/englishstreetventures/osn/branches/main/rename -f new_name=old",
      "gh api -X PATCH repos/englishstreetventures/osn -f default_branch=feat/x",
      "gh repo edit --default-branch feat/x",
      "gh repo edit englishstreetventures/osn --default-branch=feat/x",
    ];
    expect(each(commands)).toEqual(all(commands, true));
  });

  test("queueing with --auto, reads of refs and state, and enabling auto-merge pass", () => {
    const commands = [
      "gh pr merge 12 --squash --auto",
      "gh pr merge 12 --admin=false --auto --squash",
      "gh pr -R englishstreetventures/osn view 12 --json mergedAt,state",
      "gh pr view 12 --json mergeStateStatus",
      "gh api repos/englishstreetventures/osn/git/ref/heads/main --jq .object.sha",
      "gh api repos/englishstreetventures/osn/git/refs/heads/feat/x",
      "gh api -X GET repos/englishstreetventures/osn/git/refs/heads/feat/x --jq .object.sha",
      "gh api repos/englishstreetventures/osn/contents/.github/ISSUE_TEMPLATE --jq '.[].name'",
      "gh api -X PUT repos/englishstreetventures/osn/contents/a.md -f message=m -f branch=feat/x",
      "gh api repos/englishstreetventures/osn-tracker/contents/.github/ISSUE_TEMPLATE/f.yml -X PUT -f message=m -f content=eA==",
      "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
      'gh api graphql -f query=\'{ repository(owner: "o", name: "r") { ref(qualifiedName: "main") { name } } }\'',
      "gh api graphql -F n=$PR -f query='query($n: Int!) { viewer { login } }'",
      "gh api -X GET repos/englishstreetventures/osn/contents/a.md -f ref=feat/x",
      "gh api repos/englishstreetventures/osn/rulesets/13921406",
      "gh api repos/englishstreetventures/osn/branches/main/protection",
      "gh repo edit --description x",
      "gh api repos/englishstreetventures/osn/pulls/12 --jq '.merged'",
    ];
    expect(each(commands)).toEqual(all(commands, false));
  });
});

describe("21. bun run clean", () => {
  test("it runs git clean -fdX, so it is refused", () => {
    expect(refused(bash("bun run clean"))).toBe(true);
    expect(refused(bash("cd osn/api && bun run clean"))).toBe(true);
  });

  test("every spelling that reaches the clean script is refused", () => {
    const commands = [
      "bun clean",
      "bun run --cwd . clean",
      "bun run --cwd=osn/api clean",
      "bun --cwd=. run clean",
      "bun --cwd . run clean",
      "bun run clean -- --dry-run",
      "bun --bun run clean",
      "bun run --silent clean",
      "bun --filter '*' clean",
      "bun run -F @osn/api clean",
      `bun --cwd ${ROOT} clean`,
      "npm run clean",
      "npm --prefix . run clean",
      "npm run-script clean",
      "pnpm clean",
      "pnpm run clean",
      "pnpm -C . clean",
      "yarn clean",
      "yarn run clean",
    ];
    expect(commands.map((command) => `${command}: ${refused(bash(command))}`)).toEqual(
      commands.map((command) => `${command}: true`),
    );
  });

  test("a bare install reached through bun's flags is refused", () => {
    expect(refused(bash("bun --cwd osn/api install"))).toBe(true);
    expect(refused(bash("bun --cwd=osn/api i"))).toBe(true);
  });

  test("other scripts and a clean outside this repository pass", () => {
    expect(refused(bash("bun run clean:dist"))).toBe(false);
    expect(refused(bash("bun run clean", "/tmp/scratch"))).toBe(false);
    expect(refused(bash("bun --cwd /tmp/scratch run clean"))).toBe(false);
    expect(refused(bash("bun run build -- clean"))).toBe(false);
    expect(refused(bash("bun test clean"))).toBe(false);
    expect(refused(bash("npm run build"))).toBe(false);
    expect(refused(bash("pnpm install clean"))).toBe(false);
  });
});

describe("17. fail open", () => {
  test("a missing message file and an unknown repo pass", () => {
    expect(refused(bash("git commit -F missing.txt"))).toBe(false);
    expect(refused(bash("git commit -m x", "/nowhere"))).toBe(false);
  });

  test("a missing tool_input passes", () => {
    expect(refused(call("Bash", undefined))).toBe(false);
  });
});
