---
"@shared/infra": patch
---

The Alchemy Cloudflare provider patch keeps a Worker's own `build` options in its `diff`, so the bundle the diff builds, and the deploy then uploads, carries the Elysia AOT plugin. A new test fails if the installed provider's `diff` drops them.
