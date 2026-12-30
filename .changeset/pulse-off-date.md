---
"@shared/db-utils": minor
"@cire/db": patch
"@cire/api": patch
"@pulse/db": patch
"@pulse/api": patch
"@pulse/web": patch
"@tools/oxlint-house": patch
"@tools/e2e": patch
---

Pulse reads and stores time through Temporal instead of `Date`. The `instant` column that Cire's schema uses now lives in `@shared/db-utils/instant`, and Pulse's schema uses it too. A monthly series that starts on the 29th, 30th or 31st skips the months without that day, where it used to move the date. An Explore card says "Today" until the reader's midnight. Pulse's API refuses a time past the year 9999, and its web client keeps an answer's text as text.
