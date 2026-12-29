---
"@cire/db": patch
"@cire/api": patch
---

The database refuses a change's status or kind outside its value set: triggers on `imports` hold `preview`, `applied` and `reverted`, and `import` and `editor`, against a migration, a seed or raw SQL. A row stored before them can still be written.
