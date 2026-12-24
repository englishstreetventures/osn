# Adopting an open pull request (`orchestrate`)

Open this file only when asked to review and fix an existing open pull request ("review and fix PR #N", usually written by another tool or session). The `review-pr` skill holds the procedure; `orchestrate` changes around it as follows:

- **Step 1**: include the PR's head branch and repository, the issue it closes, and its worktree (`git worktree list | grep -F "[<branch>]"`).
- **The claim**: the open PR already holds its issue in `next-batch` §Claim's terms; the owner's request lets you take it. Write `claimed: <repo>#<n> item <item> from <Status name> <option id> held "<Held by value>" (adopting PR #N at the owner's request)` and leave/move the card to In Review. Leave its Held by as it is. If Held by carries another session's ref, send that session the question in `next-batch` §Message the holder yourself, before anything touches the branch, and put what came back in the Step 3 brief: the dispatched agent sends nothing. If the issue is In Progress and you did not move it there, another session may be working on it — ask the owner, with that session's reply in the question.
- **Step 2 is skipped**: use the branch's existing worktree; `review-pr` makes one only when none exists, and then this run owns it.
- **Step 3**: dispatch an `implementer` (or `designer` for visual changes) to invoke `review-pr` on PR #N in that worktree, not `new-feat`. The PR already exists, so the hand-off pushes and rewrites the body itself, then stops and reports; CI waiting stays with Step 5.
- **Step 4**: `review-pr` has already run `prep-pr`'s gates, reviews, and body rewrite. Run mechanical checks and read the diff/report; do not run `prep-pr` again (Step 9 would open a second PR).
- **Step 5**: leave the worktree to the merge desk when it is running (`SKILL.md` Step 5); otherwise remove it only if this run created it; name any pre-existing worktree in the closing summary.
