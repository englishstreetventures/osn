---
title: Cire seating chart
tags: [systems, platform, phase4, seating, cire]
related:
  - "[[index]]"
  - "[[cire-platform-plan]]"
  - "[[drag-and-drop]]"
  - "[[cire-entitlements]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-guest-event-editor]]"
  - "[[production-deploy]]"
last-reviewed: 2026-12-24
---
# Seating chart

Tables at one event, and which guest sits at which table and chair. Phase 4
of [[cire-platform-plan]] §7. A host sets out tables for an event and arranges
them in a drawing of the room, seats guests by dragging them onto a table or a
chair, by choosing a table from a menu or a chair on the floor, or a whole
household at once on neighbouring chairs, takes back any of it with one Undo,
sees who declined, said maybe, has not replied or was withdrawn, prints the
chart and downloads it for the venue.

An event's chart comes in **seating plans**: versions of it, each with its own
tables and seats. A host copies a plan to try an idea, starts a blank one, and
puts one plan **in use** — the plan the venue file prints. Editing one plan
changes no other, and a guest's reply never moves a seat: each plan lists what
needs a host's eye.

Seating is a **Gold** module ([[cire-entitlements]]): the reads and writes sit
behind `weddingTier(db, "gold")`, and the portal fades the nav row below Gold.
An owner's `seating.csv` and its row count are not tier-gated, so a wedding
moved below Gold takes its seating back from the locked card, whose file holds
every plan.

## Tables

Migration `0089_seating.sql` adds the tables and seats and one index on
`events`; `20261026040620_seating_plans.sql` adds the plans. No table that
others reference is rebuilt.

### `seating_plans`

| Column | Type | Notes |
|---|---|---|
| `id` | `text` PK | `spl_<uuid>`; `spl_` and 32 hex digits when SQL mints it (the migration, a trigger) |
| `wedding_id` | `text` NOT NULL | the event's wedding |
| `event_id` | `text` NOT NULL | |
| `name` | `text` NOT NULL | 1–80 characters, trimmed |
| `selected` | `integer` NOT NULL | boolean, default 0; the plan in use |
| `room_ratio` | `text` NOT NULL | default `'3:2'`; one of 1:1, 4:3, 3:2, 16:9, 2:1 |
| `room_width_cm`, `room_length_cm` | `integer` | the room's real size, both or neither; NULL is a ratio room, nominally 28 m wide |
| `created_at`, `updated_at` | `integer` NOT NULL | |

- **`(event_id, wedding_id)` → `events(id, wedding_id)` ON DELETE CASCADE.**
- **The room is a known size**, by the triggers `seating_plans_room_known` (on
  INSERT) and `seating_plans_room_known_update`, which abort with "seating room
  is not a known size": a ratio from the list, and a real size of 100–12,000 cm
  a side, both set or neither.
- **`seating_plans_event_id_uniq (event_id, id)`** — the probe an event delete
  cascades through, and the index an event's plans are read by.
- **`seating_plans_one_selected_per_event (event_id) WHERE selected = 1`** — at
  most one plan in use per event, whatever writes it. "At least one" is the
  API's: an event's first plan is made in use, the plan in use cannot be
  deleted, and a switch clears the old one only in the batch that sets the new.
- An event holds at most **5** plans (`MAX_PLANS_PER_EVENT`, checked in the
  INSERT that writes one).

### `seating_tables`

| Column | Type | Notes |
|---|---|---|
| `id` | `text` PK | `stb_<uuid>` |
| `wedding_id` | `text` NOT NULL | the event's wedding |
| `event_id` | `text` NOT NULL | the plan's event |
| `plan_id` | `text` | → `seating_plans(id)` ON DELETE CASCADE; see below |
| `name` | `text` NOT NULL | 1–80 characters, trimmed |
| `capacity` | `integer` NOT NULL | 1–100; the API refuses a seat past it |
| `sort_order` | `integer` NOT NULL | default 0; order of the plan's tables |
| `kind` | `text` NOT NULL | default `'round'`; `round`, `long` or `top` (the top table) |
| `x_cm`, `y_cm` | `integer` | the table's centre from the room's top-left, 0–12,000; both or neither, NULL is not placed yet |
| `rotation` | `integer` NOT NULL | default 0; degrees, `seating_tables_rotation_ck` 0–359 |
| `seats_a` | `integer` | chairs on side A of a long table, `seating_tables_seats_a_ck` 0–100; NULL for any other kind. Readers clamp it to the capacity |
| `renumber_token` | `text` | the last chair-count change's nonce, which gates the rest of its batch; never read by the portal |
| `created_at`, `updated_at` | `integer` NOT NULL | |

- **`(event_id, wedding_id)` → `events(id, wedding_id)` ON DELETE CASCADE.** A
  table's wedding is its event's wedding, by the database. The parent key is
  the unique index `events_id_wedding_uniq (id, wedding_id)` — unique already,
  since `id` is, but SQLite accepts a composite foreign key only against a
  unique index on exactly those columns. A rebuild of `events` that drops it
  makes every seating write and every event delete fail with "foreign key
  mismatch"; a `DROP TABLE events` cascades into all three seating tables, so a
  rebuild needs the `__keep_*` idiom for them too.
- **`plan_id` is nullable** only because SQLite adds a column with a foreign
  key no other way, and the table cannot be rebuilt while its seats cascade
  from it. The API always writes it: a new table takes its plan's event and
  wedding in the same `INSERT … SELECT`, so the two agree. A row written
  without one is put into its event's plan in use by the trigger
  `seating_tables_adopt_plan`, which makes that plan, as "Plan 1", when the
  event has none.
- **A table's plan is a plan of its own event and wedding**, by the triggers
  `seating_tables_plan_at_event` (on INSERT) and
  `seating_tables_plan_at_event_update` (on an UPDATE of `plan_id`, `event_id`
  or `wedding_id`), which abort with "seating table plan is not a plan of its
  event". A column added by ADD COLUMN cannot carry the composite foreign key
  that would say it.
- **A table's layout is a known shape and place**, by the triggers
  `seating_tables_layout_known` and `seating_tables_layout_known_update` (on
  an UPDATE of `kind`, `seats_a`, `x_cm` or `y_cm`), which abort with "seating
  table layout is not a known shape or place": an unknown kind, a long table
  with no `seats_a`, a position with one coordinate set, or one outside
  0–12,000. A long table's sides are `seats_a` and `capacity − seats_a`;
  chairs 0 to `seats_a − 1` are side A.
- **`seating_tables_event_id_uniq (event_id, id)`** — the parent key of the
  seats' `(table_id, event_id)` foreign key, and the probe an event delete
  cascades through.
- **`seating_tables_plan_id_uniq (plan_id, id)`** — the parent key of the
  seats' `(table_id, plan_id)` foreign key, the probe a plan delete cascades
  through, and the index a plan's tables are read by.
- A plan holds at most **100** tables (`MAX_TABLES_PER_PLAN`, checked in the
  INSERT that writes one).

### `seating_assignments`

| Column | Type | Notes |
|---|---|---|
| `table_id` | `text` NOT NULL | |
| `plan_id` | `text` | the table's plan, repeated |
| `event_id` | `text` NOT NULL | the table's event, repeated |
| `guest_id` | `text` NOT NULL | |
| `seat` | `integer` | the guest's chair at the table, from 0; `seating_assignments_seat_ck` ≥ 0. NULL is seated with no chair: a row written by the Worker before chairs, or one past capacity when the chairs migration ran |
| `created_at` | `integer` NOT NULL | |

- **PK `(table_id, guest_id)`.**
- **One guest a chair**, by the triggers `seating_assignments_one_per_chair`
  (after INSERT) and `seating_assignments_one_per_chair_update` (after an
  UPDATE of `seat`), which abort with "seating chair is taken" when another row
  at the table holds the same chair. A trigger and not a unique index, because
  a Renumber moves chairs in a batch whose order a unique index would refuse.
- **A move drops a chair it cannot keep**: `seating_assignments_move_drops_chair`
  (after an UPDATE of `table_id`) sets `seat` to NULL when the chair carried
  over is taken or past the new table's capacity. The API always names the
  chair; the trigger is for the Worker before chairs, which moves a row and
  leaves `seat` as it was.
- **Unique `(plan_id, guest_id)` — a guest sits at no more than one table per
  plan**, and a plan is one event's. The database refuses a second seat
  whatever writes it: `UNIQUE constraint failed: seating_assignments.plan_id,
  seating_assignments.guest_id`. The same guest has a seat of their own in each
  plan.
- **`(table_id, event_id)` → `seating_tables(id, event_id)` and `(table_id,
  plan_id)` → `seating_tables(id, plan_id)`, both ON DELETE CASCADE**, keep the
  repeated columns equal to the table's; deleting a table unseats its guests in
  its plan.
- **`(guest_id, event_id)` → `guest_events(guest_id, event_id)` ON DELETE
  CASCADE** admits only a guest invited to the event, and takes the seat away,
  in every plan, with the invitation — an editor save, an import, a guest or
  event delete, a household removing its plus-one, the retention sweep. Its
  probe is the plain index `seating_assignments_event_guest_idx (event_id,
  guest_id)`.
- **`plan_id` is nullable** for a writer that does not name it; the trigger
  `seating_assignments_adopt_plan` copies the table's plan into the row. A
  foreign key with a NULL column is not checked, so the trigger's UPDATE is
  what the composite key and the unique index check.

### `seating_features`

| Column | Type | Notes |
|---|---|---|
| `id` | `text` PK | `sft_<uuid>`; `sft_` and 32 hex digits when a copy mints it |
| `wedding_id` | `text` NOT NULL | references `weddings(id)`, ON DELETE CASCADE |
| `plan_id` | `text` NOT NULL | references `seating_plans(id)`, ON DELETE CASCADE |
| `kind` | `text` NOT NULL | `dance`, `stage`, `bar` or `doors` (`seating_features_kind_ck`) |
| `name` | `text` NOT NULL | 1–80 characters |
| `x_cm`, `y_cm` | `integer` NOT NULL | the centre, 0–12,000 |
| `rotation` | `integer` NOT NULL | default 0; 0–359 |
| `width_cm`, `length_cm` | `integer` NOT NULL | 50–12,000 |
| `created_at`, `updated_at` | `integer` NOT NULL | |

- A room's dance floor, stage, bar or doors, drawn on the floor view. A leaf:
  nothing refers to it, so its rules are CHECKs.
- **A feature's plan is a plan of its wedding**, by the triggers
  `seating_features_plan_of_wedding` and `_update`, which abort with "seating
  feature plan is not a plan of its wedding".
- `seating_features_plan_idx (plan_id)` is the read and the plan-delete
  cascade; `seating_features_wedding_idx (wedding_id)` the wedding purge's.
- Holds no guest. A copy copies a plan's features with its tables.
- A plan holds at most 20 features (`MAX_FEATURES_PER_PLAN` in
  `cire/api/src/schemas/seating.ts`), checked in the INSERT itself; the next
  is refused, 409 `feature_limit`.

### `seating_copy_budget`

| Column | Type | Notes |
|---|---|---|
| `wedding_id` | `text` NOT NULL | references `weddings(id)`, ON DELETE CASCADE |
| `day` | `text` NOT NULL | `YYYY-MM-DD`, UTC |
| `copied` | `integer` NOT NULL | default 0; tables and seats copied that day |

- **PK `(day, wedding_id)`**, so the delete of earlier days reads only the rows
  it removes; **`seating_copy_budget_wedding_idx (wedding_id)`** is the probe
  the wedding purge cascades through.
- Holds no name and no guest: one count per wedding per day. A copy deletes
  every earlier day's rows, any wedding's, in its own batch.

### `seating_layout_budget`

| Column | Type | Notes |
|---|---|---|
| `wedding_id` | `text` NOT NULL | references `weddings(id)`, ON DELETE CASCADE |
| `day` | `text` NOT NULL | `YYYY-MM-DD`, UTC |
| `spent` | `integer` NOT NULL | default 0; D1 rows the wedding's seating writes were charged that day |
| `write_token` | `text` | the last request's random token, with `!<reason>` when it was refused |

- **PK `(day, wedding_id)`** and **`seating_layout_budget_wedding_idx
  (wedding_id)`**, as `seating_copy_budget`.
- Holds no name and no guest: one count and one random token per wedding per
  day. Every request of the layout group, which holds every seat and table
  write, deletes every earlier day's rows, any wedding's, in its own batch.
  Despite its name it counts every seating write, not only the room's layout.

No index on any of the chart tables but `seating_features` leads with `wedding_id`, and none on
the seats with `guest_id`. Every statement reaches a plan by its `id` or its event, a
table by its `id`, its plan or its event, and a seat by its table, its plan or
its event, scoping to a wedding through `events`.
`cire/api/tests/db/seating-index.test.ts` runs every seating statement and
fails on a full scan of any of them.

### Rolling back past the plans migration

`20261026040620_seating_plans.sql` runs before the new Worker serves, and a
failed smoke check brings back the Worker before it without undoing the
migration ([[production-deploy#4. Database migrations]]). That Worker names no
plan. Its tables and seats are adopted by the two adopt triggers, and on an
event with one plan it reads and writes as it always did. The portal with the
plan controls reads a chart from either Worker (`readChart` in
`cire/host/src/lib/seating-api.ts`), and whenever a chart names no plan it
writes tables, order and seats through the event's own addresses, which both
serve; against the Worker before the migration it shows no plan controls and
still seats guests.
`cire/api/tests/db/migration-20261026040620.test.ts` replays that Worker's
statements on a migrated database.

On an event with more than one plan, the Worker before the migration reads and
writes by event alone: its chart and its venue file list every plan's tables, a
guest seated in two plans is listed twice, an unseat clears the guest's seat in
every plan, and a move of a guest seated in more than one plan fails on the
composite key. So before rolling the Worker back past the migration, check
that no event holds a second plan, and roll forward instead if one does: the
portal makes second plans, so a rollback past the migration is rare. The owner
runs the check; an agent never does ([[agent-tooling#The guard hook]]):

```bash
cd cire/api
bunx wrangler d1 execute cire-db --env production --remote --command \
  "SELECT event_id FROM seating_plans GROUP BY event_id HAVING count(*) > 1"
```

The adopt triggers go, and `plan_id` stops taking NULL, once no Worker before
the migration can serve (englishstreetventures/osn#1658).

### Who a chart holds

The guests invited to the event (`guest_events`) from the wedding's guest
households:

- **The host-preview household** (`families.kind = 'host'`) never appears, and
  the API refuses to seat it (404 `guest_not_found`).
- **A withdrawn household** (`families.deactivated_at` set) cannot be seated or
  moved (409 `household_withdrawn`). Its guests appear in a plan only while
  they still hold a seat in it, marked "Invite withdrawn", so a host can clear
  the seat.
- **An event with no stated end** (`end_at = ""`) seats like any other: nothing
  here reads an end time.
- **A reply or an invitation that changes moves no seat.** Each plan keeps the
  guest where they sat, and the portal lists the change for review.

## API

`cire/api/src/routes/seating.ts`, mounted in `createApp`. Four sibling
instances, so the read gate, the write gate and each limiter never apply to
each other's routes: the read; making and deleting plans; choosing and
renaming a plan; and the layout group, which holds every seat and table write
as well as the room's layout.

| Method | Path under `/api/organiser/weddings/:weddingId` | Gate |
|---|---|---|
| GET | `/seating/events/:eventId[?plan=<planId>]` | `weddingMember` + Gold |
| POST | `/seating/events/:eventId/plans` `{name, copyFrom?}` | `weddingEditor` + Gold + the plan limiter |
| PUT | `/seating/events/:eventId/selected-plan` `{planId}` | `weddingEditor` + Gold |
| POST | `/seating/events/:eventId/tables` `{name, capacity, kind?, xCm?, yCm?, rotation?}` | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/events/:eventId/tables/reorder` `{orderedIds}` | `weddingEditor` + Gold + the layout limiter |
| PUT | `/seating/events/:eventId/guests/:guestId` `{tableId \| null, seat?}` | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/plans/:planId` `{name}` | `weddingEditor` + Gold |
| DELETE | `/seating/plans/:planId` | `weddingEditor` + Gold + the plan limiter |
| POST | `/seating/plans/:planId/tables` `{name, capacity, kind?, xCm?, yCm?, rotation?}`, or a table put back with `seats: [{guestId, seat \| null}]`, `seatsA?` and `sortOrder?` | `weddingEditor` + Gold + the layout limiter |
| POST | `/seating/plans/:planId/tables/bulk` `{tables: [{name, capacity, kind?, xCm?, yCm?, rotation?}]}`, 1 to 30 | `weddingEditor` + Gold + the layout limiter |
| DELETE | `/seating/plans/:planId/tables?ids=<id,…>&ifEmpty=1`, 1 to 30 ids | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/plans/:planId/layout` `{room?, tables, features}`, each row with `was` | `weddingEditor` + Gold + the layout limiter |
| POST | `/seating/plans/:planId/features` `{kind, name, xCm, yCm, rotation, widthCm, lengthCm}` | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/features/:featureId` `{name}` | `weddingEditor` + Gold + the layout limiter |
| DELETE | `/seating/features/:featureId` | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/plans/:planId/tables/reorder` `{orderedIds}` | `weddingEditor` + Gold + the layout limiter |
| PUT | `/seating/plans/:planId/guests/:guestId` `{tableId \| null, seat?}` | `weddingEditor` + Gold + the layout limiter |
| PUT | `/seating/plans/:planId/seats` `{seats: [{guestId, tableId \| null, seat \| null, was: {tableId \| null, seat \| null}}]}`, 1 to 100 | `weddingEditor` + Gold + the layout limiter |
| PATCH | `/seating/tables/:tableId` `{name?, capacity?, unseat?}` | `weddingEditor` + Gold + the layout limiter |
| DELETE | `/seating/tables/:tableId[?ifEmpty=1]`, or with a body `{expect: [{guestId, seat \| null}]}` | `weddingEditor` + Gold + the layout limiter |
| GET | `/seating.csv[?plans=all]` | `weddingOwner` + the shared export limiter; no tier gate |

Refusals: 404 `event_not_found`, `plan_not_found`, `table_not_found`,
`feature_not_found`, `guest_not_found`; 409 `plan_limit`, `feature_limit`,
`table_not_empty` (an `ifEmpty` delete of a table someone sits at), `copy_budget`,
`layout_budget` (the wedding's seating writes have spent the day's rows), `plan_selected`,
`table_full`, `table_limit`, `capacity_below_seated` (with `wouldUnseat`, the
guest ids a lower capacity would send back to Not seated), `household_withdrawn`,
`chair_taken`, `seat_out_of_range`, `seating_changed`;
429 past the plan or layout limiter; 400 for a malformed body or `plan` query, and
for a delete that sends both `ifEmpty` and a body. The chart
read is `Cache-Control: no-store`.

- **The plan limiter** is per user, 10 a minute (`defaultSeatingPlanLimiter`
  in `cire/api/src/app.ts`), on making and deleting plans only: a copy writes
  a plan, up to 100 tables and a seat for every guest seated in the source,
  and a delete removes as many, against D1's daily row budget
  ([[free-tier-limits]]). The limiter is each isolate's own, so it bounds one
  person's burst, not a day.
- **The layout limiter** is per user, 120 a minute
  (`defaultSeatingLayoutLimiter` in `cire/api/src/app.ts`), on every route of
  the layout group: the layout batch, the feature routes, making, editing,
  reordering and deleting tables, and every seat, one guest or a batch,
  at both addresses. Choosing and renaming a plan are not limited. The
  largest requests are charged about 500 rows (below), so the limiter alone
  would let one person spend 120 × 505 = 60,600 rows a minute. The portal
  sends one write at a time per plan, merges layout saves that wait, and
  ignores held-key repeats of undo and redo, so a real session sends far
  fewer. The limiter is each isolate's own; the daily layout budget below
  bounds the day ([[free-tier-limits]]).
- **The daily layout budget** bounds every route of the layout group, so
  every seating write but choosing and renaming a plan: a wedding's seating
  writes spend at most 20,000 D1 rows a UTC day
  (`MAX_LAYOUT_ROWS_PER_DAY` in `cire/api/src/schemas/seating.ts`), counted in
  `seating_layout_budget`. Each request is charged what D1 bills for the most
  it can write (the costs are in `cire/api/src/services/seating-budget.ts`):
  one row a moved table, feature or room, a rename, or a table named in a
  reorder; four for a table or feature made or deleted, and for each seat a
  plain table delete cascades; five for a seat (`SEAT_COST`, which includes
  the count), and for each guest of a seats batch or of a table put back
  (`SEAT_ENTRY_COST`: the row, its three index entries and the chair cleared
  first); and one for the count's own row. So a one-table move costs 2, a
  seat or an unseat 5, a two-guest swap 11, a seats batch of 100 guests 501,
  a reorder of 100 tables 101, a table add 5 (`TABLE_CREATE_COST`), a table
  put back with ten guests 55, a bulk add of 30 tables 121, a room change on a
  full plan 122, and a table rename 2 (`TABLE_RENAME_COST`). A table `PATCH`
  with nothing to change costs 1. A chair-count change is charged twice: 2 for
  its first batch, which reads the table and its guests, then five a guest at
  the table in the batch that renumbers them, so 52 at a table of ten, and
  at most 502. A count that would send guests back to Not seated is refused
  409 `capacity_below_seated` after the first batch and charged 2; the same
  change sent again with `unseat` is charged 2 again, then the renumber, so
  the pair pays the first step twice. A request is charged whether it lands
  or is refused 404 or 409, since either reads its rows; a 400 is refused
  before the charge and costs nothing; a request past the ceiling is refused
  409 `layout_budget` before anything else is read, and writes and charges
  nothing. The batch's first statement after the earlier-day delete is the
  charge: an `INSERT … SELECT … ON CONFLICT DO UPDATE` that adds the cost
  while it fits and stamps a fresh random token, bare when the request's
  condition holds (rows at `was` or target, a plan with room, the table
  there and empty, or holding exactly the guests named), or with the reason
  it does not (`!plan`, `!table`, `!feature`, `!guest`, `!withdrawn`,
  `!range`, `!full`, `!taken`, `!changed`, `!limit`, `!gone`, `!busy`,
  `!event`). Every write after it runs only where the bare token landed, and
  the charge's `RETURNING` says which answer to give, with no second read. A
  single seat's and a reorder's charge is always bare: their writes carry
  their own rules in their WHERE, and a refused seat reads again to say why.
  A wedding's seating writes so write at most about 20,000 billed rows a
  day; the first charge of a day also writes the count's index entries, an
  event's first table writes "Plan 1" uncharged, and the earlier-day delete
  is charged to nobody. It covers List's writes too, which share these
  routes.
- **The layout batch** lands whole or not at all. Its charge carries one
  guard: each row it names is still at its `was` or already at its target,
  so a stale tab cannot move what another moved since, and a retry is
  harmless. The writes after it run only where that charge landed. A miss
  answers 404 for a plan, table or feature not in the wedding's plan, else
  409 `seating_changed`, and writes nothing.
- **Several tables at once.** `POST …/tables/bulk` makes up to 30 tables in
  one INSERT over the list, in the order sent, after the plan's last, only
  while the plan has room for all of them: a list that does not fit is
  refused whole, 409 `table_limit`. It answers `{ tables }` in that order.
  `DELETE …/tables?ids=…&ifEmpty=1` deletes the empty tables among up to 30
  ids in one DELETE that checks nobody sits at each, and answers `{ removed,
  kept }`: `kept` are those someone sits at, and an id in neither is not a
  table of the plan. `ifEmpty=1` is required. These are the portal's "Add N
  rounds" and its undo.
- **Several seats at once.** `PUT …/plans/:planId/seats` moves 1 to 100
  guests of one plan in one batch, one transaction on D1, all or nothing
  (`seatMany` in `cire/api/src/services/seating-seats.ts`): a swap, a turn
  round a table, a household seated together, or the undo of any of them.
  Each entry names a table and chair, a table with no chair, or no table
  (unseat), and `was`, where the writer last saw the guest; each guest once,
  each chair once, and a chair needs a table. The charge judges every rule,
  in this order, and the first that fails is the answer: the plan is this
  wedding's (404 `plan_not_found`), each table is a table of it (404
  `table_not_found`), each guest is invited to its event and not the host
  household (404 `guest_not_found`), no withdrawn guest takes a seat (409
  `household_withdrawn`; one may be unseated), each chair is below its
  table's capacity (409 `seat_out_of_range`), each guest stands at `was` or
  already at the target (409 `seating_changed`), no table ends with more
  guests than chairs, chairless guests counted (409 `table_full`), and no
  guest outside the batch holds a chair it names (409 `chair_taken`). A batch
  built from a stale chart so answers `seating_changed`, which reloads the
  portal's chart, not the full table or taken chair that follows from it.
  Where it lands,
  the batch unseats, clears every chair that changes, sets each target, seats
  the guests new to the plan, and reads them back. A guest already at the
  target is left alone, so a retry of a batch that landed writes nothing and
  answers 200. It answers `{ seats }`, each guest's table and chair.
- **A table put back.** `POST …/plans/:planId/tables` with `seats` makes the
  table as an add does, with its long side's chairs (`seatsA`) and its place
  in the order (`sortOrder`, 0 to 1,000,000) when given, and seats its guests
  at the chairs named, in the same batch. A guest who cannot sit there now —
  withdrawn, not invited to the event now, of another wedding, or seated
  elsewhere in the plan since — is left out, not refused, and the answer
  `{ table, notReseated }` names them. It is charged the table and five a
  guest; `table_limit` and `layout_budget` refuse it whole. This is the
  portal's undo of a table delete.
- **A delete that names who sits there.** `DELETE /seating/tables/:tableId`
  with a body `{ expect: [{guestId, seat}] }` deletes the table only while
  exactly those guests sit there, each at that chair (`null` matching no
  chair or one past the capacity), else 409 `seating_changed`, charged,
  writing nothing. The portal's delete dialog sends the guests it showed. A
  body with `ifEmpty` is a 400, and so is a body that cannot be read. The
  portal adds `?expect=1` to say it sent such a body: with that flag and no
  body, it is a 400, so a body lost on the way never turns a guarded delete
  into a cascade. A delete with neither body nor flag cascades, as an older
  portal's does.
- **The daily copy ceiling** bounds the day: a wedding copies at most 3,000
  tables and seats into new plans per UTC day (`MAX_COPIED_ROWS_PER_DAY` in
  `cire/api/src/schemas/seating.ts`), counted in `seating_copy_budget` and
  checked in the copy's own INSERT, so a copy past it is refused, 409
  `copy_budget`, and writes nothing. A blank plan copies nothing and is never
  refused for it. D1 bills a row written for the row and one for each index it
  enters (Cloudflare's D1 pricing page): four for a table or a seat, with their
  three indexes each, so one wedding's copies write at most about 12,000 rows a
  day.
- **The event's own addresses** act on its plan in use, which each write reads
  inside its own statements, not in a round trip before them. A table added at
  `…/events/:eventId/tables` makes that plan, "Plan 1", when the event has
  none, in the same batch, whose plan INSERT the partial unique index guards,
  so two first tables at once still make one plan. The event's reorder and
  seat addresses are the ones the portal before plans calls, and the ones this
  portal calls for a chart that names no plan; an event with no plan seats
  nobody (a cleared seat is a no-op, a table is not found).

- **The chart** is one round trip: the event (id and name), its plans (the one
  in use first, then oldest first, each with its room), the plan's tables
  (with kind, place, rotation and `seatsA`), its features, and its guests
  (name, reply, withdrawn, household, table and chair in that plan — what the
  screen and the print sheet show, and no more), with each of their
  households once as `households: [{id, name}]` in the guests' order, as
  five SELECTs in one batch. A chair a
  second guest holds, or one past capacity, reads as no chair; an event with no plan
  has no features. The guests are capped at 1,000
  (`MAX_CHART_GUESTS`; the tier cap keeps every real event under it). The plan
  is the one named by `plan`, or the plan in use; an event with no plan yet
  answers `planId: null`, no tables, and every guest unseated. A `plan` of
  another event or wedding answers 404.
- **A new plan** is one `INSERT … SELECT` from the event: it is this wedding's,
  it has room for another plan, and the plan is made in use when the event has
  none. **A copy** reads the source's table ids, mints new ones, and writes in
  one batch, one transaction on D1: the plan with the source's room, its tables
  (name, capacity, kind, place, rotation, `seats_a`, and their place in the
  source's order, ties broken by creation and then id) through one bound JSON
  map of old id to new, its seats with their chairs through the same map, its
  features, and the day's count of rows copied (features count against the
  ceiling too). The plan's INSERT also checks that the
  source's tables and seats fit under the daily copy ceiling, and the tables,
  seats and count are written only where the new plan exists, so a copy
  refused for the cap, the ceiling or an unknown source writes nothing; a
  table added to the source after the read is not copied.
- **Putting a plan in use** is one batch: an UPDATE that clears the plan in use
  only when the named plan is a plan of this event of this wedding, then one
  that sets it. Two statements, because SQLite checks the one-selected index
  row by row. **Renaming** a plan leaves its `selected` as it was. **Deleting**
  one refuses the plan in use, and takes its tables and seats with it by
  cascade.
- **A seat or a move** is one batch, one transaction on D1: the charge (5,
  landed or refused), a conditional UPDATE that moves an existing seat in
  the plan, a conditional INSERT that
  seats a guest with none, and the seat after. Every seat takes a chair: the
  one named in `seat`, refused 409 `chair_taken` when another guest holds it
  and `seat_out_of_range` past capacity, or, with none named, the chair the
  guest already holds at that table, else the lowest free one, found from one
  read of the chairs held at that table. A guest seated
  at a table with no chair is given one by seating them there again. Each write carries every rule in
  its own WHERE — the table is this plan's, it has room, the household is
  active; a new seat also needs the guest invited to the plan's event, which a
  guest already seated in the plan is — so a refused move changes nothing and
  the guest keeps the seat they had, and two requests for a table's last place
  cannot both land. The writes' `RETURNING` rows say whether it was
  a seat or a move; only a refusal reads again, to say why. An unseat is the
  plan check and a `DELETE … RETURNING`, charged the same. No write touches
  another plan. The portal sends one guest's seat, move or unseat here:
  from List, a drop on a table or an empty chair, or Take off seat. A swap, a
  replace, a household, and the undo and redo of every seat change go to the
  seats batch, guarded by `was`.
- **A capacity change** renumbers the table's chairs (`renumber` in
  `cire/api/src/services/seating-chairs.ts`); a rename alone, or the same
  capacity, writes no chair. A save that names a capacity reads the table and
  its chairs in one batch that also renames it if the capacity is unchanged,
  and reads the chairs only if it changed, so a rename from the portal, which
  always sends both, is one round trip. More chairs are added at the end, or on a long
  table to its shorter side; fewer remove free chairs first, highest first
  (a long table's from its longer side), then the chairs are numbered again
  from 0 in order. A capacity below the guests seated sends some back to Not
  seated: chairless guests first, then the highest chairs. The first request
  is refused 409 `capacity_below_seated` with `wouldUnseat`; the same change
  with `unseat` naming exactly those guests lands. The answer carries every
  chair at the table and who was unseated. The write is one batch read and
  checked from one snapshot: a guarded UPDATE of the table that checks its
  capacity, kind, `seats_a` and every chair are as read, stamping a fresh
  `renumber_token`, then the unseats and the chair moves, each run only where
  that stamp landed; a statement with nobody to unseat or move is not sent. A table changed in between writes nothing and answers 409
  `seating_changed`, so of two changes read from the same table one lands; a
  table deleted in between answers 404 `table_not_found`.
- **Reorder** is the charge and one statement, in one batch: each table of
  the plan reads its new place from one bound JSON object keyed by id, and
  only a table whose place changed is written, so a keyboard step writes the two tables it swaps and the order
  lands whole. Ids are word characters and hyphens (the schema refuses
  anything else), which keeps them safe inside the JSON path.
- **`seating.csv`** lives with the other CSV exports in
  `createOrganiserExportRoutes`: every guest seated in each event's plan in
  use, by event, table, household and guest order, a plus-one straight after
  the guest who brought them, columns `Event, Table, Seat, Capacity,
  Guest, Household, RSVP, Meal, Dietary, Dietary Notes`, in chair order at
  each table, a guest with no chair last. **Seat** is the chair from 1, blank
  for a guest with none. **Meal** is the guest's dish
  at an event that asks one, blank unless they are attending; the two dietary
  columns are blank without a consent record and for a guest who declined
  ([[cire-rsvp-questions#The files]]). All three are blank for a household whose
  invite was withdrawn. No other plan. With
  `?plans=all` it is every plan instead (`allPlansCsv`, the same file as the
  whole-wedding archive's `seating-plans.csv`): a row for each seat and one for
  each table nobody sits at, every event's plan in use first and then every
  other plan, with `Plan` and `In Use` columns after `Event`, the same `Seat`
  column, and none of the meal and dietary columns, saved as
  `cire-seating-plans-<slug>.csv`. It is the file the locked card offers, so a
  wedding below Gold takes back every plan and its layout. Either is capped at
  4,000 rows (`MAX_SEATING_EXPORT_ROWS`), read as one past the ceiling and
  logged when cut; five plans of 1,000 guests pass it at one event, and the
  order means a cut drops plans not in use first. `GET …/module-rows` answers
  `seats` as the every-plan file's rows (`allPlansRowCount`, which the
  archive's manifest counts too), so the card's count, its offer and its note
  when the count passes the ceiling ("The file holds the first 4,000, each
  event's plan in use first.") all match the file.

### What other writers do to seats

- **Import and editor saves** go through `diffAgainstDb`, which warns how many
  seats and tables a change clears, counted in every plan ("This change clears
  2 seats and removes 1 table from the seating chart." when one plan loses
  them, "… from 2 seating plans." when more do; "Reverting it does not bring
  them back."). The preview reads the count beside the RSVP warning's read, at
  the same time; the apply and every revert pass `warnings: false` and read
  neither, since nothing they run reads the warnings. The before-image a revert
  restores holds no seating, and the revert confirm says so. An event removal
  deletes the event's seats, tables and plans itself, before its invitations,
  in three statements for all removed events.
- **The retention sweep** deletes every seat, in every plan, at the swept
  weddings' events itself, before the invitations, and keeps the plans and
  tables with the rest of the wedding's shell.

## Portal

`cire/host/src/components/SeatingView.tsx`, loaded on demand from
`ModuleShell` (a Gold module's bytes are not paid by those who cannot open it).
One event at a time, chosen from the wedding's events, and one plan at a time.

The module bar holds two views, **List** (`#/w/<id>/seating`) and **Floor**
(`#/w/<id>/seating/floor`); an old `index` address reads as List. One
`SeatingView` stays mounted across both and takes the view from the route, so
the event and plan on screen hold when the view changes. The floor's code,
`components/seating/`, is its own chunk, fetched with `SeatingView` when
Floor is chosen or the bar senses the intent to choose it. Seating chosen
from the sidebar opens on Floor on a device that can arrange (a fine pointer,
or a screen whose short side is 480 px or more) in a window at least 720 px
wide (`seatingOpensOnFloor` in `cire/host/src/lib/seating-device.ts`), and on
List otherwise; an address names its view and keeps it. For an editor the
write controller (`lib/seating-arrange-controller.ts`), which holds the write
queue and the one undo history, is its own chunk, fetched when Seating opens
in either view, since List's writes go through it too. The two views swap
through a view transition: the parts both show keep their place and the rest
cross-fades (`cire/host/DESIGN.md` §4, Two views of one module swap through a
view transition). Every control in the view clears the stuck view bar when it
takes focus.

- **Plans.** Under the event picker, a plan picker names every plan, the one
  in use marked "(in use)", and a line says whether the plan on screen is the
  one the venue file prints. An editor can **Duplicate** the plan on screen
  (the copy takes the plan's name followed by "copy", and opens), add a **New
  plan** with no tables ("Plan 2", "Plan 3"…), **Rename** the plan on screen,
  and, for a plan
  not in use, **Use this plan** and **Delete plan**, each behind a confirm that
  names the plan that stays. A copy the daily copy ceiling refuses says so,
  and suggests a new plan, which copies nothing. The plan in use opens first
  on every event switch.
  A plan control that goes away hands the focus on: to the name field as the
  rename form opens, to Rename as it closes, to the plan picker once Use this
  plan or Delete plan has done its work. While a plan write runs, the plan
  buttons lock with `aria-disabled`, never `disabled`, so the button pressed
  keeps the focus through the write and after a refusal, and a second press
  sends nothing. An event with no plan shows no
  picker; its first table goes to the event's own address, which makes "Plan
  1", in use, and the chart is read again. A viewer sees the picker and
  nothing that changes a plan.
- **Needs review.** A standing warn notice lists, for the plan on screen, the
  guests seated who declined, the guests seated whose invitation was
  withdrawn, and the guests who said yes with no seat. It is worked out from
  the guests the chart already holds, so it costs no read, appears in every
  plan, and changes as the host seats and moves guests; it is gone once there
  is nothing to look at. Guests who said maybe or have not replied keep their
  badges and are not listed.
- **Two ways to seat, move or unseat a guest in List**, each complete: drag the row onto
  a table (or back onto "Not seated"), or choose from the row's menu (the house
  `DropdownMenu` of tables, full tables disabled). The menu is the keyboard,
  screen-reader and phone path — a touch drag cannot scroll the page
  mid-gesture. The drag handle is pointer only and outside the tab order. Drop
  zones are `@shared/sortable`'s ([[drag-and-drop#Drop zones]]). A drop on a full
  table is refused in the view, as the menu refuses it, without a request.
  Each row holds a plain button that looks like the menu's trigger until the
  menu is first used; the event that opened it is then handed to the real
  trigger, so a chart of 1,000 guests builds no menu state nobody opens. A
  mouse press goes over as a pointer-down, and its release on the trigger as
  the trigger's click, with the browser's own click after it swallowed; Enter
  and Space go over as the trigger's click, and the arrows as their key-down.
  A click no press came before (a tap's, a screen reader's, voice control's)
  opens the menu as the trigger's click, before and after its first use.
  *Unverified — whether Safari and Firefox send the click the hand-over
  swallows; only Chromium is tested.*
- **Seat guests on the floor.** In Seat guests an editor seats from the
  floor itself (`cire/host/src/components/seating/seat-floor.ts`; the look is
  `cire/host/DESIGN.md` §Seat guests). Not seated groups its guests by
  household, and a household with two or more still to seat has a "Seat 2
  together" toggle. A guest's row drags onto a chair or a table; a chair wins
  over the table it rings, and only tables on screen take a drop. On the
  selected table each chair is a button: Enter on the table moves to its
  chairs, the arrows go round, and Enter opens the **chair menu** — for a
  taken chair Move, Replace with…, Take off seat and Close; for an empty one
  a picker of the guests not seated. It is a popover beside the chair on a
  device that can arrange, and a bottom sheet on a touch phone and wherever
  the floor's frame is narrower than 480 px (`ChairMenu.tsx`). Move, a
  guest's "Choose a chair on the floor", or a household's toggle starts
  **pick mode**: a banner over the floor names who is being seated, with
  Cancel, and for a household up to three Suggested tables, best first
  (`rankTables` in `cire/host/src/lib/seating-seats.ts`: a run of
  neighbouring free chairs for all of them, then a table where one of them
  already sits, then the tightest fit, then the table order). While a
  household is picked or dragged, each table says "fits N", "N free, apart"
  or is dimmed, and the chairs they would take are previewed before the
  click; on a chair a household takes it and the free chairs after it
  clockwise, and on a table body the best run of neighbouring free chairs
  there. On touch the first tap previews and a second tap, or the banner's
  "Seat 2 here", saves. A guest not seated dropped on a taken chair asks
  first ("Replace Ada Alpha?"), and the holder goes back to Not seated; a
  seated guest dropped on one swaps with its holder. One guest seated while
  others of their household are still to seat brings an **aside offer** after
  the status words, "Seat Di beside Cy", which, if taken, seats them on the
  free chairs clockwise from that guest's in one write; any later change,
  Escape or its ✕ takes it away. A single seat, move or unseat is one `PUT
  …/guests/:guestId`; a swap, a replace, a household, and the undo and redo
  of each, are one seats batch.
- **One history.** Every seat, table add, table delete and table reorder,
  from List or the floor, and every Arrange change, goes through the
  controller's one write queue per plan and one undo history, so one Undo
  takes back the last change of any kind. One Undo and Redo pair sits at the
  right of the status row for editors in both views, and Ctrl or Cmd+Z and
  Shift+Z work anywhere on the page but in a text field, a dialog, or Arrange
  room, whose own keys hold them. A rename or a chair count is not undoable;
  after one, only the steps that name that table drop out. A seat change is
  never merged with the one before. A refused seat (`table_full`,
  `chair_taken`, `seat_out_of_range`, `household_withdrawn`, a guest or table
  not found) puts the guest back, says why and keeps the history and the
  writes waiting behind it; `seating_changed`, a plan not found, or an undo
  refused as stale reloads the chart and forgets the history ("Couldn't
  undo: …"); `layout_budget` or 429 takes the change back and keeps the
  history; a Worker without the seats route asks for a reload. Before the
  controller's chunk arrives, a seat waits for it.
- **Chairs.** Each seated guest's row shows their chair, "Seat 3", and a
  table lists its guests in chair order. A guest seated with no chair gets
  **Give a seat** in their menu. Lowering a table's capacity below the guests
  at it asks first, naming who goes ("Lower Table 1 to 6? Arlo and Bea go back
  to Not seated."), then saves with them named and says who went; a withdrawn
  guest unseated this way leaves the chart. A table changed by someone else
  during the save reloads the chart and says so; so does a lower capacity that
  would send back a guest the chart on screen does not show, without asking. Against an API before chairs
  the view shows no chairs and still seats guests (`readChart`); every seated
  guest's menu then offers **Give a seat**, and the status line says the
  guest stays at the table with no seat.
- **A status line** says and shows every seat, move, refusal, table change and
  plan change. It is the live region.
- **Badges** in words: Declined, Maybe, No reply, Invite withdrawn.
- **Arrange tables** is a uniform one-line-per-table list ordered with
  `createSortableList`, where the package's keyboard path applies unchanged.
  Table cards themselves vary in height, which the list's stride measurement
  does not handle. The list and the cards iterate table ids and look each table
  up through `sameButOrder`, so a re-order moves a card rather than rebuilding
  it, and a rename form left open stays open.
- **Print** renders a sheet of the plan on screen, titled with the event and
  the plan's name, each guest under their table as "Seat 2 · Name", into `<body>` and marks `<html>` from `beforeprint` to
  `afterprint`, so no hidden copy of the chart is kept current on screen; the
  stylesheet then prints the sheet alone (`cire/host/DESIGN.md` §Print sheet).
  The Print button and the browser's own print both fire the pair.
- **The venue file** an owner downloads here is each event's plan in use
  (`SEATING_VENUE_FILE`); the locked card's is every plan
  (`LOCKED_EXPORTS.seating`). A line under the button, shown with it, says the
  file includes meals and dietary needs, so an owner knows what they pass on.
- **The floor** draws the plan on screen as a room: the event and
  plan pickers, the summary, the status line, Needs review and Not seated stay;
  the add-table form, Arrange tables and the table cards give way to it. The
  geometry is `cire/host/src/lib/seating-floor.ts`, in whole centimetres. A
  plan with no real size draws its ratio on a 28 m long side and says "3 : 2
  room · not to scale"; one with a size says "12 m × 8 m room". The drawing
  fills the panel's width under a height of `min(70svh, 720px)`. A ratio room
  always fits on a floor 480 px wide or more, a laptop's or a tablet's; a room
  with a real size, or any room on a phone's narrower floor, stops shrinking
  at 30 px a metre and scrolls in its own box, never the page. A
  table with no stored place is drawn where `autoLayout` finds room, and a line
  says how many; one with no clear spot is drawn in the middle and named.
  Spacing problems come from stored places only: tables whose chairs collide,
  a table or feature over another (the doors may sit on a feature), anything
  but the doors past the wall, and, in a room with a real size, under 1 m to
  walk between a table and anything else. They are listed
  in words in a warn notice under the drawing, twenty lines at most, then "and
  N more". Each table
  is a toggle button named by its kind, fill and replies ("Table 1, round, 2
  of 4 seated, 1 declined"); Enter, Space or a click selects it, Escape or a
  change of plan or event clears it. A selected table shows first names beside
  its chairs, and a panel under the drawing lists every chair in words,
  then any guest at the table with no chair. The chair marks are
  `cire/host/DESIGN.md` §The floor plan.
- **Arrange room.** Above the floor an editor's switch reads **Seat guests**
  (the floor as above) or **Arrange room**. It is not offered to a viewer, nor
  on a touch-first phone: the gate is the device (a fine pointer, or a screen
  whose short side is 480 px or more), never the floor's width, so a zoomed
  desktop keeps Arrange and its floor scrolls. It opens on Seat guests after a
  reload; its drawing code is in the floor's chunk, so List never fetches it.
  In Arrange an editor drags a table or feature (it settles on a 25 cm grid, its
  centre held inside the room), moves the focused one with the arrows (25 cm,
  1 m with Shift) and turns it with R or Shift+R (15°). **Add** puts a round,
  long or top table, a dance floor, stage, bar or doors at the first clear
  spot, or several round tables at once (at most 30, and never past the plan's
  100) in one `…/tables/bulk` request, whose undo is one `ifEmpty` bulk delete
  and whose redo one bulk create. An inspector under the drawing edits the selected table (name, chairs,
  turn, Duplicate, Delete) or feature (name, size, turn, Delete), or, with
  nothing selected, the room (Real size, then width and length, or the ratio).
  Spacing problems are drawn as outlines on the items themselves: a hatched
  outline for an overlap or a wall, a dashed one for under 1 m to walk.
  Moves, turns, sizes, the room, added tables and features, and feature and
  table deletes are undoable, in the page's one history (above); renames and
  chair counts are not. A table delete, from List or the floor, asks first in
  a dialog that names how many guests go back to Not seated and says Undo
  brings the table back with them in their seats. The first change in Arrange also saves every table
  drawn by `autoLayout` where it is drawn, in the same undo step, so nothing
  jumps after it. Every Arrange write goes through one queue per plan
  (`cire/host/src/lib/seating-history.ts`), which merges waiting layout saves
  and sends none that merged to nothing; a room change is built when it
  reaches the head of the queue, so a table added just before it is scaled
  too. Every change says the spacing problems it leaves in the status line. A
  `layout_budget` refusal changed nothing, so the floor takes the change back,
  keeps undo and says the daily limit is reached; any other refused or failed
  write, or one whose failure dropped saves waiting behind it, reloads the
  chart, forgets undo, and says so in the status line. List's writes say the
  same words for `layout_budget`. A table delete, from List or the floor,
  sends the guests the dialog showed, each at their chair (`expect`); a
  `seating_changed` answer keeps the table, reloads the chart and says
  something changed elsewhere. Its undo is one request that puts the table
  back, with its name, kind, chair count and side split, place, turn and
  place in the order, and seats
  its guests again (withdrawn guests stay out); the status line names any
  guest who could not sit there again. Its redo is one delete that names
  the guests the undo seated, at their chairs (`?expect=1` and the body), so
  it lands only while exactly they sit there; a table put back with nobody,
  or by an older API that answers no `notReseated`, is redone with
  `ifEmpty=1`. A refused redo writes nothing: if someone else sits there
  now, the table stays, the step drops out of the history, and the status
  line says "Couldn't redo: Table 4 has guests now, so it stays." or, when
  the guests there changed, reloads the chart; on the day's limit or too
  many writes at once, the step stays in the history and the status line
  gives that refusal's words. The rules are
  `cire/host/src/lib/seating-arrange.ts` and
  `seating-arrange-controller.ts`; the look is `cire/host/DESIGN.md` §The
  floor plan.
- State is the view's own, dropped with it: no wedding cache store holds the
  chart.

## Extending it

- **A guest finding their seat** (englishstreetventures/osn#1412) is a read of
  the plan in use: the household's guest ids → the event's plan with `selected
  = 1` (the partial index) → `seating_assignments` by `(plan_id, guest_id)` →
  `seating_tables.name`.

## Observability

- Spans: `cire.seating.chart`, `.createPlan`, `.renamePlan`, `.selectPlan`,
  `.removePlan`, `.createTableAtEvent`, `.createTable`, `.restoreTable` (a
  table put back, with the count of its guests), `.updateTable`,
  `.removeTable`,
  `.reorderTables` (with the count of tables), `.seat`, `.seatAtEvent`,
  `.seatMany` (with the count of guests), `.loss`,
  `.exportCsv`, `.saveLayout` (with the counts of tables and features, never
  a place), `.createFeature`, `.renameFeature`, `.removeFeature`,
  `.createTables` and `.removeTables` (with the count of tables).
- Counters (`cire/api/src/metrics.ts`, never an id): `cire.seating.plan.write`
  {`action`: create, duplicate, rename, select, remove — `create` also counts
  the plan a first table at an event makes};
  `cire.seating.table.write` {`action`: create, update, remove, reorder,
  renumber — a bulk create or delete counts each table};
  `cire.seating.layout.write` {`action`: move, room — `room` when the save
  changed the room, `move` otherwise};
  `cire.seating.feature.write` {`action`: create, rename, remove};
  `cire.seating.seat.write` {`action`: seat, move, unseat, chair — `chair` is
  a new chair at the same table, and a Renumber counts one `unseat` for each
  guest it unseats; a seats batch counts each guest it seats, moves, gives a
  new chair or unseats, and a table put back one `seat` for each guest seated
  at it again};
  `cire.seating.write.refused` {`reason`: table_full, table_limit,
  capacity_below_seated, household_withdrawn, plan_limit, plan_selected,
  copy_budget, chair_taken, seat_out_of_range, seating_changed, feature_limit,
  table_not_empty (once for a bulk delete that kept any), layout_budget — a
  seats batch's 409 counts once, under the reason its charge names}.
- A request defect logs `seating request failed` with the wedding id and the
  operation, never a guest, plan or table name.

## Tests

| What | Where |
|---|---|
| The portal on this API: the plan in use read, an event's first table making its plan and a seat in it; copying, changing, renaming, choosing and deleting plans, a table added to a plan not in use, a decline listed for review in both plans, the floor (tables named by their fill, a table chosen from the keyboard, its chairs in words, Floor kept over a reload, a real-size plan's tables at their stored places with its one spacing problem, then arranging it, each step read back from D1: a drag that clears that problem, a turn, its undo (Ctrl+Z) and redo, a wider room that scales the tables, a bar added, renamed, resized, deleted and brought back by Undo, a long table added, two round tables added in one bulk request and taken away by its undo, and that table deleted through the dialog), Seating opening on Floor from the sidebar at 1280 px, seating on the floor, each write counted from the requests and read back from D1 (a guest dragged onto a chair in one seat write with no offer; another, then the aside offer taken in one seats batch, and both undone; a household's "Seat 2 together" with its "fits" tags, a one-chair table dimmed, Suggested tables and the preview, then seated from a chosen chair in one batch, undone and redone; a keyboard swap through the chair menu and its Ctrl+Z; a table with guests deleted and put back by Undo in one request, under a new id at the same place; a reload with the chairs held), the venue file following the plan in use and, in the wedding download, each guest's meal, and a wedding below Gold taking every plan back from Settings | `tools/e2e/tests/flows/cire-seating.flow.ts` |
| Gates, refusals, the database's one-seat, one-selected and table-in-its-event's-plan rules, plans, the daily copy ceiling, the event's own addresses, the plan and layout limiters, the daily layout budget on every route of the layout group, the layout batch's all-or-nothing guard, features, shaped tables, bulk tables and the `ifEmpty` delete, who a chart holds, both CSVs, the metrics, and what a failure answers and logs | `cire/api/tests/routes/seating.test.ts` |
| Several seats at once (swaps, turns, a party, refusals in order, a stale `was`, a retry, a table filled past capacity), seat writes in the layout group's limiter and charged to the daily budget (each cost, the ceiling, the answer order), a charged table edit, a table put back with its guests, a delete that names who sits there, and the chart's households | `cire/api/tests/routes/seating-seats.test.ts` |
| The seats batch, a table put back and a named delete on real D1 | `cire/api/tests/db/d1-seating-seats.test.ts` (`test:d1`) |
| No full scan in the seats batch, a table put back, a named delete or a charged table edit; the seats batch, a table put back, a chair-count change, a named delete, a reorder and a seat at their largest inside D1's bind and compound-SELECT limits | `cire/api/tests/db/seating-seats-index.test.ts`, `cire/api/tests/db/seating-bind-count.test.ts` |
| The same rules, the copy (with its day's count), a layout save's charge and its refusal past the day's budget, select and event-address seat batches on real D1, a race for the last place and for an event's first plan, and the plans migration replayed with data from two weddings | `cire/api/tests/db/d1-integration.test.ts` (seating) |
| The plans migration: backfill across events and weddings, seats kept, the Worker before it replayed, the triggers | `cire/api/tests/db/migration-20261026040620.test.ts` |
| The chairs migration: backfill in chart order, past capacity left with none, the Worker before it replayed, the value and chair triggers, features | `cire/api/tests/db/migration-20261218011039.test.ts` |
| The dev seed's chairs over a chart testers changed, and its chair statement on real D1 | `cire/db/tests/seed/seed-applies.test.ts`, `cire/api/tests/db/d1-integration.test.ts` (seating) |
| No full scan of any seating table | `cire/api/tests/db/seating-index.test.ts` |
| The CSV ceiling | `cire/api/tests/services/seating-export.test.ts` |
| Import warning across plans and explicit deletes | `cire/api/tests/services/import-seating.test.ts` |
| Retention deletes seats without the cascade, keeps plans and tables | `cire/api/tests/services/retention.test.ts` |
| The view's controls, plans, focus, review and both chart shapes against a fake API, List's seat and delete requests and words through the controller, and the delete dialog's copy | `cire/host/tests/components/SeatingView.dom.test.tsx` |
| The floor view's pick: kept when picked before the floor's module has arrived, dropped with the chair menu closed on a change of plan or event | `cire/host/tests/components/SeatingView.floor-pick.dom.test.tsx` |
| Real pointer drag, print, phone layout, a plan not in use, screenshots | `cire/host/tests/components/SeatingView.browser.test.tsx` |
| The floor's geometry: room sizes, chair places, footprints, auto-layout, spacing problems and the drawing's scale, one case per way it can fail, then the cases a mutation run asked for | `cire/host/tests/lib/seating-floor.test.ts` |
| The floor's marks, table names, selection by click, Enter and Space, Escape, a plan change, a chart from an API before chairs, the caps on problems listed | `cire/host/tests/components/seating/FloorView.dom.test.tsx` |
| Arrange's rules, one case per way they can fail: snapping, nudges, turns, room scaling, pins, diffs, merges, undo of each change, new tables' places and names, bulk counts, undo keys | `cire/host/tests/lib/seating-arrange.test.ts` |
| Undo history (coalescing, drops, id remaps) and the one write queue per plan (order, merges, a failure dropping what waits, reset) | `cire/host/tests/lib/seating-history.test.ts` |
| The Arrange controller against a fake API: pins on the first change, bulk add stopping at the limit, an undo that keeps a table someone sits at, redo under new ids, and each refusal's reload and words | `cire/host/tests/lib/seating-arrange-controller.test.ts` |
| The controller's writes: bulk add as one request each way, `layout_budget` taken back without a reload, an empty merge not sent, dropped saves reloading, a room change built at the queue's head, 5xx and unknown refusals, a feature delete and its undo | `cire/host/tests/lib/seating-arrange-writes.test.ts` |
| Seating on the floor's rules, one case per way they can fail: a party's chairs, who a household still has to seat, what a drop on a chair writes, undo moves, the best run of neighbouring chairs, Suggested tables' order, the aside offer, chair drop zones | `cire/host/tests/lib/seating-seats.test.ts` |
| Seat writes in the controller's queue and history: a seat behind a floor write, undo and redo through a guarded batch, each refusal's words and what it keeps, a table deleted and put back under a new id, redo never deleting over guests seated since, List's add and reorder undone | `cire/host/tests/lib/seating-seat-controller.test.ts` |
| Seat steps in the history: ids remapped after a table comes back, an order naming only the tables it moved, seat steps never merged | `cire/host/tests/lib/seating-history-seats.test.ts` |
| The seat writes on the wire: a chart before households, a single seat's chair, the seats batch, a table put back, a named delete, a table added with no place | `cire/host/tests/lib/seating-api-seats.test.ts` |
| Where Seating opens: Floor from 720 px with a device that can arrange, List one pixel narrower, on a phone, or with no `matchMedia` | `cire/host/tests/lib/seating-device.test.ts` |
| History and placement edges: drops that keep an older step or an unrelated redo, a table placed beside one with no spot | `cire/host/tests/lib/seating-arrange-edges.test.ts` |
| The host's copies of the API's seating limits (table, bulk and seats-batch counts, capacity, room sizes and ratios, feature kinds) match the API's schema | `cire/host/tests/lib/seating-limits.contract.node.test.ts` |
| The floor as painted: chairs where the geometry puts them, a phone, the height cap, the focus ring and selection, contrast in both themes, glyphs upright and centred, a real drag in Arrange settling on the grid with one save, Escape putting a dragged table back unsaved and Ctrl+Z undoing a drop, the hatched and dashed outlines (a feature's over its face) in both themes, `--floor-flag`'s contrast row and 3:1 on its wash, the Add groups named and a focused row's outline under forced colours; in Seat guests, the preview chair's ring, plus and incoming name and the "fits" tags at their contrast in both themes with a table too small dimmed, a tag cut to the top it sits in, the chair menu as a bottom sheet wholly on screen in a 400 px window, a Not seated row on one line, and the aside offer at the status words' size with a focus ring; screenshots | `cire/host/tests/components/seating/FloorView.browser.test.tsx` |
| The module in the real shell: the List ↔ Floor view transition (names, timing, the bars on top, two quick switches, reduced motion, no API), and focus clearing the stuck bar in both views | `cire/host/tests/components/seating/SeatingPage.browser.test.tsx` |
| The switch's class on `<html>`: on before the transition starts, off when the last one ends | `cire/host/tests/lib/seating-swap.dom.test.ts` |

The flow writes its checks, requests and trace to `e2e-artifacts/`; the browser
tier writes the screenshots a reviewer checks, to
`cire/host/.vitest/attachments/seating/`.
