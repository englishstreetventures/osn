#!/usr/bin/env bash
# Fails the build when Solid's server-component runtime reaches the Worker bundle.
#
# The site renders no Solid server components, so `stub-solid-server-components.ts`
# points the Solid renderer's imports of `@solidjs/web/frames` and
# `@solidjs/web/server-functions` at a module that throws. This checks both
# sides: the stub's message is in `dist/server`, so the plugin still catches the
# renderer's import; and neither real module is. `solid.frames.shell` is a string
# only `@solidjs/web/frames` carries, and the request message only
# `@solidjs/web/server-functions`. If a renderer upgrade stops importing the two
# modules at all, the first check fails: remove the plugin and this guard together.
set -euo pipefail

name=guard-no-server-components-in-server
dir="${1:-.}/dist/server"
if [ ! -d "$dir" ]; then
  echo "$name: no $dir; run astro build first" >&2
  exit 1
fi

failed=0
if ! grep -rqF "cire/invites builds without Solid server components" "$dir"; then
  echo "$name: dist/server lacks the stub for Solid's server components, so the" >&2
  echo "renderer no longer imports them by the path stub-solid-server-components.ts" >&2
  echo "catches. If it no longer imports them at all, remove the plugin and this guard." >&2
  failed=1
fi
for marker in "solid.frames.shell" "Cannot call server function outside of a request"; do
  if found=$(grep -rlF "$marker" "$dir"); then
    echo "$name: Solid's server-component runtime reached the Worker bundle (\"$marker\"):" >&2
    echo "$found" >&2
    failed=1
  fi
done
if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "$name: dist/server holds the stub and neither server-component module"
