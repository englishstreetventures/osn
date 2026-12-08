---
"@shared/infra": patch
---

The secret inventory forbids `CIRE_DELETION_REPLAY_SECRET` on cire-api production, so a release that ships cire-api refuses while an operator's replay of the deletion records has left it on the Worker.
