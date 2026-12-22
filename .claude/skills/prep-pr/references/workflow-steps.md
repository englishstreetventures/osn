# The steps that need a repository, a network, or a person

These four live here to keep `SKILL.md` short. Each is a real part of preparing
a pull request, and none can run with no network, no package manager or nobody
to answer a question.

**Open this file when you reach the step, if its prerequisites are actually
available.** If they are not, the rule in `SKILL.md` still applies: do the
step's static equivalent, write the verdict into the report, and move on.

## Step 3 — Commit uncommitted changes

Run `git status --porcelain`.

If any uncommitted changes exist, group them into logical commits rather than staging everything at once:

1. Show the full list of changed/untracked files to the user.
2. Analyse the files and propose a grouping into logical commits — e.g. schema changes together, route changes together, frontend changes together, config/tooling separately. Each group should represent one coherent unit of work.
3. Present the proposed groupings and commit messages to the user and ask them to confirm, adjust, or add files to a group.
4. Once confirmed, stage and commit each group in order.

If the user prefers to set the work aside instead, make a WIP commit. Never run bare `git stash`/`git stash pop` — the stash stack is shared with every other worktree of this repo, so a pop can take someone else's work.

If you were told not to commit, or there is no user to confirm a grouping, leave the tree as it is, record the uncommitted files in the report, and continue. Your own report and PR-body files are expected to be uncommitted and are never grouped into a commit.

---

## Step 5 — Check for unrelated changes

Review the changed workspaces list. If changes span multiple clearly unrelated domains (e.g. backend package changes mixed with an unrelated frontend feature, or infra changes bundled with feature work), present the concern to the user:

"These workspaces appear unrelated: [list]. Would you like to isolate any of them into a separate PR before pushing?"

Proceed when the user confirms the scope is intentional or agrees to split the work.

---

## Step 7 — File the findings as issues

### Findings fixed on this branch

Do not close its issue by hand, and do not edit a checkbox. Put a bare `Closes englishstreetventures/osn-tracker#<n>` line in the PR body (Step 8, `write-pr`) and let the merge close it.

If the finding predates this branch it already has an issue — find it by ID, since the ID leads the title:

```bash
gh issue list --repo englishstreetventures/osn-tracker --search "S-M1 in:title" --state open
```

If a fixed finding has no issue, file one in the tracker before the PR opens (Step 7), so the merge closes it and the issue keeps the record the public body cannot. **Never delete an issue** — `wiki/conventions/review-findings.md` keeps the history.

### Planned work completed by this branch

Find its issue in the public repo and add it to the `Closes #N` list in Step 8. Same rule: no checkbox edits, no deletions.

```bash
gh issue list --repo englishstreetventures/osn --search "<keywords>" --state open
```

### Up Next

No longer a file to prune. Move the issue's **Status** field in the **OSN Platform** project — `Done` is set by the merge, so the only manual move here is promoting what this branch unblocked. Surface 2–3 candidates to the user and let them decide; do not move anything unasked.

### Docs

**Invoke the `write-wiki` skill before writing any page under `wiki/`.** It holds the vault's core Obsidian/GitHub syntax (loading `obsidian:obsidian-markdown` only for embeds, block IDs, `.base`, `.canvas` or mermaid note links), edit-in-worktree rules, frontmatter, and measured-number formatting.

Two things to check, both in the same PR as the code:

- **`AGENTS.md`** — only if this branch adds a pattern, package, convention or architectural decision a future session needs. Reusable context, not noise.
- **The wiki page for every system this branch changes.** A modified system means an updated page; a new one means a new page, linked from at least two existing pages and `wiki/index.md`. The `write-wiki` skill holds the frontmatter and linking requirements — follow them there rather than repeating them here.

**Then check the links you just wrote resolve.** `mcp__obsidian-wiki__find_broken_links` indexes `main` and cannot see this branch, so check locally with `bun scripts/check-wikilinks.ts` — `references/wikilink-check.md` says what its output means.

Commit any doc updates with the message: `docs: update wiki for <branch-summary>`.

Report the issues opened and the issue numbers this branch closes — Step 8 needs both.

---

## Step 9 — Push and open the PR

Once `retro` has committed the card and its block is the last thing in the body file (`SKILL.md` Step 9), run `git push -u origin HEAD`, then open the PR **against `$BASE` from Step 0**, not against `main`, with `write-pr` Step 6's REST command: `base` is `$BASE`, the title and the body file are `write-pr`'s, and `-F draft=true` is added when `SKILL.md` Step 9 says the pull request waits on the owner. Then run that step's closes check.

With no network or no `gh`, record that the PR was not opened, name the base it should target, and leave the body file in place. That is a complete run.

### After opening

Confirm the base and the draft state actually took:

```bash
gh api repos/englishstreetventures/osn/pulls/<n> --jq '"\(.head.ref) -> \(.base.ref), draft: \(.draft)"'
```

A stacked PR showing `main` as its base is not stacked — fix it with `gh api -X PATCH repos/englishstreetventures/osn/pulls/<n> -f base=<parent-branch>` rather than in the web UI.

### Register the stack

Only when `$BASE` is not `main`. A correct base gives a correct diff; it does not make GitHub render a stack, which is a separate object.

```bash
gh stack link <bottom-pr> [<middle-pr> …] <this-pr>   # bottom to top
gh stack checkout <stack-number>                       # confirm
```

Why `checkout` and not `view` confirms it, and what to do with no network: `references/registering-a-stack.md`.

### Publish the evidence (PR Artifacts tab)

Once open (and again after any later push), publish long evidence the body cannot hold whole (`write-pr` `references/artifacts.md`): `e2e-results`, `measurements`, or `screens`. Never publish any artifact on a branch that fixes or leaves open a tracker finding (or stacks on/under one), and never publish a review report or numbers from one. If Step 7 files a tracker finding after artifacts went up, delete them immediately (`gh api -X DELETE`). When none of the three applies or there is no network, publish nothing and say so in the report.

Report the PR number, its base branch, whether it is a draft and what it waits on, whether the stack is registered, the artifacts published (or why none), the issues it closes, and any close it could not make.
