---
"@cire/api": patch
"@cire/db": patch
"@cire/infra": patch
"@musubi/ai": patch
"@musubi/infra": patch
"@musubi/social": patch
"@musubi/support": patch
"@osn/api": patch
"@osn/client": patch
"@osn/db": patch
"@pulse/api": patch
"@pulse/db": patch
"@pulse/infra": patch
"@shared/billing": patch
"@shared/billing-worker": patch
"@shared/crypto": patch
"@shared/db-utils": patch
"@shared/email": patch
"@shared/infra": patch
"@shared/observability": patch
"@shared/realtime": patch
"@tools/local-ai": patch
"@tools/local-billing": patch
"@tools/local-support": patch
"@zap/api": patch
"@zap/db": patch
"@zap/infra": patch
---

Move to Effect 4.2.2, OpenTelemetry 3.1.2 and Alchemy 2.0.0-beta.88. The production plan guard refuses a ledger that lacks the freeze migration before Alchemy does, and the provider patch keeps live secrets through every kind of Worker upload. Bundled Workers leave the source text out of their source maps.
