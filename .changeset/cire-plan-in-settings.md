---
"@cire/api": minor
"@cire/host": minor
"@tools/e2e": patch
---

Settings shows a wedding's plan with how many guests and people it uses of its limits, to owners and co-hosts alike. An owner sees each higher plan there, what it adds and its limits, and can upgrade to it or use a code. A wedding over a limit is told that everyone keeps their place. Settings also says which style the household codes are in, and links an owner to the page that changes it.

The upgrade dialog reads the price again when it is opened after a failure, and no longer shows the last failure.

For API callers: `GET …/settings` answers `codeStyle`, and with `?include=plan` a `plan` with the tier, the counts of guests and people, and every tier's limits.
