---
"@cire/api": minor
"@cire/host": minor
---

Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body), and the chart sends the wedding's households and each guest's `householdId`.

The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".
