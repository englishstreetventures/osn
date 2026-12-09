---
"@shared/infra": patch
---

The secret inventory forbids `CIRE_DELETION_REPLAY_SECRET` on cire-api production, so a release that ships cire-api refuses while an operator's replay of the deletion records has left it on the Worker. A new list, `PER_RUN_WORKFLOW_SECRETS`, names the production Environment secrets one operator run puts and deletes (`CIRE_DELETION_REPLAY_SECRET`): `secrets:check-github` allows each and requires none, and its new `githubAllowed(tier)` returns every name the Environment may hold but need not.
