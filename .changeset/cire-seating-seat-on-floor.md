---
"@cire/api": minor
---

Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body), and the chart sends the wedding's households and each guest's `householdId`.
