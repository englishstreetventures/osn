---
"@cire/api": minor
"@cire/db": minor
"@cire/host": minor
"@cire/vendor": patch
"@tools/e2e": patch
---

Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.
