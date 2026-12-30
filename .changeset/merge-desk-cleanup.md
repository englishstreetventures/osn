---
"@tools/merge-desk": minor
---

The desk clears up more by itself, and sooner. A merged worktree goes 12 hours after its last use, even while the session that used it works on something else. A subagent's worktree goes too, once nothing uses it and GitHub holds its commits. Review reports and pull-request bodies left in a merged worktree are archived and no longer keep it. Screenshots and test output go with their worktree. Once a day the desk deletes screenshot folders in `main/` untouched for 14 days, entries of the shared temporary folder untouched for 7 days, and its own archives after 30 days. `tick --dry-run` says why it keeps each worktree.
