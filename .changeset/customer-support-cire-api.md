---
"@cire/api": minor
"@cire/db": minor
"@cire/infra": minor
"@musubi/infra": minor
"@musubi/support": minor
"@osn/api": minor
"@osn/db": minor
"@shared/dev-urls": patch
"@shared/infra": patch
"@tools/e2e": patch
"@tools/local-ai": patch
"@tools/local-support": patch
---

cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.
