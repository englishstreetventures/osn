---
"@cire/db": patch
---

The `migrations:rewrite` label no longer lets a change edit, delete or rename a file in `migrations-archive/long-lived/`. A file gets in only as a move out of `migrations/` under the same name, byte for byte.
