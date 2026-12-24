---
"@cire/invites": patch
---

The guest site serves `/apple-touch-icon.png` and
`/apple-touch-icon-precomposed.png` as static files cached for a day, and answers
a slug holding a `.` with its not-found page without calling cire-api.
