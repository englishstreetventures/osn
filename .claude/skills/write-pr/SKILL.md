---
name: write-pr
description: Use when writing or editing a pull-request title and body in this repository — at prep-pr Step 8, when a later commit or a review makes the body untrue, or for any pull request that closes public issues or private tracker findings. Covers the title, the six sections and what each holds — the change's impact first — the Closes and Part of lines and what a public body may say about a tracker issue, owner and deploy actions, an honest test plan, the evidence it publishes to the Artifacts tab and what never goes there, the faults agent-written bodies fall into, and the command that opens or edits it.
---

# Write a pull request

A pull request has three readers. The owner reads it today to decide whether to merge, often without opening the diff, so the body opens with why the change matters before it says what changed. Someone reads it months from now, arriving from `git blame` with none of the session behind it. And GitHub reads its closing lines: a line it cannot parse leaves the issue open after the merge, and nobody is told. Write for all three.

This skill owns the **title and the body**. `prep-pr` owns the gates that feed them — base branch, changeset, builds, reviews, findings filed — and hands over at its Step 8. Two things this skill does not own:

- **An issue**, including a finding filed during the work: `write-issue`.
- **The session-metrics block.** `retro` renders its `<details>` block, and `prep-pr` Step 9 appends it to the body file before the pull request opens. Leave no placeholder for it, and put nothing after it.

A worked body, before and after, is in `references/examples.md`.

## Step 1 — The skeleton, first

`prep-pr` writes this skeleton before its Step 0. Outside `prep-pr`, write it yourself before anything else — to `PR-BODY.md` at the root of the checkout unless the task named another file; it is gitignored:

```markdown
## Impact

None

## Summary

None

## Workspaces affected

None

## Issues

None

## Decisions

None

## Test plan

None
```

Those six `##` headings are the whole permitted set, in that order. From then on the file is **edited, never rewritten**: replace a `None` as the work establishes what belongs there, and leave it where the answer really is nothing. A body composed in your head and written out whole at the end is how a section goes missing.

- Never add a seventh `##`. A change-specific heading belongs in the title; a gate that could not run gets a `## Test plan` row.
- A decision is a `###` inside `## Decisions`, never a `##`. The deep dive, when there is one, is a `### Deep dive` at the end of `## Summary`; the `### Lab stories` of a pull request that adds or changes a UI-package component follows it (Step 4).
- Unlike an issue, where an empty section is left out, a section here with nothing to say keeps `None`: an absent one reads as forgotten. `## Impact` is the exception: every change has one, so it is never `None` when the body is sent.
- Owner actions (Step 4) go at the end of `## Impact`, after its text and before `## Summary`.

## Step 2 — Gather the facts

Each line of the body comes from a command or a file, not from memory.

| Fact | Where it comes from |
|---|---|
| The base branch | `prep-pr` Step 0's `$BASE`: `main`, or the parent branch of a stacked one |
| The impact, in numbers | the public issue's **Why** — never a tracker issue's, whose text stays private — and a command that measures the change: a test count, a bundle size, a query count, a timing, a row count, how many users, weddings or files it reaches, counted from the repository, a test or the dev tier — never from a production database or anyone's real data. Before and after where the run already has both: a review report's measurements, `git show "$DIFF_BASE":<file>` for a count in a file, CI on the base. Never build or test the base just for this section |
| What changed | `git log "$DIFF_BASE"..HEAD --oneline`, `git diff --stat "$DIFF_BASE"...HEAD` |
| The issues it fixes, wholly or in part | the issue `new-feat` took or opened (`NEW-FEAT.md`), and every tracker issue for a finding the branch fixed (`prep-pr` Step 7); for one it fixes in part, the issue's **Done when** and its timeline, which choose between `Closes` and `Part of` (Step 4, Issues rule 4) |
| The issues raised against it | each `write-issue` call this session, and the findings its review filed, **minus every issue the `Closes` lines above already carry** — raised against it means still open after the merge |
| The gates | each command you ran, the commit it ran on (`git rev-parse --short HEAD` at the time), and what it printed |
| The owner's decisions | the brief, the issue, and any answer the owner gave during the work |
| What a person must do | a secret, a migration, a production approval, a merge order — anything the deploy does not do itself |
| Draft or ready | `prep-pr` Step 9's list of what makes a pull request wait on the owner, read against the run's report, the brief and the issue it closes |

A fact you cannot source goes in as unknown, never as a guess.

## Step 3 — The title

The title becomes the squash commit's subject on `main`, so it is read in `git log` for as long as the repository lives.

- **Lead with the product or the shared area the change lands in**, as recent titles do: `Cire: welcome back guests who have already replied`, `Shared UI: remove the unused cn() helper and tailwind-merge`. Work on skills, agent definitions and evals leads with `Skills:`. Work with no such home is a plain sentence: `Make two flaky osn/api tests deterministic; correct two wiki pages`.
- **Say what changes for the person using it**, not the activity: `Cire: let a wedding below Gold download its budget, tasks and gifts`, never `Update export gating` or `Fix #1419`.
- At most 70 characters. No conventional-commit prefix (`docs:`, `fix(api):`), no issue number, no branch name.
- **A branch that only fixes a tracker finding names the area**, as its branch name does (`new-feat` Step 0): `Cire API: harden claim checks`. Never the defect, and never how the fix works. The title is public from the moment the pull request opens, which is before the fix is deployed, and it stays on `main` as the commit subject.

## Step 4 — Fill the sections

### Impact

The first thing anyone reads, and the reason the pull request exists. One to three sentences, in plain English, that answer: **who is better off after this merges, and by how much?**

- **Lead with the effect, not the change.** "Organisers can chase the 40 households that never replied without re-sending to the 160 who did" is an impact. "Adds a resend endpoint" is a summary, and belongs one section down.
- **Use a number whenever the change has one**, and write it out: `3 database round trips per page load, down from 11`, `bundle 212 kB → 148 kB`, `5 flaky tests made deterministic`, `every pull request CI runs`. Before and after where the run already has both — never build the base just to get the before. Each number comes from a command or a file, as Step 2 says, and the test plan or a decision shows where.
- **No number to give is fine; an invented one is not.** Say plainly what gets better and for whom: "A reviewer no longer has to open the diff to learn which issues the merge closes." Never "improves performance", "better developer experience" or "cleaner code" — name the person and the thing they can now do, or stop doing.
- **Tooling, skills and docs have readers too.** The effect is on the agents and people who use them: what they now get right that they got wrong, or how much less they spend.
- **A tracker fix states only the present effect, and it overrides every rule above.** "Guest sessions now last 14 days." No before value, no "down from", "no longer" or "previously", no "who was exposed" or who is better off for it, nothing about the old behaviour — the same rule as the Summary below. That one sentence is a complete Impact for a branch that only fixes tracker issues; it is not `None`. The same holds when the change is to a skill or a tool: say what it now does, never what it used to get wrong.

### Screenshots, for a change you can see

A pull request that changes how any screen looks or behaves shows it: screenshots straight after the Impact text, before any owner action. The owner reviews on a 34-inch monitor and must see each row whole, side by side, without scrolling.

- **Host them on a branch of their own**, `assets/<branch slug>`, an orphan branch holding only the images, and link each by its raw URL: `https://raw.githubusercontent.com/englishstreetventures/osn/assets/<slug>/<file>.png`. Never commit them to the feature branch.
- **Side by side, in one HTML table per comparison**, a caption over each image. Two to three images to a row; a row is at most 1000px wide.
- **Size by `width`, so nothing renders taller than 800px.** A phone shot (390px at 2×) takes `width="360"`; a desktop shot (1280–1440px) takes `width="480"`, two to a row. Never paste an image with no `width`: a 2× phone shot then renders about 1700px tall.
- **Pair what the reviewer compares**: light beside dark, before beside after, the narrow viewport beside the wide one.

```html
<table><tr><th>Musubi dark, device light</th><th>Musubi light, device dark</th></tr>
<tr><td><img src="https://raw.githubusercontent.com/englishstreetventures/osn/assets/osn-2058-challenge-shots/musubi-dark-device-light.png" alt="Musubi dark, device light" width="360"></td>
<td><img src="https://raw.githubusercontent.com/englishstreetventures/osn/assets/osn-2058-challenge-shots/musubi-light-device-dark.png" alt="Musubi light, device dark" width="360"></td></tr></table>
```

A tracker fix shows only what the screen now does, under the same rule as its Impact.

### Artifacts, for evidence too long for the body

A pull request has an **Artifacts** tab: Markdown or HTML documents attached to it, each version tied to a commit. Use it for evidence a reviewer may want to open but the body cannot hold whole. The body still carries everything the owner needs to merge: GitHub grants the tab per user while it is in preview, so a reader may not see it at all.

| Artifact name | Holds | Type |
|---|---|---|
| `e2e-results` | Each flow the run went through: its name, its status, its step names, and each assertion's name with pass or fail, built by the command below and by nothing else | `generic` |
| `measurements` | The raw output of each command this run ran for a number in `## Impact` or a `###` decision: bundle sizes, query counts, timings | `generic` |
| `screens` | Every screenshot the run took of the dev stack, when the body's table holds only the pairs the reviewer compares; one page, each image inlined as a `data:` URL | `embedded_html` |

Publish only these names. Never publish:

- **Anything from a branch that touches a tracker finding**: one that fixes a tracker issue or leaves one open, whether or not its `Closes` line made it into the body; a pull request stacked on or under such a branch; or a branch whose review filed one after its artifacts went up, which then deletes them (below). Evidence shows the defect as surely as prose does.
- **A review report, or any number taken from one.** The security and performance reports carry tracker findings. A number in `measurements` comes from a command this run ran for the body, never from a reviewer's output.
- **Failure output, logs or request lines.** A failing assertion's expected and actual values, a Playwright error and the files under `e2e-artifacts/logs/` carry tokens, seeded addresses and local paths. A failure goes in the body's test plan, in your own words.
- **Anything from production**, and nothing that holds an email address, a token or a person's data.

The repository is public, and so is every artifact on its pull requests. Write each artifact under `/tmp/artifacts-<branch slug>/`, never in the checkout, where a `git add -A` would stage it. Build `e2e-results` with:

```bash
jq -r '.flows[] | "## \(.flow): \(.status)\n\n" + (.steps | map("- " + .) | join("\n")) + "\n\n" + (.assertions | map("- \(if .pass then "pass" else "FAIL" end): \(.name)") | join("\n")) + "\n"' e2e-artifacts/results.json
```

Before each publish, this prints nothing for a Markdown file; a line it prints means that file is not published until the line is gone:

```bash
grep -niE '(^|[^a-z0-9])[spc][-‐‑–][a-z][0-9]+|tracker|[a-z0-9._%+-]+(@|%40|&#64;)[a-z0-9.-]+\.[a-z]{2,}|bearer |eyJ[A-Za-z0-9_-]{10,}|/Users/|/home/' <artifact file>
```

The grep cannot read an image. Before publishing `screens`, look at every image in it: each must show only the dev stack's seeded data, and no address bar, profile or notification from your own machine.

Publish once the pull request exists and its branch is pushed, tied to the pull request's head as GitHub reports it, which must be the commit the evidence came from:

```bash
HEAD_SHA=$(gh api "repos/englishstreetventures/osn/pulls/<n>" --jq .head.sha)
[ "$HEAD_SHA" = "$(git rev-parse HEAD)" ] || echo "head moved: rebuild the evidence first"
gh api -X PUT "repos/englishstreetventures/osn/pulls/<n>/artifacts/<name>" \
  -f type=<generic|embedded_html> -f commit_oid="$HEAD_SHA" -F body=@<artifact file> \
  --jq '"\(.number) \(.name) \(.commit_oid)"'
```

- `type` is `generic` for `e2e-results` and `measurements`, and `embedded_html` for `screens`, on every publish: GitHub fixes it when the name is first used, and refuses a later publish of an HTML artifact that leaves it out.
- Content is UTF-8 text; GitHub refuses binary. An image goes inside the HTML page as a `data:` URL; attaching one to a Markdown artifact needs the `gh pr-artifact` extension, which this repository does not use.
- **Publishing again keeps every earlier version readable** in the artifact's history. It updates evidence; it never takes a leak back.
- **A leak is taken back only by deleting the artifact**, which removes every version and cannot be undone. Delete it at once, before anything else, and tell the owner what it held:

  ```bash
  gh api -X DELETE "repos/englishstreetventures/osn/pulls/<n>/artifacts/<name>"
  ```

- **A version describes one commit.** GitHub's tab lists, by default, the versions tied to the pull request's head, so after a push one tied to an older commit drops out of view. After any push, run again the command behind each artifact and publish the new output; publish nothing the new commit has not been through.

A test-plan row whose full output is in an artifact says so in **Result**, once the publish has printed its number: `7 flows pass, 0 fail — every flow in artifact e2e-results`. When a publish fails, the row names no artifact, and the report quotes GitHub's error.

### Owner actions, at the end of Impact

When a person has to do something, the owner reads it straight after the impact: lines at the end of `## Impact`, before `## Summary`, one bold lead-in per moment. When there is no action, nothing goes there.

```markdown
**Do not merge until** production `cire-api` has applied migrations 0062–0081: dispatch a production release with `surfaces: cire_api`, approve it and let it finish.

**After merging** — dispatch **Deploy** with `expect_no_change: true` and check every stack job reports `Plan: no changes`.
```

Use `**Do not merge until**`, `**At deploy**` or `**After merging**`, and name the command, the workflow or the secret. A deploy step that appears only in the test plan or a closing paragraph is one the owner misses.

A `**Do not merge until**` line never asks anyone to read a production database, and the body never quotes production rows; ask for a release-time check that prints counts only (`AGENTS.md` §Standing rules, Production data).

**A pull request that waits on the owner is a draft, and its `**Do not merge until**` line says what for**: the decision or the approval, naming the public issue or the `###` decision that holds it. The first example above is one, since only the owner can approve that release. `prep-pr` Step 9 lists what makes a pull request wait on the owner, and says only the owner marks it ready:

```markdown
**Do not merge until** the owner chooses whether a guest can change a reply after the RSVP deadline — the open decision below, also on #9101.
```

The line never names, points at or describes a tracker issue or a security, performance or compliance choice; a finding whose fix is the owner's choice gets no line, because its pull request does not open yet (`prep-pr` Step 9).

### Summary

What changed, now that Impact has said why it matters: two or three sentences, then bullets for what the prose cannot carry. Do not repeat the impact. Describe the change, not the session: "I explored", "after three attempts", "Phase 2 complete" and a list of every file touched belong in your report to whoever dispatched you. The commits carry the steps; the diff carries the files.

**Where to look, when the diff is more than a few files.** End the Summary's bullets with one line naming the file or function where the risk sits, and one naming what is mechanical and safe to skim: `Read first: cire/api/src/routes/invites.ts — the resend guard. Mechanical: changeset, wiki page, regenerated D1 types.` Name files, never list them all: this points a reviewer at the diff; it is not a file list (see the File-list summary fault). A tracker fix leaves it out, since naming the risky line points at the finding.

**Deep dive, only when the change needs one.** A `### Deep dive` at the end of `## Summary` explains how it works — the mechanism, the data flow, a diagram, the trade-off a reviewer must understand to judge the diff. A rename, a bump or a copy change has none; leave the heading out rather than writing `None`. A tracker fix never has one: how the fix works points at what it fixed.

**Lab stories, whenever a component is added or changed.** A pull request that adds or changes a component in `@shared/ui`, `@cire/ui` or `@osn/auth-ui` ends `## Summary` with a `### Lab stories` section, after any `### Deep dive`: the component's own pull request, or the feature pull request a component only that feature uses is folded into (`wiki/conventions/stacked-prs.md` §Frontend: when a component gets its own pull request). It is how the owner looks at the component without the feature around it. The section gives the command, then each story's sidebar id and the state it shows:

```markdown
### Lab stories

`bun run dev:lab`, then open each by its id:

- `cire/ui/DateChip/Default` — a date this year
- `cire/ui/DateChip/OtherYear` — a date in another year, with the year shown
```

The id is the story file's `meta.title`, then the export name. A component with a pull request of its own carries `Part of #N` and the feature pull request carries `Closes #N`; every pull request in that stack opens as a draft, with the `**Do not merge until**` line `prep-pr` Step 9 gives it. A folded component adds no issue line: the feature pull request's `Closes #N` covers it.

**For a tracker fix, say what the code now does and stop**, as the diff and the changeset already do: "Guest sessions now last 14 days." Never what was wrong with the old behaviour, how it could be abused, or which finding the change answers. Those stay in the tracker issue.

### Workspaces affected

Each workspace by its `package.json` `name`, then the changeset: which packages at which bump, or that none is needed because `scripts/changeset-required.sh` printed `skip`. Quote the script's verdict, not your reading of the allowlist.

### Issues

The closing lines come first, in plain text. GitHub ignores a closing keyword inside a table, a code span, a code block or an HTML comment.

```markdown
## Issues

Closes #9101
Closes englishstreetventures/osn-tracker#<n>

Part of #9001

**Raised against this branch**

- #9102 — Cire: show organisers when a resent invite was opened
- englishstreetventures/osn-tracker#<n>

**Follow-up pull requests**

- #9104 — Cire API: invite lookup follow-up — englishstreetventures/osn-tracker#<m>
```

1. **The branch closes every issue it fixes**: the issue `new-feat` took or opened, any other public issue the work finished, every tracker issue for a finding it fixed. Every branch traces to an issue, so a body with neither a `Closes` nor a `Part of` line has lost one: find it, or open it with `write-issue`. Only when you can do neither — no network, nothing to search — write one line under `## Issues` saying the branch closes no issue and why, and name in your report the issue you would open.
2. **A public issue is `Closes #N`**, one per line, nothing else on the line. GitHub's Development sidebar shows each title; a table beside the lines says the same thing twice.
3. **A tracker issue is `Closes englishstreetventures/osn-tracker#N`**, after the public lines, and nothing more. No finding ID, no title, no word about the defect — not here, not in the title or any other section, not in the branch name or a commit message. `englishstreetventures/osn` is public and the tracker is not. The line closes the issue on merge, because the owner can see both repositories; a reader who cannot sees a reference that goes nowhere.
4. **An issue the branch only partly fixes is `Part of #N`**, never `Closes` — and the pull request that finishes it is `Closes #N`, however many before it wrote `Part of`. A merge closes only what its `Closes` lines name, so an issue whose last part merges as `Part of` stays open with nothing left to do. Before writing `Part of #N`, read the issue's **Done when** and the pull requests that named it before this one:

   ```bash
   gh api repos/englishstreetventures/<repo>/issues/<n> --jq .body
   gh api --paginate 'repos/englishstreetventures/<repo>/issues/<n>/timeline?per_page=100' \
     --jq '.[] | select(.event=="cross-referenced" and .source.issue.pull_request) | "#\(.source.issue.number) \(.source.issue.pull_request.merged_at // .source.issue.state) \(.source.issue.title)"'
   ```

   Write `Closes #N` when every item will be met once this branch merges, by this branch or by a pull request the timeline shows merged. An item handed to another issue counts as met: list that issue under **Raised against this branch** (rule 7), whoever opened it — a public one with a few words after its title naming the item it takes, a tracker one as its bare reference and nothing more (rule 3); when `#N` is itself a tracker issue, no words name the item at all — and never `#N` again (rule 6). Any other item still open keeps it `Part of #N`. So does a read that cannot run, and the report then says the check did not run.
5. **A closing keyword closes wherever it sits.** `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves` or `resolved` directly before an issue reference closes that issue on merge, in prose as much as in the closing block: "this fixes #9001 in part" closes #9001. Reword it, or write `Part of`.
6. **Each issue appears once in the body.** It is a `Closes` line, a `Part of` line, an entry under **Raised against this branch**, or a line under **Out of scope** — never two of them. A finding `prep-pr` Step 7 filed and the branch then fixed was raised and closed in the same branch: it is a `Closes` line and nothing else. Listing it under **Raised** as well tells the reader the work is still outstanding when the merge has finished it.
7. **Raised against this branch** lists every issue raised by its own review or split out of its work that **stays open after the merge**, whoever filed it and whenever: a deferral, a finding left open as out of scope, unrelated or larger work, a finding left unfixed in scope. A public one by number and title; a tracker one by its bare reference. An issue found while auditing another package goes in one line under **Out of scope**, not here. Most of what a review finds is fixed rather than raised (`prep-pr` Step 6), so this list is short; `None` is the usual answer. **Follow-up pull requests**, after it, lists the pull request this session opened to fix what the branch's review found outside it, by number and title, with the issues it will close on the same line; those issues appear nowhere else in the body. A follow-up that fixes a tracker finding has a title naming only the area (Step 3), so it says nothing more here. Leave the lead-in out when there are none.
8. **Never open a public issue to stand in for a tracker one**, whatever the body would otherwise lack. When the tracker lines are refused (Step 6) and no public issue closes, `## Issues` reads `Tracked privately.`

### Decisions

One `###` per decision, a plain-English heading, and four fields in this order:

```markdown
### Tracker issues close on a bare reference — decided by the owner

- **Issue** — what the problem was.
- **Why** — why it mattered: a risk, a correctness or a design concern.
- **Solution** — what was done.
- **Rationale** — why this is the right answer, and what was rejected.
```

- **A choice that was the owner's to make is a decision to overrule.** Where you took a default because the owner was not there to ask — an unconfirmed changeset summary, a scope cut, a split you did not make — end the heading `— owner's call`, and say in **Rationale** what you chose, the option you did not take, and what changes if the owner picks it. The branch is complete with the default, so it does not make the pull request a draft.
- **A choice still open, that this change waits on**, ends its heading `— open, for the owner`: **Solution** gives the options, **Rationale** the one you recommend and what each costs. The pull request is a draft until the owner answers (`prep-pr` Step 9), and its `**Do not merge until**` line names this heading.
- **A choice the owner already made is recorded as theirs**: `— decided by the owner`, saying where (the issue, the brief). A reviewer does not relitigate it, and a later reader knows it was not the agent's.
- **No security, performance or compliance finding appears here**, fixed, deferred or dismissed. Each one is a tracker issue (`prep-pr` Step 7). The body carries a fixed one as its `Closes` line and a deferred one under **Raised against this branch**, both bare; a dismissed one, closed as not planned, not at all. Test-coverage gaps (`T-`) and state findings (`G-`) are not tracker findings and may appear.
- Lint fixes, formatting and anything the diff already says do not belong.

The section ends with **Out of scope** as a bold lead-in, never a heading: one line per thing the work found and left alone that is not raised against this branch — usually an issue in a package it does not touch — as its issue reference and nothing else. `**Out of scope** — None.` when there is nothing.

### Test plan

A table, one row per gate, every row from a command you ran in this worktree:

```markdown
| Gate | Command | Commit | Result |
|---|---|---|---|
| Script tests | `bun run test:scripts` | `3f9c2a1` | 214 pass, 0 fail |
| Lint | `bun run lint` | `3f9c2a1` | 0 errors |
| Type check | `bun run typecheck` | — | NOT RUN — docs-only diff; lefthook runs it on push |
```

- **Commit** is the short SHA the gate ran on. A later commit — a review fix, a rebase — leaves each row on an older SHA unproven for what it changed: run the gate again, or say which rows still stand and why.
- **Result** is what the command printed: a count, the failure, the error. Never a tick, "passes", "green" or a count you did not watch appear. An invented green row is the one fault in a body no reviewer can see.
- **`NOT RUN`, with its reason, is a correct row** — a gate you skipped, could not run, or are leaving to CI. CI has not run when the pull request opens, so its result is not yours to report.
- Below the table: what a reviewer must try by hand, and what stayed unverified, said plainly.

## Step 5 — Rules for every body

1. **Every sentence is true of the head commit.** Edit the body after any push that changes what it describes.
2. **No next steps without an issue.** "Follow-ups", "will land in a later PR", "note for whoever merges second" are an issue number or nothing (`AGENTS.md`: a deferral gets an issue).
3. **Point at the code** for public matters: file and line, the function, the route. Never for a tracker finding.
4. **Plain words**, as in `write-issue` Step 5: no slash shorthand, acronyms spelled out once, no planning labels the reader cannot look up ("wave 3", "GP-1").
5. **Wiki by repo path**, never a `[[wikilink]]`, which does not resolve on GitHub.
6. **Nothing personal**: no email address or account detail that is not already in the code.

## The faults, by name

Each of these has shipped in this repository's pull requests.

| Fault | Looks like | Instead |
|---|---|---|
| Says it closes nothing | `This branch closes no issue.` above two closing lines appended after the metrics block | Every closing line in `## Issues`, and the section agreeing with them |
| No issue at all | A body with no `Closes` and no `Part of` on a branch that started from an issue | Step 4, Issues rule 1 |
| Last part left as `Part of` | Every pull request for an issue writes `Part of #N`, the last one included, with the rest of its Done when handed to another issue, so no merge closes it and its card sits In Progress for weeks | Step 4, Issues rule 4: read its Done when and its timeline; the part that finishes it is `Closes` |
| Said three times | A table, a comma-joined `Closes #1, closes #2` line and four single lines for the same four issues | One `Closes` line per issue |
| Closed and raised | Four tracker issues as `Closes` lines and the same four again under **Raised against this branch**, so the merge looks as if it leaves work behind | A fixed issue is its `Closes` line only; **Raised** holds what stays open (Issues rule 6) |
| Tracker finding in public | A tracker reference beside its finding ID; a decision headed by a finding ID; prose saying how the fixed defect was reached | The bare reference; the rest in the tracker issue |
| Gate with no commit | A test plan that never says which commit it ran on | The `Commit` column |
| Gate left to CI | "`ci.yml` runs it on this PR" as a result | `NOT RUN — left to CI` |
| No test plan | Five sections and no `## Test plan` | The skeleton, first |
| Buried owner action | Production migrations in a `## Follow-ups` section at the bottom; a post-merge workflow run in the middle of the Summary | At the end of `## Impact`, as a bold lead-in |
| Change without why | "Adds a `resend` route and an `INVITE_RESEND_KEY` secret", and nothing on who needed it | `## Impact`: who is better off, and by how much |
| Next steps with no issue | "Note for whoever lands second: rebase that paragraph and recount"; a `## Follow-ups` list | An issue number; a check nobody has made yet is an unverified line under the test plan |
| File-list summary | A Summary built from function and file names | What changes, for whom, and why |
| Personal detail | The owner's email address in a public body | Leave it out |
| Evidence only in an artifact | An Impact number, a failing test or a screenshot the owner must see, shown only in the Artifacts tab | In the body; the artifact holds the rest of the output (Step 4 §Artifacts) |
| Stale artifact | An artifact from before a review-fix push, describing a commit the branch has moved past | Run its command on the new head and publish it again |
| Component with no way to see it | A pull request that adds or changes a `@shared/ui` component and names no story, so the owner reads the diff to picture it | `### Lab stories` at the end of `## Summary` |

## Step 6 — Open it, or edit it

Check before sending:

- [ ] `grep -c '^## \(Impact\|Summary\|Workspaces affected\|Issues\|Decisions\|Test plan\)$' PR-BODY.md` and `grep -c '^## ' PR-BODY.md` both print `6`.
- [ ] `## Impact` is not `None`, says who is better off, and carries a number wherever the change has one — unless the body closes a tracker issue, where it says only what the code now does. Then this prints nothing:

  ```bash
  grep -niE 'down from|no longer|previously|used to|→|->|was exposed' PR-BODY.md
  ```

- [ ] No count in the body comes from production data.
- [ ] Owner actions, if any, at the end of `## Impact`.
- [ ] A change to a screen carries screenshots after the Impact text, side by side in a table, each `<img>` with a `width` (Step 4 §Screenshots). This prints nothing:

  ```bash
  perl -ne 'print "$.: $_" if /!\[[^]]*\]\(https:\/\/raw\.githubusercontent|<img (?![^>]*width=)/' PR-BODY.md
  ```
- [ ] If it waits on the owner (`prep-pr` Step 9), it opens as a draft and a `**Do not merge until**` line, starting its own line, says what for: the first command prints at least `1`. No such line names a tracker issue: the second prints nothing.

  ```bash
  grep -cE '^\*\*Do not merge until\*\*' PR-BODY.md
  grep -niE 'do not merge until.*osn-tracker' PR-BODY.md
  ```

- [ ] One plain `Closes` line per fixed issue, in `## Issues`, tracker lines last and bare; `Part of` only while an item of the issue's **Done when** stays open after the merge (Issues rule 4); no closing keyword in prose before an issue the branch does not close.
- [ ] No issue is listed twice — a `Closes` issue is not also under **Raised against this branch** or under **Out of scope** at the end of `## Decisions`. This prints nothing:

  ```bash
  awk '/^## Issues$/{f=1;next} /^\*\*Out of scope\*\*/{f=1} /^## /{f=0} f' PR-BODY.md \
    | grep -oE '([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)?#[0-9]+' \
    | sed 's#^englishstreetventures/osn\##\##' | sort | uniq -d
  ```
- [ ] No finding ID in the title, the branch name, a commit message or the body — these four print nothing:

  ```bash
  echo "<title>"                               | grep -nE '(^|[^A-Za-z0-9])[SPC]-[A-Z][0-9]+'
  git branch --show-current                    | grep -nE '(^|[^A-Za-z0-9])[SPC]-[A-Z][0-9]+'
  git log --format=%B "$DIFF_BASE"..HEAD       | grep -nE '(^|[^A-Za-z0-9])[SPC]-[A-Z][0-9]+'
  grep -nE '(^|[^A-Za-z0-9])[SPC]-[A-Z][0-9]+' PR-BODY.md
  ```

- [ ] Every test-plan row has a command, a commit and what it printed, or `NOT RUN` and why.
- [ ] Each artifact the body names is one Step 4 §Artifacts allows, its file passed that section's grep, and its publish printed a number. A branch that fixes or leaves open a tracker finding names none.

Push the branch first (`git push -u origin HEAD`, never `--no-verify`), then open the pull request through REST, from the body file:

```bash
gh api repos/englishstreetventures/osn/pulls \
  -f title="<title>" -f head="<branch>" -f base="<base>" \
  -F body=@PR-BODY.md \
  --jq '"\(.number) \(.html_url)"'
```

- **REST, not `gh pr create`**: `gh pr create` goes through GraphQL, whose hourly limit every agent on the account shares.
- `base` is required and has no default: `main`, or the parent branch of a stacked pull request.
- `-F body=@<file>` reads the file and `-f` keeps the title a string. Never pass the body inline: an inline body mangles backticks and `$` in the local shell.
- It opens ready for review unless it waits on the owner (`prep-pr` Step 9) or the task asks for a draft: then add `-F draft=true`. A draft still runs CI, and GitHub will not merge it. One already open becomes a draft with `gh pr ready --undo <n>`, since REST cannot convert one.

Edit it whenever the title or body stops being true. Before any push to its branch or any body edit, read its state:

```bash
gh api repos/englishstreetventures/osn/pulls/<n> --jq '{state, merged}'
```

On `merged: true` or `state: closed`, stop. Do not PATCH the body and do not push to the branch: a merged pull request's body is the record of what merged. Cut a new branch from `origin/main` and open a follow-up pull request for the change instead, with the open command above.

```bash
gh api -X PATCH repos/englishstreetventures/osn/pulls/<n> -F body=@PR-BODY.md --jq .html_url
```

The API replaces the whole body. Once `retro` has appended its block the local file is behind: fetch the live body first (`gh api repos/englishstreetventures/osn/pulls/<n> --jq .body > PR-BODY.md`), edit that, and send it back.

Publish the artifacts once it is open, and again after any push (Step 4 §Artifacts). The same merged-or-closed check comes first: a merged pull request's artifacts are part of its record too. List what the head has, with the commit each version describes:

```bash
gh api "repos/englishstreetventures/osn/pulls/<n>/artifacts" --jq '.[] | "\(.number) \(.name) \(.commit_oid)"'
```

### Check the closes registered

Straight after opening, before you report the number, ask GitHub which issues the merge will close. REST cannot say — an issue's timeline shows the same `cross-referenced` event for a closing line as for a plain mention. One GraphQL call can:

```bash
gh api graphql -F n=<number> -f query='query($n: Int!) { repository(owner: "englishstreetventures", name: "osn") { pullRequest(number: $n) { closingIssuesReferences(first: 25) { nodes { number repository { nameWithOwner } } } } } }' \
  --jq '.data.repository.pullRequest.closingIssuesReferences.nodes[] | "\(.repository.nameWithOwner)#\(.number)"'
```

Every `Closes` line must come back; GitHub lists them by issue number, not in body order. If one is missing, it is not of the form `Closes #N` or `Closes englishstreetventures/osn-tracker#N`, or it sits in a table or a code span: fix the file, `PATCH` it, check again. If one comes back that should not, a closing keyword in prose put it there.

- **A tracker line can only come back to a token that can read the tracker.** In an environment whose token cannot, say so in your report instead of editing again.
- **A stacked pull request lists nothing**: GitHub reads closing keywords only on a pull request whose base is the default branch. Say so in your report; the check runs again once the parent merges and GitHub retargets this one to `main`, and an issue still open after the merge is closed by hand with a comment naming the pull request.
- **The session-metrics card does not take its issue from this list.** It names the issue in the branch's `NEW-FEAT.md` when the pull request links it, else the first `Closes` line of the body, and divides by the sum of the ratings of every issue in this repository the pull request closes, or, when it links none here, of the tracker issues it closes (`wiki/conventions/session-metrics.md` §Which issue a card names, and what it divides by). So put the branch's own issue on the first `Closes` line. When the card still names the wrong one, tell `retro` the branch's issue number, which it passes as `--issue` — this repository's issue only, never a tracker number.

### When a tracker line is refused

The permission classifier can refuse a write that adds a `Closes englishstreetventures/osn-tracker#N` line to a public body, as "Excess Sensitive Detail". **Do not try again by another route** — another command, a split edit, a comment on the pull request, a commit message, a different file. A workaround makes the disclosure the refusal declined. Remove the refused lines and send the same body without them; that opens or updates the pull request, and it is not a retry. Then put the tracker numbers in your report to whoever dispatched you, and in the `prep-pr` report, saying the classifier refused them: the owner adds the lines, or closes those tracker issues by hand after the merge. The public body says nothing about the missing lines (Issues rule 8), and the check above will not list them.

## No network, no `gh`

Write the body file anyway; it is the deliverable. Record that the pull request was not opened, the base it should target, that its closes were not checked, and that no artifact was published. The body names no artifact. Never describe a pull request as opened, or its closes as registered, when the command did not run.
