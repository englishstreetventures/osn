---
"@cire/api": minor
---

Every list of a wedding's events, the guest invite and the exports included, is in date order: by the day and clock time each start is written with. `changes/preview` also answers `loses`, `eventsChanged`, `replyRemoves` and `budgetLinesLost`, and `changes/apply` answers `createdEventIds`. A change that clears an event's address, dress code, palette, links or end time warns about it. A row of the change history names the events it touched when there are at most three. A wedding keeps the last 10 restore points for changes to its events and the last 10 for all others, and a reverted change takes none of those places. A revert whose restore point is gone answers 409 with the reason `restore_point_gone` and changes nothing, and one for a change the wedding does not have answers 404. `GET /events` answers the change revision in a `Change-Revision` header, and `GET /guests` lists each guest's events in date order.
