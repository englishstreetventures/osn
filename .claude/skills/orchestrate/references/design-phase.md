# Writing the spec and the plan (`orchestrate` Step 00)

Open this file when a feature needs a spec, or when a phase's plan has to be written. `SKILL.md` Step 00 says when each is written and who approves it; this file says how.

## The spec

The spec records what the owner wants and why, before anyone plans how to build it. **No worktree, no plan and no code exists until the owner has approved it.**

1. **Read first.** Read the wiki pages, the code and the issues the idea touches until you can say how that part works today and what the change would touch. Never ask what the repository already answers, and never reopen what the owner has already decided.
2. **Say back what you understood**: what they want, who it is for and why, plus anything you found that changes the request, such as a constraint, a conflict or a cheaper way. Ask why they want it if they have not said.
3. **Ask only what changes the result.** A question whose answer would not change what gets built is your call: make it and say so. Ask through `AskUserQuestion` (`AGENTS.md` §How work runs) once the choices can be named, the recommended option first with what it costs. While you do not yet know what they want, ask one open question in chat instead.
4. **Put two or three approaches to the owner**, each with its trade-off, and recommend one. With only one sensible way, say why the others do not fit.
5. **Write the spec** to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`: the goal and who it serves, what is out of scope, the chosen approach and why, the design itself (data, interfaces, screens, errors), how it will be tested, and each decision with the owner's words. Match its length to the work. Leave no "TBD".
6. **Read it back once** for contradictions, for a sentence with two readings, and for scope that belongs to another feature. Fix what you find.
7. **Ask the owner to approve the file**, by path. A change they ask for goes into the file, and they approve it again.

A feature that spans independent subsystems becomes one spec per subsystem. Those are the phases.

## Committing the spec and the plans

No worktree exists while these files are written, so they start untracked in `main/`, and a worktree cut from `origin/main` does not hold them. As soon as Step 2 cuts phase 1's worktree, **move** the spec, phase 1's plan and the outlines into it and commit them as the branch's first commit. Move, never copy: an untracked file left in `main/` makes the next `merge --ff-only` there refuse once the branch has merged.

A later phase's full plan goes the same way, as the first commit of its own branch. When it was written over an outline that `main` already tracks, put the outline back with `git -C /Users/ac/.work/osn.git/main restore <path>` once the full plan is committed.

## The plan

One plan per phase, at `docs/superpowers/plans/YYYY-MM-DD-<name>.md`. Its reader is an agent that has seen neither the spec's conversation nor this codebase. It can write good code once it knows the interface and the test; it cannot know what was decided. Write down the decisions and nothing else.

The file opens with:

- **Goal**, in one sentence, and **Spec**, by path
- **Global Constraints**: the rules every task obeys, one line each, with exact values copied from the spec
- **Files**: each one created or changed, and what it is responsible for
- **Not covered by the spec**: the inputs and failures it implies but does not mention that are most likely to reach a user. Each gets a test in the task that owns the code

Then everything on the list in `new-feat` Step 2 (§The plan) that applies to this phase. Read the list there: a large phase never runs `new-feat`, so nothing asks for a missing item later.

Then the tasks. A task is the smallest piece that has its own test and that a reviewer could turn down while passing its neighbour; setup and docs go inside the task that needs them. Each one holds:

- **Files**, by exact path
- **Consumes** and **Produces**: the names and signatures it takes from earlier tasks and leaves for later ones. Its builder may see no other task
- **Steps**, as checkboxes, one action each: write the failing test (its name and assertions, with the spec's values), run it and see it fail, commit the test, write the code (its signature and file; a body only when the signature and test leave the algorithm open), run it and see it pass, commit the code. The test's own commit is what the test lock names. What gets a test, and which kind: `wiki/conventions/testing-patterns.md` §What to test, and when
- **Check**: the command to run and the output that means it passed

Before handing the plan on, read the spec again beside it: every requirement has a task, every name matches between tasks, no step leaves the builder to guess ("handle edge cases" decides nothing), and the plan has not grown into the program written out in full.

Some committed plans open with a line that requires a `superpowers` skill. Leave that line out of a new plan. In an old one it means `references/task-by-task.md` for a large phase, and `new-feat` otherwise.
