---
"@tools/e2e": patch
---

`pulse-event-rsvp` ends by writing a padded and then a refused display name into osn-db for the host and creating two events and a series through the API: the rows hold the name trimmed, and the host's `@handle` in place of the refused one. The host's name is put back after.
