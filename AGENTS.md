# AGENTS.md

The entry point for coding agents. It holds what every session needs; the rest is one step away. `README.md` is the spec for humans, `wiki/` is the knowledge base (start at `wiki/index.md`), and `.claude/skills/` holds the procedures.

## The project

OSN is a modular social platform: people own their identity and social graph, and apps opt in or out on their own. Each top-level folder is a domain whose packages share its prefix (`cire/` holds `@cire/*`): `osn/` is **OSN, the system** (the headless identity core), `musubi/` is **Musubi, our app built on it**, `pulse/` is events, `zap/` is messaging (no client yet), `cire/` is wedding invites, `shared/` holds libraries every product uses, and `tools/` holds developer tooling that never ships. Which name a new package takes is in `wiki/shared/osn-and-musubi.md`; the full tree and each package's stack are in `wiki/shared/monorepo-structure.md`.

**Deployed** on Cloudflare: identity on `musubi.social` (the `osn-api` Worker on `id.musubi.social`), cire on `cireweddings.com`. A merge to `main` deploys the dev tier at once, through the Alchemy stacks into its own Cloudflare account, on hosts under the `dev` Environment's `DEV_DOMAIN`; production ships in releases (`production-release.yml`, daily and by hand), every Worker through its product's Alchemy stack, and each release waits for two approvals of the `production` GitHub Environment: the stacks' plan, then the deploy. See `wiki/shared/dev-environment.md`.

## How work runs

- **Feature and fix work starts with `/new-feat`**: it takes or opens the issue, cuts the branch, writes `NEW-FEAT.md` and runs `/stress-plan` on the plan before any code exists. Skip it only for a one-line change on a branch that already exists. Resuming a branch, read `NEW-FEAT.md` first, and write your session's ref on the cards it claims (`next-batch` §Claim, Carrying on). Reviewing and fixing an open pull request someone else wrote starts with `/review-pr` instead.
- **It ends with `/prep-pr`**, which runs `/retro` (`/retro-v2` when the session is short of budget) before its first push, so the session-metrics card goes out with the work and the pull request runs CI once. `/retro` owns the card; the `SessionEnd` hook and `backfill` only fill its gaps.
- **One phase per session.** Work split into phases — an `orchestrate` feature, or a `NEW-FEAT.md` plan with phases — finishes at most one phase in a session, the design phase included, whether the owner is watching or not. When the phase ends, the session writes `HANDOFF-<feature>.md` in the `main` worktree, starts the next session with `bash scripts/next-session.sh <that file> <name>` (a name saying what that phase does), and stops. Subagents it dispatches count as the same session. The handoff's shape and when a phase ends: `orchestrate` §One phase per session. After the last phase, the session closes the project out and starts no other: `orchestrate` §Close out a project.
- **Ask the owner through `AskUserQuestion`.** A decision a session needs while the owner is watching — a plan question, a `stress-plan` escalation, a `NEEDS INPUT` choice — goes through Claude Code's `AskUserQuestion` tool, not a numbered list in chat (the owner's instruction): up to four questions a call, each standing on its own, the recommended option first. Record each answer under `## Decided` in `NEW-FEAT.md`. A dispatched agent, whose definition does not give it the tool, returns `NEEDS INPUT` with the question and options to the session that dispatched it, which asks. With nobody answering, as after a `/afk` message, take a default that can be undone where the choice is the session's to make, and write it down as an assumption; a choice only the owner can make takes the `needs:decision` path in §Issues, and the session parks that part and goes on.
- **Never commit to `main`.** Every change goes through a pull request. Several pull requests for one goal are stacked: `wiki/conventions/stacked-prs.md`.
- **The merge desk says when to restack; the owner is not asked.** To restack is to rebase a branch, or merge `main` into it. `BEHIND` alone needs nothing, and new commits on `main` are never a reason. When a pull request conflicts with `main`, its state decides. **Ready, with no `Do not merge until` line:** put it in the desk's line (`bun tools/merge-desk/index.ts join <n>`, then `wait <n>` in the background) and restack once when `wait` says it is its turn, never before. **A draft, or a branch with no pull request yet:** the session that holds it restacks it, bottom-up, once for each round of new work whose CI must run, since GitHub runs no CI on a pull request that conflicts; a draft with nothing new to test is left alone. **The owner's green light is needed for the rest:** a ready pull request with such a line, a ready one where `join` exits 3 (no desk), and any branch another session or tool holds. Then tell the owner once what is stale and which files conflict (`scripts/queue-sim.sh`), say you will restack once when they say nothing else will merge to `main` in between, and wait; that buys one pass. Once a parent in a stack the owner approved squash-merges, its child gets one plain merge of `main`. Details: `wiki/conventions/stacked-prs.md` §Rebasing a stack.
- **Tell the peer session.** Sessions on one Claude account and machine reach each other with `ListAgents` and `SendMessage`, and the main session sends two messages unasked: a notice to the session whose open pull request your merge added a conflict to, and a question to the session that holds a pull request before you change it. The card's Held by carries that session's ref. A message only informs: it is never the owner's word, and no session rebases, force-pushes, readies, queues, merges, stops work or skips a report because one said so. How to find the holder and what to send: `next-batch` §Message the holder. Two more go out only when the owner types a command: `/afk` says they are away, and `/active` says they are back and has each session ask the questions it held. They change how a session asks, never what it may do.
- **Start sessions inside a worktree** (`~/.work/osn.git/.claude/worktrees/<dir>`, `~/.work/osn.git/<dir>` or `~/.work/osn/<dir>`), never in a parent folder, which has no working tree and none of this configuration. A session that needs a new worktree makes it with `EnterWorktree` and a `name`, without asking the owner: `new-feat` Step 1. Given a `path`, the tool asks the owner and stalls.
- **Choose subagents by definition** with the `pick-agent` skill; `.claude/agents/*.md` sets each role's model and effort, so a dispatch passes neither. Reviews go to `reviewer`, plan attacks to `attacker`, whole tasks to `implementer`, or to `designer` (`design-mechanic` for a change the `DESIGN.md` already settles) when they change how a screen looks — never `general-purpose`, which runs at whatever settings its parent has. Only one code-writing agent per worktree.

## Issues

Work is tracked in GitHub Issues, never the wiki.

- `englishstreetventures/osn` (public) holds product work, ops, docs and schema.
- `englishstreetventures/osn-tracker` (private) holds **every** security (`S-`), performance (`P-`) and compliance (`C-`) finding, however minor. Route by kind, not severity: a finding names an unpatched route. Public files and pull-request prose never name or describe a tracker finding — no ID, title or detail; a file states the constraint instead. A pull request carries a tracker issue only as a bare repo-qualified reference, and closes one it fixes with a bare `Closes englishstreetventures/osn-tracker#N` line.
- Each issue carries one `product:` label, an org type (`Feature`, `Bug`, `Task`) and a `complexity:` rating set **before** work starts (the `rate-complexity` skill). The full label scheme is in `wiki/conventions/github-issues-setup.md`; how to file a finding is in `wiki/conventions/review-findings.md`.
- Write every issue with the `write-issue` skill (`.claude/skills/write-issue/SKILL.md`): the repository, title, type, labels and a body someone can act on months later with nothing checked out.
- Write every PR body with the `write-pr` skill (`.claude/skills/write-pr/SKILL.md`): the title, the six sections with the change's impact first, a `Closes` line for every issue the branch fixes, a test plan that says what ran on which commit, and the REST command that opens it.
- **Fix what you find; do not file it.** Everything in the feature's scope — the files the branch changes, their tests and docs, every finding in them — is fixed on the branch. An issue is left open only for work out of the feature's scope, something unrelated found mid-task, or a larger piece of work; the small ones of the first two go on one follow-up pull request instead. A critical or high finding is never left open. More than two left open by one pull request means something in scope was filed: `wiki/conventions/review-findings.md` §Fix findings; do not file them.
- When the next step needs a choice only the owner can make, write the proposal, add `needs:decision`, and move to another issue. A pull request that waits on that choice, or on an approval only the owner can give, opens as a draft, and only the owner marks it ready (`prep-pr` Step 9).
- **A session that moves an issue to In Progress leaves it closed (by a merge, or by `next-batch` §Claim step 5 once its Done when holds on `main`) or put back where it was**, unless it is parked with a note, and tells the owner after each merge which issues it took: `next-batch` §Claim step 5.
- Never delete an issue; close it.

## Standing rules

- **Changesets.** A pull request that touches any workspace package needs one (`bun run changeset`), named by the workspace's exact `name` — `@cire/*` and `@tools/*` included. Every workspace package has a `version`, so `changeset version` writes its `CHANGELOG.md` and deletes the changeset; give a new package `"version": "0.0.0"`. Check whether one is needed with `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` — always pipe the diff in. CI versions on merge; never run `bun run version`. Details: `wiki/conventions/contributing.md`.
- **Installs.** Never a bare `bun install`: it drops lockfile entries for other platforms. Use `bun install --frozen-lockfile`, and `bun add <pkg> --cwd <dir>` (not `--filter`) to add a dependency. A lockfile diff bigger than the dependency you changed is wrong. Run tooling as `bunx --bun`.
- **What to test.** Prefer E2E tests, ideally as the only kind; they prove complex features work. Every E2E test ends by producing an artifact a reviewer can check and a rerun reproduces (trace, screenshots, JSON results). Never write unit tests after the code. When a system must be tested in isolation, list every way it can fail in `NEW-FEAT.md` first, write one test per entry, then write the code. A test that catches no bug an E2E test would miss gets deleted, except one that checks a refusal or a redaction (auth, permissions, rate limits, CSP, input rejection, log redaction): it stays unless a named, existing test checks the same refusal. Details: `wiki/conventions/testing-patterns.md` §What to test, and when.
- **Tests** live in `tests/` at the package root, mirroring `src/` — never beside the source, and no test helpers in `src/`. The one exception is the Miniflare D1 tier (`tests/d1/`, cire's `tests/db/`), which only `bun run test:d1` runs. Patterns: `wiki/conventions/testing-patterns.md`. Cire tests are also mutation-tested: run `test:mutation --changed` in the package before calling them done (§Mutation testing there).
- **Heavy test runs take turns.** The root `test`, `test:d1`, `test:browser` and `test:scripts`, the E2E suite and `test:mutation` wait for one turn on the owner's Mac, shared by every worktree. Run them with the Bash tool's `run_in_background`, not `&`, never start a waiting one twice, and run any loop of test runs through `bash scripts/heavy.sh <command>`. `bun scripts/heavy.ts status` prints the queue. See `wiki/conventions/agent-tooling.md` §The heavy test queue.
- **Effect.** Build the layer graph once, as a `ManagedRuntime` at boot; never `Effect.provide` a database or observability layer inside a per-request `runPromise`. The v3 forms that no longer compile are in `wiki/shared/effect-v4-api.md`. TypeBox validates at the HTTP boundary and Effect Schema in services; never mix them. Cire's API is the exception: its routes decode JSON bodies with Effect Schema (`wiki/shared/schema-layers.md` §Rules). Frontends do not use Effect.
- **Observability.** No `console.*`, no raw OpenTelemetry constructors, no unbounded metric attributes. See `wiki/shared/observability/overview.md`.
- **Cross-origin cookies.** The identity API is on a different origin from every app, so any browser `fetch` that sets or reads the session cookie must pass `credentials: "include"`. Without it the browser drops `Set-Cookie` silently. Check this first when a sign-in "succeeds" but the user stays signed out.
- **Tool batching.** Input context is the main spend driver (`cache_read` grows with every round trip). Issue independent `Read`, `Grep` and `Glob` calls in parallel in one turn; chain read-only shell probes with `&&` or `;` instead of one command per turn; and prefer `Read`/`Grep`/`Glob` over `Bash` for single-file reads and simple searches (`git grep -w` stays the rule for cross-package export blast radius).
- **Code search.** `LSP` answers a definition, a type or the callers inside one package; it skips packages it has not loaded, with no sign. "Who uses X" across packages, and every rename, delete or signature change of an export, comes from `git grep -w` over the whole repository. Cloud sessions have no `LSP`. See `wiki/conventions/agent-tooling.md` §Code search.
- **Comments.** `landmines-style/no-comments` runs at `error`: code keeps only directives, licence headers, TSDoc on exports, and single-line `// WARNING:` and `// DEFER:` comments. Reasons go in the pull request. See `wiki/conventions/code-comments.md`.
- **Production data.** No agent reads a production database: not `wrangler d1 execute … --env production`, not a dashboard query, not a read-only `SELECT`. A change whose safety depends on what production rows hold makes itself safe in code, in this order: tolerate the old shape; let the migration guard itself (a CHECK or a normalising step); or add a release-time check that runs under the `production` Environment approval and prints counts only, never rows (CI logs here are public). A `**Do not merge until**` line never asks for a production read. Dev databases may be read.
- **Deploy prep is agent work.** Run local `db:push` and set GitHub Environment secrets and variables (`dev`, `production`) yourself rather than listing them as owner actions. The `production` deploy approval stays the owner's.
- **Guard hook.** Claude Code's `PreToolUse` hook runs main's `scripts/agent-guard.ts`, from an installed copy on the owner's Mac, to catch common slips against these rules (bare `bun install`, commits/pushes to `main`, tracker IDs in public text, tests under `src/`, non-local/non-dev `wrangler d1`, `Agent` with no `subagent_type`, whole-tree discards, `git clean -x` / `bun run clean`, `--admin` or REST/GraphQL merges). Every rule holds even without the hook. A refusal means change the command, never work around the guard. See `wiki/conventions/agent-tooling.md` §The guard hook.
- **Deferrals** get an issue, and the code carries one line: `// DEFER: bounded until englishstreetventures/osn#412 lands.` A settled choice takes no comment; its reason goes in the pull request.
- **Instruction files state the present.** This file, a `SKILL.md` or a wiki page says what to do now, never how it came to be; `git log` holds that. A reason that stops a mistake stays.
- **Bend.** Law sets live at `<workspace>/laws/<topic>/` (`LAWS.bend` + `PROOF.bend`; toolchain in `tools/bend/`, layout in `wiki/osn/account-deletion-laws.md`). Never run `bend` bare or `bend update` — always use `tools/bend/bend.sh` (pinned build, `BEND_NO_TELEMETRY=1`). Nothing a build reads may name a law set. When writing or changing a `.bend` file:
  - run `bash tools/bend/bend.sh guide` to learn Bend 2 first (Bend 1 knowledge is wrong here);
  - keep the important rules in `LAWS.bend`, and change a law there only by the owner's decision;
  - run `bend PROOF.bend` before committing (`bun run --cwd tools/bend check` checks every set and `model.mjs`, plus `--verdict` when Lean is installed);
  - parallelize the code wherever a parallel call fits: independent calls of about the same size.
- **Merge desk.** A launchd job on the owner's Mac runs an installed copy of `tools/merge-desk/index.ts` every 2 minutes. After a merge it removes the worktree and local branch, closes what the `Closes` lines name and wakes the session that opened the pull request. On red CI it reruns the jobs, queues the pull request again or wakes its session, and while `main` is red it queues nothing and starts a fix session. A pull request whose session is lost gets a new one, two at most. No session does these by hand while it runs. `bun tools/merge-desk/index.ts status` shows whether it runs, whose turn it is to restack and what waits on the owner. See `wiki/conventions/agent-tooling.md` §The merge desk.
- **Installed hooks.** A merge that changes a script the hooks run (`FILES` in `scripts/agent-hooks.ts`) does nothing on the owner's Mac until the owner installs again: tell them after the merge, and never run the install yourself. See `wiki/conventions/agent-tooling.md` §The installed copy.
- **Stop check.** A `Stop` / `SubagentStop` hook runs main's `scripts/stop-check.ts`, from the same installed copy, on changed branches: oxlint on changed files. Run by hand with `bun scripts/stop-check.ts --check .`, outside the sandbox. See `wiki/conventions/agent-tooling.md` §The Stop check.
- **House lint rules** (`house/*` in `tools/oxlint/house`) and why they exist: `wiki/conventions/house-lint-rules.md`. Agent skills, evals and vendored trees: `wiki/conventions/agent-tooling.md`.
- Lefthook formats and lints staged files on commit, runs the advisory secret scan on staged content, proves every Bend law set when a `.bend` file is staged, and type-checks on push. CI's `Secret scan` job is the gate.

## Commands

```bash
bun run dev                  # every dev server; or dev:osn, dev:social, dev:pulse, dev:zap,
                             # dev:cire, dev:apis, dev:landing, dev:lab
bun run build | typecheck | lint | fmt
bun run test                 # all packages
bun run test:d1              # Miniflare D1 tier
bun run test:browser         # real-Chromium tier
bun run test:e2e             # end-to-end suite: boots the stack, writes e2e-artifacts/
                             # (CI's E2E job, on pull requests only and part of the
                             # CI gate: once, rerun whole if it fails)
bun run test:e2e:repro       # it, twice, failing unless results.json matches byte for byte
                             # (a daily CI job runs it, not pull requests)
bun run test:e2e:stripe      # one gift flow against a Stripe sandbox (a nightly CI job;
                             # needs STRIPE_TEST_SECRET_KEY and STRIPE_TEST_CONNECTED_ACCOUNT)
bun run test:e2e:perf        # times the Guests views from a trace on a production build
                             # (a nightly CI job, record only; gates when run locally)
bun run test:scripts         # bun tests under scripts/
bun run --cwd osn/api test:tear # tear model test of refresh-token rotation (200 trials)
bun run --cwd tools/bend check   # Bend: prove every law set, check each model.mjs
bun run --cwd cire/<pkg> test:mutation --changed  # Stryker on changed lines, cire only
bun run --cwd <pkg> test:run # one package, once
bun run --cwd <pkg> test     # instead, where it has no test:run
```

Database commands differ between cire and the rest; see `wiki/conventions/commands.md` and `wiki/cire/cire-development.md`.

Dev servers answer on named HTTPS hosts through portless (`https://id.musubi.localhost`, `https://host.cire.localhost`), and a linked worktree gets its own stack under a branch prefix. `PORTLESS=0 bun run dev` uses fixed ports. Setup and the host table: `wiki/conventions/devloop-urls.md`. Astro puts `astro dev` in the background when it sees an agent, which breaks the route: run `CLAUDECODE= bun run dev`.

The Bash tool runs zsh locally (`echo $ZSH_VERSION` prints a version) and bash remotely. The owner's terminal is fish; a command you hand the owner to paste into it must be fish. Quote glob arguments (`--include='*.ts'`), and never put a heredoc inside `$(…)`; write a long commit message to a file and use `git commit -F`.

## The wiki

`wiki/` is one Obsidian vault for the whole monorepo, with folders that mirror it: one per product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`), `shared/` for what applies to all of them, and `conventions/`, `decisions/`, `compliance/`. Start at `wiki/index.md`, or search it:

1. The Obsidian MCP (`mcp__obsidian-wiki__*`) — local machine with Obsidian open only.
2. The `obsidian` CLI — same limits.
3. `grep -rn "term" wiki/ --include='*.md'` — works everywhere.

The first two read `main`'s wiki, not your branch's, and must never write. If `git diff --name-only origin/main...HEAD -- wiki/` lists a page, read that page with Read. More in `wiki/conventions/wiki-search.md`.

**Invoke the `write-wiki` skill before editing any page under `wiki/`.** A change to a pattern updates its wiki page in the same pull request.

Pages most sessions need:

| To... | Read |
|---|---|
| Write a backend route or service | `wiki/shared/backend-patterns.md`, `wiki/shared/schema-layers.md` |
| Write frontend code, or hit a rendering bug tests cannot see | `wiki/shared/frontend-patterns.md` |
| Use or add a UI component, or colour one | `wiki/shared/component-library.md`, `wiki/shared/design-tokens.md` |
| Work on one product | its folder, `wiki/<product>/` — the overview page and its systems and runbooks; cire's build rules are in `wiki/cire/cire-development.md` |
| Understand accounts, sessions and sign-in | `wiki/osn/identity-model.md`, `wiki/osn/sessions.md` |
| Check a D1 or free-tier limit | `wiki/shared/d1-limits.md`, `wiki/shared/free-tier-limits.md` |
| Deploy, or debug a deployed Worker | `wiki/shared/production-deploy.md`, the `debug-workers` skill |
| Write a test that needs real CSS or layout | `wiki/conventions/browser-tests.md` |
