#!/usr/bin/env bash
# Fails the build when the Temporal polyfill reaches a site's browser files.
#
# Usage: guard-no-temporal-polyfill.sh <directory the browser is served from>
#
# The main entry of `@shared/temporal` ships the polyfill, about 19 KB gzip, and
# any package the site bundles can import it. The bundle-size budget only warns
# and the first-load budget leaves lazy chunks out. `ZonedDateTime` is in any
# bundle that includes the polyfill.
set -euo pipefail

dir="${1:?usage: guard-no-temporal-polyfill.sh <directory>}"
if [ ! -d "$dir" ]; then
  echo "guard-no-temporal-polyfill: no $dir; run astro build first" >&2
  exit 1
fi
if found=$(grep -rl --include='*.js' ZonedDateTime "$dir"); then
  echo "guard-no-temporal-polyfill: the Temporal polyfill reached the browser files:" >&2
  echo "$found" >&2
  echo "Read time through @shared/temporal/now and @shared/temporal/iso instead." >&2
  exit 1
fi
echo "guard-no-temporal-polyfill: $dir has no ZonedDateTime"
