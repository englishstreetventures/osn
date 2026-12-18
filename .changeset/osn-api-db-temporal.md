---
"@osn/api": patch
"@osn/db": patch
"@osn/auth-ui": patch
---

The identity API and its database package read time through `Temporal` from `@shared/temporal` instead of `Date`. In `@osn/api` every moment is a `Temporal.Instant` and every length a `Temporal.Duration`, built by `src/lib/clock.ts`; length constants drop their unit suffix (`ROTATION_GRACE`, `RECOVERY_COOLDOWN`). Columns, JSON bodies, JWT claims, cookies and coordination-store values keep the same bytes. A set `OSN_ACCESS_TOKEN_TTL` that is not a whole number of seconds above 0 stops osn-api's boot with an error naming it, as `OSN_REFRESH_TOKEN_TTL` already did; unset or blank still means 300 seconds. `@osn/auth-ui`'s link-lockout contract test reads the renamed constants.
