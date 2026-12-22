# A large phase, task by task (`orchestrate` Step 3)

Follow this file when your brief points you at it: you own one phase whose plan holds many independent tasks. You dispatch a fresh builder for each task and have each one reviewed, all on the one branch in the one worktree. You do not run `new-feat`: the issue, the branch and the plan already exist.

## Before the first task

1. Read the plan and its spec once. Where two tasks disagree, the spec decides.
2. Write `NEW-FEAT.md` in the worktree, opening with the branch and the `Issue:` line as `new-feat` shows, then the plan's path and one line per task. It is your record after a compaction: trust it and `git log` over memory, and never dispatch a task it marks done.

## Each task, in order

Run one builder at a time: two in one worktree commit over each other.

1. **Record the base**: `git rev-parse HEAD`.
2. **Dispatch the builder.** `mechanic` when the plan leaves nothing to decide, `implementer` otherwise, and the two design agents for a task that changes how a screen looks (`pick-agent`). The brief opens with `TASK-BRANCH: <branch>` and gives the worktree, the plan's path and the task's number, the Global Constraints, what earlier tasks settled that the plan does not say, and these rules: build this task only, commit on the branch, do not push, do not run `new-feat`, start no subagents, and report the commits, the checks run with their output, and any doubt. Point at the plan; do not paste it.
3. **Check the report yourself**: the commits exist, the tree is clean, and the diff touches what the task names.
4. **Dispatch the review** to `reviewer-light`, or to `reviewer` when the task touches the areas `stress-plan` Step 0 never skips. Give it `TASK-BRANCH:`, the range `<base>..HEAD`, the plan's path and task number, and the Global Constraints. Ask two things: does the diff do what the task says, no more and no less, and is the code sound? Never tell it what not to report.
5. **Fix what it finds.** Send the findings to the same builder with `SendMessage`, then have the new commits reviewed. After three rounds on one task, stop and work out whether the plan is wrong.
6. **Record it** in `NEW-FEAT.md`: the task, its commits, the review's result, and any choice you made with its reason.

Go straight on to the next task. Stop with `NEEDS INPUT` only for a choice that belongs to the owner, or for a plan so wrong that every way on is a guess.

## After the last task

Dispatch `reviewer` over the whole branch against its plan, for what no single task shows: tasks that do not fit together, a requirement nobody built, the same helper written twice. Fix what it finds, then report as Step 3's hand-off asks. Do not push and do not open a pull request: `prep-pr` runs once, in Step 4.
