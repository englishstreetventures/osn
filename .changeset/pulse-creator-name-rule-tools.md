---
"@tools/e2e": patch
"@tools/oxlint-house": patch
---

`pulse-event-rsvp` ends by writing a padded and then a refused display name into osn-db for the host and creating two events and a series through the API: the rows hold the name trimmed, and, in place of the refused one, the `@handle` osn-api serves, which the step sets apart from the one the session holds. The host's name and handle are put back after.

Tests only in `@tools/oxlint-house`: `law-set-imports.test.ts` probes `pulse/api/src`, where oxlint refuses law-set imports and every `@osn/api` or `@osn/db` import except `@osn/db/display-name`.
