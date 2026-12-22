# Workflow-script stages (`orchestrate` Step 3)

Open this file only when running a task through a Workflow script whose builder subagent has no `Agent` tool.

Because the builder cannot dispatch `stress-plan`'s `attacker` or `prep-pr`'s `reviewer` agents, the Workflow script runs those passes as separate stages with their definitions set, and splits the builder around them. Each builder stage picks up from the worktree's `NEW-FEAT.md` and carries `TASK-BRANCH: <branch>` on its first line:

1. The builder runs `new-feat` up to Step 3 and returns once `NEW-FEAT.md` holds the plan.
2. An `attacker` stage attacks `NEW-FEAT.md` with `stress-plan` Step 2's prompt.
3. The builder writes that report to `PLAN-REVIEW.md`, closes each finding (`stress-plan` Step 3), builds, and runs `prep-pr` Steps 0–5 without dispatching Step 4's review. It returns the `review-scope` verdict, head SHA, and diff-base SHA. On `trivial`, it runs gates inline and skips to stage 6.
4. A `reviewer` stage (full tier) or `reviewer-light` stage (light tier or `trivial-tests`) runs `review-tests` as `prep-pr` Step 4 dispatches it: on the full tier (unless `trivial-tests`), in an isolation worktree (`opts.isolation: 'worktree'`) with the five-item brief from `prep-pr/references/worktree-review.md`; otherwise alone in the task's worktree.
5. `reviewer` stages run Step 6's lenses in parallel with stage 4 (not alone in the task's worktree), passing `effort: xhigh` only to `review-security` on the full tier. `trivial-tests` calls for none.
6. If stage 4 ran in an isolation worktree, the builder copies its `TEST-REVIEW.md` and removes that worktree/branch (`prep-pr/references/worktree-review.md`). It then writes missing tests, runs any `unmeasured` design checks, fixes every in-scope finding, and runs `prep-pr` from Step 7 through opening the PR.

On the light tier there is no stage 2, stage 4 is the one combined `reviewer-light` pass, and stage 5 does not run. Each builder brief names the passes that run outside it; Step 4 runs mechanical checks and moves the board card without re-running `prep-pr`.
