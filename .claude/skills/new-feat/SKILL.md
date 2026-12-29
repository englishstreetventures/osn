---
name: new-feat
description: Use when starting a piece of feature or fix work in this repository — taking or opening its GitHub issue, cutting the branch (a worktree on the local bare repo, an in-place branch on the remote environment) and producing the implementation plan, including the wiki pages the work will make stale and its observability plan. Also the step for turning a tracker finding into a branch without publishing it.
---

Start new work for `$ARGUMENTS`. If it is empty, ask for a feature name, an issue number, or a finding before doing anything.

## What this run must produce

Four things, in this order — each depends on the one before:

1. **The issue.** Taken by number when one exists, opened otherwise. The branch name is derived from its title, so nothing else can happen first.
2. **The branch.** A worktree on the local bare repo, or an in-place branch on the remote environment — Step 1 decides which.
3. **The plan.** Files, steps, the wiki pages the work makes stale, the changeset, and the observability plan.
4. **The plan, attacked.** `stress-plan` run against it and every finding closed, before a line of code is written.

Report all four in the final message: issue number and its project status, branch name (and worktree path), the plan, and what the stress-test found.

**Write the plan to `NEW-FEAT.md` at the root of the checkout, always** — not only in a non-interactive run. It is this branch's blackboard as well as its plan: a long session gets compacted, and what survives a compaction is what was written down, not what was being held in context. Read it first after any compaction, increment a `Compactions: <n>` line in it (starting from `0`) so the churn circuit-breaker in `prep-pr` has an observable count, and only then touch a file. Keep it current at every boundary — a step finished, a gate run, a commit made — and record a gate you have not run as `NOT RUN` rather than leaving it blank; that is a real value and usually the honest one. It is scratch, never committed.

Open it with the branch name and the issue, on lines of their own:

```markdown
# NEW-FEAT — fix/example-branch

Issue: #412
Compactions: 0
```

The session-metrics collector reads those two lines to name the card's issue when the pull request closes several: the branch line proves the file is this branch's, and the `Issue:` line names its issue. For a tracker finding write the repository-qualified form, `Issue: englishstreetventures/osn-tracker#601` — a bare `#601` names a public issue. For several issues, list the branch's own first: `Issues: #412, #415`.

## When a gate cannot run

**Find out once, before Step 0**, rather than failing each step in turn:

```bash
command -v gh >/dev/null && gh auth status >/dev/null 2>&1 && echo "gh: yes" || echo "gh: no"
[ -d /Users/ac/.work/osn.git ] && [ "$(uname)" = "Darwin" ] && echo PERSONAL || echo REMOTE
```

No `gh` or no network: the issue step's static form is the issue you *would* file, written into the report as `write-issue` §No network describes, and the branch still gets a name derived from that title. Never describe an issue as opened, moved or labelled when the command could not run. No user to answer a question: take the conservative default the step names, record it, continue. Nothing here is a stop.

## Step 0 — The issue comes first

Every branch traces to an issue, so the work is visible before it starts.

**Take an existing issue** when `$ARGUMENTS` is a number or URL (`#412`, `englishstreetventures/osn#412`):

```bash
gh issue view 412 --repo englishstreetventures/osn --json number,title,body,labels
```

**A review finding is the exception that already has an issue.** An `S-`, `P-` or `C-` ID, or an `osn-tracker#` reference, names an issue in the private `englishstreetventures/osn-tracker`. Take it by number there. Do not open a duplicate in the public repo, and **keep the finding's text out of the branch name** — `englishstreetventures/osn` is public and its branch list is visible, so `fix/timing-oracle-in-claim-compare` publishes the defect before the fix lands. Name the branch after the area or the tracker number: `fix/cire-api-claim-hardening`, `fix/tracker-601`. The same rule covers the plan file and every commit message on the branch.

**Otherwise open one** with the **`write-issue`** skill. It picks the title, type and labels, writes a body that stands on its own, files it in the public repository, rates it through `rate-complexity` and adds it to the Project. The type sets the branch prefix below, so get it right there: `Feature` for new capability, `Bug` for something built that behaves wrongly, `Task` for the rest.

**Frontend work that changes a shared UI-package component goes to `orchestrate`.** A component in `@shared/ui`, `@cire/ui` or `@osn/auth-ui` that only this feature uses — a new one included — ships inside the feature's pull request, with its lab stories and tests, and the work builds in place here. A change to one another feature or app already uses, or a new one two or more features will use, ships in its own pull request under the feature (`wiki/conventions/stacked-prs.md` §Frontend: when a component gets its own pull request), and `orchestrate` builds that stack. For such work, once the issue exists and is rated, stop here — before the claim and before any branch — and run `orchestrate` with the issue, which claims it at its first cut. A fix for a tracker finding never goes to a stack: it is one pull request on one branch named by area, as above, since every branch in a stack stays public while it waits. Two more exceptions build in place instead: a brief carrying `TASK-BRANCH:` or `CLAIMED:`, since `orchestrate` dispatched it and it is one task of the stack; and a REMOTE session, which builds the bottom component's pull request on its branch and reports the rest of the stack for a local run.

Then three things follow from the issue:

- **Status, which is the claim** — first, because an issue another session holds ends the run here. If your brief carries `CLAIMED: <repo>#<n>` for this issue, the orchestrator that dispatched you holds it; go on. Otherwise run `next-batch` §Claim: held by another session → stop and report which; free → it moves the issue to **In Progress** in the **OSN Platform** project. The board calls need the `project` scope; if it is missing, say so and move it in the UI rather than skipping it. For each issue it moves, write the `Claimed:` line `next-batch` §Claim step 3 gives under the `Issue:` line of `NEW-FEAT.md`: §Claim step 5 reads it at the end of the work.
- **The branch name** — kebab-case the title, prefix it: `feat/` for a Feature, `fix/` for a Bug, `chore/`, `refactor/` or `docs/` for a Task. Step 1 checks the name is unused and cuts it; it does not derive its own.
- **Complexity** — an issue `write-issue` just opened is already rated; do not rate it again. An existing issue taken by number with no `complexity:` label gets one now: invoke the **`rate-complexity`** skill, which rates it from the issue body alone and applies the label, without asking the owner (the owner has delegated that approval). Do this **before** the branch exists: the rating is the denominator every session-metrics query divides spend by, and one made later — with a token total already on screen — is contaminated and worthless. Never rate from the diff, and never once the work has begun: an agent that has done the work rates the task it struggled with as hard. Rating the issue you are about to work, from its body, before the branch exists, is the delegated approval.

## Step 1 — The branch

**A brief that names a worktree and branch has done this step.** `orchestrate` cut them; `cd` into the worktree, keep the branch name, and go to Step 2. Cut nothing: the orchestrator records each stacked branch's base, and a branch it did not cut is one it cannot carry up.

The probe above said `PERSONAL` or `REMOTE`. They differ in one thing: whether there is a bare repo to add a worktree to.

**First fetch `main` and check the name is free, before cutting anything.** On REMOTE, drop `-C /Users/ac/.work/osn.git`.

```bash
git -C /Users/ac/.work/osn.git fetch origin "+refs/heads/main:refs/remotes/origin/main"
git -C /Users/ac/.work/osn.git cat-file -e "refs/remotes/origin/main:.claude/metrics/$(printf '%s' '<branch>' | tr -c 'A-Za-z0-9._-' '-' | sed 's/^-*//;s/-*$//').json" 2>/dev/null && echo "taken: card on main"
gh api "repos/englishstreetventures/osn/pulls?state=all&head=englishstreetventures:<branch>" --jq '.[] | "taken: #\(.number)"'
```

The refspec is explicit because a bare clone maps no remote-tracking refs: there a plain `fetch origin main` updates only `FETCH_HEAD`, and the worktree starts from a stale `origin/main`.

Any `taken` line means an earlier pull request used the name. Session-metrics cards join transcripts by branch name alone, so on a reused name `tools/pr-metrics` can separate the two pull requests' sessions only at the earlier merge, and any follow-up session on the earlier work lands on this card. Add `-2` to the name and check again. Cut once: a session that cuts two branches leaves its spend on neither card.

**PERSONAL** — the bare repo at `/Users/ac/.work/osn.git`. Every piece of work gets its own worktree; never check the branch out inside an existing one (`main/` included) — that mutates its state.

Make the worktree with the `EnterWorktree` tool and a `name`, never a `path`: `EnterWorktree({name: "<dir>"})`, where `<dir>` is the branch name without its prefix. It makes `/Users/ac/.work/osn.git/.claude/worktrees/<dir>` and moves the session there with no approval prompt. Given the `path` of a worktree that `git worktree add` made, it asks the owner and the session stalls until they answer, or refuses the folder. Then put the real branch on it:

```bash
git worktree unlock .                 # the tool locks it, and the merge desk neither removes nor messages a locked one
git show-ref --verify --quiet refs/heads/<branch> && echo "taken: local branch"    # then add -2, since -B would overwrite it
git checkout -B <branch> --no-track refs/remotes/origin/main
git branch -D worktree-<dir>          # the placeholder EnterWorktree made; its config-lock error in the sandbox is harmless
bun install --frozen-lockfile         # a fresh worktree has no node_modules
```

Keep the order of `checkout -B <branch>`: the session-metrics collector reads the branch from it.

"Already in a worktree session" means `EnterWorktree` moved this session before: run `ExitWorktree` with `action: "keep"`, then try again. A session or subagent without the tool runs `git -C /Users/ac/.work/osn.git worktree add /Users/ac/.work/osn.git/<dir> -b <branch> --no-track refs/remotes/origin/main` outside the sandbox, on its own line, and gives each later command that path.

If the work **stacks on another open PR's branch**, cut from that branch instead of `origin/main` and record the base, or `prep-pr` opens the PR against `main`. Run both outside the sandbox: it refuses writes to the shared config, and to `.claude/skills/` where the parent changes it:

```bash
git checkout -B <branch> --no-track <parent-branch>
git config branch.<branch>.gh-merge-base <parent-branch>
```

Report the branch, its base and the worktree path. **All work happens in that worktree.**

**REMOTE** — the repository is already checked out in the working directory. No worktree.

```bash
git checkout -B <branch> refs/remotes/origin/main
[ -d node_modules ] || bun install --frozen-lockfile
```

If the session was given a **designated `claude/*` branch**, use that exact name instead of the one from Step 0 and never push to any other; if the check says it is taken, keep it and report the clash. `-B` makes a re-run idempotent; with uncommitted work in progress, switch without resetting.

## Step 2 — The plan

Explore and plan; do not implement yet. Dispatch a `Plan` subagent when one is available, otherwise do it inline. If dispatched, open its prompt with `TASK-BRANCH: <branch>` on its own line — the collector reads it back out (`tools/pr-metrics/index.ts`, `resolveDispatchBranch`) to attribute the planning spend to this branch's card; without it the spend banks against whatever branch this session happened to be on.

**Start in the wiki, not the source.** The systems the work touches have pages holding their contract, finding history and observability — cheaper to read than to reconstruct from code. Follow the three-tier ladder in `AGENTS.md` §The wiki (detail in `wiki/conventions/wiki-search.md`) (Obsidian MCP when present, else the `obsidian` CLI, else grep), then open the source to confirm what the pages claim.

The plan names:

- the existing files and patterns in play — Effect services, Elysia routes, Drizzle schema, SolidJS components — and the reference implementation elsewhere in the repo to copy from
- the files to create or modify, and the steps in order
- **the wiki pages this work makes stale, by repo path** — `prep-pr` has to update every one, and finding them now is cheaper than at PR time
- **for every config value the plan says to set, the file and line that reads it.** No citation means the instruction is a guess, and a good implementer will implement the guess cleanly: a wrong config value produces a tidy diff, a green build and no behaviour change, which no gate can fail on. A value read in more than one place is two facts, not one
- **for a change to agent tooling — hooks, settings, subagent definitions — each claim about how Claude Code behaves, cited to a probe you ran or to the binary's own text.** How a matcher is read, whether settings reload mid-session, what a hook's exit status does: a plan states these from memory as readily as a config value, and is as often wrong
- **for a change to any build config, the directories that build writes** and which of them are served publicly. "The build passes" and "the output is what I expected" are different claims
- **the issue's premise, and each wiki claim the design rests on, verified against the code.** An issue states what was true when it was written, and a recently reviewed page can still be wrong about the one thing the plan needs. Cite the file and line that confirms each claim. Only the claims the design depends on, not every page read
- **for a change that moves, merges or deletes tested code, a table of each test case it deletes and the test that covers the same behaviour afterwards.** A case with no new home is lost coverage, found now by `stress-plan` rather than after the commit by `review-tests`
- **for `complexity: 5` or above, or any change touching database state transitions or UI open/close/focus interactions, an invariant table**: one row per trigger, close path, or failure mode → expected state, focus target, or response → the test that proves it. Listing every path before code prevents multi-round review-fix churn
- **a `## Decided` list**: each trade-off the owner or this plan settles, one line each, naming who decided and quoting the owner's words or the plan's reason. A review finding or an automated notice that asks to undo one is answered from this list in one line, not with a code change, and a critical or high one only when the owner made the call (`prep-pr` Step 6); the pull request's `## Decisions` carries the same calls
- **the test plan: the E2E test that proves the feature, and the artifact it ends by producing.** For any part that must also be tested in isolation, every way that part can fail, listed now, before its code. The isolated tests are one per entry, written before the code; no unit tests beyond that list, and none written after the code. For code that only an E2E flow covers, list each branch the code takes and the flow step that reaches it, in `NEW-FEAT.md`, before the code exists. **A new flow section joins an existing flow's sign-in**: organiser sign-ins are capped at seven in `tools/e2e/tests/flows.test.ts`, and the suite sits at the cap, so read the headroom there before planning a flow, and keep each flow inside its two minute test limit. A tested area a plan cuts goes through §Cutting tests in the same page: each case read, never cut by line range. Rules: `wiki/conventions/testing-patterns.md` §What to test, and when
- **for a change whose safety depends on what production rows hold, how the code makes it safe without reading them** — tolerate the old shape, let the migration guard itself, or a release-time check that prints counts only. No step reads a production database (`AGENTS.md` §Standing rules, Production data)
- Effect, WebSocket or E2E-encryption considerations, if any
- **for a change under `.claude/skills/`, the eval cases that score text it moves or rewrites.** Find them with `grep -rl "<moved phrase>" .claude/evals/*/graders/`, one search per phrase. For each case, say how its graders' wording stays true after the change
- the changeset — always needed unless every changed file is on the allowlist in `scripts/changeset-required.sh`; every workspace package, `@cire/*` included, is versioned
- **the observability plan** for every new service, route or service function — which error paths use `Effect.logError` and any new secret field for the redaction list; which functions get `Effect.withSpan("<domain>.<operation>")` (on osn-api and cire-api these join Cloudflare's trace, beside its own D1 and outbound `fetch` spans); which counters or histograms join the owning `metrics.ts`, named `{namespace}.{domain}.{subject}.{measurement}` with a bounded string-literal attribute type — never a user, request or event id. `wiki/shared/observability/overview.md` holds the rules.

**Work too big for one pull request is split into phases**: a `## Phases` list in `NEW-FEAT.md`, one line each, naming what the phase delivers and the pull request it opens. This branch plans, attacks and builds the first unfinished phase only. The session that finishes it hands off and stops (`AGENTS.md` §How work runs, One phase per session); the next session cuts the next phase's branch with its own `new-feat` run, from `HANDOFF-<feature>.md`. A feature with open scope goes to `orchestrate` Step 00 instead.

## Step 3 — Attack the plan before building on it

Invoke the `stress-plan` skill with the path to `NEW-FEAT.md`. It hands the plan
to a second model in a fresh context. Every finding is fixed in the plan,
rejected in writing only when you can name the fact it got wrong, or escalated
to the owner when its facts stand and the choice is theirs. Ask an escalation,
or any question this plan puts to the owner, with the `AskUserQuestion` tool
while they are in the session, and quote each answer under `## Decided`
(`AGENTS.md` §How work runs). Implementation starts
when none is open and every escalation has an answer.

It decides for itself whether the plan is worth attacking — from the issue's
complexity first (3 or less is skipped unless it touches tokens, sessions, rate limits, step-up, recovery, OpenID Connect, authorisation and permissions, cookies, CSP, input rejection or crypto; above 3 never is), and for an
unrated issue from what the plan touches. Do not pre-empt that call; invoke it
and let it skip.

This is the one gate with no downstream equivalent. `prep-pr`'s reviews check the
code against the plan; nothing else checks the plan against the repo.

## Step 4 — Implement

While implementing, invoke the skill that already encodes the sub-task — UI, Cloudflare, `write-wiki` for any wiki edit. The routing table is `references/skills-routing.md`, which also says how to approach logic, a bug and open scope; when unsure whether one fits, invoke it — a wrong fit costs little.

See each test the plan writes before the code fail for the right reason, and commit it, before the code exists. Change one later only when the test is wrong or the plan has changed, never to get wrong code past it (`wiki/conventions/testing-patterns.md` §Changing a test).

## Finish

Summarise the issue and its status, the branch (and worktree path), the plan, and
what `stress-plan` found — how many findings, how many fixed, how many rejected
and the fact each got wrong, and how many escalated to the owner and their
answers. On PERSONAL, `cd` into the worktree before any implementation starts. When the owner says the pull request has merged, run `next-batch` §Claim step 5 over the `Claimed:` lines, and print its **Issues taken** reminder, before anything else. When the user is happy with the implementation, prompt: "Ready to prepare this branch for a PR? Run `/prep-pr` to validate changesets, run tests, get performance and security reviews, and push the branch."
