#!/usr/bin/env bash
# Runs a heavy command when this Mac's one turn for them is free, so test runs
# from different worktrees and Claude accounts follow each other instead of
# starving each other. scripts/heavy.ts holds the queue.
#
# usage: bash scripts/heavy.sh [--low] <command> [args...]
#        bun scripts/heavy.ts status
#
# --low also gives the command a low CPU priority. Only for commands whose
# tests have generous time limits.
#
# On CI, on any system but macOS, and inside a turn it runs the command at
# once, in this process.
#
# Tests: scripts/tests/heavy.cli.test.ts.
set -euo pipefail

if [ -n "${CI:-}" ] || [ -n "${OSN_HEAVY_TURN:-}" ] || [ "$(uname)" != Darwin ]; then
  [ "${1:-}" != --low ] || shift
  exec -- "$@"
fi

exec bun "$(dirname "${BASH_SOURCE[0]}")/heavy.ts" run "$@"
