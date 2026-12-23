#!/usr/bin/env bash
# The test files a change adds or edits, by the tier that runs them. Read by
# the `changes` job in .github/workflows/ci.yml, which starts one `Repeat
# changed tests` job per tier it prints, and by scripts/repeat-changed-tests.ts
# when that runs with --base.
#
# usage: git diff -M -z --name-status <base> HEAD | bash scripts/changed-test-files.sh
#
# Prints one line of JSON, each tier with files and its paths:
#   {"unit":["a/tests/b.test.ts"],"browser":[...],"e2e":[...]}
#
# A deleted file and a pure rename are left out; a renamed and edited file is
# listed by its new path. Tests that a command of their own runs are left out:
# `*.test.sh`, `*.e2e.ts`, `*.slow.ts`, `*.tear.ts`, and the flows outside
# tools/e2e/tests/flows/. Whether a listed file really runs is for the runner
# to see: many D1 files look like unit tests here and skip themselves there.
#
# Exit: 0 with the JSON; 1 when the input is not `-z --name-status` output.
#
# Tests: scripts/tests/changed-test-files.cli.test.ts.
set -euo pipefail

tier_of() {
  case "$1" in
    tools/e2e/tests/flows/*.flow.ts) echo e2e ;;
    *.browser.test.ts | *.browser.test.tsx) echo browser ;;
    tests/*.test.ts | tests/*.test.tsx | */tests/*.test.ts | */tests/*.test.tsx) echo unit ;;
  esac
}

field() {
  IFS= read -r -d '' "$1" || {
    echo "error: a status with no path; pass \`git diff -M -z --name-status\` output" >&2
    exit 1
  }
}

listed=()
status=""
while IFS= read -r -d '' status; do
  path=""
  field path
  case "$status" in
    R* | C*) field path ;;
  esac
  case "$status" in
    D | R100 | C100) continue ;;
  esac
  tier=$(tier_of "$path")
  [ -z "$tier" ] || listed+=("$tier" "$path")
done
if [ -n "$status" ]; then
  echo "error: input does not end in a NUL; pass \`git diff -M -z --name-status\` output" >&2
  exit 1
fi

jq -cn '[$ARGS.positional | range(0; length; 2) as $i | {tier: .[$i], path: .[$i + 1]}]
  | group_by(.tier) | map({(.[0].tier): map(.path)}) | add // {}' \
  --args -- ${listed[@]+"${listed[@]}"}
