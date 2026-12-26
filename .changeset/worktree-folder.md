---
"@tools/pr-metrics": patch
---

The session-metrics collector reads sessions from worktrees beside the bare repository, `<name>/` next to `<name>.git`, removed ones too, and counts a record by its branch name only when it was made in this repository.
