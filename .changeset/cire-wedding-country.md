---
"@cire/api": minor
"@cire/db": minor
"@cire/host": patch
"@cire/places": minor
---

A Cire wedding can hold the country its couple are based in, and a new wedding starts in setup at the partner page, with a country page to come between partner and month. No screen shows either yet.

For API callers: `PUT …/settings` takes `country`, an ISO 3166 code or null, from an owner alone, and the profile answers it. Three values are refused with a 400 of their own: `unknown_country`, `unknown_currency` for a new currency that is not a current ISO 4217 code for money people spend, and `wedding_month_in_past` for a new month that is over everywhere on earth. A wedding that already holds such a currency or month still saves. `POST /api/organiser/weddings` answers `setup: { step: "partner" }`. The wedding download names the country as "Where you are based".

`@cire/places` holds the one list of countries and currencies, and which country uses which.
