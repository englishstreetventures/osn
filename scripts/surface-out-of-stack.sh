#!/usr/bin/env bash
# CI's Type Check steps (the `typecheck` job in .github/workflows/ci.yml): runs
# a type-check command once and, when Bun says it did not finish checking a
# file, fails the step with that line in an ::error:: annotation and in
# $GITHUB_STEP_SUMMARY, so the job never ends on a bare "exited (1)".
#
# usage: surface-out-of-stack.sh <label> <command> [args...]
#   CI:  surface-out-of-stack.sh "Type check" bun run typecheck
#
# Bun prints one line per file it could not finish, on stderr, after its
# errors (`write_summary` in src/sema/driver/format.rs, Bun 1.4.5):
#
#   error: ran out of stack in <file>. This is a bug in Bun: errors in this file may be missing.
#   error: the code in <file> is nested too deeply: errors in this file may be missing.
#
# The first is Bun's checker running past its fixed per-task stack; the second
# is source nested too deeply to parse. Either way the file's other errors may
# be missing. Bun exits non-zero for both. The command's stderr is merged into
# what is read, and colour codes and carriage returns are stripped first. A
# line matches only when it is one of the two lines whole, from `error: ` to
# its fixed ending, alone or after turbo's `<package>:<task>: ` prefix, which
# is then dropped. So a type error or a source excerpt that quotes either
# message, wherever in its line, is not taken for it.
#
# Each run's output goes to the step's log and to a file under $RUNNER_TEMP.
# The annotation and the summary list each matching line once, in order, at
# most 40. GitHub keeps ten error annotations per step and Bun prints its own
# for each type error, so the summary is the place the line is sure to be.
#
# Not a retry: a file the checker did not finish is a failed check, and a
# rerun that passes would hide it.
#
# Exit: the command's status, or 1 when it exited 0 but printed a matching
# line; 2 for a usage error, before anything runs.
#
# Tests: scripts/tests/surface-out-of-stack.cli.test.ts.
set -uo pipefail

SHOWN=40

usage() {
  echo "usage: surface-out-of-stack.sh <label> <command> [args...]" >&2
  exit 2
}

[ $# -ge 2 ] || usage
label=$1
shift
[ -n "$label" ] || usage

dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/surface-out-of-stack.XXXXXX")
trap 'rm -rf "$dir"' EXIT

"$@" 2>&1 | tee "$dir/run.log"
status=${PIPESTATUS[0]}

esc=$(printf '\033')

LC_ALL=C tr -d '\r' <"$dir/run.log" |
  LC_ALL=C sed "s/$esc\[[0-9;]*[A-Za-z]//g" |
  LC_ALL=C grep -E '^([@A-Za-z0-9._/-]+:[A-Za-z0-9:._-]+: )?error: (ran out of stack in .+\. This is a bug in Bun: errors in this file may be missing\.|the code in .+ is nested too deeply: errors in this file may be missing\.)$' |
  LC_ALL=C sed -E 's/^[@A-Za-z0-9._/-]+:[A-Za-z0-9:._-]+: //' |
  LC_ALL=C awk '!seen[$0]++' >"$dir/incomplete"

found=$(wc -l <"$dir/incomplete" | tr -d ' ')
[ "$found" -gt 0 ] || exit "$status"

lines=$(head -n "$SHOWN" "$dir/incomplete")

# Text as a workflow command's data: GitHub reads %, CR and LF there as
# escapes and line ends, so they are escaped and the annotation stays one line.
data() {
  local text=$1
  text=${text//'%'/%25}
  text=${text//$'\r'/%0D}
  text=${text//$'\n'/%0A}
  printf '%s' "$text"
}

if [ "$found" -eq 1 ]; then
  what="1 file, so errors in it may be missing"
else
  what="$found files, so errors in them may be missing"
fi
shown=""
[ "$found" -le "$SHOWN" ] || shown=" The first $SHOWN:"

echo "::error::$(data "$label: Bun did not finish checking $what.$shown"$'\n'"$lines")"

fence='```'
{
  echo "### $label: Bun did not finish checking $what"
  echo
  echo "Bun's own lines, from this step's log.$shown"
  echo
  echo "${fence}text"
  echo "$lines"
  echo "$fence"
} >>"${GITHUB_STEP_SUMMARY:-/dev/null}"

[ "$status" -ne 0 ] || status=1
exit "$status"
