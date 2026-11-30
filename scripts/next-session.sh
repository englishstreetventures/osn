#!/usr/bin/env bash
# Opens a fresh Claude Code session for the next phase of a multi-phase project.
#
#   bash scripts/next-session.sh <handoff-file> <name>
#
# <name> is the new session's display name: kebab-case, the feature and what
# its next phase does (musubi-design-totp-org-errors). The owner picks sessions
# by it, so a name that fits any phase (next-batch, next-phase, continue) is
# refused.
#
# The handoff file holds everything the next session needs; the new session's
# first prompt only points at it. With Rex running (REX_SERVER set), the script
# opens a new Rex session in the handoff file's directory running `claude`, and
# prints its session id. Without Rex, it starts a background session with
# `claude --bg` in that directory and prints its id. Only when neither can start
# one does it print the fish command for the owner to paste, and exit 2 so the
# caller knows no session was started.
set -euo pipefail

handoff="${1:-}"
label="${2:-}"
if [ -z "$handoff" ] || [ ! -f "$handoff" ] || [ -z "$label" ]; then
  echo "usage: bash scripts/next-session.sh <handoff-file> <name>" >&2
  echo "the handoff file must exist; <name> says what the next phase does" >&2
  exit 1
fi

if ! printf '%s' "$label" | grep -qE '^[a-z0-9]+(-[a-z0-9]+)+$' || [ "${#label}" -gt 48 ]; then
  echo "name '$label': kebab-case, two words or more, at most 48 characters" >&2
  exit 1
fi
case "$label" in
  next-batch | next-phase | next-session | continue-* | handoff-* | *-handoff | phase-[0-9]*)
    echo "name '$label' fits any phase; name the feature and what its next phase does" >&2
    exit 1
    ;;
esac

dir="$(cd "$(dirname "$handoff")" && pwd)"
file="$dir/$(basename "$handoff")"

if ! grep -qE '^## Next phase' "$file"; then
  echo "$file has no '## Next phase' section; write the handoff first" >&2
  exit 1
fi

# No single quotes: the fallback wraps this in single quotes for fish.
prompt="Read $file first. It is the handoff from the session that ran the previous phase. Do the one phase its Next phase section names, then stop and hand off as the one-phase-per-session rule in AGENTS.md says."

if [ -n "${REX_SERVER:-}" ] && command -v rex >/dev/null 2>&1 && command -v claude >/dev/null 2>&1; then
  created="$(rex new "$label" -c "$dir" --keep-open --json -- claude "$prompt")"
  printf '%s\n' "$created" | grep -m1 '"session_id"' | sed -E 's/.*"(session:[^"]+)".*/started \1/'
  exit 0
fi

# No Rex: a background Claude Code session in the handoff's directory. It
# prints "backgrounded · <id>"; `claude attach <id>` opens it. `-n` sets the
# name the session picker and terminal title show.
if command -v claude >/dev/null 2>&1; then
  created="$(cd "$dir" && claude --bg -n "$label" "$prompt" 2>&1)" || true
  id="$(printf '%s\n' "$created" | sed -nE 's/^backgrounded · ([[:alnum:]]+).*/\1/p' | head -n1)"
  if [ -n "$id" ]; then
    echo "started $id (claude attach $id)"
    exit 0
  fi
  printf '%s\n' "$created" >&2
fi

echo "No session started; paste this into a terminal (fish):"
echo "cd '$dir'; and claude -n '$label' '$prompt'"
exit 2
