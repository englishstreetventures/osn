---
"@cire/api": minor
"@cire/db": minor
"@cire/places": minor
---

A Cire wedding can hold the country its couple are based in (`country` on `PUT …/settings`, an ISO 3166 code or null), checked with the currency against the one list in the new `@cire/places`, and `PUT …/settings` refuses a new month that is already over (`wedding_month_in_past`); a new wedding starts in setup at its partner page, with a country page before the month.
