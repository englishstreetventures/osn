#!/usr/bin/env bash
# Commits what .github/workflows/release.yml's release job changed and pushes
# it — either to the branch the checkout tracks, or (with `--pr-branch <name>`)
# to a dedicated release branch and opens or updates a pull request targeting
# `main` with auto-merge enabled so it lands through the merge queue.
#
# Run from the repository root by that job's final step, after
# `git config user.name` and `user.email`; tested by
# scripts/tests/release-commit.test.sh.
#
# Stages only the paths the job writes: the version bumps from
# `bun run version` (package.json and CHANGELOG.md files, consumed changesets,
# bun.lock) and the lint-warning ceiling that
# `scripts/guard-lint-warnings.sh --lower-to` lowered. Exits 0 without a
# commit when none of them changed. The message says which of the two the
# commit holds.
#
# --no-verify on both commit and push: the lefthook pre-commit and pre-push
# hooks run `bun audit` and a type check, which fail on pre-existing
# transitive advisories and would abort this push. CI (Type Check, Build &
# Test) is the real gate; this commit carries generated version bumps and the
# ceiling's value line only.
set -euo pipefail

pr_branch=""
base_branch="main"

while [ $# -gt 0 ]; do
  case "$1" in
    --pr-branch)
      [ $# -ge 2 ] || {
        echo "usage: release-commit.sh [--pr-branch <branch>] [--base <branch>]" >&2
        exit 2
      }
      pr_branch="$2"
      shift 2
      ;;
    --base)
      [ $# -ge 2 ] || {
        echo "usage: release-commit.sh [--pr-branch <branch>] [--base <branch>]" >&2
        exit 2
      }
      base_branch="$2"
      shift 2
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

ceiling="scripts/lint-warning-ceiling.txt"

git add '**/package.json' '**/CHANGELOG.md' .changeset/ bun.lock "$ceiling"

if git diff --staged --quiet; then
  echo "Nothing to commit."
  exit 0
fi

if git diff --staged --quiet -- "$ceiling"; then
  message="chore: version packages"
  title="Release: version packages"
elif git diff --staged --quiet -- ":(exclude)$ceiling"; then
  message="chore: lower the lint-warning ceiling"
  title="Release: lower the lint-warning ceiling"
else
  message="chore: version packages, lower the lint-warning ceiling"
  title="Release: version packages and lower the lint-warning ceiling"
fi

changed_packages=$(git diff --staged --name-only -- '**/package.json' | sed 's|/package\.json$||' | sort -u)
consumed_changesets=$(git diff --staged --diff-filter=D --name-only -- '.changeset/*.md' | grep -v '^\.changeset/README\.md$' || true)

if [ -n "$pr_branch" ]; then
  git checkout -B "$pr_branch"
fi

git commit --no-verify -m "$message"

git_push() {
  if [ -n "${RELEASE_TOKEN:-}" ]; then
    local auth
    auth=$(printf 'x-access-token:%s' "$RELEASE_TOKEN" | base64 | tr -d '\n')
    GIT_CONFIG_COUNT=1 \
      GIT_CONFIG_KEY_0=http.https://github.com/.extraheader \
      GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth" \
      git push --no-verify "$@"
  else
    git push --no-verify "$@"
  fi
}

if [ -z "$pr_branch" ]; then
  git_push
  exit 0
fi

git_push --force origin "HEAD:refs/heads/$pr_branch"

run_gh() {
  if [ -n "${RELEASE_TOKEN:-}" ]; then
    GH_TOKEN="$RELEASE_TOKEN" gh "$@"
  else
    gh "$@"
  fi
}

workspaces_list="None"
if [ -n "$changed_packages" ]; then
  workspaces_list=$(printf '%s\n' "$changed_packages" | sed 's/^/- `/' | sed 's/$/`/')
fi

summary_lines="- Automated release batch from \`.github/workflows/release.yml\`."
if [ -n "$consumed_changesets" ]; then
  count=$(printf '%s\n' "$consumed_changesets" | wc -l | tr -d ' ')
  summary_lines="${summary_lines}"$'\n'"- Consumed ${count} unreleased changeset(s) and updated package versions and changelogs."
fi
if ! git diff --quiet HEAD~1 HEAD -- "$ceiling"; then
  summary_lines="${summary_lines}"$'\n'"- Lowered \`scripts/lint-warning-ceiling.txt\` to match the measured warning count on \`${base_branch}\`."
fi

body=$(cat <<EOF
## Impact

Publishes the batched package version bumps and changelog updates (and any lowered lint-warning ceiling) through the merge queue in one pull request.

## Summary

${summary_lines}

## Workspaces affected

${workspaces_list}

## Issues

None

## Decisions

None

## Test plan

- Verified by CI and required checks on this pull request before auto-merge.
EOF
)

pr_number=$(run_gh pr list --base "$base_branch" --head "$pr_branch" --state open --json number --jq '.[0].number // empty')

if [ -z "$pr_number" ]; then
  run_gh pr create --base "$base_branch" --head "$pr_branch" --title "$title" --body "$body"
  pr_number=$(run_gh pr list --base "$base_branch" --head "$pr_branch" --state open --json number --jq '.[0].number // empty')
else
  run_gh pr edit "$pr_number" --title "$title" --body "$body"
fi

if [ -n "$pr_number" ]; then
  auto_enabled=$(run_gh pr view "$pr_number" --json autoMergeRequest --jq '.autoMergeRequest != null')
  if [ "$auto_enabled" != "true" ]; then
    run_gh pr merge "$pr_number" --squash --auto
  fi
fi
