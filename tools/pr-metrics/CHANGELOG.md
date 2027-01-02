# @tools/pr-metrics

## 0.9.13

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.9.12

### Patch Changes

- a5df90f: The session-metrics collector reads sessions from worktrees beside the bare repository, `<name>/` next to `<name>.git`, removed ones too, and counts a record by its branch name only when it was made in this repository.

## 0.9.11

### Patch Changes

- 4a569ad: The collector writes a card to a temporary file and renames it into place, and refuses a `.claude` or `.claude/metrics` folder that is a symlink.

## 0.9.10

### Patch Changes

- 9880356: Price Claude Opus 5.6 ($4/$20, 0.05x cache read) and Claude Sonnet 5.6 ($2/$10, 0.05x cache read) in `MODEL_RATES`.

## 0.9.9

### Patch Changes

- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.

## 0.9.8

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.9.7

### Patch Changes

- The report's note on low-rated expensive work, and the comment on `declaredFromLabels`, say a `complexity:unconfirmed` rating is one made by backfill or after the work began, as the rating skills now define it.

## 0.9.6

### Patch Changes

- Removes 44 test cases that another test in the package already checked. No behaviour changes.

## 0.9.5

### Patch Changes

- `backfill` treats a card that names no pull request, on the same branch and
  written inside a pull request's record window, as that pull request's own: the
  card `retro` commits before a branch's first push keeps its review counts and
  its rating when `backfill` fills in the number. On a reused branch name, such a
  card written after an earlier pull request merged is never credited to that
  earlier one, nor written over.

## 0.9.4

### Patch Changes

- `queries.sql` runs under DuckDB 2.0. Its `cards` view now declares the card's shape instead of inferring it, with the five objects a card keys by data (`spend.by_model`, `spend.effort`, `interaction.tool_calls`, `interaction.skills`, `interaction.subagents`) read as maps, so a card holding two names that differ only in case (`Bash` and `bash`) reads like any other. The nine queries return the same rows over the committed cards. A new test fails when the declared shape and the card the collector writes disagree, and the DuckDB tests now turn off DuckDB's agent mode, which had hidden the error from them.

  `interaction.corrective_turns` now counts only the prompts a person sent while the agent was still working, and the card's `schema_version` is 4. A turn sent after the agent stopped (a new task, an answer to its question, "continue") does not count, so a long session that took on new work turn by turn does not read as a badly briefed one. A queued record counts as a person's only when the harness labels it so (`origin.kind: "human"` or `humanTurn: true`; `commandMode: "prompt"` on older transcripts), and the CLI warns when a queued record carries a sender it does not know. `report` and `queries.sql` read the count on a card before version 4, or on one with no human turn, as unknown, and say how many cards their corrections median covers. The PR-body line reads "N (M sent mid-turn)".

  The spend of agents a Workflow run starts now lands on the card of the branch their task names. A script starts these agents, not an `Agent` call, so the collector reads the `TASK-BRANCH:` line from the agent's own task, the record whose first line is the harness's `[Workflow harness — computed task]` header, within its first three lines and with the harness's indentation allowed there only. It never reads the harness's relay of the user's request or anything after the agent's first reply. The collector does not read the run's `journal.jsonl`, so the warning about subagent transcripts that land on no card counts agents only.

  A pull request that links no issue in this repository now takes its declared complexity from the tracker issues it closes: `card --resolve-issue` and `backfill` read those issues, keep only their `complexity:N` and `complexity:unconfirmed` labels, sum the ratings, and still name no issue and write `issue.labels: []`. No other tracker label reaches a card. Only `englishstreetventures/osn-tracker` is asked, in one call, at most 50 issues; a token that cannot read it, or an issue in any other repository, records `not-fetched` as before. Beside an issue in this repository, tracker issues add nothing to the sum and are not read. `backfill` asks about tracker issues in a call of its own, and rebuilds rather than leave a card on disk that names an issue this run does not link here. `card --resolve-issue` reads the newest pull request whose branch lives in this repository, and its warnings and `backfill`'s count tracker issues without naming them.

## 0.9.3

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.9.2

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.9.1

### Patch Changes

- Session-metrics cards name the issue their branch was cut for and divide by everything the pull request closes. `card --resolve-issue` takes the issue from the branch's `NEW-FEAT.md` when the pull request links it, else from the first `Closes` line of the body, else from the first `Part of` line, and never from GitHub's list order. `complexity.declared` is now the sum of the ratings of every issue in this repository the pull request closes, with `complexity.issues` counting them; `schema_version` is 3. A pull request that only says `Part of` records `part-of` instead of its issue's rating, and one that closes only a tracker issue records `not-fetched`. Closing keywords in code, comments and tables are not read.

  `backfill` compares repositories by the canonical name `gh repo view` gives, so `--repo` under an old owner or another case still reads this repository's issues, and it never replaces a rating already on disk with a missing one; a one-issue rating is never relabelled as a batched pull request's sum. A session that made a worktree with `EnterWorktree` and moved into it now has its earlier records on that branch's card; entering a worktree that already existed attributes nothing. The rendered card's Subagents row shows the subagent share of spend when no dispatch was seen.

## 0.9.0

### Minor Changes

- A tests review finding now counts as acted on when a commit after the review
  added lines to a test file in the cited file's package that imports the cited
  file, as well as when its cited line changed. The card's `review` block gains
  `acted_on_by_test` and `acted_on_paired_by_test`, the report's review and
  split tables gain a **by line** rate counted the way the control is, the
  review row in the rendered block says how many findings a new test counted,
  and `schema_version` is 2. A review report that cites a path outside the
  repository keeps its other findings located.

## 0.8.0

### Minor Changes

- Cards now record model calls (`interaction.requests`: calls, how many ran one
  tool, median and 90th-percentile context per call) and, from the review reports
  at the checkout root, whether tests and docs findings led to a change against a
  control line 35 lines away (`review`). `report` gains two tables for them and
  `--split-at <commit>`, which compares cards whose sessions ran before a commit
  landed with those after. `queries.sql` runs again on DuckDB 1.5, where `window`
  and `at` are keywords.

## 0.7.13

### Patch Changes

- Session-metrics cards read the right issue, transcripts and diff. A card takes
  the issue a pull request links in this repository, and records none when the
  pull request links only another repository's issue or several issues it cannot
  tell apart. A `Part of` link is rated only when the pull request closes nothing.
  It reads transcripts from `CLAUDE_CONFIG_DIR` as well as
  `~/.claude/projects`, counts Workflow-tool agents as subagent spend, and diffs a
  stacked branch against its parent. A bare "continue" no longer counts as a
  corrective turn, and a subagent hand-back that opens with prose is not a human
  turn. Renamed directories and top-level files no longer invent packages, and
  `musubi/` counts as a workspace.

## 0.7.12

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.7.11

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.7.10

### Patch Changes

- `corrective_turns` no longer counts hook feedback or a subagent's hand-back
  that arrives as a plain-text user record: records the harness marks `isMeta`
  are not human turns.

## 0.7.9

### Patch Changes

- Comments only: the note on why the metrics block is a `<details>` and not a section no longer states how many `##` headings `prep-pr` permits, since pull-request bodies now open with a `## Impact` section.

## 0.7.8

### Patch Changes

- Give a second pull request on a reused branch name its own card. `card` and
  `backfill` now write it to `.claude/metrics/<branch-slug>-<pr>.json`, built only
  from the records after the earlier pull request's merge, and leave the earlier
  card untouched. Where the earlier merge time is unknown, or that pull request
  closed without merging, `card` refuses and `backfill` skips it. `backfill` also
  skips a pull request whose records all fall outside its window, rather than
  writing a zero-spend card.

## 0.7.7

### Patch Changes

- Price Claude Sonnet 5.5 at $2 input and $10 output per million tokens, and Claude Haiku 5.5 at $0.10 and $0.50. Without the entries, every card's tokens on either model counted as $0 towards `usd_equivalent`, and the collector warned `no rate for claude-haiku-5-5`.

## 0.7.6

### Patch Changes

- `card` no longer writes over a session-metrics card that names another pull request. Transcripts are joined to a card by branch name alone, so a branch name reused from an earlier pull request built one card holding both pieces of work and wrote it over the earlier one's committed record. When the card on disk names a pull request other than this run's, a run that resolved none included, `card` prints both numbers on stderr, writes nothing, renders no `--format markdown` block and exits 1. A card that names no pull request is still replaced.

## 0.7.5

### Patch Changes

- Price Claude Opus 5.5 at $4 input and $20 output per million tokens. Without the entry, every card's Opus 5.5 tokens counted as $0 towards `usd_equivalent`, and the collector warned `no rate for claude-opus-5-5`.

## 0.7.4

### Patch Changes

- Name the GitHub organisation as `englishstventures` wherever a comment or
  test cites a repository or issue, in place of the old `xchromo` owner. In
  `@tools/pr-metrics` the default repository and the test fixtures' owner login
  now use the new name, so the same-repository check matches what the GitHub API
  returns.

## 0.7.3

### Patch Changes

- Point code comments at the wiki's new layout: one folder per product and
  `shared/` for what applies to all of them. Cire's pages now live in
  `wiki/cire/`, so `wiki/systems/cire-auth.md` now reads
  `wiki/cire/cire-auth.md`, and the session-metrics page moved to
  `wiki/conventions/`. Comments only; no behaviour changes.

## 0.7.2

### Patch Changes

- Fix session-metrics cards missing spend for a `new-feat`/`stress-plan`/`prep-pr`
  session run from the `main` worktree (#1156). Two gaps: `stress-plan` and
  `prep-pr`'s dispatch prompts never carried the `TASK-BRANCH:` marker
  `orchestrate`'s does, so their subagents' spend went to no card; and the
  dispatching session's own main-thread spend stayed stamped `main` forever,
  because it plans and delegates without ever `cd`-ing into the task worktree
  itself, so `record.cwd` never moves either.

  `stress-plan`, `prep-pr` and `new-feat`'s `Plan`-subagent dispatch now write
  the marker. A new `resolveSessionBranch` in `tools/pr-metrics/index.ts` scans
  a session file's own `worktree add … -b <branch>` / `checkout -B <branch>`
  Bash commands and resolves to the single branch it cut (`null` on more than
  one — an `orchestrate` session driving several tasks). Both readers use it as
  a fallback for any record whose own `gitBranch` is absent, `main` or `HEAD`,
  and `resolveDispatchBranch` uses the same signal to resolve an unmarked
  subagent dispatch whose parent is the session file itself — closing the gap
  retroactively for transcripts already on disk, not just new ones.

  Verified against the real transcripts behind PR #1155's card
  (`.claude/metrics/chore-pinterest-fallback-on-failure.json`, previously $0.78 /
  12 messages / 0 subagent spend): the fix recovers 793 of that branch's session
  records, up from 12.

## 0.7.1

### Patch Changes

- Stop counting machine records as human turns. `interaction.corrective_turns` is
  documented as the one field that measures the person rather than the model, and
  it was inflating on exactly the sessions that follow this repository's own
  conventions most closely.

  Two shapes were being read as prompts:

  - **A queued record that is machinery.** `humanTurnText` returned a
    `queued_command`'s prompt unexamined, so every background subagent hand-back
    and task notification scored as a mid-flight course correction. They are now
    rejected on the leading `<` — the same rule the `user` branch has always
    applied to system reminders and slash-command envelopes.
  - **A session a program drove.** `~/.claude/projects` keys transcripts by
    working directory, so a headless tool run against a worktree writes into the
    same directory as the person working there, and its opening instruction is an
    ordinary `user` record with no tag to reject it by. `entrypoint` separates
    them: `cli` is a terminal, `sdk-py` and `sdk-cli` are programs. An absent
    value keeps the previous answer, so this only ever removes a false positive.

  Measured on one branch: 11 corrective turns recorded against three turns the
  person actually sent, none of them a correction. Nine were notifications, two
  were an automated security review sharing the directory.

  Cards already committed cannot be recomputed — `~/.claude/projects` is local and
  unversioned, which is why the card is committed in the first place — so
  `wiki/observability/session-metrics.md` now says to read the field on an older
  card as an upper bound.

## 0.7.0

### Minor Changes

- `card` gains two flags for the unattended `SessionEnd` fallback, which runs at the end of every session with no idea what pull request or issue it is describing.

  `--if-absent` writes a card only where the branch has none, and exits before reading a single transcript where one already exists. Unguarded, that run overwrote the identity-bearing card with one whose pull request, issue and `complexity.declared` were all null, into a working tree nobody is watching. What counts as present is a card that parses and names this branch, not a file that exists: `JSON.parse` succeeds on a truncated `{"schema_version": 1}`, and the comparison below then read `existing.pr.generated_at` off `undefined` and killed the collector without writing anything.

  `--resolve-issue` recovers what the fallback was never told — the branch's pull request, its first linked issue and that issue's `complexity:` label — so a card written before any pull request exists is not null for ever. Labels are read only from an issue in this same repository; one elsewhere records `not-fetched`, which is not `none`, because a rating may well exist there and nobody looked. Explicit `--pr`, `--issue`, `--issue-labels` or `--complexity` all win over the lookup.

  `repoRoot` and `git` are memoised. The fallback paid two 8 ms process spawns to reach a guard that costs one file read.

## 0.6.7

### Patch Changes

- Keep every block of a split API response. One response reaches the transcript as
  several records — a thinking block, a text block, one per `tool_use` — sharing a
  `requestId`, and the record dedupe keyed on that, so it kept the first block and
  dropped the rest. On one branch here it lost all four `Agent` dispatches and 321
  of 450 `Bash` calls, and the card then reported no subagents at all. Records now
  dedupe on `uuid`, which is what a cross-file duplicate actually repeats, and the
  two readers of `message.usage` count each `requestId` once so the cost a card
  reports does not move.

## 0.6.6

### Patch Changes

- Leave a card alone when the only field that would change is `generated_at`.
  That timestamp records when a run happened, not a fact about the pull request,
  so re-running the tool over settled work rewrote the file for nothing — the
  last backfill produced 15 one-line timestamp diffs out of 25 cards. Both
  writers now compare the new card against the one on disk with the old
  timestamp substituted in, and the backfill reports how many it left untouched.

## 0.6.5

### Patch Changes

- Read `backfill`'s declared-complexity rating off the pull request's linked
  issue, not the pull request itself — this repository never puts a
  `complexity:` label on a pull request. A card's `issue.labels` come only from an
  issue in englishstreetventures/osn.

## 0.6.4

### Patch Changes

- Price a model id that carries its snapshot date. Transcripts name Haiku as
  `claude-haiku-4-5-20251001` while the rate table is keyed bare, so the lookup
  missed and every Haiku session costed zero. The date now comes off before the
  table is read.

## 0.6.3

### Patch Changes

- Move `compactTokens` and `humanDuration` into `format.ts`, which imports
  nothing, so a browser can use them without pulling in the CLI's `node:fs`.
  Both are re-exported from `index.ts`, so no caller changes.

## 0.6.2

### Patch Changes

- Batch `backfill`'s GitHub calls: commit counts come from one GraphQL document
  per 50 pull requests instead of a REST call each, and the changed-file lists are
  fetched eight at a time rather than serially. A `--limit 25` dry run goes from
  14.87s to 3.75s with identical output.

## 0.6.1

### Patch Changes

- Give `backfill.ts` its first tests, and make it name cards with `branchSlug`
  rather than a partial copy of it — a branch name ending in a character outside
  the slug's class made `backfill` and `card` write two different files for the
  same branch.

## 0.6.0

### Minor Changes

- Add `report --json`, so an agent reading the analyses does not have to parse ASCII columns back into numbers.

  Each table keeps its `note` in the JSON alongside its rows. That is deliberate rather than incidental: the note holds the exclusions, and a consumer that reads only rows will state a ranking's conclusion without its "18 cards excluded" qualifier — which is the same failure that made `cire/host` look like the worst-mapped package in the repository, arriving by a different route.

  Paired with a new `analyse-sessions` skill that reads coverage before anything else and carries the four traps this data has already sprung.

## 0.5.4

### Patch Changes

- Count skills invoked as slash commands, not only through the `Skill` tool.

  A skill run as `/name` produces no `Skill` tool call. It arrives as a user record opening with `<command-name>`, which `humanTurnText` rejects as machinery — correctly, since the record is an envelope rather than a typed instruction — so the invocation was never counted. `skillCommandsIn` reads the envelope, behind a deny-list of the CLI's own commands: `/compact` alone outnumbers every skill invocation in these transcripts combined, and it already means something as `window.compactions`.

  Both routes are real invocations, so a skill used each way counts twice. That is the opposite of the queued-prompt case, where two records are one instruction and get collapsed.

  Worth stating because it was the reason for the change: this closes an undercount, it does not overturn the finding. Re-running the backfill over 34 merged pull requests moves the total from 5 recorded invocations to 6. Skill usage really is as low as the cards said.

## 0.5.3

### Patch Changes

- Attribute a subagent's spend to the branch it worked on. `gitBranch` is captured
  once per session and inherited, so delegated work was recorded against the
  orchestrator's branch — 85.8% of subagent spend stamped `HEAD`. The collector now
  reads a `TASK-BRANCH:` marker back out of the dispatch prompt, inherits it down
  nested dispatches, and de-duplicates records that appear in two session files.

## 0.5.2

### Patch Changes

- Fix every `house/no-stacked-doc-block` site in these packages (englishstreetventures/osn#926).

  Same defect and treatment as the versioned-package changeset for this branch: a stacked doc block only has its last block attached, so the earlier one silently documents nothing. Merged where two blocks described the same declaration; relocated to line 1 where a genuine module doc had been pushed past the rule's line-1 exemption by a leading `import`. No prose rewritten, no behavior changed, every fix spot-checked against the real diff.

  `@tools/pr-metrics/index.ts` picked up the identical defect from a rebase onto a newer `main` after this branch's original 64-site sweep landed — a shebang (`#!/usr/bin/env bun`) occupies line 1 the same way the two pragma-pinned Vitest test files' `// @vitest-environment` line did, so the module doc block starting on line 2 was never exempt. Merged into the one declaration below it, same as those two.

## 0.5.1

### Patch Changes

- Resolve the default `.claude/metrics` against the repository root rather than the working directory.

  Every documented invocation is `bun run --cwd tools/pr-metrics <command>`, and `--cwd` sets the process working directory — so a default of `.claude/metrics` pointed at `tools/pr-metrics/.claude/metrics`, which does not exist. `report` exited 1 on the exact command printed in its own README, and `backfill` and `card` wrote to a stray directory inside the package.

  `card` is the one that did real damage. The `SessionEnd` hook runs it and ends in `|| true`, so every card the hook has ever written went into the package and the failure was swallowed. That is why the seeded corpus arrived by a commit rather than from the hook that was supposed to produce it.

  A regression test runs the collector from inside a package subdirectory and asserts the card lands at the repository root and not under the package.

## 0.5.0

### Minor Changes

- Fix three defects that made the first real report misleading.

  **An edit is not only an `Edit` call.** This repository's agent instructions tell agents to change files with `sed`, heredocs and short scripts rather than the dedicated tools, so counting only `Edit`/`Write` missed most edits. In the first 34 cards, 15 pull requests changed real source with zero `Edit` calls, and every one reported that 100% of its tokens went on exploration. Shell writes now count — `sed -i`, heredoc redirects, `tee`, `mv` — detected conservatively, since a false positive moves the boundary too early and under-reports exploration.

  **An unobserved boundary is `null`, not 100%.** A session that never shows an edit now banks nothing, the card reports `tokens_before_first_edit: null`, and every ranking drops it; `sessions_with_observed_edit` says how many sessions contributed so a partial reading reads as partial. The old behaviour sorted the per-package ranking by which branches happened to avoid the Edit tool — `cire/host` appeared worst in the repository at 62% and reads 5% once fixed.

  **Median, never mean.** Every per-pull-request distribution is right-skewed: across those 34 cards the median was 3.6M tokens, the mean 15.4M and the maximum 92.7M. The mean described the three largest pull requests and showed 8.5× month-over-month token growth where the median shows about 2×. Both the `report` command and `queries.sql` now use medians, and the column headings say so.

## 0.4.0

### Minor Changes

- Put cards in front of people: a PR-body block, a backfill for merged pull requests, and the queries that read the cards back.

  `--format markdown` renders the card as a collapsed `<details>` block for a pull-request body, and `prep-pr` now appends one after `## Test plan`. It is a `<details>` block rather than a section because that skill permits exactly five `##` headings and checks the count — a metrics section would fail a body that is otherwise correct.

  `bun run --cwd tools/pr-metrics backfill` writes cards for pull requests that merged before cards existed. A merged branch is usually deleted, so the file list comes from the GitHub API rather than a local diff; spend still comes from local transcripts, and a pull request with none is skipped rather than written as zero, because a zero-cost card is indistinguishable from a genuinely cheap one once it is in the datalake.

  `queries.sql` defines the `cards`, `merged` and `metrics` views and seven queries: where agents cost too much for the job, which packages need a skill or a wiki page, whether briefs are getting clearer, whether the context surface is bloating, cost per unit of declared difficulty, whether delegation pays off, and how much of the history can be trusted at all.

## 0.3.0

### Minor Changes

- Read the declared complexity rating off an issue's labels.

  `declaredFromLabels` turns a `complexity:` label into `complexity.declared` on the card, and marks it `unconfirmed` when `complexity:unconfirmed` is also present. The CLI resolves it from `--issue-labels`, so whatever `prep-pr` reads off the issue carries the rating with it and nobody retypes a number the issue already holds. `--complexity` stays as an override for a branch with no issue and is recorded as `manual`, so a hand-typed rating never sits in a query beside one an owner confirmed.

  A rating outside the 1/2/3/5/8 scale, or two rating labels on one issue, reads as unrated — both are labelling mistakes, and surfacing them beats averaging them away.

## 0.2.0

### Minor Changes

- Make cards work from remote sessions: a `report` command that needs nothing installed, a `SessionEnd` hook that writes the card in any environment, and a `merged` view that no longer excludes remote work.

  `bun run --cwd tools/pr-metrics report` computes the seven analyses over the committed cards in TypeScript. DuckDB does not exist in a remote session — none of the `duckdb` npm packages ship a binary, and a cloud container has no `brew` — so a report that only ran under `queries.sql` could only ever describe one laptop. The SQL stays as the optional local tool for questions nobody anticipated; both carry the same ratio definitions.

  A `SessionEnd` hook in `.claude/settings.json` writes the card at the end of every session. A remote container is destroyed when its session ends and takes its transcripts with it, so a card that was never written is gone for good; the hook removes the dependency on anyone reaching `prep-pr`. It is idempotent, already refuses `main`, and ends in `|| true` so it can never fail a session.

  The `merged` view now filters on merge status rather than `phase = 'at-merge'`. A remote card can never be refreshed past `at-open`, so the old filter would have silently dropped every pull request not worked on a machine you still own — biasing every trend toward local work while looking like caution. `phase` is a visible column instead, and the coverage query reports the split.

## 0.1.0

### Minor Changes

- Add session-performance cards: a per-branch record of what the agent session that produced a pull request cost, what it changed, and how much steering it needed.

  `bun run --cwd tools/pr-metrics card` reads Claude Code's own session transcripts, joins them to a branch through the `gitBranch` field every assistant message carries, and writes `.claude/metrics/<branch-slug>.json` — token and cost totals split by model and by main thread versus subagent, active time, the diff bucketed into source, test, docs, config and generated lines, and the interaction shape: user turns, corrective turns, tokens spent before the first edit, edit churn, and the skills and subagents used.

  The card holds exactly one scalar judgement, `complexity.declared`, which comes from a human labelling the issue before work starts. Everything else is stored raw, so that a wasteful pull request and a hard debug that ended in a one-line fix stay distinguishable. `wiki/observability/session-metrics.md` carries the schema and the DuckDB queries that read the cards back.
