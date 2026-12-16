---
"@shared/infra": patch
"@musubi/infra": patch
"@cire/infra": patch
"@zap/infra": patch
---

An API Worker bundled without the Elysia AOT plugin now fails at plan time, before any upload: `apiBundleOptions` aliases the capture import so that only the plugin's `resolveId` resolves it. `bundle-worker.ts` builds each stack-declared Worker through the provider's own `diff`, so the workerd tiers boot the bundle a deploy uploads.
