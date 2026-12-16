---
"@cire/infra": patch
---

The check of what cire-api reads on dev names `CIRE_DELETION_REPLAY_SECRET` as deliberately unset there: without it the replay of the deletion records answers 501.
