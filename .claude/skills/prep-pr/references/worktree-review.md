# Full-tier isolation worktree protocol (`prep-pr` Step 4)

Open this file only on the **full tier** when dispatching Step 4's `review-tests` agent in parallel with Step 6's lenses (`verdict` is not `trivial` or `trivial-tests`, Step 3 left no uncommitted work, and this session is not itself inside `.claude/worktrees/agent-`).

## Dispatching the isolated test reviewer

Dispatch `review-tests` with `isolation: "worktree"` in the same message as Step 6's lenses. Claude Code cuts that worktree from `origin/main` (not this branch) and keeps its git/file writes inside it. Include these five items in the brief, in order:

1. It runs in a worktree Claude Code made for it alone, and builds and runs tests there and nowhere else.
2. The commit to review: what `git rev-parse HEAD` prints in this worktree; its first command moves its worktree there (`reviewer.md`).
3. Then `bun install --frozen-lockfile` there, before any build.
4. The diff base commit: what `git rev-parse "$DIFF_BASE"` prints here (its branch has no `gh-merge-base`).
5. Write `TEST-REVIEW.md` at its own worktree's root, and end its final message with its worktree path and branch (`git rev-parse --show-toplevel`, `git branch --show-current`).

## Removing the worktree on handback

Remove the test review's worktree **as soon as the reviewer hands back**, before acting on any finding:

1. Take the path and branch from the Agent result's `worktreePath:` and `worktreeBranch:` lines (or from the end of the reviewer's final message if absent).
2. Copy its `TEST-REVIEW.md` to this worktree's root so the session-metrics card reads it.
3. Verify all four before removing: path is under `.claude/worktrees/agent-`, branch starts `worktree-agent-`, `git -C <path> rev-parse HEAD` equals the commit the brief named, and `git -C <path> status --porcelain --untracked-files=no` prints nothing. If any check disagrees, leave it and say so in the report.
4. Remove it:

```bash
git worktree remove --force <path>
git branch -D <branch>
```

A reviewer stopped by a usage limit has no closing `**Review complete.**` line: keep its worktree until the resumed reviewer finishes (Step 6).
