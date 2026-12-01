---
"@osn/api": minor
"@osn/client": minor
"@osn/auth-ui": patch
"@musubi/social": patch
"@tools/lab": patch
---

The Security tab of Settings dates each session by when its device signed in and when it was last used: "Signed in 3 days ago at 9:12 AM", "Last used yesterday at 10:47 PM". The time, in the reader's own clock and without seconds, follows the day words while they name one day; from a week back the day words stand alone ("2 weeks ago"). A session with no recorded use reads "Never used".

`GET /sessions` returns `signedInAt` in place of `createdAt`: when the device signed in, kept across every renewal (`coalesce(authenticated_at, created_at)`), and lists only unexpired sessions. `@osn/client`'s `SessionSummary` carries the same field. A list without it draws the row's "Last used" line alone. The account export's `sessions` records gain the same `signedInAt`.
