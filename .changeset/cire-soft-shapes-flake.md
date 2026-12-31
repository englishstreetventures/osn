---
"@tools/e2e": patch
"@cire/api": patch
---

The `cire-soft-shapes` flow waits for a recorded reply to land before it moves the focus, records it on a seeded event, and reads the badge in that guest's own row. The local cire-api server keeps idle connections open, so a request that reuses one no longer meets `ECONNRESET`.
