---
name: analyse-sessions
description: Use when reading the session-performance cards to find where agent effort is going — running the report over `.claude/metrics/`, interpreting it without the known traps that turn a number read out of context into a wrong finding, and reporting what is actually supported. Also the step before proposing any change to how work is dispatched.
---

Analyse the session cards for `$ARGUMENTS`. If it is empty, analyse the whole
corpus.

## What this run must produce

A short written answer naming, for every claim: the number, the sample size it
rests on, and what would have to be true for it to be wrong. Nothing else
counts as an analysis — a table restated in prose is not one.

Never end with a recommendation the data does not carry. "The corpus cannot
answer this yet" is a complete and frequently correct result.

## Why the order below matters

This data has already produced two confident findings that were both wrong, and
both were wrong the same way: a number read without the context that gives it
meaning.

- `cire/host` "spends 62% of its tokens before the first edit — worst in the
  repository". It reads 5% once the metric stops treating an unobserved edit as
  100% exploration. The ranking had been sorted by which branches happened not
  to use the `Edit` tool.
- "Dependency pull requests are 55% of spend for 2 source lines, so batch
  them." Nine of twelve contained a **major** version bump, the isolated majors
  already cost under $6 each, and the discipline being criticised was the
  reason they were cheap.

Both would have been caught by the steps below, in this order.

## Step 0 — Coverage first, before you look at anything else

```bash
bun run --cwd tools/pr-metrics report -- --coverage   # or --json for a consumer
```

Read three things off it and write them down before continuing:

| Read | Because |
|---|---|
| How many cards | A single-digit sample supports no trend at all |
| How many are `confirmed` | Unconfirmed ratings were made by backfill or after the work began, so they may have been fitted to the cost, and every difficulty comparison excludes them |
| What share is `at-open` | Those cards are missing review-cycle cost. A remote session's container dies with its transcripts, so its cards stay `at-open` forever and the corpus under-reports |

If nothing is rated, say so at the top of your answer. Most of the interesting
questions are unanswerable without it, and offering the answerable ones as
though they were the whole picture is how a partial view becomes a wrong one.

## Step 1 — Run what you need, not everything

```bash
bun run --cwd tools/pr-metrics report                  # all nine analyses
bun run --cwd tools/pr-metrics report -- --waste       # one of them
bun run --cwd tools/pr-metrics report -- --json        # structured, for an agent
```

`--json` carries each table's `note` alongside its rows. **The note is not
decoration** — it holds the exclusions. A consumer that reads only rows will
state a ranking's conclusion without its "18 cards excluded" qualifier, which
is precisely the `cire/host` failure repeated by a different route.

For a question the nine do not cover, `tools/pr-metrics/queries.sql` is the
same data in SQL — but DuckDB is local-only, so never assume it in a remote
session.

## The six traps

**1. Never call spend "waste" without the declared complexity.** These two look
identical in every column except one:

| Diff | Declared | Spend | What it is |
|---|---|---|---|
| Small | Low | High | Waste — worth acting on |
| Small | **High** | High | A hard problem that ended in a one-line fix — leave it alone |

Unrated work supports neither reading. Say "unrated, so I cannot tell" rather
than defaulting to the accusation.

**2. Median, never mean, and never a share whose denominator might be
unknown.** The per-pull-request distributions are severely right-skewed —
median 3.6M tokens against a mean of 15.4M and a maximum of 92.7M. A mean
describes the largest two or three pull requests and invents month-over-month
growth that is not there. `explore_share` is `null` when no edit was observed;
exclude those cards and report how many you excluded.

**3. Classify before aggregating.** "Dependency PR" is not one thing. Check
what actually changed rather than trusting the branch name:

```bash
gh pr diff 882 --repo englishstreetventures/osn --patch | grep -E '^[+-]\s*"[^"]+":\s*"[\^~]?[0-9]'
```

A major bump legitimately costs more than a patch sweep. The same applies to
any grouping you are about to average over — docs, tests and generated files
are already separate buckets in the card for this reason.

**4. Correlation is not the finding.** Session count tracks cost almost
perfectly (1–2 sessions ≈ $3 per pull request, 5–7 ≈ $32). Harder work also
takes more sessions, so the number alone does not say restarts are wasteful.
Look for the discriminator — here, how many hit a compaction: if few did, most
restarts were not forced by context exhaustion, and *that* is the finding.

**5. A before-and-after split is not an experiment.** `report -- --split-at
<commit>` compares cards whose sessions all ran before a commit landed with
those all after. Everything else that changed in that window changed too: the
mix of work, the models, the person briefing. Name the other commits to
`.claude/agents` and `.claude/skills` in the window, and say the result is
suggestive unless the change was the only one.

**6. The review acted-on rate measures what changed, not finding quality.**
`prep-pr` fixes every in-scope finding, so a weak finding is changed as surely
as a strong one. A tests finding also counts as acted on when a test importing
its file landed, and the control cannot count that way, so read the report's
**by line** rate (`acted_on_paired - acted_on_paired_by_test`) against
`control_changed`, never `acted_on_paired` alone. Only tests and docs findings
are counted, and `review` is `null` on every card written before the field
existed.

## Step 2 — Report

For each claim: the number, the sample it rests on, the exclusions, and the
one thing that would overturn it. Rank by what is actionable, not by what is
surprising.

Where the data supports a change to how work is dispatched, hand it to
`pick-agent` rather than deciding here — this skill measures, that one chooses.

## What consumes this

`wiki/conventions/session-metrics.md` holds the schema and the reasoning
behind every field. `tools/pr-metrics/README.md` has the commands. Cards are
written by the **`retro`** skill, which `prep-pr` runs before its first push,
and — for a branch whose retro never ran — by the `SessionEnd` hook,
whose `--if-absent` run never overwrites one `retro` committed.

`retro` is the per-session counterpart of this skill: it reads **one** card and
may propose a change to one artefact. Only this skill reads the corpus, so only
this skill can say a trend exists. A retro finding that recurs across branches
arrives here as a question, not as a conclusion.
