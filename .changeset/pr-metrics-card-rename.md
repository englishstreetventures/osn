---
"@tools/pr-metrics": patch
---

The collector writes a card to a temporary file and renames it into place, and refuses a `.claude` or `.claude/metrics` folder that is a symlink.
