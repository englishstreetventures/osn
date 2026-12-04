---
"@tools/e2e": patch
"@cire/api": patch
---

The E2E launcher counts pulse-api as ready once both of its boot keys are in osn-api's database, and a wait that runs out says how many arrived. cire-api's local database waits for another process's read lock as the other APIs' do. `musubi-account-deletion` waits for the window screen's buttons, not only its heading, and `cire-checklist-holders` waits the earlier toasts out before it clicks Restore.
