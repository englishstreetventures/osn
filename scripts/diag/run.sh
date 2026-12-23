#!/bin/bash
# run.sh <copies|suite>: loop the files that froze until one freezes or six minutes pass.
root=$PWD; cd cire/host || exit 1
export REAL_CHROME; REAL_CHROME=$(find ~/.cache/ms-playwright -type f \( -name chrome-headless-shell -o -name headless_shell \) | head -1); export VARIANT=$2
[ "$VARIANT" = full ] && REAL_CHROME=$(find ~/.cache/ms-playwright -type f -name chrome -path '*chromium-*' | head -1)
workers=(); [ "$VARIANT" = one ] && workers=(--maxWorkers=1)
echo "variant: $VARIANT chrome: $REAL_CHROME"
export VITEST_BROWSER_EXECUTABLE_PATH=$root/scripts/diag/chrome.sh
out=$root/stuck.txt; : >"$out"; node "$root/scripts/diag/watch.mjs" 9333 "$out" & watcher=$!
files=(); filter=(); [ "$1" = short ] && filter=(-t "at 1280: (draws|is as long)")
if [ "$1" != suite ]; then
  for f in GuestsStack.households; do for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    c=tests/components/zz-$i-$f.browser.test.tsx; cp "tests/components/$f.browser.test.tsx" "$c"; files+=("$c"); done; done
fi
end=$((SECONDS + ${MINUTES:-5} * 60)); n=0
while [ $SECONDS -lt $end ] && ! grep -q STUCK "$out"; do
  n=$((n + 1)); s=$SECONDS
  setsid bunx --bun vitest run --project browser --project browser-touch --reporter=verbose "${workers[@]}" "${filter[@]}" "${files[@]}" >"/tmp/run-$n.log" 2>&1 & p=$!
  while kill -0 $p 2>/dev/null && ! grep -q DONE "$out" && [ $SECONDS -lt $((end + 240)) ]; do sleep 1; [ -f /tmp/flag ] || { ps -eo args | grep -c "[-]-disable-best-effort-tasks" >/tmp/flag; [ "$(cat /tmp/flag)" = 0 ] && [ "$VARIANT" = fix ] && rm /tmp/flag; }; done
  kill -9 -- -$p 2>/dev/null; wait $p 2>/dev/null; echo "run $n rc=$? $((SECONDS - s))s passed=$(grep -c '✓' "/tmp/run-$n.log")"
done
kill $watcher; echo "runs: $n; processes with the flag: $(cat /tmp/flag 2>/dev/null)"; grep -hE "✗|×|FAIL" /tmp/run-*.log | sort | uniq -c | cut -c1-200 | head -20
if grep -q STUCK "$out"; then echo "=== STUCK"; cat "$out"; echo "=== last tests"; grep '✓' "/tmp/run-$n.log" | grep -E 'households|RsvpView.layout' | cut -c1-190 | tail -12; fi
