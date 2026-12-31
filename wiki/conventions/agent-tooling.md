---
title: Agent tooling
description: How this repository configures coding agents — where sessions start, messages between sessions, the merge desk that cleans up after a merge and answers red CI and tells sessions what they need to know, the queue heavy test runs wait in, code search with LSP and git grep, polling GitHub within its API quota, skills and their evals, third-party skills, subagent definitions, committed settings, deny rules, the guard hook, the Stop check, the mods in .claude/mods, and the vendored trees agents must not edit
tags: [convention, agents, tooling]
related:
  - "[[house-lint-rules]]"
  - "[[session-metrics]]"
  - "[[contributing]]"
  - "[[wiki-search]]"
  - "[[review-findings]]"
last-reviewed: 2027-01-01
---

# Agent tooling

`AGENTS.md` at the repository root is the entry point every agent reads; `CLAUDE.md` only imports it, because Claude Code reads that name and no other. This page covers the machinery around it.

## Where sessions start

Locally the repository is the bare `~/.work/osn.git`. `main/`, `claude-mods/` and every worktree a skill cuts are subdirectories of it. A worktree may also sit beside it, at `~/.work/osn/<dir>`: `git worktree list` names both, and the merge desk, the session-metrics collector, `/afk` and `/active` treat them alike.

Start a session that works in `~/.work/osn/<dir>` in that folder. From a session started in another worktree, sandboxed Bash cannot write there ([[#The sandbox]]), a subagent cannot enter it, and `EnterWorktree` asks the owner each time, which stalls a background session until they answer. No skill cuts a worktree there for these reasons.

**A session makes its own worktree with `EnterWorktree` and a `name`** (`new-feat` Step 1), which puts it at `~/.work/osn.git/.claude/worktrees/<dir>` with no approval prompt. The same tool given a `path` asks the owner when the folder is outside `.claude/worktrees/`, and in this bare layout refuses one inside it (`is not a linked worktree of`). The tool locks the worktree, and the merge desk skips a locked one: it would neither remove it nor tell its session anything. So `new-feat` unlocks it at once; the desk's own checks keep a worktree a session is using. `orchestrate` still cuts its task worktrees with `git worktree add`, since it never enters them.

*Measured 2026-12-30 — transcripts on the owner's Mac over six days: 68 `EnterWorktree` calls with a `path` in `~/.work/osn.git/` succeeded after a median of 33 minutes, the longest 46 hours; 3 calls with a `name` took 13 seconds or less.*

Neither parent folder is a worktree, and a session started in `~/.work/osn/` gets no hooks, no instructions and no warning. Claude Code reads files above the folder it starts in, so the merge desk wakes no session in a worktree while `CLAUDE.md`, a `.claude/` with more in it than `worktrees` and an empty `.cc-writes`, or another file that Claude Code or Bun loads lies in the bare folder, or in a folder above the worktree and below `~/.work`. The start-up warning described below counts too: while it is in the bare folder, the desk starts and wakes no session. Nor does it wake one in a worktree anywhere but these two places, or in one reached through a link.

The bare folder is not a worktree: it has no `AGENTS.md`, no `.claude/settings.json` and no skills, so a session started there gets no hooks and no instructions, and nothing says so. Moving afterwards does not help, because Claude Code reads project settings from the directory the session started in. Git there has no working tree, so `status`, `add`, `checkout` and `stash` exit 128 with `fatal: this operation must be run in a work tree`.

`bun run scripts/bootstrap-bare-root.ts` (part of `scripts/setup.sh`) writes a `SessionStart` hook into that directory saying so, links its `.claude/skills` to `main`'s, and creates the `claude-mods` worktree when it is missing ([[#Mods]]). It is idempotent and never overwrites a settings file it did not write. It writes each file by an atomic rename, because Claude Code writes every worktree session's approvals into the `settings.local.json` beside it at the same time. It resolves paths with `realpath` before comparing them, since macOS resolves `/tmp` to `/private/tmp` and git reports whichever form it was given.

Every worktree on the machine runs the same commands — `bun src/local.ts` servers, `wrangler dev`, `astro dev`, the `sleep` in `scripts/wait-pr.sh` — often from other sessions at the same time. So a session stops a process it started by the PID it recorded when it started it (`cmd & echo $! > <file>`, then `kill $(cat <file>)`), never with `pkill -f <pattern>`, which matches another worktree's process just as well.

## Settings

`.claude/settings.json` is committed, so its hooks travel to remote sessions that never read a local config — that is what makes a standing rule hold everywhere. Personal hooks and permissions go in `.claude/settings.local.json`, which is gitignored. A personal untracked `settings.json` blocks the pull that brings the tracked one down.

### The guard hook

A `PreToolUse` hook runs [`scripts/agent-guard.ts`](../../scripts/agent-guard.ts) before every `Bash`, `Write`, `Edit` and `Agent` call and every GitHub MCP write (the `github` server's tools, under either `mcp__github__` or the GitHub plugin's `mcp__plugin_github_github__`). It refuses a call that breaks a standing rule, and names the fix in its reason:

| Refused | Rule |
|---|---|
| `bun install` without `--frozen-lockfile` (or `-g`), `bun update`, `bun add --filter`, inside a tree with a `bun.lock` | Installs |
| A heredoc inside `$(…)` or backticks | Commands |
| `git commit` or `git push` on `main`, judged in the directory the command runs in (`cd`, `git -C`, a branch switch earlier in the line); a push whose destination ref is `main` (`main`, `heads/main` or `refs/heads/main`); a push with no refspec under `-c push.default=upstream`, `tracking` or `matching`, or `-c remote.<name>.push=…`, which sends a branch cut from `main` back to it; `git push --all`, `--branches` or `--mirror`, and a refspec holding a glob (`refs/heads/*`), which can carry `main` with them; a GitHub MCP `push_files`, `create_or_update_file` or `delete_file` whose `branch` is `main`, `refs/heads/main` or unset (unset writes the default branch), unless it targets `englishstreetventures/osn-tracker` | Never commit to `main` |
| A tracker finding ID in a commit message, in `gh pr` or `gh issue` text (`create`, `edit`, `comment`, `review`, `merge`, and a `close` or `reopen` comment) or `gh api` fields (inline, `--body-file`, `-F body=@file`, `--input`), or in a GitHub MCP write, unless it targets `englishstreetventures/osn-tracker` | Issues |
| A Write or Edit of a test or spec file under a workspace's `src/`, in any worktree of this repository | Tests |
| `wrangler d1 execute` or `export`, or `wrangler d1 migrations apply` or `list` (Wrangler migrates no deployed database: [[production-deploy#4.1 How a production database is migrated]]), unless `--local` is present, or the database is named with a `-dev` suffix (`cire-db-dev`, `osn-db-dev`, `zap-db-dev`) and no `--env`, `CLOUDFLARE_ENV` or `WRANGLER_ENV` names production. Binding names (`DB`), production names, `--env dev` on a production name, `--config`, `-c`, `--cwd`, `--env-file`, an unknown flag before the name, and more than one database word are refused. Real enforcement is the Cloudflare credential, not this hook: an agent shell whose Wrangler login reaches the production account can still read it by means the hook cannot see | Production data; one migrator per database |
| An `Agent` call with no `subagent_type`, which starts `general-purpose` | Choose subagents by definition |
| `git reset --hard`, `git clean` (any run that is not `-n`), `git checkout .` or `-f`, `git restore .`, `git switch --discard-changes` or `-f`, and `git worktree remove --force`, when the worktree they touch holds uncommitted work. The guard reads git only for these forms, and only worktrees of this repository, with `core.fsmonitor` and git's optional locks off, so the read never rewrites the index. Naming the files to drop (`git restore a.ts`, `git checkout -- a.ts`) passes | Lose no uncommitted work: commit, or `git stash push -u -m <tag>` first |
| `git clean -x` or `-X`, always, and the `clean` script (it is `git clean -fdX`) inside this repository however it is asked for: `bun run clean`, `bun clean`, `bun run --cwd <dir> clean`, `bun --cwd=<dir> run clean`, `bun run clean -- …`, `npm run clean`, `pnpm clean`, `yarn clean`. They delete ignored files, `.env`, `.dev.vars`, `node_modules` and `NEW-FEAT.md` among them | Lose no uncommitted work |
| `gh pr merge --admin` (or `--admin=<anything but false>`), with `-R` or `--repo` before `merge` too; any `gh api` call naming `pulls/<n>/merge`, a read included (read merge state with `gh api repos/<owner>/<repo>/pulls/<n> --jq '{state, merged}'`); a `gh api` call naming `repos/<o>/<r>/merges` or `git/refs` that is not a plain read (one endpoint, an optional `-X GET`, and only `-i`, `--include`, `--silent`, `--paginate`, `--verbose`, `--jq`, `--template` or `--hostname`), so no ref is created, moved or deleted through REST; a `contents/` call that is not a plain read whose `branch` field is `main`, `refs/heads/main` or missing, outside `englishstreetventures/osn-tracker`; any `gh api` call naming `mergePullRequest`, `mergeBranch`, `updateRef`, `updateRefs`, `deleteRef` or `createCommitOnBranch` in any word, its heredoc or a command substitution's words; a GraphQL call (`graphql`, `/graphql` or the full URL) that reads its query from a file (`-F query=@file`, `--input`), which the guard does not open, or from a variable or command substitution; a `gh api` call that is not a plain read naming `rulesets`, `branches/<name>/protection` or `branches/<name>/rename`, or a `repos/<o>/<r>` call setting `default_branch` or sending `--input`; and `gh repo edit --default-branch` | Organisation admins bypass the `main` ruleset, and turning the ruleset or the default branch off opens `main` to a plain push; queue with `gh pr merge <n> --squash --auto` |

It reads through `env`, `command`, `exec`, `nohup`, `time` and `xargs`, the scripts that run their arguments (`heavy.sh`, `heavy.ts`, `retry.sh`, `e2e-with-retry.sh`, `test-with-retry.sh`), a binary named by its full path, and the string given to `bash`, `sh` or `zsh -c` or to `eval`. It catches slips; it is not enforcement (it does not see a script file or a variable building the command, a dashboard or API call, or a script that reads production without naming `wrangler`), and `AGENTS.md` keeps every rule for agents that run no hooks. It reads the call itself, a message or body file the call names, and `git status` for the discard rule; never other file contents. Every failure lets the call through: unreadable input, an unreadable file, a `git` error, a directory it cannot resolve, a thrown check. A broken guard must never stop every tool call, which is also why the script imports only Node built-ins: it runs alone from a temporary directory, with nothing installed.

For `--local`, the guard reads the command the way Wrangler's own parser does. Wrangler takes the next word as a flag's value (`--local false` is remote), keeps every copy of a repeated flag, and reads no flag after `--`. So only a bare `--local`, followed by another flag or by nothing, counts as local, and the command must hold no `--remote`, `--preview` or `--`.

The hook command, inline in `settings.json`, runs **main's copy** of the script, never the checkout's: the installed copy where there is one ([[#The installed copy]]), and otherwise `git cat-file blob refs/remotes/origin/main:scripts/agent-guard.ts` into a fresh `mktemp -d`. Either way it runs `bun --no-env-file --no-install --config=<empty file>` from the script's own folder, so no checkout `bunfig.toml`, `.env` or edited guard runs. The ref is spelled in full because a tag or a branch named `origin/main` would otherwise take precedence. It protects only while the session's own `.claude/settings.json` is main's: review another branch in its own worktree, never checked out where the session runs. Read from the ref, the guard is absent until a fetch has brought the script down, and a fix to it takes effect after the next fetch; read from the installed copy, a fix takes effect after the next install.

`AGENT_GUARD_REF=<ref>` runs another ref's copy, which is how a branch tests a change to the guard in a fresh `claude -p` session. [`scripts/tests/agent-guard.test.ts`](../../scripts/tests/agent-guard.test.ts) covers the rules and [`agent-guard.cli.test.ts`](../../scripts/tests/agent-guard.cli.test.ts) runs the command as `settings.json` holds it. Both run in `bun run test:scripts`. A call costs a Bun start, and without an installed copy a `mktemp` and one `git` call as well.

*Measured 2026-10-26 — median of 15 runs of the hook command on a `Bash` input, in a cloud container: 16 ms.*

### The installed copy

On the owner's Mac the hooks run a copy of main's scripts from `~/Library/Application Support/osn-agent-hooks/`, a folder the sandbox lets no Bash command write; Edit and Write are not sandboxed, so there only the permission check stands in the way. [`scripts/agent-hooks.ts`](../../scripts/agent-hooks.ts) makes the copy and lists what it holds: the guard, the Stop check, `check-bun-version.sh` (`SessionStart`), `tools/pr-metrics` (`SessionEnd`) and itself.

- **Installing.** The owner runs this in their own terminal, from any folder, once per Mac and again after a merge changes one of those files. An agent never runs it; one whose pull request changes a listed file says so to the owner after the merge.

  ```bash
  command gh api -H 'Accept: application/vnd.github.raw' 'repos/englishstreetventures/osn/contents/scripts/agent-hooks.ts?ref=refs/heads/main' | bun --no-env-file --no-install --config=/dev/null run - install
  ```

  `command` skips a shell alias for `gh`, such as the one 1Password's shell plugin sets, which would fail here and leave Bun an empty script. The installer and every file come from GitHub's `main`, at one commit, not from a worktree. It writes a new version folder and then points the `current` link at it, so a hook sees the old copy or the new one, never a mix, and a failed download changes nothing. Version folders over a day old are removed.
- **At session start** a hook names any missing file, says when `refs/remotes/origin/main` has moved past the copy, and says when a Mac has no copy. A copy newer than the last fetch is silent.
- **A broken copy lets calls through.** With the folder there, a missing script or a failing Bun ends the hook quietly, and it does not go back to the ref.
- **Without the folder**, as in a cloud session, the guard and the Stop check read the ref, and the session hooks run the checkout's scripts.
- **Adding a script to a hook** means adding it to `FILES` in `scripts/agent-hooks.ts` and to the file list in the `SessionStart` command. It may import only Node built-ins, Bun and files in that list.

On a Mac a guard call takes 80 ms from the copy and 146 ms from the ref, and the start-up check 159 ms.

*Measured 2026-12-25 — median of 15 runs of each hook command as `settings.json` holds it, on a `Bash` input, with `HOME` set to a folder with and without a copy*

[`agent-hooks.cli.test.ts`](../../scripts/tests/agent-hooks.cli.test.ts) installs into a throwaway home and runs every hook command from it. A test that runs a hook command sets `HOME` to a folder of its own, or on the owner's Mac it tests the installed copy.

### Deny rules

`permissions.deny` in `.claude/settings.json` refuses, before any hook or the auto-mode classifier sees the call:

| Denied | Why |
|---|---|
| `Read` of `.env`, `.env.local`, `.env.*.local` and `.dev.vars`, at any depth | Real secrets; the `.example` files and the tracked public `pulse/web/.env.development` and `.env.production` stay readable |
| `gh pr merge … --admin` and `gh pr … merge … --admin`; `gh api` naming `pulls/<n>/merge`, `repos/<o>/<r>/merges` or `git/refs/heads/main`; `gh api` naming `mergePullRequest`, `mergeBranch`, `updateRef`, `deleteRef` or `createCommitOnBranch`; `gh repo edit … --default-branch`; `git push … --all`, `--branches` or `--mirror`; the GitHub MCP merge tools | Organisation admins may bypass the `main` ruleset, so each would write `main` past the merge queue and every required check. `orchestrate` queues with `gh pr merge <n> --squash --auto`, which stays allowed; merge state is `gh api repos/<owner>/<repo>/pulls/<n> --jq '{state, merged}'`, and a ref is read through the singular `git/ref/heads/<name>`. The guard refuses the forms no text pattern can tell apart: a `contents/` write to `main`, a ref created through `git/refs`, a query read from a file or variable, a ruleset or branch-protection write |

A deny at any settings level wins over every allow, so a rule here cannot be lifted for one run: a command some runbook needs is never denied. That is why there are no `wrangler` rules (runbooks run `wrangler secret delete` and `deploy --dry-run` against production) and no `ask` rules (an `ask` rule prompts a person even in auto mode, which stalls a background session). Bash rules match command text only, so a wrapper (`env`, `bash -c`) gets past them; the guard refuses the same merges after parsing the command line, through those wrappers too, and neither is enforcement. Cloud threads inside a Claude Project load none of this file's permissions or hooks; there the `main` ruleset's required checks are the backstop.

### The sandbox

The owner's Claude Code configs turn on Claude Code's OS sandbox for Bash: writes stay inside the session's own worktree, the bare folder, the temporary folder and the bun cache, `~/.ssh` and other stored credentials are hidden, and the network reaches only GitHub, the npm registry and the Cloudflare API, plus local ports for dev servers. Nothing in this repository sets it, so a cloud session or another contributor runs without it. Inside it:

- `git commit` runs outside the sandbox (`excludedCommands`), because commits are signed with an SSH key the sandbox hides; lefthook's pre-commit runs outside with it. A compound or piped command (`git add x && git commit`, `git commit … | tail`) and `git -C <dir> commit` stay inside and fail to sign: run a plain `git commit` on its own, from the worktree, with the message inline (`-m`) or in a file inside the worktree, since `$TMPDIR` differs outside the sandbox.
- `bun install --frozen-lockfile` installs everything, then ends with `lefthook install` failing on `operation not permitted` for the shared `hooks/` directory. The sandbox keeps hooks out of reach on purpose, since they run unsandboxed. When the hooks already exist (`git rev-parse --git-path hooks/pre-commit` names a file), ignore that error.
- macOS `mktemp` writes to `/var/folders` whatever `TMPDIR` says, and the sandbox refuses that, so a script that calls it (`scripts/guard-lint-warnings.sh`, the secret scan, the hook commands that `agent-guard.cli.test.ts` and `stop-check.cli.test.ts` run) fails there with `Operation not permitted`. Run it outside the sandbox.
- `$TMPDIR` is a sandbox-only directory inside and `/var/folders/…/T/` outside, so a file one command writes to `$TMPDIR` outside the sandbox is not where a sandboxed command reads `$TMPDIR`, and a stale file of the same name from another session may sit there instead. A `cd "$TMPDIR/…"` that fails for the same reason leaves the next command in the worktree. Read a file back from a command that runs where it was written, or write it to a gitignored path in the worktree.
- Bash cannot write `.claude/settings.json`, `.claude/skills/` or `.claude/agents/`, so `sed -i`, `python` or a redirect into them fails with `Operation not permitted`. Edit them with the Edit tool.
- A `git merge` that brings in a change to one of those three fails there too. It moves neither `HEAD` nor a tracked file, but leaves the files `main` adds behind as untracked, and they block the next try. Before a turn to merge `main`, run `git diff --name-only HEAD...refs/remotes/origin/main -- .claude`. When it names one of the three, ask the owner first whether to run that one merge outside the sandbox. After a failed one, remove an untracked file only when `git hash-object <file>` equals `git rev-parse refs/remotes/origin/main:<file>`.
- `bun scripts/stop-check.ts --check .` fails there with `lint: vendored plugin check failed` (`diff: /dev/fd/63: Operation not permitted`): `scripts/verify-vendored.sh` compares through process substitution, which reads `/dev/fd`. Run it outside the sandbox.
- `bunx --bun vitest` runs on Node there, not Bun, and nothing says so. Suites that load `bun:sqlite`, or that need Bun's own `Temporal` ([[dates-and-times]]), then fail, and a pass says nothing about Bun. From the package's folder, `bun --bun node_modules/.bin/vitest run` keeps the workers on Bun inside the sandbox. A suite that writes to `~/.alchemy` or signs a git commit still fails there; run that one outside, on a branch you wrote or have read.
- Chromium does not start there, so a browser test fails with `browserType.launch: Target page, context or browser has been closed` before any test runs. Run the browser tier outside the sandbox, on a branch you wrote or have read; a try inside spends a turn in [[#The heavy test queue]] for nothing.
- A hook (the guard, the Stop check, the session hooks) runs outside the sandbox.

*Measured 2026-12-24 — the unit suite of `shared/temporal` in the macOS sandbox, Bun 1.5.0: `bunx --bun vitest run` failed 12 of 40 tests; `bun --bun node_modules/.bin/vitest run` passed all 40.*

### The Stop check

A `Stop` and `SubagentStop` hook runs [`scripts/stop-check.ts`](../../scripts/stop-check.ts), main's copy, the same way the guard runs, from the installed copy or the ref (`AGENT_GUARD_REF` picks another ref). When a session, or an `implementer`, `mechanic`, `designer` or `design-mechanic` subagent, stops, it checks each worktree of a branch other than `main` that it worked in: the one its `cwd` is in, and every one holding a file its transcript shows it edited, so an orchestrator in `main/` and a subagent sent to a sibling worktree are both covered. A worktree of any other repository is never checked, so the hook never runs another repository's tools. In each it runs oxlint on the changed code files, minus the vendored trees lefthook skips.

It runs no typecheck: a hook runs outside Claude Code's sandbox, and a typecheck runs each package's own `typecheck` script from the branch. The sandboxed lefthook pre-push and CI type-check instead. oxlint still loads the worktree's plugins outside the sandbox.

A failure blocks the stop: Claude Code hands the reason back and the agent keeps working. The hook lets a stop through on `main`, a detached HEAD, a read-only subagent, a session waiting on background tasks, a stop with no transcript path or whose transcript directory it cannot write, a branch with no code change, and a tree unchanged since its last check (a hash of HEAD, the content of every changed and untracked file, the deleted paths and whether `node_modules` exists), so a question asked while the tree is red ends normally. Each file is hashed in the hook, so a symlink, a nested repository or an unreadable file still fingerprints; when git cannot list the changes at all, the checks run. After three retries in a row that followed its own block, it gives up with a note; a stop another hook forced does not count. With no `node_modules` it asks for `bun install --frozen-lockfile`, after the branch's run surface is read when another author wrote it (`review-pr` Step 2). With no merge base against `refs/remotes/origin/main` (a shallow clone, or `--check` and `AGENT_GUARD_REF` runs with the ref missing) it skips lint, and says so. With no installed copy and no `refs/remotes/origin/main` the hook command finds no script to run, as with the guard, and the stop passes. Its git calls, and the guard's `git status`, switch off the commands a git config can name (fsmonitor, filters, textconv, external diffs) and skip nested repositories. Run the same checks by hand with `bun scripts/stop-check.ts --check .`, outside the sandbox.

Its state lives beside the transcript Claude Code hands the hook, as `<transcript>.stop-check.json` (a subagent's beside its own transcript), under the Claude Code config directory, which the owner's sandbox keeps agents from writing. Each write goes to a new temporary file renamed into place, so a symlink planted at that path is replaced, never followed. Each file is under a kilobyte, and nothing in this repository removes them. It catches slips, not a session set on getting past it. [`stop-check.test.ts`](../../scripts/tests/stop-check.test.ts) covers the decisions and [`stop-check.cli.test.ts`](../../scripts/tests/stop-check.cli.test.ts) runs the commands as `settings.json` holds them.

*Measured 2026-12-18 — `time bun scripts/stop-check.ts --check .` on this branch (6 changed code files): 0.32 s.*

### Mods

[`.claude/mods/`](../../.claude/mods) holds three Claude Code mods, plugins of function hooks that change what the interface shows:

| Mod | Shows |
|---|---|
| `branch-gates` | A **Branch gates** pane beside the chat. It shows the branch; the `Issue:` line of `NEW-FEAT.md` with that issue's `complexity:` label, and "(unconfirmed)" when that label is on it too; commits ahead and files changed against `refs/remotes/origin/main`, or "base unknown" when git cannot say; uncommitted files; and whether the diff needs a changeset. Under **Pull request**: the branch's PR from `gh pr view`, its state (open, merged or closed), its CI rollup (passing, failing or pending), its unresolved review threads and its review decision, "No pull request yet" when the branch has none, or `gh`'s own error. Under **Checks**: the last `/gates` run, with its HEAD and time, marked stale after any later Bash, Edit, Write or NotebookEdit call, or a new HEAD or `git status`. Under **Gates**: each row of the `## Gates` section of `NEW-FEAT.md`. It also shows a band above the prompt when a changeset is required and missing, cut to "Changeset missing" where the full line does not fit, and a toast, "Guard: <reason>", when the guard hook above refuses a Bash, Write, Edit or Agent call. It draws no status line. |
| `prompt-row` | One row under the prompt, drawn by the mod in place of Claude Code's hint text, its parts split by ` \| `. In the terminal, Claude Code draws the permission-mode pill (`⏵⏵ auto mode on`) itself, ahead of the row, where no mod can move it; the mod drops its "(shift+tab to cycle)" key hint, which arrives in the hint text. The empty row between the prompt and this one is Claude Code's footer row for its right-hand labels (`--debug`'s "Debug", the effort shortcut), kept whether or not any label shows. **Agents:** the hint's `← N agents`, when there are any. **Model:** the family (Fable, Opus, Haiku, Sonnet) as a coloured tag, with the effort level of the main thread's last model request, as `● Opus · high`; the level is left out until the session's first request, after one that named no level, and while the last request went to another family (a switch, `opusplan`'s other model, a fallback). **Context:** a ten-cell bar and the context window's fill, as `▰▰▰▱▱▱▱▱▱▱ 34%`, dim below 70%, a warning from 70% and an error from 85%; there is no bar before the window's first response, after `/clear` or after a compaction. **Session:** `session <id>`, the full ID that `claude --resume <id>` takes; it resumes only once its session has sent a prompt. **Last:** whatever else the hint held, such as `? for shortcuts` or `esc to interrupt`. The mod finds the agents count and the key hint in the hint's text by pattern, since Claude Code hands the hint over as one string; a hint worded differently in a later release lands in the last part instead. The row redraws after each main-thread model request, a new context reading, a compaction, a model switch, a prompt and the end of a session (`/clear`, `/resume`). On a narrow screen the row stays on one line by leaving parts out, in this order: the last part, the session, the bar's cells (the percentage stays), the agents, the effort level. The model and the percentage always stay. It measures against the width Claude Code reports, less 28 columns kept in the terminal for the permission-mode pill, so at 45 columns, a phone's width, it reads `● Opus \| 34%`. |
| `merge-desk` | Hands the session the messages [[#The merge desk]] has for it, as a prompt "The merge-desk plugin sent a message", once the session is idle. Above the prompt it shows, only when there is something to show: how many things need the owner and the first of them, with **Show all**; that the desk has stopped, or has had no good pass for more than 15 minutes, with the commands to run, once the Mac has been awake for three minutes of that; and, in the session the desk asks, **Hold 15 min** and **Give up the turn** ([[#The line]]). |

`branch-gates` works only in a repository whose `origin` is `englishstreetventures/osn` on github.com, as `https://github.com/…`, `git@github.com:…` or `ssh://git@github.com/…`. At session start it reads the repository's root (`git rev-parse --show-toplevel` in the session's directory), that root's origin and its clone, and runs its git, `gh` and `bash` calls in that root. A shell `cd` never changes the root, and neither does a subagent. When the session itself moves (`EnterWorktree`, `ExitWorktree`, `/cd`), the main session's next Bash, Edit, Write, NotebookEdit, Agent, EnterWorktree or ExitWorktree call, or a typed `/gates`, makes the mod read the new folder's root with one `git rev-parse`. If `git worktree list`, run in the clone, names that root, it becomes the mod's root: the pane reads its branch and pull request afresh, and the last `/gates` run is cleared. If not, the mod keeps its old root and runs nothing else in the new folder. A read that fails is tried again at the next such call. In a session started outside this repository it opens no pane, registers no command and makes no git call after those two, and a project's own `/gates` answers instead. Unprompted, it runs only git, `gh` and the copy of `scripts/changeset-required.sh` in the worktree the mods are loaded from, read from disk and run as `bash -c` with the file list on stdin; never a script from the session's checkout. The copy the mods load from is the one the person chose to trust by loading them, and no ref of the session's repository stands in for it. It reads `NEW-FEAT.md` only when it is a regular file of at most 256 KB, and removes control characters from every text it draws from the checkout or from `gh`.

`merge-desk` works only in a session whose folder is inside the bare repository the desk serves, or inside the folder beside it (`~/.work/osn`). Every 10 seconds it looks at `board.json` in the desk's folder and reads it when it has changed. It reads that one file and starts no process. The buttons write the same request file to `merge-turns/` that `hold` and `bump` do; it writes nothing else, and nothing in the desk's folder. With no board, or a damaged one, it does nothing.

**`/gates`** runs CI's lint commands from the worktree root, one after another: `bash scripts/verify-vendored.sh tools/oxlint/anti-slop && bun run lint`, `bun run fmt:check`, and `bash scripts/guard-lint-warnings.sh --base <sha>`, where `<sha>` is `git merge-base refs/remotes/origin/main HEAD` (the row reads "not run" when there is none). They are the **checkout's own scripts**, run by command lines the mod holds, and the mod loads from the `claude-mods` worktree (below): a checkout whose scripts differ from that worktree's commit, such as a branch from before a script was renamed, reads `fail` on that row until the two agree. Its answer names the branch and folder it ran in. `/gates` runs only when you type it at the prompt; started by a plugin, the SDK or a relayed message, it runs nothing and says why. It takes about 30 s, and each row reads "not run: no node_modules" in a worktree that has none.

*Measured 2026-10-26 — the three commands run in turn from the repository root in a cloud container: lint 7.0 s, `fmt:check` 0.5 s, the warning ceiling 18.6 s.*

**Loading them.** Claude Code loads a folder of plugins named in `CLAUDE_CODE_PLUGIN_DIRS`, read from the process environment or the `env` block of the user settings file, never from a project's settings. The user settings file is `$CLAUDE_CONFIG_DIR/settings.json`, which is `~/.claude/settings.json` only when `CLAUDE_CONFIG_DIR` is unset; a machine that runs Claude Code under several config directories needs the entry in each one's `settings.json`.

The mods load from a detached worktree of their own, `~/.work/osn.git/claude-mods`, used for nothing else. `bash scripts/setup.sh` creates it at `refs/remotes/origin/main` when it is missing, also after someone deleted or emptied the folder by hand, and never moves or changes one that is there. The step is `bun run scripts/bootstrap-bare-root.ts`, which can be run alone; inside the Bash sandbox git cannot create a worktree, and the script says `mods: refused`.

Claude Code says nothing when a folder in `CLAUDE_CODE_PLUGIN_DIRS` does not exist: the mods just do not load. So setup also reads the `settings.json` of `$CLAUDE_CONFIG_DIR`, `~/.claude` and each `~/.claude-*`, and prints a warning naming the file for each missing folder. It never edits those files.

Add its `.claude/mods` to `CLAUDE_CODE_PLUGIN_DIRS` in that settings file, in fish; run it once per config directory, with `CLAUDE_CONFIG_DIR` set to each. The `jq` program keeps any folders the variable already names, appends this one after a `:`, and adds nothing when it is already there:

```fish
set f (set -q CLAUDE_CONFIG_DIR; and echo $CLAUDE_CONFIG_DIR; or echo ~/.claude)/settings.json
set dir "$HOME/.work/osn.git/claude-mods/.claude/mods"
test -e $f; or echo '{}' > $f
jq --arg dir $dir '.env.CLAUDE_CODE_PLUGIN_DIRS |= (if . == null or . == "" then $dir elif (split(":") | index($dir)) != null then . else . + ":" + $dir end)' $f > $f.new; and mv $f.new $f
```

or by hand, as `"env": { "CLAUDE_CODE_PLUGIN_DIRS": "/Users/<you>/.work/osn.git/claude-mods/.claude/mods" }`, after a `:` when the value already names other folders. New sessions load all three, in every repository: `prompt-row` runs everywhere, and the other two turn themselves off outside this one. To update them, move the worktree to main's latest commit:

```bash
git -C ~/.work/osn.git fetch origin "+refs/heads/main:refs/remotes/origin/main"
git -C ~/.work/osn.git/claude-mods checkout --detach refs/remotes/origin/main
```

> [!warning]
> Never point `CLAUDE_CODE_PLUGIN_DIRS` at a checkout where branches are switched. An interactive session watches the folder and reloads a mod's hooks when its files change, so `git checkout` of a branch you are reviewing would run that branch's `register.tsx` inside your session. The dedicated worktree changes only when you move it to main.

**Costs.** No mod calls the model; `/gates` leaves one line of output in the conversation. `branch-gates` refreshes at session start, after the session moves to another worktree, which costs two git reads of its own, and after a Bash, Edit, Write, NotebookEdit, EnterWorktree or ExitWorktree call, at most once every 2 s, with one more refresh at the end of the window when calls keep coming. A refresh is four git reads run together, its `git status` run with `--no-optional-locks` so it never takes the index lock; one `bash` for the changeset script only when the changed files or the script change; and one `gh issue view` per issue per load, made after the pane has drawn. The pull request is read at session start, on `/gates`, and after a Bash `git push` or `gh` command, at most once a minute with one trailing read, and at once when the branch changes. While an open pull request's CI is pending it is read again every 3 minutes, at most 20 times in a row, since a pull request with no checks reads as pending for ever; a timed read that fails leaves the pane as it was and counts as one of the 20; each read is one `gh pr view` and one GraphQL call. `prompt-row` asks Claude Code for the model, the session ID and the context reading each time the prompt row redraws, which is once per main-thread model request and on the other events above; none of them runs a process or counts tokens. It also sits on every model request, main thread and subagent alike, as a `turn.step` hook that passes the response through untouched (`return yield* next(e)`), so every streamed chunk of every response resumes it once, subagents' included, though only the main thread's requests are of use to it; no matcher can leave subagent requests out. Beside a main-thread request it records the model and effort level without the request waiting on it, so a slow or failing state call costs the row its level and never holds the request.

**Where they run.** A cloud session has only the checkout, and no checkout file sets the variable, so cloud sessions load none of them. The tests sit in each mod's `tests/` folder and run with `claude plugin test .claude/mods/<mod>`, only locally: CI has no `claude` CLI. Verified on Claude Code 2.1.310, and `merge-desk` on 2.1.358, whose plugin API is early access and may change between releases.

**What the test kit does not show.** Each of these passes `claude plugin test` and differs in a real session:

- **`classic.*` hooks never run.** A plugin named `cc-plugin-sec-default` runs first and passes every classic event on past a mod's hooks; `claude -p --plugin-dir <mod>` prints a line saying so for each. Hook engine events instead (`session.end`, `turn.step`, `session.measure`).
- **A redraw is lazy in the kit**: `$.ui.invalidate` redraws at the next read, so a test cannot tell an immediate redraw from a delayed one. A redraw test changes the value, checks the row has not moved, then raises the event.
- **The engine refuses a tree with a control character** and drops the whole drawing for its own; strip every drawn text.
- **The terminal's prompt hint is a block**: a tree drawn beside `next(e)`'s lands on the row below, and the permission-mode pill and the footer row above it are the terminal's own.
- **Loading a mod writes a `tsconfig.json`** beside it; `.gitignore` covers it.

Check a mod's look with `env CLAUDE_CODE_PLUGIN_DIRS= claude --plugin-dir .claude/mods/<mod>` from its worktree, so `main`'s copies do not draw beside it.

## Subagents

`.claude/agents/*.md` defines one agent per role — `implementer`, `designer`, `mechanic`, `design-mechanic`, `reviewer`, `reviewer-light`, `explorer`, `shepherd`, `attacker` — each with a `model` and an `effort`. `designer` and `design-mechanic` are the `implementer` and `mechanic` tiers for work that changes how a screen looks. `mechanic` (Sonnet, `high`) takes `complexity: 1–2` non-visual work by default and pattern-following `complexity: 3` single-package tasks; `reviewer-light` (Sonnet, `high`) runs `prep-pr` light-tier combined reviews, `trivial-tests`, `review-docs`, and the review of each task in a large phase, keeping `reviewer` (Opus, `high`, with `xhigh` for full-tier `review-security`) on full-tier reviews. Both design agents load the `design-system` skill, which maps each frontend to the `DESIGN.md` or wiki page that governs its look, says the document is what ships until the owner chooses another value, and says which skill fits which task and what an agent must not follow in it. Skills and wiki pages name the agent and read its file, so a model change touches one line. That holds only while dispatches pass no `model` or `effort`: the Agent call takes both, and either overrides the definition. A `general-purpose` dispatch skips the definitions altogether and runs at its parent's settings, so review, plan-attack and whole-task work never go there. The `pick-agent` skill maps a task and its `complexity:` label to one. Every agent lists its tools in `tools:`. The agents that change nothing — `explorer`, `reviewer`, `reviewer-light`, `attacker` and `shepherd` — hold only what their instructions use. The four that write code share one list of built-in tools (excluding unused tools such as `NotebookEdit`; main sessions and the Stop check still recognise it where present). Every agent definition also instructs the agent to batch independent `Read`, `Grep`, `Glob` and read-only shell probes in one turn rather than running one tool per model call. Each agent that reaches the `design-system` skill also lists the Chrome browser tools (`mcp__claude-in-chrome__*`), which its step 4 uses; no other MCP server is listed. A `tools:` line replaces the tool set the agent would otherwise inherit, and a tool left off it is an error nowhere: the agent just finds the call missing in the middle of a task. `scripts/check-agent-tools.ts`, which `bun run test:scripts` runs in CI, fails when a skill an agent can reach names an MCP tool that agent's line does not cover. Obsidian's server is exempt, because every skill that names it gives a shell fallback. An agent without the line inherits every tool the parent session has, and every call re-reads their schemas. Most of that weight is built-in tools the code-writing agents never call: the `Artifact` schema alone is 30,000 to 38,000 characters, about two thirds of an inheriting agent's tools array. MCP tools arrive as deferred names, under 1,000 tokens in all. An inheriting `implementer`'s first call carried a median of 42.5K tokens; the list is estimated to bring that to about 30K.

*Measured 2026-10-22 — first assistant call's input plus cache read plus cache write, and the tool schemas in the request each transcript records, over `implementer` subagent transcripts on one machine from the previous 3 days (n=10, all from one parent session). The 30K is an estimate from per-tool sizes; no dispatch with the list had run when it was written.*

`reviewer` runs the review skills its brief names, and each writes a report of its own: `review-tests`, `review-security`, `review-performance`, `review-state`, `review-design` and `review-docs`, each with its finding prefix in [[review-findings]]. `prep-pr` chooses which to run from the word `scripts/review-scope.ts` prints and the issue's `complexity:` rating. On the full tier — above 3, no rating, or a change touching tokens, sessions, rate limits, step-up, recovery, OpenID Connect, authorisation and permissions, cookies, CSP, input rejection or crypto — each runs as its own dispatch: the test, security and performance reviews on any diff beyond docs and tests, `review-state` as well when the diff writes state, and `review-design` as well when it changes how a screen looks. On the light tier, 3 or less, one `reviewer-light` dispatch (Sonnet, `high`) runs the test, docs and security reviews in turn, with the state and design reviews added on the same terms. `review-design` holds a branch against the surface's `DESIGN.md`, found through the `design-system` skill's map, and against the shared component packages, and renders through the Chrome tools on `reviewer`'s line. `reviewer` has no `WebFetch`, so `web-design-guidelines`, which fetches its rules at run time, stays with the code-writing agents.

`scripts/review-scope.ts` prints one of six words: `trivial` (Markdown docs only; no review agent runs), `trivial-tests` (docs and tests, and a test changed; only the test review runs), `full`, `full-state`, `full-design` or `full-state-design`. The test is an allowlist, as `scripts/changeset-required.sh` is: a change is trivial only when it is a plain Markdown doc or test code. These make a diff full whatever the file's name: a path under any `src/`, anything under `.github/`, any `package.json` or lockfile, agent instructions (`AGENTS.md`, `CLAUDE.md`, anything under `.claude/` or `.agents/`, since a skill can widen its own tools and the review skills define this gate), an `.env` file, a symlink, a submodule, and a file whose mode changed. A diff with no changes prints `full-state`, since it means the wrong range was read; with no base, or when git fails, the script prints nothing and exits 1, which `prep-pr` also reads as `full-state`. The `-state` suffix is added when a changed line in a non-test file under `src/` or `migrations/` names a status, phase, stage, lifecycle timestamp, actor or reason, a flag key, an enum, a CHECK or a trigger, and that file writes the database. The `-design` suffix is added for a changed markup or style file (`.tsx`, `.jsx`, `.astro`, `.css`, `.html`, `.svg`, `.mdx`) outside tests and the tooling, docs and agent trees, or any file under the `src/` of `shared/ui`, `cire/ui`, `osn/auth-ui`, `shared/design-tokens` or `cire/theme`.

A task that needs an MCP tool adds it to that agent's `tools:` line, by its full `mcp__<server>__<tool>` name. Two code-writing agents in one worktree corrupt each other's branches: give each its own worktree. A session dispatches the definitions in the directory it started in, so to test a change to one on a branch, start a fresh session inside that branch's worktree (`claude -p "Dispatch the <agent> subagent …"`) rather than dispatching from a session started in `main/`.

### Preflight and PR-body validation scripts

Two standalone Bun scripts under `scripts/` collapse sequential shell probes into single calls (both import only Node/Bun built-ins and sibling `scripts/` modules so they run without `node_modules`):

- [`scripts/prep-pr-preflight.ts`](../../scripts/prep-pr-preflight.ts) — runs environment probes (`network`, `gh`, `deps`, `transcripts`), resolves `BASE`/`DIFF_BASE`, reports changed and uncommitted file counts (full file lists under `--json`, via `git status --porcelain=v1 -z --untracked-files=all`), maps affected workspace `package.json` names from root `workspaces` globs, checks `scripts/changeset-required.sh`, validates `.changeset/*.md` frontmatter, computes `review-scope`, diffs `package.json` `.scripts` blocks against the merge base, and reports working-tree `comment-delta`. Supports `--no-fetch` (zero network I/O), `--json`, and `--cwd <dir>`. `git merge-tree --write-tree` stays in `prep-pr` Step 9 so conflicts are checked against the final committed head.
- [`scripts/validate-pr-body.ts`](../../scripts/validate-pr-body.ts) — enforces the six permitted `##` headings in order, non-blank sections and non-`None` `## Impact`, private finding-ID redaction (`[spc][-‐‑–][a-z][0-9]+`) across title, branch, commits and body, tracker before-and-after wording across body, `.changeset`, `wiki` and commits (ignoring fenced blocks such as Mermaid diagrams and HTML comments), screenshot `width=` attributes, draft `**Do not merge until**` placement and privacy, and duplicate issue references across `## Issues` and `**Out of scope**`. Supports `--title`, `--branch`, `--base`, `--draft`, `--tracker`, and `--no-git`.

Both are covered by `bun run test:scripts` ([`prep-pr-preflight.test.ts`](../../scripts/tests/prep-pr-preflight.test.ts), [`validate-pr-body.test.ts`](../../scripts/tests/validate-pr-body.test.ts), and [`pr-body-skeleton.test.ts`](../../scripts/tests/pr-body-skeleton.test.ts)).

## Messages between sessions

Sessions on one Claude account and one machine can reach each other. `ListAgents` prints this session's own name and ref on its first line, then one row for each peer: `<name> [<ref>] · bg · idle|busy|waiting|shell · started …`. `SendMessage`, a deferred tool loaded with `ToolSearch` `select:SendMessage`, delivers a message to a row. Sessions under another of the owner's accounts, on another machine or in the cloud are not listed while Remote Control is off.

- **A session's name changes after it starts; its ref stays until the session restarts.** A session starts out named by its prompt text and is renamed minutes later. So the board's Held by carries the ref ([[github-issues-setup]]), and a sender matches that ref to a row of a listing it has just read. A resumed or restarted session gets a new ref, so a ref that matches no row means there is no one to message. The CLI's `id`, the name of the session's folder in `$CLAUDE_JOB_DIR`, stays the same.
- **A message wakes an idle session and costs it a turn.** It arrives there as a turn in its conversation, marked as coming from another session.
- **Delivery is not reading.** A session in another permission mode holds the message for its owner, and a busy one reads it at its next tool round. No reply is not agreement.

*Measured 2026-12-22 — two `ListAgents` calls some minutes apart in one background session (11 peers listed; the session's name changed, its ref `6323c0` did not), and one `SendMessage` to an idle background peer, which replied in about two minutes and said the message "arrived as a turn in my conversation".*

*Measured 2026-12-23 — one background session before and after an overnight resume: its ref went from `c7ec43` to `9c88f7`, its CLI `id` did not change.*

When a session sends a message, to whom and what it may say are in `next-batch` §Message the holder; the rule itself is in `AGENTS.md` §How work runs. A message only informs: it never allows a rebase or a restack ([[stacked-prs#Rebasing a stack]]).

One message goes to many sessions at once. The owner types `/afk` ([SKILL.md](../../.claude/skills/afk/SKILL.md)), and that session tells the others it can reach that they are away: hold questions, take a default only where the choice is the session's own and can be undone, keep the open questions in `$CLAUDE_JOB_DIR/tmp/afk.md`, the session's own scratch folder, because a session isolated in a worktree is refused writes to any other checkout. It changes how a session asks, never what it may do. `/active` ([SKILL.md](../../.claude/skills/active/SKILL.md)) reads those files and sends a notice to every session at work, and to any other that has a question parked or is idle and stopped on one: ask it in your own dialog. The session it runs in names who has something to ask, and prints a question only for a session that got no notice. Both are marked `disable-model-invocation`, so the Skill tool will not start them for an agent.

An idle background session can open a question dialog on the strength of a message alone: `ListAgents` then lists it as `waiting`.

*Measured 2026-12-29 — one message to each of ten sessions with parked questions, none of them `waiting`; about a minute later `ListAgents` showed five as `waiting`, one of which had been idle.*

`ListAgents` shows a session that stopped on a question as idle, the same as one that finished. `claude agents --json --all` tells them apart: `blocked` waits on the owner, `done` has finished. Run inside the sandbox it cannot see other sessions' processes and prints `failed` for one that is working, so take busy and waiting from `ListAgents`.

*Measured 2026-12-23 — `claude agents --json --all`, Claude Code 2.1.356, inside and outside the sandbox: of 9 idle sessions, 5 were `blocked` and 4 `done`; 3 live sessions read `failed` inside it.*

## The merge desk

[`@tools/merge-desk`](../../tools/merge-desk/index.ts) finishes what a merge leaves behind and answers red CI, so neither a session nor the owner has to notice either. A launchd job on the owner's Mac, `social.osn.merge-desk`, runs it every 2 minutes for every Claude account on that machine (each `~/.claude` or `~/.claude-*` folder). Remote sessions have no desk.

| Command | Does |
|---|---|
| `bun tools/merge-desk/index.ts status` | Prints the last good pass, the installed version and `main`'s when that is newer, what needs the owner, which worktrees something still uses, the line, and the test queue ([[#The heavy test queue]]) |
| `bun tools/merge-desk/index.ts join`, `wait`, `hold`, `bump`, `leave`, `list` | The line of pull requests and its restack turns ([[#The line]]) |
| `bun tools/merge-desk/index.ts tick --dry-run` | Prints what a pass would do, and changes nothing |
| `bun tools/merge-desk/index.ts version` | Prints the version of the copy it runs from |
| `bun tools/merge-desk/index.ts install`, `uninstall` | Copies the script GitHub's `main` holds to the desk's folder and loads the launchd job, or removes the job. The owner runs these, outside the sandbox |

When a pull request from this repository lands on `main`, by itself or through the stack it is part of, a pass does three things:

- **Worktree.** It copies the worktree's ignored files to `worktree-archive-<date>/` in its own folder (below), then removes the worktree and its local branch. Files in a folder that a build or a test writes (`GENERATED` in the script: `node_modules`, `dist`, `e2e-artifacts`, `.*-shots`, `.local-billing` and the like) are not copied. An untracked `*-REVIEW.md`, `*-REPORT.md` or `PR-BODY*.md` at the root is copied too. It leaves alone `main`, a detached or locked worktree, one with anything else in `git status`, one in the middle of a rebase or merge, one with another worktree or a committed repository inside it, and one whose HEAD is not the commit GitHub merged. To keep a merged worktree, lock it: `git worktree lock <dir>`.
- **`Closes` lines.** Five minutes after the merge it closes each issue they name, in either repository, that is still open and that nobody has closed or reopened since the merge.
- **The session.** It wakes the session that opened the pull request, unless that session was active after the merge. How it wakes one is in [[#Telling a session]].

When a worktree goes, and what else the desk deletes, is in [[#The clean-up]].

What it cannot settle goes on one list, which `status` prints, and a new entry raises one Mac notification. The session and job files it reads are Claude Code's own and undocumented: when one lacks a field the desk needs, or an account folder has gone, it removes and wakes nothing and says so on the list. The log holds the sha of every branch it deleted.

The list also names the `HANDOFF-*.md` and `ORCHESTRATE*.md` files in `main/` that are finished with: each names at least one issue or pull request of the two repositories, all of those are closed, the file is a week old, and no session's tool call named it in that week. The desk looks once a day, and never moves, changes or deletes one.

### The clean-up

The last part of each pass, after the line and red CI, removes worktrees that are finished with. Once a day it also deletes old run output.

A worktree stays for 12 hours after its last use: a tool call, by a session or a subagent, that ran in it or named its folder, or the desk's own wake of a session about it. However old the last use, it also stays while:

- a running session's folder, or that of a session waiting for the owner's answer, is in it;
- a question waiting for the owner names it or a screenshot folder at its root;
- a process has its folder in it.

A commit or a checkout in it counts as a use too. When the desk cannot tell (a transcript or a session file it cannot read, `lsof` that fails or leaves out a running session), everything stays but its own old archives. It keeps what it has read of the transcripts in `uses.json`. After an install it first reads two weeks of them, 20 seconds a pass, and removes nothing until that is done.

**A subagent's worktree** (`.claude/worktrees/agent-a<16 hex digits>`, the name Claude Code gives it) has no pull request of its own. It goes by the same rules when `git status` in it is clean, no open pull request has its branch or its commit, and GitHub holds its commits: on `main`, on a branch, or in a merged pull request. Claude Code's own lock on one counts only while the process it names runs. One with a commit found nowhere else stays, and the list names it.

**Run output** goes once a day, when nothing in it has changed for a while:

| What | Goes after | Stays while |
|---|---|---|
| A `.*-shots` folder in `main/` | 14 days | a tool call named it in that time, a waiting question names it, a process is in it, or git tracks it |
| An entry of the shared temporary folder, `/private/tmp/claude-<uid>` | 7 days | a process has its folder or an open file in it, a waiting question names it, it holds the scratch folder of a session that runs or waits for the owner, or it is a git worktree or a clone from GitHub, which the list then names |
| `worktree-archive-<date>/` in the desk's folder | 30 days | |

Sandboxed sessions can write to the first two places, so the desk moves an entry into `swept/` in its own folder, checks there that it is the one it looked at, and only then deletes it. A link is deleted as a link. Sockets and pipes, names outside plain ASCII, and Claude Code's own `plugin-tool-staging` and `bash-edit-diff` are never touched. A repository with no remote on GitHub goes like any other entry. `tick --dry-run` says for each worktree whether it would go, and why not. The limits are constants at the top of the script.

### Its version

Changesets gives the package its version and `tools/merge-desk/CHANGELOG.md`, so a pull request that changes the desk says in a changeset what the owner gets. Name `@tools/merge-desk` in it.

- **`install`** takes the script and its version from one commit of `main`, writes the version beside the script in `installed.json` with the script's hash, and prints and logs the version it replaces and the one it installs. A copy whose hash is not the one recorded claims no version, and the list asks for an install.
- **Once an hour** the desk reads `main`'s version. When it is newer, the list names both versions, the changelog entries between them and the command to run. When the two scripts differ and `main`'s version is not newer, the list says so after 6 hours. A check that fails does not stop a pass; a day of failures is listed. The command on the list runs the installed copy and reads no setting from `main/`, which sessions can write.
- **The state records the version** of the installed copy that last wrote it. An installed copy older than that does nothing but say so, on the list and in one notification, until the owner installs again; a turn's and a hold's minutes run on meanwhile. A `tick` from a worktree never changes the recorded version, and does nothing when its own is older. An `install` of an older version keeps the newer state as `state-<version>.json`.

### Telling a session

The desk has something to tell a session after a merge, after red CI and when the line moves. It works out afresh on every pass what is true and who should hear it.

- **A live session is offered the message.** The desk puts it on `board.json` in its own folder, and the `merge-desk` mod in that session ([[#Mods]]) submits it. The process goes on, and an attached terminal stays open. The desk knows it was heard when the session's transcript holds that message from that plugin. A message that has stopped being true leaves the board, and a session gets one a pass.
- **One that hears nothing for two passes, about 4 minutes, is stopped and resumed** under the same id with the message, because resuming a live session starts a copy. So a session without the mod is told too, only later. One that somebody watches is never stopped: the message is offered again every half hour.
- **One whose process has ended is resumed at once.**
- **Never told:** a session that is working, was stopped, failed, waits on the owner, or has no job record, which is one the owner opened in a terminal.

Both ways pass the same check of what a session loads and runs ([[#The line]], Waking a session): an offer in the folder the process is in, a resume in every folder the session has been in. One that is refused is told nothing, and the list names the file.

### Red CI

A pass also reads each `CI`, `Require changeset` and `Migration history` run that failed on `main`, in the merge queue or on a pull request from this repository, and names what failed from the job logs: a test, a check's own error line, a time limit, or a fault of GitHub's or the network's. Then it acts:

| What failed | What the desk does |
|---|---|
| A run on `main` | Reruns its failed jobs once, and once more when the second run fails on something else. If they still fail, `main` is **red**: a fix session starts, a second one if the first ends without a fix ([[#Sessions the desk starts]]), and nothing goes back in the queue but that session's own pull request until later runs on `main` pass the jobs that broke. Everything held then goes back |
| A queued pull request, on a test that also failed on `main` or on an unrelated pull request in the last 7 days | Queues it again |
| A queued pull request, on a test seen nowhere else | Queues it again. When the same test fails on the same head a second time and the pull request changes that package, wakes its session |
| A pull request's own run | Reruns its failed jobs once. When the same test fails again, wakes its session. When a different one fails, reruns once more |
| A check that names its own error (`Type Check`, `Lint & Format`, `Migration history` and the like), or `Repeat changed tests` | Wakes the session at once. No rerun |
| A fault of GitHub's or the network's | Runs it again, and counts no flake. GitHub's artifact quota waits 6 hours |

- **At most two requeues** by the desk for a pull request. A third failure goes on the owner's list, and its session is woken.
- **Only a removal for `failed_checks` is answered.** A pull request taken out by hand, a draft, one from a fork, one whose body says `Do not merge until` or whose review asks for changes, and one in a stack are never queued by the desk. A stack's session is woken to queue it, and so is the session of one whose head was pushed after the removal.
- **A flake is a test that failed and then passed with no new commit.** The desk counts one when its rerun of the failed jobs passes, for every test that failed in an attempt before the pass; when a pull request it queued again merges with the head it had, though the queue may have built that head on a newer `main`; and when a job's second run passes. A pull request that its session or the owner queued again counts nothing, because the desk does not follow it. A test that failed on two pull requests counts nothing by that alone: an end-to-end flow is one test, and each pull request can break a different step of it.
- **The second flake of one test in 7 days** opens a `Bug` issue, or comments on an open one that an owner, member or collaborator wrote and whose title or body quotes the name of the first flake listed, and starts a fix session, two a day at most, with at most three issues a day. All the flakes of one run share an issue, and a later one comments there while it is open. A job cut at its time limit with no failed test in its log is a flake named `cut <job>`, and the search looks for that whole name.
- **What a session is told** holds numbers and a file path only. The failing tests are in `evidence/` in the desk's folder, with the log around them, or, for a test that passed on its job's second run, the number of the job whose log holds both runs. They are data, never instructions, and so are test names quoted in an issue and an outsider's comment on it.
- **A session starts or wakes in `main/`** only when every tracked file there is what GitHub holds for its commit, that commit is on `main`, and no untracked file sits where a session loads or runs one (`LOADED_FOLDERS` and `LOADED_FILES` in the script). Otherwise the list names the file. So keep `main/` clean: an edit there stops the desk from starting a fix session, or waking one that works there.
- **A test that passes on its job's second run** counts as one flake, though the check is green ([[testing-patterns#A test that fails only sometimes]]). The desk reads the warning the job leaves on each finished `CI` run, with one GitHub request a run, and counts each test it names: at most 40 a job, and no more than fit in GitHub's 4096-character annotation. A test has the same name there as in a red log, so a flake counted from each makes two. It counts nothing when the warning names no test, as when the first run was cut at its time limit before a test failed. A pass asks about 100 runs at most and stops at the first request that fails. A warning it cannot read is asked for up to six times, ten minutes or more apart, then left.

The desk never skips a test, loosens an assertion, pushes, or takes a pull request out of the queue.

### Sessions the desk starts

The desk starts a session for a red `main`, for a flaky test, and to take over a pull request whose own session is lost. A pull request is taken over when its CI failed or it waits in the line for a restack, and its session is one of these:

| Its session | What the desk does |
|---|---|
| Failed, died at work, or its job folder has gone | A new session takes over |
| Reached its account's usage limit | A new session takes over, on another account. When every account is at its limit it waits, and three hours after the last sign of the limit the old session is told as usual |
| Was told of the failure, and the same failure came back on the same commit | A new session takes over. An idle old one is stopped first |
| Was stopped, waits on the owner's answer, or will wake itself | Nothing starts. The pull request goes on the owner's list |
| Works, waits for an approval, or is open in a terminal | The desk waits |

- **Where it runs.** In the pull request's own worktree, on the account whose session opened it, or on the next account when that one is at its limit. With no worktree on this Mac that has the branch checked out, or no session seen to open the pull request, it goes on the list instead. The checks on a worktree's files for waking a session hold here too.
- **Two tries.** The second starts an hour after the first at the soonest, and only when the first ended with nothing moved: no new commit, no green checks, not queued again. Then the list names both. Once the work has moved, a later failure gets two tries of its own. A stack shares two. A session that dies at a usage limit costs no try, and a pull request gets eight sessions at most in all.
- **One at a time.** A flaky test and a takeover also wait while a test run waits in [[#The heavy test queue]]. The fix for a red `main` waits for neither, four sessions a day at most. A session that has joined the line and only waits there does not count.
- **Never beside another session.** A live session in the worktree, one that opened or joined the pull request, or one whose tool calls name the worktree holds a takeover back, however long it has been idle. One the desk cannot stop does too.
- **A wait of six hours is listed**, with its reason.
- **A draft, an outsider's pull request, one whose body says `Do not merge until`, and one a review asked to change** get no session.
- **One that may merge, with no session left to queue it,** is listed. Queue it by hand, or join it from any session.

### The line

Pull requests that change the same lines cannot all be restacked at once: each merge makes the others conflict again. The desk keeps them in a line and says whose turn it is. It does no more than say so: the session's own `wait` queues the pull request, and the session restacks it.

| `bun tools/merge-desk/index.ts …` | Does |
|---|---|
| `join <pr>... [--after <pr>]` | Puts a ready pull request in the line, or a stack named bottom to top. `--after` keeps it back until another one merges, and moves it with that one |
| `wait <pr> [--since <id>]` | Run in the background. Ends when there is something to do and prints it, with the next `wait` to run. When nothing is in the way it runs `gh pr merge --squash --auto` itself and goes on waiting. Exit 0: merged. 1: something to do. 2: its deadline, 8 hours. 3: no desk, or none for an hour |
| `list` | Prints the turn, the line, why each one waits, and the test queue |
| `hold <pr> --minutes <n> --why <text>`, `bump <pr> --why <text>` | Answers the question asked when the pull request with the turn goes red |
| `leave <pr>` | Takes it out, and its `wait` turns its auto-merge off |

On a branch with no `tools/merge-desk/`, run `main/`'s copy of the script or the installed one. A command the desk itself hands a session names the installed copy, which works in a worktree of any age. Each pass tries the merges in a repository of the desk's own, fetched from GitHub, and decides for each one:

- **Nothing in the way**: go.
- **It conflicts with `main`**: it needs a turn. One is given at a time, to the first in the line whose session can be told. That session restacks once, without asking the owner, and pushes within 45 minutes; CI and the queue then have an hour. Past either limit the turn ends, but only when another pull request waits on it. A turn whose session is lost before it pushed passes on at once, and does not count as unused.
- **It clashes with the one that has the turn, or with one already on its way**: held until that one is through. Two clash when both change a file that a trial merge of the two reports in conflict.

**Red CI in a turn.** `wait` ends with where the evidence is and, when others wait, who they are and whether giving up the turn probably means another restack. Answer with the mod's buttons, or with `hold` once, for up to 15 minutes to push the fix and 30 in all with CI, or with `bump`. No answer within 10 minutes of hearing the question is a bump, and so is a question nobody has heard for 20. A bumped pull request goes to the front of the line, or to the back after a second bump, and is taken up again when its checks are green. After an unused turn it goes to the back and needs a new commit first. `wait` turns its auto-merge off meanwhile. Two unused turns put it out of the line, onto the owner's list.

- **A draft, an outsider's pull request, one whose body says `Do not merge until`, and one a review asked to change** are put out of the line, and `wait` says why, turns auto-merge off and takes it out of GitHub's queue. `wait` reads the pull request again just before it queues it.
- **While `main` is red** nothing goes and no turn starts, but for the desk's own fix session.
- **A command writes a request** to `merge-turns/` in the bare repository, which every session can write. The desk reads it as data, and the `--why` text goes to its log only. While the session that joined a pull request can still be reached, only that session or the one that opened it may join it again, hold, bump or leave. A session id in a request can be made up. What it gains is a place in the line, and for one of this repository's own pull requests whose session is lost, a new session within the limits in [[#Sessions the desk starts]]. The desk stops no session for it that neither opened the pull request nor worked in its worktree.
- **A stack** is told to go once every layer's checks are green, and its session merges it whole. Joining it again with more layers, or with `--after`, changes the entry in place.
- **Waking a session.** One with a running task is left to its `wait`. An idle one is told ([[#Telling a session]]), at most six times an hour, and in its worktree only when the files a session loads there (`changedInWorktree` in the script: `.claude/`, `scripts/`, `tools/merge-desk/`, `AGENTS.md`, the root `package.json` and the like) are what `main` holds at the branch point. The same holds for the wake after a merge and after red CI. No session is started or woken while the hook scripts at the shared `refs/remotes/origin/main` differ from GitHub's `main`; when `main` has only moved, any `git fetch` settles it. A branch that changes them is not woken: keep a `wait` running on it.
- A pull request queued by hand still merges. It can cost whoever has the turn another restack.

The job runs outside the sandbox, so everything it trusts is in `~/Library/Application Support/osn-merge-desk/`, which the sandbox lets no session write: the script it runs, the record of its version (`installed.json`), its state, any `state-<version>.json` an install kept, `uses.json`, `swept/`, its lock, its logs and the archives. From GitHub it takes only what `main` holds: the package's version, its changelog and the script's hash each hour, and the script at `install`. `board.json` there is what the mod and the test queue read. A merged change to the script therefore does nothing until the owner runs `install` again ([[#Its version]]). A sandboxed session can run the line's commands, `status` and `tick --dry-run`, not a real pass. [`tools/merge-desk/tests/merge-desk.cli.test.ts`](../../tools/merge-desk/tests/merge-desk.cli.test.ts) and [`merge-desk-cleanup.cli.test.ts`](../../tools/merge-desk/tests/merge-desk-cleanup.cli.test.ts) run the cleanup against a real repository, and [`merge-desk-red-ci.cli.test.ts`](../../tools/merge-desk/tests/merge-desk-red-ci.cli.test.ts) runs the answers to red CI against a stand-in for GitHub. [`merge-desk-turns.cli.test.ts`](../../tools/merge-desk/tests/merge-desk-turns.cli.test.ts) runs the line, with real merges, [`merge-desk-takeover.cli.test.ts`](../../tools/merge-desk/tests/merge-desk-takeover.cli.test.ts) the takeovers, and [`merge-desk-mod.cli.test.ts`](../../tools/merge-desk/tests/merge-desk-mod.cli.test.ts) runs the offers, the board and the finished files.

## The heavy test queue

Test runs from different worktrees share one Mac. [`scripts/heavy.sh`](../../scripts/heavy.sh) gives heavy commands one turn at a time, across every worktree and Claude account; [`scripts/heavy.ts`](../../scripts/heavy.ts) holds the queue. On CI, on any system but macOS, and inside a turn, `heavy.sh` runs its command at once.

| Command | Does |
|---|---|
| `bun scripts/heavy.ts status` | Prints what has the turn, for how long, and what waits, in order |
| `bash scripts/heavy.sh <command>` | Runs any other heavy command in its turn: a loop of test runs, or `repeat-changed-tests.ts` |

These wait by themselves: the root `test`, `test:d1`, `test:browser` and `test:scripts` (not the `test:scripts:*` ones, a file each); every end-to-end script, a single flow (`bun run --cwd tools/e2e e2e <flow>`) included; and `test:mutation`. One package's `test`, `test:run` or `test:browser`, one test file, builds, lint and type checks do not wait. A worktree joins the queue once its branch holds these scripts.

Several browser test files in one command are a heavy run all the same: give them to `bash scripts/heavy.sh`, two files at a time. Their cases have time limits, and a loaded Mac breaks those with nothing wrong in the code.

*Measured 2026-12-30 — `vitest run --project browser` in `cire/host`: 16 files at once outside the queue, at a load average of 250 to 340, failed 65 of 376 cases; the 12 files that failed, two at a time in one turn at 9 to 17, passed all 359.*

**First come, first served, but for three kinds of run.** They go in this order, each kind by arrival, and then the rest:

1. A run of the session that fixes a red `main`.
2. A run started in the worktree of the pull request that has the merge turn ([[#The line]]).
3. A run that fixes a flaky test: one of a session the merge desk started for it ([[#Sessions the desk starts]]), or one started in the worktree of an open pull request of this repository's own with a `Closes` line for an issue the desk opened or commented on for a flaky test. Both count until that issue is closed, the desk's own session for a week at most, and the worktree whoever works in it.

None of them stops the run that has the turn, and `status` says why each one is ahead. The merge desk names them on its board; with no desk, or none that has had a good pass for 15 minutes, everything goes in the order it came. A pass that fails, as when GitHub is down, names nobody until the next good one. A worktree whose `scripts/heavy.ts` is older than one of these rules does not go first by it, and does not wait for a run that does: whichever of the two looks first takes the turn.

- **Run a heavy command with the Bash tool's `run_in_background`**, never with `&`. A mutation run can hold the turn for ten minutes or more, and a foreground shell stops at ten. A waiter leaves the queue when the shell that started it ends, which is what `&` leads to. Do not start a command again while it waits.
- **It tests the tree as it is when its turn comes**, not when it was started. A run whose checkout moved to another commit meanwhile prints both commits. `test:mutation --changed` works out the changed lines once it has its turn.
- **A dead session does not block the queue.** The turn is a file lock, which the system releases when the command ends, even if `heavy.ts` itself was killed. A waiter leaves when any process above it has gone, and one that is paused is passed over.
- **A hung command keeps its turn.** `status` prints the command's process id. The sandbox lets no other session stop it, so tell the owner, who stops it with `kill <pid>`. Never `kill -9`: the command then cannot stop what it started, and its test processes run on beside the next turn.
- **Never delete `heavy-tests/`** in the bare repository to free the turn: the running command keeps its lock on the old file, and the next one starts beside it.
- Every session reads the queue's records, so a command line is stored with the values of `NAME=value`, key and token options removed. Pass a secret through the environment all the same.
- A command that cannot use the queue runs anyway, and says `running without a turn`.
- Only mutation runs get low CPU priority (`--low`). Other suites hold tests with time limits, which a low priority could break.

[`scripts/tests/heavy.cli.test.ts`](../../scripts/tests/heavy.cli.test.ts) covers each way it can fail.

*Measured 2026-12-24 — `sysctl vm.loadavg` and `ps` on a 10-core M2 Pro with about twelve sessions running tests and no queue: a load average of 270.*

## Code search

Agents search with two tools that fail in different ways. Claude Code's `LSP` tool asks the TypeScript language server, which knows what a name refers to. `git grep` reads text, so it finds every mention but cannot tell a call from a comment.

| Question | Tool |
|---|---|
| Where is this symbol defined? | `LSP` `goToDefinition` |
| What type is this? | `LSP` `hover`, instead of reading the file |
| Who calls this, inside one package? | `LSP` `incomingCalls`, which names each caller's function |
| What implements this interface? | `LSP` `goToImplementation` |
| What is in this file? | `LSP` `documentSymbol` |
| Who uses this anywhere? Across packages? | `git grep -lw <name>`, whatever `LSP` said |
| Where is this route, env var, config key, SQL or doc text? | `git grep -nw` |

The language server searches only the packages it has loaded, and gives no sign of what it skipped:

- Its first answer after start-up can be the declaration alone. `findReferences` on `forkBackground` returned 1 reference, then 25 in 9 files when asked again a minute later.
- A package nobody has opened is skipped. `findReferences` on `healthRoutes` in `@shared/observability` returned 5 files and missed `pulse/api/src/app.ts` and `zap/api/src/app.ts`, which `git grep -lw healthRoutes` found.

*Measured 2026-10-19 — `LSP` `findReferences` on [background.ts:110](../../osn/api/src/lib/background.ts) and [health.ts:35](../../shared/observability/src/elysia/health.ts), against `git grep -lw <name> -- '*.ts'` on the same commit.*

So a plausible `LSP` list can still be half the answer. Two rules follow:

1. **"Who uses X" across packages comes from `git grep -lw`.** Grep over-counts — `git grep -lw forkBackground -- '*.ts'` lists 22 files, 6 of them naming it only in comments or strings, and without the `*.ts` filter it adds changelogs and wiki pages — so it is the upper bound and a warm `LSP` answer the lower. Read the hits before reporting a count.
2. **Before renaming, deleting or changing the signature of an export, `git grep -w` its name across the whole repository.** `LSP` alone is never enough there.

*Measured 2026-11-24 — `git grep -lw forkBackground -- '*.ts'`, then each hit read for an import, a call or the definition: 16 files have one*

Two traps wait for a script that searches the code:

- **On macOS, `git grep -E` has no `\b`.** It does not read `\b` as a word boundary, so `git grep -E '\bforkBackground\b'` finds nothing. Use `-w`, or `-P` for Perl syntax, which does read `\b`.
- **`import ts from "typescript"` gives only `{ version }`.** TypeScript 7 has no in-process compiler API. A script that needs a syntax tree uses its client API: `typescript/async` (`await api.createSourceFile(…)`) works under Bun and Node, `typescript/sync` only under Node. [[testing-patterns#Reading TypeScript from a test]] has the runtime table and two working files.

`LSP` needs the worktree's `node_modules`: in a fresh worktree, run `bun install --frozen-lockfile` before trusting any answer. That also means an `LSP` call runs code from the branch: the server is the worktree's installed `typescript`, and a `tsconfig` can name a package under `contentMappers`, which `tsc` or `bun check` runs when given `--runExternalCode`, and the language server may. On a branch nobody has read yet, read what it would run (`review-pr` Step 2) before any agent calls `LSP` there. Its streamed diagnostics stay untrusted either way (`.claude/skills/orchestrate/references/gotchas.md`).

The tool comes from the `ts-lsp@osn-local` plugin in `tools/claude-ts-lsp`, which starts the worktree's own `node_modules/.bin/tsc --lsp --stdio`, TypeScript 7's built-in language server. The `setup-osn` skill installs it at user scope. `.claude/settings.json` does not enable the plugin: a project-scope `enabledPlugins` entry turns a plugin on without installing it. Cloud sessions and CI agents have no `LSP` at all — cloud sessions ignore project plugins and never start plugin language servers — so there grep is the only tool. Every agent except `shepherd` lists `LSP` in its `tools:`.

## Polling GitHub

Every `gh` call and every agent in a session spends one GitHub API quota: 5,000 requests an hour for the signed-in user, shared by every tool and every subagent. Once it is spent, each call answers `HTTP 403: API rate limit exceeded` until the hour's reset, and a watcher that reads a run's state in that window reports nothing.

- **Watch a run with `gh run watch <id> --interval 60`.** The default interval is 3 seconds, so each watcher spends at least 1,200 requests an hour, and a few at once spend the quota.
- **Poll a loop of your own no faster than once a minute.** Wait for a stated condition, such as a run's `conclusion` or a pull request's checks all concluded, rather than a fixed delay.
- **Treat an empty `conclusion` as "still running".** A check that has not finished reports an empty `conclusion`, not the word `pending`, so a test for the word never matches.
- **Read the quota before more calls:** `gh api rate_limit --jq .resources.core`. It prints `remaining` and `reset`, a Unix time.

*Measured 2026-11-12 — 5,000 of 5,000 requests used by one session's watchers and its subagents; `gh api rate_limit --jq .resources.core` then printed `remaining: 0`, and every `gh run view` answered 403 until the reset about three minutes later.*

## Skills and their evals

A procedure an agent follows lives in `.claude/skills/<name>/SKILL.md` and nowhere else. Claude Code invokes a skill as `/<name>`, so a wrapper in `.claude/commands/` only splits the procedure across two files that drift.

Skills are measurable. `.claude/.claude-plugin/plugin.json` makes `.claude/` a Claude Code plugin, and `claude plugin eval .claude` runs each case under `.claude/evals/<case>/` with the plugin loaded and without it, and scores the gap. A case's name starts with the skill it measures. Its `setup.sh` shallow-fetches a commit on `main`'s history, removes that checkout's own `.claude/` and `.agents/` so the no-plugin arm cannot read the skills, and builds the branch under test. Every merged fix pull request is a free labelled case: pin its parent commit, one grader per finding it fixed. `scripts/tests/eval-cases.test.ts` checks every case's shape on each pull request, since `claude plugin validate` does not read the cases. Full guide: `.claude/evals/README.md`.

Running the cases is rationed:

- **A run bills the owner's Claude plan.** Every case runs three times with the plugin and three times without by default, and every `llm` grader adds a judge call.
- **Run only the cases of the one skill that changed**, with `--case '<skill>-*'` and the grants `.claude/evals/README.md` lists for those cases.
- **Ask the owner before any run**, and only once they confirm the skill's changes are complete. An agent never starts a run on its own.
- **Never run the whole suite.** Nothing in CI runs it either.

## Third-party skills

Twenty-one skills are someone else's, from five sources: `dgreenheck/webgpu-claude-skill`, the WebGPU and TSL guidance `@tools/lab` three.js work needs; `benjitaylor/skills`' `stageshow`, which builds faux product UI and animated demos (its npm tree runs only from a copy outside the checkout, as [the design-system skill](../../.claude/skills/design-system/SKILL.md) says); `GoogleChrome/modern-web-guidance`, which searches a maintained guide corpus for the current platform API before an agent writes HTML, CSS or client-side JS (its `SKILL.md` runs `npx modern-web-guidance@latest` at run time; the design-system skill gives the pinned, telemetry-off form agents run instead, limited to `search` and `retrieve`, and its licence sits at `.agents/skills/LICENSE-modern-web-guidance`; the `designer`, `design-mechanic` and `implementer` agents search it before they write markup, CSS or client JS, and `review-design` checks the diff against it; a personal allowlist rule for the pinned command goes in `.claude/settings.local.json`, never the committed file); `Jakubantalik/transitions.dev`'s `transitions-dev`, the CSS transitions its `SKILL.md` table lists, which the motion pipeline reads for an effect's timings and sequence before `animate` builds it, and `transitions-polish`, its rules for tuning motion that already exists (the design-system skill forbids pasting their snippets or copying their `_root.css`, whose `--ease-out` and `--ease-in-out` would override cire's and Tailwind's, and maps every value to the surface's own tokens; each folder carries its upstream `LICENSE.txt`, which forbids republishing the library as a product of its own); and sixteen from `emilkowalski/skill`, the motion and interface-polish guidance the `designer` agent and [the review-design skill](../../.claude/skills/review-design/SKILL.md) use. The design-system skill routes each of the sixteen to a task or excludes it (`write-swift` and `pick-ui-library` are not used), and says a surface's `DESIGN.md` ships until the owner chooses a skill's value over it. `review-design` reads `review-animations` (`SKILL.md` and `STANDARDS.md`), `gestures`, `animation-performance` and `break-ui` as checklists and never invokes them, since `review-animations`, `prototype` and `pick-ui-library` are marked `disable-model-invocation` and `break-ui` writes into the code. The licence for the sixteen sits at `.agents/skills/LICENSE-emilkowalski-skill`, outside every hashed folder; a skill installed from another source brings its own notice, beside the hashed folders or, as transitions.dev's do, inside them. Each is installed under `.agents/skills/<name>/`, with a `.claude/skills/<name>` symlink, and a root `skills-lock.json` that records, for each skill, the upstream commit it came from (`ref`) and a SHA-256 of the installed folder (`computedHash`).

Install another the same way, never by copying the text in:

```bash
DISABLE_TELEMETRY=1 npx --before=2026-09-22 skills@1.7.0 add '<owner>/<repo>#<commit-sha>' --agent claude-code universal
```

- **`#<commit-sha>`** is a full 40-character SHA, from `git ls-remote https://github.com/<owner>/<repo>.git`. The CLI writes it into the lock as `ref`. Without it the entry means whatever the default branch holds on the day someone next installs; a branch or tag moves the same way.
- **`skills@1.7.0`** pins the installer and **`--before`** pins what it pulls in: npm resolves every package in the install to the newest release published before that date, and refuses a CLI version published after it. `npx` resolves through npm, outside `bunfig.toml`'s `minimumReleaseAge`, so the date is what gives this install the same three-day soak — set it at least three days before the day you set it. Bump the version and the date together, on purpose.
- **`npx`, not `bunx --bun`**: the CLI is no dependency of ours, and it is built for Node (`engines.node >=22.20.0`).
- **`DISABLE_TELEMETRY=1`** stops the CLI reporting each install to its publisher.

Name both agents: with only one target directory the CLI copies the files instead of symlinking them. **The same commit must add `.github/CODEOWNERS` rules and changeset-allowlist entries for `.agents/**` and `skills-lock.json`**, because that tree is someone else's instructions running with full agent permissions.

To move a pin, read the upstream change first — `git diff <old-sha>..<new-sha> -- <skill folder>` in a clone of the source. Check that `git ls-remote` lists no branch or tag named like the new SHA, since the CLI tries a ref as a branch or tag before it tries it as a commit. Then re-run the recipe with the new SHA and `--skill <name>`. In that diff, read every `description:` and `disable-model-invocation` line, and every path to another skill's file: a wider description makes a skill load itself in sessions that never read the design-system skill's rules, and a skill that sends the reader to another's `SKILL.md` by path opens it past its `disable-model-invocation`. Answer each in the design-system skill. Moving `modern-web-guidance` also moves the CLI version in the design-system skill's command, to the npm release whose bundled `skill-version.txt` matches the new `--skill-version`; `scripts/tests/skill-references.test.ts` holds the reviewed pairs and fails until both move. **Never run `npx skills update`.** With a commit pinned it re-installs the same commit, and it passes no `--agent` to the install it runs, so outside an agent session it writes a copy for every coding tool it finds in your home directory.

`scripts/check-skills-lock.ts` recomputes the CLI's folder hash and fails when a lock entry is not pinned to a full SHA, a folder no longer matches its hash, or a folder under `.agents/skills/` has no entry. The CLI never checks the hash after writing it; this runs on every pull request, through `bun run test:scripts`. It cannot tell whether the tree matches upstream at `ref` — that needs the network, and is what reading the diff is for.

Nothing of ours writes into it. `oxlintrc.json` ignores both `.agents` and the symlink path (it follows the link and would report each file twice), and the two lefthook pre-commit commands that lint and format exclude `.agents/**` (the secret scan reads every staged file). A fix made in someone else's file fails `check-skills-lock`, and the next install throws it away: it goes upstream and comes back as a new pin.

## Vendored trees

Three directories are verbatim upstream copies, never edited, except that the orb tree also holds one repo-authored `types.ts` (two type aliases copied from upstream's, which change only when the pin moves):

| Tree | What it is | Who runs it |
|---|---|---|
| `tools/oxlint/anti-slop` | An oxlint plugin, unlike `tools/oxlint/house` ([[house-lint-rules]]) | oxlint, on every lint run |
| `shared/ui/vendor/thinking-orbs` | The orb's drawing engine ([[component-library]], §`Orb`) | the bundler, inside any app that draws `Orb` |
| `cire/waves/vendor` | Distortion Waves' framework-free core ([[component-library]], §cire's waves) | the bundler, inside the organiser portal, when the invite builder's narrow preview loads its Distortion wave |

Each is ignored by oxlint (`oxlintrc.json`) and kept from the formatter (`lefthook.yml`, and `.oxfmtrc.json` or the root `fmt` path list), with its MIT licence beside it. Each has a `SHA256SUMS` covering every tracked file and a `README.md` naming the upstream commit as ``pinned to commit `<sha>` ``, with the recipe that regenerates the manifest on a re-vendor.

`scripts/verify-vendored.sh <tree> [base-ref]` is the one guard for all three. It fails when a file differs from the manifest, the tracked file set differs from it, or a file is anything but `100644` (or `120000`); with a base ref, it also fails when vendored source changed and the pin did not. It refuses (exit 2) a tree named absolutely, with a `..` part, or with no `SHA256SUMS`. Where it runs:

- **lefthook's pre-commit `lint`** and **CI's `lint` job** and **`release.yml`** check `tools/oxlint/anti-slop` before oxlint runs it.
- **CI's `script-tests` job** checks every tree `scripts/vendored-trees.txt` lists, with the pin half on pull requests, and fails on an empty list. The list is a file of its own rather than a search for `SHA256SUMS` files, so a branch that deletes a tree's manifest cannot also take the tree out of the check: the guard refuses a listed tree with no manifest. `scripts/tests/vendored-trees.test.ts` fails when a tree with a manifest is missing from the list. The job also runs `scripts/tests/verify-vendored.test.sh`.

The orb engine runs in three places: `bun run dev:lab` in a browser, `@shared/ui`'s browser tests (`bun run test:browser`), and the lab's story smoke test (`tools/lab/tests/stories.dom.test.tsx`, which `bun run test` runs in happy-dom). The wave core runs in `@cire/waves`' browser tests and in the organiser portal. No commit step runs any of them, so lefthook does not check those trees. In CI, the `build-test` job (the smoke test) and the `browser` job both run them in parallel with `script-tests`, not after it.

The checksums prove only that a tree matches its own manifest. The orb tree's README and the wave tree's each have a command that fetches its upstream files at the pin and checks them against `SHA256SUMS`, for whoever reviews a re-vendor. `.github/CODEOWNERS` puts all three trees under a human owner, along with `scripts/`, `.github/`, `bunfig.toml` and the files that decide whether a guard runs at all (`package.json`, `oxlintrc.json`, `lefthook.yml`).
