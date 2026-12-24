---
title: GitHub Issues setup (repos, labels, Project)
tags: [runbooks, process, issues]
related:
  - "[[review-findings]]"
  - "[[agent-tooling]]"
  - "[[index]]"
last-reviewed: 2026-12-22
---

# GitHub Issues setup (repos, labels, Project)

One-off setup for the move off `wiki/TODO.md`. Written down so it can be redone
— on a fork, after an org rename, or when a label set drifts.

Two repos and one Project:

| Thing | What it holds |
|---|---|
| `englishstreetventures/osn` (public) | Feature work, bugs, ops, docs, schema |
| `englishstreetventures/osn-tracker` (private) | Every security, performance and compliance finding |
| `OSN Platform` (org Project, **private**) | Both repos' issues in one board |

Findings are split off because `englishstreetventures/osn` is public and an open finding is a
disclosure. A public issue or pull request carries a tracker issue only as a
bare reference to a private tracker issue — see
[[review-findings#Where a finding ID may appear]].

## 1. Token scopes

```bash
gh auth status
```

`project` and `read:project` are not in the default `gh` scope set. Without
them every `gh project` command fails with
`your authentication token is missing required scopes`.

```bash
gh auth refresh -h github.com -s project -s read:project
gh project list --owner englishstreetventures   # must not error
```

## 2. Private tracker repo

```bash
gh repo create englishstreetventures/osn-tracker --private \
  --description "Private tracker for OSN security, performance and compliance findings"
```

The issue form for findings lives at `.github/tracker/ISSUE_TEMPLATE/` in this
repo and is copied across on first setup — it is kept here so it is reviewed
with everything else, but GitHub only reads a form from the repo it serves.

```bash
gh api repos/englishstreetventures/osn-tracker/contents/.github/ISSUE_TEMPLATE/review-finding.yml \
  -X PUT -f message="chore: add the review-finding form" \
  -f content="$(base64 -i .github/tracker/ISSUE_TEMPLATE/review-finding.yml)"
```

## 3. Labels

```bash
./scripts/todo-to-issues/labels.sh
```

25 labels per repo: 6 `product:`, 6 `area:`, 5 `severity:`, 6 `complexity:`,
`epic`, and `needs:decision`. The script uses `--force`, so re-running it is how a colour
or description is changed. Every issue carries exactly one `product:` and at
most one `area:`; only a finding carries a `severity:`, taken from the tier
letter in its ID. The migration enforced that with a gate over its manifest;
now that issues are filed by hand, the `write-issue` skill carries the rule.

A `complexity:` rating — `1`, `2`, `3`, `5` or `8` — is declared **before**
work starts, by the `write-issue` skill when the issue is filed (or by `/new-feat` for an unrated issue it picks up), through the `rate-complexity` skill, which picks
a number from the issue body alone and applies it without asking the owner, who has delegated that approval.
The timing carries the whole value: the rating is the denominator every
session-metrics query divides spend by, and one made at pull-request time, with
a token total on screen, gets talked into agreeing with whatever the work cost.
`complexity:unconfirmed` marks a rating that cannot serve as a denominator: one
made by backfilling issues that predate the label, or after the work had begun.
See `wiki/conventions/session-metrics.md`.

`needs:decision` is the one label that says nothing about what an issue *is*.
It is a state: the next step needs a choice only the repo owner can make. It
combines with any product, area or severity, and it is the mechanism that keeps
one open question from stalling a backlog — see
`wiki/conventions/review-findings.md` for what the body must say before the
label goes on.

**There is no `area:feature`.** An issue with no `area:` is ordinary product
work, and its type already says `Feature` — a label repeating it would be a
second thing to keep in step for no gain. The label existed on the first run
and was deleted from both repos, which removed it from every issue carrying
it.

## 4. Issue types

Types are an org-level field, separate from labels: a label says which area an
item belongs to, a type says what kind of work it is, and a Project can group
and filter on it. `englishstreetventures` uses the three GitHub creates by default.

```bash
gh api orgs/englishstreetventures/issue-types --jq '.[] | "\(.id)  \(.name)"'
```

| Type | What gets it |
|---|---|
| `Bug` | An `S-*` or `P-*` finding — something behaves wrongly and wants fixing |
| `Feature` | New capability, and product work generally — everything carrying no `area:` label |
| `Task` | The rest: compliance items, ops, schema, docs, epics, and any finding at `severity:info`, which records an observation and asks for no fix |

The `write-issue` skill follows that mapping whenever an agent files an issue.

Epics take `Task` because a custom `Epic` type would need the `admin:org`
scope, and `gh auth refresh` cannot be run by an agent. The `epic` label is
what distinguishes them; add the type later if the scope is ever granted.

Setting a type on an issue that already exists:

```bash
gh issue edit 450 --repo englishstreetventures/osn --type Task
```

The migration set a type on every issue it created, so nothing is outstanding.
To find any that were filed since without one:

```bash
gh issue list --repo englishstreetventures/osn --state all --limit 2000 \
  --json number,title,issueType --jq '.[] | select(.issueType == null) | "\(.number)  \(.title)"'
```

## 5. The Project

```bash
gh project create --owner englishstreetventures --title "OSN Platform"
gh project list --owner englishstreetventures   # note the number, $N below
```

> **Check the visibility before adding a single tracker issue.** A public
> Project lists the titles of every issue in it, including the private ones —
> the whole disclosure the tracker repo exists to prevent. Ours came out
> private, but `gh project create` has no `--visibility` flag to force it, so
> read it back rather than assume:
>
> ```bash
> gh project view $N --owner englishstreetventures --format json --jq '.public'   # must be false
> ```
>
> If it says `true`, fix it first: `gh project edit $N --owner englishstreetventures --visibility PRIVATE`.

A new Project already has a **Status** field, with options Todo / In Progress /
Done. Creating a second one called "Status" is allowed and unhelpful — the board
groups by the built-in one. Rewrite its options in place instead. Get the field
id, then run the mutation:

```bash
gh project field-list $N --owner englishstreetventures --format json \
  --jq '.fields[] | select(.name == "Status") | .id'     # PVTSSF_…

gh api graphql -F field=PVTSSF_… -f query='
mutation($field: ID!) {
  updateProjectV2Field(input: { fieldId: $field, singleSelectOptions: [
    { name: "Backlog",     color: GRAY,   description: "Filed, not scheduled" }
    { name: "Up Next",     color: BLUE,   description: "Scheduled for the current push" }
    { name: "In Progress", color: YELLOW, description: "Someone is working on it" }
    { name: "In Review",   color: PURPLE, description: "PR open, awaiting review" }
    { name: "Blocked",     color: RED,    description: "Waiting on something outside the work" }
    { name: "Done",        color: GREEN,  description: "Merged or closed" }
  ]}) { projectV2Field { ... on ProjectV2SingleSelectField { name options { name } } } }
}'
```

`singleSelectOptions` replaces the whole list, so name every option you want to
keep. An option dropped here is cleared from every item that held it.

**In Progress and In Review are a claim.** A session sets In Progress when it
starts building an issue and In Review when the pull request opens, and no
session starts work on an item in either. Several sessions run as the same
GitHub user, so an assignee cannot carry the claim; the Status can, because the
owner reads the board by it. The check and the commands are in
`.claude/skills/next-batch/SKILL.md` §Claim, and `orchestrate` and `new-feat`
run it. Nobody sets Done by hand: merging closes the issue, and a closed issue's
card moves to Done. A merge closes only the issues its `Closes` lines name, so
the pull request that finishes an issue earlier ones marked `Part of` writes
`Closes` (`write-pr` §Issues), and after a merge that left a `Part of` issue
open, `next-batch` §Claim step 5 reads its **Done when** against `main`: every
item met, the session closes it with a comment saying where each landed; items
left, it puts the card back with a comment listing them.

**Held by and Last touched say whose claim it is.** The owner runs sessions
under three Claude accounts, and no account can see another's sessions, so the
Status alone cannot say which session holds a card. The same write that sets
In Progress sets both:

| Field | Id | Type | Value |
|---|---|---|---|
| Held by | `449016881` | text | `<account> · <machine> · <worktree> · <YYYY-MM-DD> · <session ref>`, for example `aniket · laptop · cire-retire-api · 2026-11-24 · 6323c0` |
| Last touched | `449016914` | date | the day of the last write to Held by or the Status: the claim, the move to In Review, a session carrying the work on, the card put back |

The account is `CLAUDE_ACCOUNT` from the `env` block of that account's
`settings.json` (`admin`, `aniket` or `personal`), `unknown` when it is unset;
the machine is `hostname -s`; the worktree is the directory the work will run
in, or `cloud` for a remote session; the session ref is the hex in brackets on
the first line of `ListAgents`' output, left off by a session that has no such
tool. The ref is how another session on the same account and machine finds the
holder to message it ([[agent-tooling#Messages between sessions]]). The main
session writes Held by at the claim, again when it opens the pull request, and
when it carries the work on from a handoff; a dispatched agent has no ref and
leaves a Held by that carries one as it is, and so does a session that adopts
another's pull request. Putting a card back clears Held by and sets
Last touched. `next-batch` Step 3 reads both: an In Progress card with no open
pull request, no worktree and no open task, untouched for three days, is stale.
A card with no Held by has an unknown holder, which on its own makes it neither
live nor stale. The Claims view in §7 lists the held cards by holder.

Each write is one PATCH with a JSON body on standard input (`--input -`); the
commands are in `.claude/skills/next-batch/SKILL.md` §Claim. Repeated
`-F 'fields[][id]=…'` pairs are refused with HTTP 422 once there are two of
them. A text field is cleared with `null`; an empty string is refused with
HTTP 400.

*Measured 2026-11-24 — PATCH on the osn#2491 card, each form tried and the card
read back with `gh api "orgs/englishstreetventures/projectsV2/1/items/<item>?fields=449016881"`*

The other fields are ordinary creates:

```bash
gh project field-create $N --owner englishstreetventures --name "Priority" \
  --data-type SINGLE_SELECT --single-select-options "P0,P1,P2,P3"
gh project field-create $N --owner englishstreetventures --name "Effort" \
  --data-type SINGLE_SELECT --single-select-options "XS,S,M,L,XL"
gh api -X POST orgs/englishstreetventures/projectsV2/$N/fields -f name="Held by" -f data_type=text
gh api -X POST orgs/englishstreetventures/projectsV2/$N/fields -f name="Last touched" -f data_type=date
```

## 6. Workflows (UI only — no API)

Project → the **⋯** menu, top right → **Workflows**. Each one is Edit, fill in,
then **Save and turn on workflow**.

1. **Auto-add to project** — filter `is:issue is:open`, one repo per workflow.
   **The board has one, on `englishstreetventures/osn-tracker`**: findings
   arrive in bursts at the end of a review and are the easy ones to forget,
   while a public issue is opened deliberately and `write-issue` adds it with
   `gh project item-add`. `englishstreetventures` is on GitHub Team, which
   allows five auto-add workflows (Free allows one; GitHub Docs, *Adding items
   automatically*), so the public repo can have its own: **⋯** beside the
   existing one → **Duplicate workflow** → **Edit**, and pick
   `englishstreetventures/osn` under **Filters**.
2. **Item added to project** — set `Status` = `Backlog`, and turn it on
   whether or not auto-add is.

**Auto-add sub-issues to project** is already on, so a sub-issue opened under
an epic that is on the board joins it too.

Do this **before** the migration runs if you can. Auto-add is what makes the
migration cost zero Project API calls.

**It did not happen that way on the first run.** Creating the Project needs the
`project` scope, and `gh auth refresh` cannot be run by an agent — it is
interactive. Rather than stall the whole migration on one token grant, the
issues were created first and the Project comes second. Auto-add adds an issue
only when it is created or updated *after* the workflow is enabled, so
everything created before it has to be backfilled:

```bash
bun run scripts/todo-to-issues/backfill-project.ts $N          # dry run, prints the plan
bun run scripts/todo-to-issues/backfill-project.ts $N --apply
```

It enumerates both repos with `gh issue list` — not `.migration/created.json`.
That file records only what the migration wrote, and issues filed by hand since
belong on the board just as much.

It skips anything already there, so a re-run costs nothing and the dry run is
the check that it is finished. Adding an item is an ordinary mutation rather
than content creation, so it throttles at 1.5s, not the 8s the issue writer uses.
It took three runs to clear the whole board — see §Rate limits worth knowing for
why, and expect the same of any later bulk add. The dry run now reports
`676 issues, 676 on the board, 0 to add`.

It stays useful after the migration: auto-add covers only the tracker, and
skips any issue that existed before its workflow was turned on until someone
edits it. Run the dry run now and then, and whenever a workflow is added or
changed, and `--apply` when it finds anything.

## 7. Views (UI only)

New view: the **+** at the right of the view tabs. Its settings are the **View**
menu beside the search bar (layout, group, slice, fields), and its filter is the
search bar itself — there is no filter dropdown, you type the query.

| View | Layout | Settings | Filter to type |
|---|---|---|---|
| Board | Board | Group by **Status** | — |
| By product | Table | **Slice by** → **Labels** | — |
| By type | Table | Group by **Type** | — |
| Review findings | Table | **Slice by** → **Labels** | `repo:englishstreetventures/osn-tracker is:open` |
| Up Next | Board | Group by **Status** | `status:"Up Next","In Progress"` |
| Claims | Table | Sort by **Held by**; show **Held by** and **Last touched** | `status:"In Progress","In Review"` |

Three things about that table are not obvious, and each one cost a search:

- **You cannot group by Labels.** GitHub excludes title, labels, reviewers and
  linked pull requests from grouping, and the option simply is not in the list.
  **Slice by** takes Labels — it puts a label list down the left and filters the
  table to whichever one you click, which is what grouping by product was for.
  Slice is per-view, so "By product" and "Review findings" can both use it.
- **A colon inside a label name has to be quoted**, because the filter already
  uses colons: `label:"product:cire"`, never `label:product:cire`. Comma between
  values is OR, a space between qualifiers is AND —
  `label:"area:security","area:performance"` is either of those two.
- **Type is the org issue type**, not a project field, and it filters as
  `type:"Bug"`. The board has no Product, Area or Severity field; those live on
  the issues as labels, which is why the views reach for Slice by.

`repo:` is what keeps "Review findings" honest — every issue in the tracker is a
finding, so naming the repo beats listing three `area:` labels and missing the
fourth.

## 8. Record the numbers

Fill these in once, here:

- Project number: `1` — <https://github.com/orgs/englishstreetventures/projects/1> (private)
- Tracker repo: <https://github.com/englishstreetventures/osn-tracker>

## What is left of the migration tool

`scripts/todo-to-issues/` now holds three things, and they are the three that
still run:

| File | Why it stays |
|---|---|
| `labels.sh` | Recreates the label set in both repos, any time (§3) |
| `backfill-project.ts` | Puts on the board any issue no auto-add workflow added (§6) |
| `throttle.ts` | The rate-limit gap the backfill uses |

Everything else — the parser, the classifier, the link rewriter, the renderer,
the manifest gate, the issue writer and the `main.ts` that drove them — read the
checklists Phase 4 deleted. They could not be run again without them, so they
were removed rather than left looking usable. The commands they backed
(`migrate:plan`, `migrate:apply`, `migrate:verify`, `migrate:resync`) are gone
from `package.json` with them. The code is in git history, and the plan and
spec under `docs/superpowers/` describe it in full.

`.migration/created.json` stays, tracked: it maps each source checklist line to
the issue that replaced it, which is the only record of where an issue came
from.

## What the parser missed

The item pattern was `/^- \[( |x)\]\s+(.*)$/` — column 0, and either ` ` or
`x` in the box. A `- [~]` line (in-progress, used in the cire checklists) is
therefore not an item at all. It does not open one, so it never flushes, and
its indented children were folded into whichever item came before it. Three
issues had to be opened by hand afterwards and linked to their epics: #698 and
#699 (the nested `Registry` children in `cire/wiki/todo/platform.md`) under
epic #482, and #700 (the batch-import child in
`cire/wiki/todo/spreadsheet-import.md`) under epic #456. They are recorded in
`.migration/created.json` under their source lines like any other item.

Nothing else in the sources used `[~]`. If these files are ever re-parsed from
git history, widen the character class first.

## Rate limits worth knowing

The primary limit (5,000 REST requests/hour) is not the one that bites. The
secondary content-creation limit is: **80 creations per minute and 500 per
hour**, counted across issues, comments and sub-issue links together. The
migration writer self-throttles to 450/hour with an 8s gap. Exceeding it earns
a 403 with a `Retry-After`, and repeatedly ignoring that earns a longer block.

Putting issues on the board is a third limit again: `gh project item-add` is a
GraphQL call, and GraphQL has its own **5,000 points per hour**. Backfilling all
676 issues outspends one hour of it, so `backfill-project.ts` stops on the quota,
prints how far it got, and leaves the rest to the next run — nothing is lost,
because it reads the board each time and adds only what is missing. Two failures
are expected there and neither is a fault: `Content already exists in this
project` (the item list pages, so a long run races the board it read) is counted,
and the quota message ends the run cleanly. Watching CI with `gh pr checks
--watch` spends from the same GraphQL pool, so don't run one alongside a backfill.

Other ceilings, none of them close: 50,000 items per Project, 100 sub-issues
per parent, 8 levels of sub-issue nesting.
