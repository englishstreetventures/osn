---
"@cire/api": minor
"@cire/host": minor
"@cire/ui": minor
"@tools/e2e": patch
---

Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body), and the chart sends the wedding's households and each guest's `householdId`.

The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".

On the floor, an editor now seats guests in Seat guests: the selected table's chairs are buttons (arrow keys go round, Enter opens a chair's menu to move, replace or take off its guest, or to seat someone on an empty chair; a bottom sheet on a touch phone), guests drag onto a chair or a table, and Not seated groups guests by household with "Seat N together", which picks the household, previews the chairs it would take, tags the tables that fit it and dims those that cannot, and suggests up to three tables in a floating banner. After one guest of a household is seated, a quiet "Seat Di beside Cy" offer follows the status words. One Undo and Redo pair sits at the right of the status row for List, Seat guests and Arrange room, and Ctrl/Cmd+Z works across the page. The delete dialog now says Undo brings the table back.

`@cire/ui`'s `Button` gains a `toggle` variant for a pill that is on or off by itself: `quiet`'s rest unpressed, and pressed (`aria-pressed="true"`) a `--brand-wash` ground, a `--brand-ink` edge and the body ink. The household toggle in Seat guests uses it.

The seating flow now opens Seating from the sidebar on Floor, seats a household on Hall's floor (a drag onto a chosen chair, the offer beside a guest just seated, "Seat 2 together" previewed from a chosen chair, a keyboard swap, undo and redo of each, a table deleted and put back with its guests), reloads and reads the chairs back from the database, and saves `cire-seating--together-preview.png` and `cire-seating--seated.png`. List's seat, move and add steps read the status words those writes now give.
