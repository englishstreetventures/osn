---
"@cire/db": patch
---

The migration history guard keeps the long-lived chain, with or without the `migrations:rewrite` label. A `.sql` file in `migrations-archive/long-lived/` is not edited, deleted or renamed, and gets in only as a move out of `migrations/` under the same name, byte for byte and mode 100644, which needs the label. A `.sql` file in `migrations/`, other than `0001_initial.sql`, is deleted or renamed only when `long-lived/` holds it under the same name.
