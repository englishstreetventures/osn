---
"@cire/db": patch
---

The migration-flow test gives the migration generator its clock through a new `--now` flag instead of waiting a second between runs. A run without the flag names files as before.
