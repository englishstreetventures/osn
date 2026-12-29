---
"@cire/api": minor
"@cire/host": minor
"@tools/e2e": patch
---

Settings shows a wedding's plan with how many guests and people it uses of its limits, to owners and co-hosts alike. An owner sees each higher plan there, what it adds and its limits, and can upgrade to it or use a code. A wedding over a limit is told that everyone keeps their place. Settings also says which style new household codes are made in, and links an owner to the page that changes it.

The upgrade dialog says a price is "paid once", as setup does. When a price does not load it says so in an alert with "Try again", which reads it again in place; opened again, it shows no failure from the last time. A code that takes a wedding to Crimson from Settings puts the focus on the plan's heading.

The warning before every code is re-minted is a `Notice`, under the heading "Change the codes' style".

For API callers: `GET …/settings` answers `codeStyle`, and with `?include=plan` a `plan` with the tier, the counts of guests and people, and every tier's limits.
