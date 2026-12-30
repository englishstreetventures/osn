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

Pulse reads and stores time through Temporal instead of `Date`. The `instant` column that Cire's schema uses now lives in `@shared/db-utils/instant`, and Pulse's schema uses it too. A monthly series that starts on the 29th, 30th or 31st skips the months without that day. An Explore card says "Today" until the reader's midnight. Pulse's API takes times from the year 0 to 9999, and its web client keeps an answer's text as text.

An event's end must come after its start, and a series cannot run past the year 9999. An organiser can delete an event people have answered, which takes its replies, messages and lineup with it; an event cancelled because its host left Pulse stays for its guests until its own deletion date. Deleting an event and cancelling a series are rate limited like Pulse's other writes. Replies and invites are stored only while the event is live, and an invite answers how many people it added. A series and its events are stored together or not at all. Leaving Pulse cancels the person's events still to come and the series they belong to, coming back restores both, and a series is deleted with its last event. An event's chat is made once however many requests ask for it.

`insertManyViaJsonEach` in `@shared/db-utils` takes a condition for the whole insert and the unique index whose clashes it skips.

In Pulse's web app the Explore headline names the time of day ("nearby late tonight", "nearby this morning", "nearby tonight"), the feed's last section is headed "More events" and a venue's lineup is headed "Lineup". A series' nights are in tabs the arrow keys move between, and the map's hour slider has a name, reads out its hour and shows keyboard focus. The create form names each group of choices, and says a time or price is wrong once you leave the field or send the form, beside that field. Sending it with a wrong value moves focus to the first field to fix, the announcement channels included. Venue links and the programme's arrows are the shared outline button. Times are set in the mono face, the event page's included, and a card, a series night or an announcement with no time leaves no stray separator. The browser's own parts of a control, such as a date field's calendar mark, follow the light or dark theme, and a label follows a reader who changes time zone.
