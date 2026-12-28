---
"@cire/api": minor
---

Every list of a wedding's events, the guest invite and the exports included, is in date order: by the day and clock time each start is written with. `changes/preview` also answers `loses`, `eventsChanged`, `replyRemoves` and `budgetLinesLost`, and `changes/apply` answers `createdEventIds`. A change that clears an event's address, dress code, palette, links or end time warns about it. A row of the change history names the events it touched when there are at most three. A wedding keeps the last 10 restore points for changes to its events and the last 10 for all others.
