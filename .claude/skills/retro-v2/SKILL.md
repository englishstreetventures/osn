---
name: retro-v2
description: Use when a branch has finished and the session-metrics card is all that is wanted — writes and commits the card, normally just before `prep-pr`'s first push, puts its block on the pull-request body, and stops. The card-only half of `retro`, for sessions running close to their token budget. Where there is room to think, run `retro` instead — this one deliberately produces no findings and changes nothing.
---

Write the session-metrics card for the branch named in `$ARGUMENTS`, or the current branch if empty. Then stop.

## Deliverable and scope

Produce one thing: **the card** (`.claude/metrics/<branch-slug>.json`, or `<branch-slug>-<pr>.json` on a reused branch name), committed, plus its `<details>` block in `${TMPDIR:-/tmp}/card-<branch-slug>.md` (or appended to the open PR body). Produce no `RETRO.md`, no findings, and no edits to skills, `AGENTS.md`, wiki, or tests.

Run this only when the session is close to its context/token budget; run `retro` otherwise (`retro` can always read this committed card later).

## Preconditions

Reuse `prep-pr`'s `network`, `gh`, and `transcripts` answers when already probed in this session. Otherwise check once in one command:

```bash
git ls-remote --exit-code origin HEAD >/dev/null 2>&1 && echo "network: yes" || echo "network: no"; command -v gh >/dev/null && gh auth status >/dev/null 2>&1 && echo "gh: yes" || echo "gh: no"; ls ~/.claude/projects >/dev/null 2>&1 && echo "transcripts: yes" || echo "transcripts: no"
```

- `transcripts: no`: still write the card (diff + zero spend) and state in the final message that spend was unmeasured — never present a zero-spend card as cheap.
- An existing committed card in `.claude/metrics/` keeps its measured spend even after transcripts are gone.

## Step 1 — Write and commit the card

```bash
BRANCH=$(git branch --show-current)
SLUG=$(printf '%s' "$BRANCH" | tr -c 'a-zA-Z0-9._-' '-' | sed 's/^-*//;s/-*$//')
PR=$(gh pr view --json number --jq .number 2>/dev/null || true)
BLOCK="${TMPDIR:-/tmp}/card-$SLUG.md"
BASE="origin/$(git config --get "branch.$BRANCH.gh-merge-base" || echo main)"
```

**Before the pull request opens** (the usual `prep-pr` Step 9 case — `--resolve-issue` finds no PR yet): match only a bare `#N` or `englishstreetventures/osn#N` from `NEW-FEAT.md` so a tracker reference leaves `FLAGS` empty:

```bash
ISSUE=$(grep -m1 -oE '^Issues?: (englishstreetventures/osn)?#[0-9]+' NEW-FEAT.md 2>/dev/null | grep -oE '[0-9]+$' || true)
FLAGS=()
[ -n "$ISSUE" ] && FLAGS=(--issue "$ISSUE" --issue-labels \
  "$(gh issue view "$ISSUE" --repo englishstreetventures/osn --json labels --jq '[.labels[].name] | join(",")')")
bun run --cwd tools/pr-metrics card -- "${FLAGS[@]}" --base "$BASE"
bun run --cwd tools/pr-metrics card -- "${FLAGS[@]}" --base "$BASE" --format markdown > "$BLOCK"
```

**Once the pull request is open** (adopted branch or re-run):

```bash
bun run --cwd tools/pr-metrics card -- --resolve-issue --base "$BASE"
bun run --cwd tools/pr-metrics card -- --resolve-issue --base "$BASE" --format markdown > "$BLOCK"
```

Five invariants (never break these):

1. **Never pass a tracker issue number or tracker labels to `--issue` or `--issue-labels`.** Cards are public; only this repository's issue number and labels may reach a card (`--resolve-issue` reads only tracker `complexity:` labels when no public issue is linked).
2. **Never hand-roll `.closingIssuesReferences[0].number` in shell.** It drops the repository and collides across repos; always let `--resolve-issue` resolve it. Check `issue.number` and `complexity.issues` on the written card and re-run with `--issue <public-n>` if it named the wrong public issue.
3. **On an already-open PR, check state before committing** — if `merged: true` or `state: closed`, stop (never commit to, push, or edit a merged/closed PR; cut a new branch from `origin/main` for the card):

```bash
[ -n "$PR" ] && gh api "repos/englishstreetventures/osn/pulls/$PR" --jq '{state, merged}'
```

4. **Stage only the single card file, never `.claude/metrics/`.**

```bash
CARD=".claude/metrics/$SLUG.json"
[ -n "$PR" ] && [ -f ".claude/metrics/$SLUG-$PR.json" ] && CARD=".claude/metrics/$SLUG-$PR.json"
git add "$CARD"
git commit -m "chore: session-metrics card for $BRANCH"
```

5. **If `card` exits 1 on a reused-branch collision**, retry with `--pr <n>` or `--resolve-issue` only if the error asks for it; otherwise **stop with no commit and no block** and quote the error.
6. **The `SessionEnd` hook is only a `--if-absent` fallback** and never overwrites a committed card.

## Step 2 — Put the block on the PR body

- **Before the PR opens** (or when `review-pr` Step 7 is about to push): stop after committing; the caller appends `$BLOCK` to `PR-BODY.md` and pushes once.
- **On an already-open PR** (verified open in Step 1): push and append `$BLOCK` only when `^<details><summary>Session metrics` is absent (never match bare `<details>`, and never rewrite the body from memory or add a 7th `##` heading):

```bash
git push
BODY=$(gh pr view "$PR" --json body --jq .body)
COUNT=$(printf '%s\n' "$BODY" | grep -c '^<details><summary>Session metrics' || true)
if [ "$COUNT" -eq 0 ]; then
  BODY_FILE="${TMPDIR:-/tmp}/body-$SLUG.md"
  printf '%s\n' "$BODY" > "$BODY_FILE"
  cat "$BLOCK" >> "$BODY_FILE"
  gh pr edit "$PR" --body-file "$BODY_FILE"
fi
```

## Finish

Report the card path, PR number (or none yet), resolved issue and `complexity.declared`, and `spend.usd_equivalent`. State plainly that analysis was skipped and `retro` can read this card later. Do not volunteer findings or commentary.
