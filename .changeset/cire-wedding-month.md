---
"@cire/api": minor
"@cire/db": minor
"@cire/host": minor
"@tools/e2e": patch
---

A wedding has a month in place of a date. In Settings the couple choose a month and a year, or leave it "Not decided".

The starter checklist's due dates count from the first event in or after that month, or from the month's 1st until there is one. With no month they count from the first event of any kind. Saving the month, or adding, moving or removing an event, moves the open tasks whose dates the couple have not set. When this ships, the dates already on such tasks move once to match.

The Overview and the rail's wedding card count down to the next event of any kind and name it. With no event ahead they show the month. A wedding with neither shows "No month yet", and an owner gets a way to set it. An event's name in Arabic or Hebrew reads from its own side in both places.

For API callers: `GET` and `PUT …/settings` carry `weddingMonth` (`YYYY-MM`, or null for not decided), and the starter preview answers `countsFrom`, the day its dates count from. `weddingDate` is still answered and accepted for now: settings answer it as the month's 1st, a save that sends it alone sets the month it falls in, and the preview answers it with the value of `countsFrom`. The settings file in a wedding's download has the row "Wedding month" in place of "Wedding date".

New for owners: `PUT /api/organiser/weddings/:weddingId/onboarding` saves how far a couple is through setup, and `GET /api/organiser/weddings` answers `setup` for a wedding in setup. No page uses either yet.
