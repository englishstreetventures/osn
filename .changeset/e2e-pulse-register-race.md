---
"@shared/db-utils": patch
"@osn/api": patch
---

A local bun:sqlite write now waits up to five seconds (`LOCAL_SQLITE_BUSY_TIMEOUT_MS`) for another process's read lock instead of failing at once with `database is locked`, which made osn-api answer pulse-api's key registration with a 500 during E2E boot. Every 500 from osn-api's `/graph/internal/*` routes now writes one error line, `graph internal route failed`, naming the route's pattern and the failure's classes and code, never the request or the error's text; the scopes renewal's line takes the same message and adds `service_id`. `register-service` answers 409 `kid_revoked` when the key it registers is revoked while the registration runs.
