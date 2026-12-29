---
"@osn/api": patch
"@pulse/api": patch
"@pulse/db": patch
"@tools/e2e": patch
---

Signing out everywhere else, changing the account's email and disowning a recovery end the account's sessions in each app that keeps its own, through one helper. Pulse's leave sweeps delete expired web sessions.
