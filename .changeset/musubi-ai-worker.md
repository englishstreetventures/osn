---
"@musubi/ai": minor
"@tools/local-ai": minor
"@musubi/infra": patch
"@shared/infra": patch
"@shared/observability": patch
"@osn/api": patch
---

The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.
