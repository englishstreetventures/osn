---
"@cire/api": patch
"@cire/db": patch
"@cire/infra": patch
---

The cire database refuses a value outside the set in `weddings.tier` and `tier_source`, `wedding_hosts.role` and `run_sheet_scope`, `families.source`, `guests.source` and `email_source`, and `tasks.due_source`. A migration adds a pair of triggers for each table. A new seat in `wedding_hosts` names its role: `owner`, `editor`, `viewer` or `helper`. The migration changes no stored row, and a row that already holds another value can still be edited. `tasks.status`, which the database already guards, declares `open` and `done` in the schema.
