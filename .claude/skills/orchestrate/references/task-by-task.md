# A large phase, task by task (`orchestrate` Step 3)

Follow this file when your brief points you at it: you own one phase whose plan holds many independent tasks. You dispatch a fresh builder for each task and have each one reviewed, all on the one branch in the one worktree. You do not run `new-feat`: the issue, the branch and the plan already exist.

## Before the first task

1. Read the plan and its spec once. Where two tasks disagree, the spec decides.
2. Write `NEW-FEAT.md` in the worktree, opening with the branch, the `Issue:` line and `Compactions: 0` as `new-feat` shows. Then the plan's path; a `## Decided` list copied from the brief and the plan, each line naming who decided; the plan's list of failures to test and of branches an E2E flow reaches; and one line per task. Later steps read those parts. It is also your record after a compaction: trust it and `git log` over memory, and never dispatch a task it marks done.

## Each task, in order

Run one agent at a time in the worktree: two builders commit over each other, and a builder changes the tree under a reviewer.

1. **Record the base**: `git rev-parse HEAD`.
2. **Dispatch the builder.** `mechanic` when the plan leaves nothing to decide, `implementer` otherwise, and `designer` or `design-mechanic` for a task that changes how a screen looks (`pick-agent`). The brief opens with `TASK-BRANCH: <branch>` and gives the worktree, the plan's path and the task's number, the Global Constraints, what earlier tasks settled that the plan does not say, and these rules: build this task only; commit the failing tests before the code; do not push; do not run `new-feat`; do not write `NEW-FEAT.md`; start no subagents; and report the commits (the test commit by name), the checks run with their output, and any doubt. Point at the plan; do not paste it.
3. **Check the report yourself**: the commits exist, the tree is clean, the diff touches what the task names, and `git diff <test commit>..HEAD -- <test files>` removes or changes no assertion.
4. **Keep the test lock.** The first task that writes tests sets the `Locked tests:` line in `NEW-FEAT.md` (`wiki/conventions/testing-patterns.md` §Locked tests). It stays on that commit, since only the owner moves a lock; for later tasks the check in item 3 stands in for it. A test that turns out wrong goes to the owner.
5. **Dispatch the review** to `reviewer-light`, or to `reviewer` when the task touches the areas `stress-plan` Step 0 never skips. The brief gives `TASK-BRANCH: <branch>`, the worktree, the range as two commit SHAs (`HEAD` in a subagent's starting directory is `main`'s), the plan's path and the task's number, and the Global Constraints. Say that it is alone in the worktree and may run the task's check, and start nothing else there until it returns. Ask two things: does the diff do what the task says, no more and no less, and is the code sound? Never tell it what not to report.
6. **Close every finding.** Send the findings to the same builder with `SendMessage`, then have the new commits reviewed. A finding you can show is wrong goes into `NEW-FEAT.md` with the fact that shows it. After three rounds, check the plan. If the plan is right, give the open findings to one fresh `implementer`; if a real one is still open after that, return `NEEDS INPUT`.
7. **Record it** in `NEW-FEAT.md`: the task, its commits and the review's result, and under `## Decided` any choice you made, with its reason.

Go straight on to the next task. Otherwise stop with `NEEDS INPUT` only for a choice that belongs to the owner, or for a plan so wrong that every way on is a guess.

## After the last task

Dispatch `reviewer` over the whole branch against its plan, for what no single task shows: tasks that do not fit together, a requirement nobody built, the same helper written twice. Its brief gives `TASK-BRANCH: <branch>`, the worktree, the range from the merge base to the head as two SHAs, the plan and the spec, and says that it is alone. Send everything it finds to one builder, then have those commits reviewed once; what is still open goes in your report.

Report as your brief asks. Do not push and do not open a pull request: the session that dispatched you runs `prep-pr` once, over the whole branch.
