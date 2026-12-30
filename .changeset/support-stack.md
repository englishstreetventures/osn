---
"@musubi/infra": patch
---

The musubi stack declares the Musubi support Worker and its database on dev, and binds it to osn-api as SUPPORT. It keeps no invocation log, since its paths hold a ticket's id. Production declares none.
