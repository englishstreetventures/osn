---
"@osn/api": patch
"@osn/db": patch
"@osn/auth-ui": patch
---

The identity API and its database package read time through `Temporal` from `@shared/temporal` instead of `Date`. In `@osn/api` every moment is a `Temporal.Instant` and every length a `Temporal.Duration`, built by `src/lib/clock.ts`; length constants drop their unit suffix (`ROTATION_GRACE`, `RECOVERY_COOLDOWN`). Columns, JSON bodies, JWT claims, cookies and coordination-store values keep the same bytes. `@osn/auth-ui`'s link-lockout contract test reads the renamed constants.
