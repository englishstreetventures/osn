# @tools/pr-metrics

Builds a **session-performance card** for a branch: what the agent session that
produced a pull request cost, what it changed, and how much steering it needed.
Writes one JSON file per pull request to `.claude/metrics/<branch-slug>.json`, or
`<branch-slug>-<pr>.json` when an earlier pull request already used the branch
name.

```bash
bun run --cwd tools/pr-metrics card                          # current branch
bun run --cwd tools/pr-metrics card -- --pr 908 --issue 895
bun run --cwd tools/pr-metrics card -- --format markdown     # the PR-body block
bun run --cwd tools/pr-metrics backfill -- --dry-run         # merged PRs, retroactively
bun run --cwd tools/pr-metrics report                        # read the cards back
bun run --cwd tools/pr-metrics report -- --waste             # just one analysis
bun run --cwd tools/pr-metrics report -- --json              # structured, for an agent
bun run --cwd tools/pr-metrics report -- --split-at <commit>  # cards before and after a change
```

`report` needs nothing installed and runs in every environment, including a
remote session — which `queries.sql` cannot, since no `duckdb` npm package
ships a binary and a cloud container has no `brew`. SQL stays for ad-hoc local
questions.

| Flag                                                | Default                        |
| --------------------------------------------------- | ------------------------------ |
| `--branch`                                          | Current branch. Refuses `main` |
| `--base`                                            | `origin/main`                  |
| `--sessions-dir`                                    | `~/.claude/projects`           |
| `--out-dir`                                         | `.claude/metrics`              |
| `--pr`, `--issue`, `--issue-type`, `--issue-labels` | Unset                          |
| `--resolve-issue`                                   | Off — see below                |
| `--complexity`, `--complexity-method`               | Unset                          |
| `--phase`                                           | `at-open`                      |
| `--review-reports`                                  | `TEST-` and `DOCS-REVIEW.md`   |
| `--if-absent`                                       | Off — see below                |

## Who writes a card

The **`retro`** skill, once, in `prep-pr` Step 9, before the branch's first
push, so the card goes out with the work and the pull request runs CI once. No
pull request exists yet, so it passes `--issue` and `--issue-labels` for the
branch's issue, and the card's `pr.number` stays null until a later run or
`backfill` writes it; `backfill` counts a card that names no pull request, on
the same branch, as that pull request's, and keeps its review counts and
rating. On a branch whose pull request is already open, `retro` runs
`card -- --resolve-issue`, which asks `gh` for the pull request, names the
issue the branch was cut for — the branch's `NEW-FEAT.md` when it names one of
the pull request's links, else the first `Closes` line of the body — and
declares the sum of the `complexity:` ratings of every issue in this
repository the pull request closes or, when it links none here, of the tracker
issues it closes; from a tracker issue it keeps that pair of labels and nothing
else. It commits the JSON with the branch. The
rules, and what they do to the comparison of spend against difficulty, are in
`wiki/conventions/session-metrics.md` §Which issue a card names, and what it
divides by.

The `SessionEnd` hook in `.claude/settings.json` (which runs an installed copy of
this package where there is one, `wiki/conventions/agent-tooling.md` §The
installed copy) is a fallback for a branch
whose retro never ran, and it passes **`--if-absent`**: it writes a card where
none exists and exits without touching one that does. Unguarded it would
overwrite `retro`'s card with an identity-less one — no pull request, no issue,
no `complexity.declared` — into a working tree nobody is watching at session
end, and the result would sit in the corpus looking complete while answering
none of the questions the cards exist for.

Neither writes over a card that names another pull request. Transcripts are
joined by branch name alone, so on a branch name an earlier pull request used,
the earlier merge separates the two: the later card is `<branch-slug>-<pr>.json`
and holds only the records after that merge. Where the merge time is unknown,
or the earlier pull request closed without merging, `card` writes nothing,
renders nothing and exits 1.

`backfill` is the third writer and is retrospective: merged pull requests that
predate cards, or whose card was never written. It splits a reused branch name
the same way, and skips a pull request it cannot place rather than writing it.

## Read this before changing it

**`wiki/conventions/session-metrics.md`** is the reference: the field-by-field
schema, why the card holds exactly one scalar judgement, the two fields that
name a cause rather than a cost, and the DuckDB queries that read the cards back.
(In Obsidian: [[session-metrics]].)

The one rule worth repeating here, because it is the thing most likely to get
broken by a well-meaning change: **do not add a computed complexity score.**
`complexity.declared` comes from a human labelling the issue before work starts,
and it is the only judgement in the file. Everything else is raw. A score
blended from diff size cannot separate a wasteful PR from a hard debug that
ended in a one-line fix, and folding the two together makes the metric punish
the hardest legitimate work in the repository.

## Three rules the metrics depend on

**An edit is not only an `Edit` call.** Agents here are told to change files
with `sed`, heredocs and short scripts, so `isFileWritingCommand` counts shell
writes too — conservatively, because a false positive moves the first-edit
boundary too early and under-reports exploration.

**An unobserved boundary is `null`.** A session that never shows an edit banks
nothing and every ranking drops it. Reporting 100% instead once made
`cire/host` look like the worst-mapped package in the repository at 62%; it
reads 5% correctly. "We did not see the boundary" and "all of it was
exploration" are different claims.

**A re-run that learns nothing writes nothing.** `generated_at` records when a
run happened, not a fact about the pull request, so on settled work it is the
one field a second run moves. Both writers compare the new card against the one
on disk with that timestamp substituted in, and leave the file untouched when
nothing else differs — otherwise a backfill over a hundred pull requests buries
the handful that changed under a hundred one-line timestamp diffs. The date on a
card therefore means the run that last learned something about it.

And in the reports: **median, never mean.** These distributions are severely
right-skewed — median 3.6M tokens against a mean of 15.4M and a maximum of
92.7M across the first 34 cards.

## Layout

| Path                            | What                                                                                                                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                      | Pure aggregation functions, the `<details>` renderer, and the CLI under `import.meta.main`                                                                                                                                   |
| `format.ts`                     | `compactTokens` and `humanDuration`. Imports nothing, so a browser can reach it — `index.ts` cannot be imported from one, because its `node:fs` throws under Vite                                                            |
| `report.ts`                     | The `report` subcommand's analyses. Reaches no Node builtin at module scope, so a browser can import it: `node:fs` and the one value it needs from `index.ts` are both `require`d lazily, inside the functions that use them |
| `backfill.ts`                   | Cards for pull requests that merged before cards existed                                                                                                                                                                     |
| `queries.sql`                   | The nine DuckDB queries worth having                                                                                                                                                                                         |
| `tests/render.test.ts`          | The `<details>` block — including that it contributes no `##` heading                                                                                                                                                        |
| `tests/pr-metrics.test.ts`      | The pure functions, against synthetic records                                                                                                                                                                                |
| `tests/pr-metrics.cli.test.ts`  | The real script as a subprocess, against a throwaway git repo and a fake `~/.claude/projects`                                                                                                                                |
| `tests/dispatch-branch.test.ts` | `TASK-BRANCH:` marker resolution, for `Agent` dispatches and for the agents a Workflow run starts, the readers that consult it, and the dedupe                                                                               |
| `tests/backfill.test.ts`        | `backfill.ts` as a subprocess, against a stubbed `gh` on `PATH`                                                                                                                                                              |
| `tests/issue-identity.test.ts`  | Which issue a card names and what it divides by: `selectIssues`, `issuesToRate`, `decideComplexity`, and the filter that keeps only a tracker issue's `complexity:` pair                                                     |
| `tests/report.test.ts`          | The `report` subcommand's analyses                                                                                                                                                                                           |
| `tests/queries-schema.test.ts`  | That `queries.sql` declares every field a card carries, with a type that holds its value. Needs no DuckDB                                                                                                                    |

The CLI test earns its keep: subagent spend lives in a
`<session-id>/subagents/*.jsonl` sibling of the main transcript, and a collector
that globs only the top level under-reports every delegated task. No unit test
over pre-parsed records can catch that.
