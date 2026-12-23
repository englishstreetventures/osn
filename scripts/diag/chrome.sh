#!/bin/bash
# VARIANT changes one thing about the browser.
args=()
for a in "$@"; do
  case "$VARIANT:$a" in
    noswift:--enable-unsafe-swiftshader) ;;
    noshot:--enable-features=CDPScreenshotNewSurface) ;;
    full:--headless) args+=(--headless=new) ;;
    *) args+=("$a") ;;
  esac
done
[ "$VARIANT" = noswift ] && args+=(--disable-gpu)
exec "$REAL_CHROME" --remote-debugging-port=9333 "${args[@]}"
