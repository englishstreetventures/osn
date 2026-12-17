---
"@shared/temporal": minor
"@tools/oxlint-house": minor
"@shared/infra": patch
"@cire/infra": patch
"@musubi/infra": patch
"@zap/infra": patch
"@pulse/infra": patch
"@cire/api": patch
"@cire/invites": patch
"@osn/api": patch
"@zap/api": patch
"@pulse/api": patch
"@shared/coordination": patch
"@shared/realtime": patch
---

Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
