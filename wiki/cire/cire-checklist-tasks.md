---
title: Cire checklist / tasks
tags: [systems, platform, phase1, tasks, cire]
related:
  - "[[cire-run-sheet]]"
  - "[[index]]"
  - "[[cire-platform-plan]]"
  - "[[cire-host-portal-layout]]"
  - "[[drag-and-drop]]"
  - "[[cire-entitlements]]"
  - "[[cire-auth]]"
  - "[[d1-limits]]"
  - "[[toast]]"
  - "[[realtime]]"
last-reviewed: 2026-12-30
---
# Checklist / Tasks

Phase 1 planning module ([[cire-platform-plan]] §4.1). Organisers keep a
freeform list of tasks per wedding, which the portal sorts by due date: what is
overdue, the next 30 days, what has no date, then a closed line per later month
([[#The page]]). A task has a due date, or a lead-time **bucket** (12 months
out to day-of) that says roughly when. A couple can also seed the list from the
**starter list**, whose due dates follow the wedding's month and events
([[#Starter list]]), and hand any task to as many people seated on the
wedding as they like ([[#Assignees]]).

## `tasks` table

Built by the baseline `0001_initial.sql` (`migrations-archive/0038_tasks.sql`
first); `0086_task_templates.sql` added the four template columns and the
unique index with `ALTER TABLE ADD` and no rebuild, and
`0091_task_assignees.sql` the unique index on `(id, wedding_id)` that the
holders table references ([[#Assignees]]). `0087_task_assigned_host.sql` added
`assigned_host_id`, below the table. `20261021153838_task_run_time.sql` added the five
run-time columns and `tasks_event_idx`, again in place ([[cire-run-sheet]]).

| Column | Type | Notes |
|---|---|---|
| `id` | `text` PK | `tsk_<uuid>`, minted by the service |
| `wedding_id` | `text` NOT NULL | FK → `weddings(id)` ON DELETE CASCADE |
| `title` | `text` NOT NULL | |
| `notes` | `text` | nullable, at most 2,000 characters; may mention people on the wedding ([[#Notes and mentions]]) |
| `timeframe_bucket` | `text` NOT NULL | one of the eight bucket keys (see below) |
| `due_at` | `text` | nullable ISO-date string; optional, independent of the bucket |
| `status` | `text` NOT NULL | `'open'` (default) or `'done'`; two triggers refuse any other value |
| `sort_order` | `integer` NOT NULL | default 0; a new task takes the next number in its bucket and nothing changes it after. It orders the list read and the CSV within a bucket; the page sorts by date |
| `created_at` | `integer` NOT NULL | unix seconds; the API answers ms-epoch |
| `completed_at` | `integer` | nullable unix seconds; set when `status` flips to `'done'` and kept when a done task is marked done again, cleared on reopen |
| `template_id` | `text` | the template that seeded the task (`'starter'`); NULL on a task the couple typed |
| `template_item` | `text` | the item's stable key in that template; NULL on a typed task |
| `due_offset_days` | `integer` | days from the wedding's anchor ([[#Due dates that follow the wedding]]) the item was seeded with, negative before it; NULL on a typed task |
| `due_source` | `text` NOT NULL | `'template'`: `due_at` follows the wedding's anchor. `'manual'` (default, and every typed task): `due_at` is whatever the couple set, or NULL for a starter task they added with no due date |
| `run_at` | `text` | a fixed time on the day, `YYYY-MM-DDTHH:MM:SS±HH:MM`, or the time a task kept when its event was removed; NULL on an untimed or linked task |
| `run_timezone` | `text` | the IANA zone of `run_at`, as the organiser chose it |
| `event_id` | `text` | FK → `events(id)` ON DELETE SET NULL; the event a linked task's time is counted from |
| `run_offset_minutes` | `integer` | minutes from that event's start, negative before it, −1440..1440; every writer sets it with `event_id`. A row whose event was deleted by anything but a schedule change keeps it after the foreign key nulls `event_id`, and reads as untimed |
| `event_removed_at` | `integer` | unix seconds; when a schedule change removed the task's event and it kept its time |

The five run-time columns hold one of the states in
[[cire-run-sheet#A task's time]] — untimed, fixed, linked, frozen with the time it kept, frozen with no
time — written together by the task service and the schedule change and by
nothing else; no CHECK holds them. A linked task's time is derived on every
read.

Who holds a task is not a column here: it is the `task_assignees` table
([[#Assignees]]).

> [!important] `assigned_host_id` is in the database and nowhere else
> `0087_task_assigned_host.sql` added `assigned_host_id` (nullable `text`, FK →
> `wedding_hosts(id)` ON DELETE SET NULL) and its partial index
> `tasks_assigned_host_idx (assigned_host_id) WHERE assigned_host_id IS NOT NULL`,
> for a single assignee. `0091_task_assignees.sql` copied each value onto
> `task_assignees` and left the column, because every deploy migrates before the
> new Worker serves and the Worker before it still reads the column
> ([[production-deploy#4. Database migrations]]). `cire/db/src/schema.ts` does not
> declare it, since Drizzle names every declared column in each insert, select
> and returning, so no statement this API sends names it; only the Worker before
> `0091` reads and writes it, if it serves again. The test DDL in
> `cire/api/src/db/setup.ts` keeps it, and `cire/api/tests/db/ddl-lockstep.test.ts`
> excuses it from the Drizzle comparison alone. Never declare it again, and never
> copy it onto `task_assignees` a second time: a holder removed since `0091` may
> still be in it. englishstreetventures/osn#1636 drops it, in the first cire-api
> release after the one shipping `0091` reaches production.
>
> If cire-api rolls back past this release, holders changed while the old Worker
> serves are lost when the new Worker returns. Roll forward rather than leave the
> old Worker serving.

**Indexes:**

- `tasks_wedding_bucket_sort_idx ON tasks (wedding_id, timeframe_bucket, sort_order)` — serves the list read (filtered + ordered) without a full scan.
- `tasks_wedding_template_item_unique ON tasks (wedding_id, template_id, template_item) WHERE template_id IS NOT NULL`, unique and partial — one task per template item per wedding, so a repeated or racing apply adds nothing. A typed task has no template and no entry in it.
- `tasks_id_wedding_unique ON tasks (id, wedding_id)`, unique — the parent key of `task_assignees`' task foreign key. `id` alone is already unique; the pair is what lets a holder row name the task's wedding as well.
- `tasks_event_idx ON tasks (event_id) WHERE event_id IS NOT NULL`, partial — the probe each event delete's SET NULL runs. Most tasks are linked to nothing.

## Bucket single-source

TWO sibling files define the eight lead-time buckets. Keep them in sync by hand
whenever you add a bucket or reword a label:

| File | Package |
|---|---|
| `cire/api/src/lib/checklist-buckets.ts` | `@cire/api` (server SST) |
| `cire/host/src/lib/checklist-buckets.ts` | `@cire/host` (client mirror) |

The organiser cannot import `@cire/api`, so the label array is duplicated.
Both export the same `TIMEFRAME_BUCKETS` const, `TimeframeBucket` type, and
`TIMEFRAME_BUCKET_KEYS` helper.

Bucket display order (furthest-out first):

| Key | Label |
|---|---|
| `12m` | 12+ months out |
| `9m` | 9 months out |
| `6m` | 6 months out |
| `3m` | 3 months out |
| `1m` | 1 month out |
| `2w` | 2 weeks out |
| `week_of` | Week of |
| `day_of` | Day of |

## Route surface

All routes live under `/api/organiser/weddings/:weddingId/tasks` and are split
into two Elysia factories to avoid gate cross-contamination (the same
read/write split pattern used by the hosts routes in `app.ts`):

| Method | Path | Gate | Factory |
|---|---|---|---|
| `GET` | `/tasks` | `weddingMember` (any role incl. viewer) | `createTaskReadRoutes` |
| `POST` | `/tasks` | `weddingEditor` (owner or editor co-host) | `createTaskWriteRoutes` |
| `PATCH` | `/tasks/:taskId` | `weddingEditor` | `createTaskWriteRoutes` |
| `PUT` | `/tasks/:taskId/assignees/:hostId` | `weddingEditor` | `createTaskWriteRoutes` |
| `DELETE` | `/tasks/:taskId/assignees/:hostId` | `weddingEditor` | `createTaskWriteRoutes` |
| `DELETE` | `/tasks/:taskId` | `weddingEditor` | `createTaskWriteRoutes` |
| `GET` | `/tasks/templates/:templateId` | `weddingEditor` | `createTaskWriteRoutes` |
| `POST` | `/tasks/templates/:templateId` | `weddingEditor` | `createTaskWriteRoutes` |

The template preview is a read, but it sits behind the write gate: it shows
what applying would add, which only someone who may apply has a use for.

**Per organiser.** Behind both of its gates the write factory mounts
`rateLimitMiddlewareByUser` with `taskWriteLimiter`: 120 requests a minute per
organiser (`defaultTaskWriteLimiter` in `cire/api/src/app.ts`), the preview
included; past it, 429 with `retry-after: 60`. Every accepted write has each
open tab that shows the tasks read them again ([Live refresh](#live-refresh)),
so one seat's write rate is multiplied by the tabs listening. Someone ticking,
dating and assigning by hand sends a few at a time, far below it.

**What a body may hold.** `POST /tasks`, `PATCH /tasks/:taskId` and the template
apply read at most 32 KB (`readBoundedJson`): past it, 413 `Payload too large`,
and nothing is written. A `dueAt` is `null` or a day the calendar has, written
`YYYY-MM-DD` (`CalendarDate`, as the settings' dates are); anything else is 400
`Missing or invalid fields`.

**Gold only, reads included.** Both factories mount `weddingTier(db, "gold")`
directly behind their role gate, so a wedding below Gold gets
`402 { "error": "payment_required", "tier": "gold" }` from every route above and
its tasks stay where they are until it is back on Gold; the owner can still
download them (below). In the portal the Checklist row is locked below
Gold, and Overview neither reads `/tasks` nor shows the Checklist card: a refused
tasks read there would blank the whole snapshot. See [[cire-entitlements]].

**Export (`tasks.csv`).** `GET /api/organiser/weddings/:weddingId/tasks.csv`
hands the owner every task as a spreadsheet **at any tier**: it sits in the
owner-only, per-user-limited export group, with no tier gate, like `gifts.csv`
(see [[cire-entitlements]]). `planningExportService.tasksCsv`
(`cire/api/src/services/planning-export.ts`) prints Timeframe (the bucket's
label), Task, Status (`Open` or `Done`), Due, Completed At and Notes, in the
list read's order: bucket furthest out first, then `sortOrder`. A mention in the
notes prints as the person's name, else their `@handle`, else "a co-host": only
when some note holds one does the file read the wedding's seats and ask OSN for
names, and a failed lookup never fails the file. The whole-wedding archive prints
the same file. The stored
bucket keys sort as text in a different order, so the read orders by each
bucket's display position (`displayRank` in `cire/api/src/lib/display-rank.ts`)
and stops in D1 one row past the ceiling. Every cell goes through `serialiseCsv`, and the file stops
at `MAX_PLANNING_EXPORT_ROWS` (1,000) rows with a logged warning. The locked
Checklist card offers it when `GET …/module-rows` counts any tasks. The day's own
order, with events, times and who has what, is another file:
[[cire-run-sheet#`GET /run-sheet.csv`]].

Viewers (403 `read_only_role`) can read tasks but cannot create, update, or
delete them.

**A task's time.** `PATCH /tasks/:taskId` also takes `runTime`, the task's
whole run time at once: `null`, a fixed time in a zone, or a link to an event
by an offset or by a clock time on the event's clock. A link to an event not of
the wedding is 422 `event_not_in_wedding`, a clock time more than a day from
the event's start 422 `run_time_out_of_range`, and neither writes any field of
the patch. Every answer that carries a task — the list, every write, the
starter apply — carries its time: `runAt`, `runTimezone`, `eventId`,
`runOffsetMinutes`, `anchored`, `eventRemoved`, a linked task's derived from
its event. The list, the holder writes and the starter apply read each task
with its event's start and zone in the statement that reads the task (a LEFT
JOIN on the task's own wedding, so a link to another wedding's event finds
none); the PATCH answer, an `UPDATE … RETURNING` row, reads its event in one
more statement of its batch. See
[[cire-run-sheet]]; counted by `cire.tasks.run_time.changed`.

## The page

`ChecklistView.tsx`, over the grouping in
[`checklist-groups.ts`](../../cire/host/src/lib/checklist-groups.ts). The look is
[`DESIGN.md`](../../cire/host/DESIGN.md) §7, The Checklist; the side column is
[[cire-host-portal-layout#A list with a side column]].

**Where a task goes.** `checklistGroups` puts every task in one place, by the
reader's own local day:

| The task | Its place |
|---|---|
| due before today, open | Overdue, the longest overdue first |
| due today or in the next 30 days (`SOON_DAYS`) | Next 30 days |
| due later | the closed line of its month |
| no date, a bucket and a wedding day | as if due on the bucket's first day, counted back from the wedding as cire-api dates a starter task (`bandStart`); No date yet when that day has passed |
| no date, and no wedding day or an unknown bucket | No date yet |
| done | Done, a closed line under the months |

The wedding day is cire-api's anchor worked out again in the browser from the
settings and the events (`weddingAnchorDay`,
[`wedding-month.ts`](../../cire/host/src/lib/wedding-month.ts)). A read that
fails leaves it unknown, and undated tasks stay under No date yet. The page
waits for both reads only while an open task needs them to be placed. A co-host
who moves the wedding moves the undated tasks at this page's next load.

**A row does not move from under a hand.** A ticked task keeps its place, struck
through, until the page is next opened or the filter changes. A task open under
its row keeps the place it had until it is closed; one open in the side column
moves at once, and a closed month opens to show it. A co-host's change moves a
row at once, and the focus follows a row or a checkbox that held it. A tick's
`PATCH` sends `status` alone, and its answer folds in only what it sent, so a
save out beside it is not undone.

**Two columns.** From 80rem of panel Later stands beside the other groups. While
nothing is overdue, due soon or undated for the person chosen, Later takes the
whole width and says "Nothing due in the next 30 days" in its heading. The
`columns` memo in `ChecklistView.tsx` says whether the first column is open, and
whether it slides: it does for any change to the tasks, this person's or a
co-host's, and not for a change of person.

**Whose tasks.** Once somebody holds a task a people picker
([`PeoplePicker.tsx`](../../cire/host/src/components/PeoplePicker.tsx)) narrows
the page to one person's: Everyone, Mine, each person who holds one, and Nobody
yet, each with its count of open tasks. The month list counts what the filter
leaves. The
choice lasts for the visit. A task added while one person is chosen is put on
that person, with a second request, and the add form says who it goes to.

**A person's name.** A person picks their own display name, and two on one
wedding can read the same. Where a person is chosen (the filter, a task's Who, the
add form's "Goes to") such a pair show their handles too (`sharedNames` in
[`hosts-store.ts`](../../cire/host/src/lib/hosts-store.ts), which ignores case,
spacing and characters nobody sees). Who and "Goes to" give a helper's handle
whatever their name, and mark them "(helper)", since a task put on one is theirs
to read on the run sheet ([[cire-run-sheet]]).

**Tasks by month.** While nothing is open the side column lists this month, the
wedding's, and each month that holds a task or an event (`ChecklistRun.tsx`,
`monthsAhead`). What a press does follows from where the month's tasks stand
(`placeOfMonth` in `checklist-groups.ts`). A month that opens and closes leads
with the arrow the list's own lines have (`FoldArrow` in `Fold.tsx`), which turns
as it opens; no other month has one:

| The month's tasks | A press |
|---|---|
| under the month's own line | opens the line, and a second press closes it (`aria-expanded`) |
| all done | opens Done and goes to the month's first task there; a second press closes Done |
| in Overdue, Next 30 days or No date yet | goes to that group |
| none, only an event | nothing: it is not a button |

Below 48rem of panel the months are not drawn.

**A task's details** (`ChecklistTask.tsx`) open in the side column, or under the
row where there is none: title, who, due, run sheet, notes, Delete task. Each
field is one `PATCH` of its own, sent as the field is left, so a new title never
sends the date: a date sent with it would stop a seeded task following the
wedding's month and events. A field shows what is stored until someone types in
it. A date is picked in the portal's own calendar (`DatePicker.tsx`) and goes at
once; "Clear date" sends `dueAt: null`. An empty title and one past 200
characters are refused before anything is sent. A date can be refused only by
the server, and the reason stands under the field. A task's title, date, notes and tick are sent
one write at a time
([`write-queue.ts`](../../cire/host/src/lib/write-queue.ts)), so no late answer
puts an old value back. A viewer gets the same details as words.

**Adding a task** (`AddTask`) takes a title and a date, or a rough time. With a
date, the task's bucket is the one the date falls in, counted from the wedding
day (`bandOf`), and never `day_of`, which would list it on the run sheet
([[cire-run-sheet]]). With none it is the bucket chosen. The new task's details
open, and its row opens a gap where it lands (`arrive` in
[`undo-delete.ts`](../../cire/host/src/lib/undo-delete.ts),
[`RowEnter.tsx`](../../cire/host/src/components/RowEnter.tsx)). Where the task
opens a closed month or the first column, that is the one thing that moves.

`tools/e2e/tests/flows/cire-checklist-by-date.flow.ts` starts with a task months
out and a finished one, and finds Later at the full width. It adds a task due in
ten days, by the calendar, and finds the first column open beside Later. It
writes a task due yesterday and one next week, reads the groups, narrows them to
one person through the picker, ticks with the Space key and checks the focus and
the row, moves the overdue task's date, and adds a dated task and finds it open
in its month with the bucket of its date in D1. It presses a month twice and a
finished month once. It pictures the page at 1280 and 390px.
`ChecklistView.dates.browser.test.tsx` holds the focus in every frame of a tick;
`DatePicker.fields.browser.test.tsx` the calendar in every field that takes a
day; `ChecklistView.side.dom.test.tsx` and `checklist-groups.test.ts` the places
a task goes.

## Notes and mentions

A task's notes are free text that may mention people seated on the wedding. A
mention is stored inside `tasks.notes` as `@[whost_…]`, the person's seat id:
never a handle, so a rename changes what it reads and not what is stored, and no
table of its own. `@sam` typed by hand and `@[front]` are ordinary text. The
token is read by `cire/api/src/lib/mentions.ts` and
`cire/host/src/lib/mentions.ts`, which must agree on it.

- **A mention gives nothing.** It does not put the person on the task, does not
  put the task on a helper's run sheet, and sends no notification.
- **It names only the wedding's own people.** Readers resolve a token against
  the seats of the wedding being read, so another wedding's seat, or one that
  has gone, reads "a co-host". For that reason the API does not refuse a token
  it cannot resolve. Someone removed and added again has a new seat, so old
  mentions of them stay "a co-host".
- **Who is given the name** on the run sheet is in
  [[cire-run-sheet#`GET /run-sheet`]]; the checklist's readers already have
  every seat from `GET /hosts`.

`PATCH /tasks/:taskId` with `notes` saves them, `null` for none, and the last
save wins when two people edit at once. Editing the same notes together, live, is
englishstreetventures/osn#2971. Each write that names `notes` counts one
`cire.tasks.notes.changed`, by whether they mention anyone and how it ended.

**In the portal** a task's notes are on its row's second line, cut at two lines,
and whole in its details, for every role (`MentionText.tsx`). An owner or editor
writes them in the details (`NotesField.tsx`), where typing `@` lists the
wedding's people and a pick puts in `@handle`. The draft is the field's text and,
beside it, which runs of that text are mentions (`Draft` in `lib/mentions.ts`),
and it knows nothing of the field. A line under the field names everyone
mentioned, since a handle that was typed and not picked looks the same. Notes
that mention someone wait for the seats; if they cannot be read, nobody new can
be mentioned and every mention already there is saved as it was. The notes save
as the field is left. Notes that are too long as stored, where a mention counts
as its seat id, are refused before anything is sent, and a refused draft stays
for the visit. `lib/task-patch.ts` saves them as one of the portal's own task
writes.

Tests: `cire/api/tests/lib/mentions.test.ts`,
`tests/services/tasks-csv-mentions.test.ts`,
`cire/host/tests/lib/mentions.test.ts`,
`tests/components/NotesField.dom.test.tsx` and `MentionText.*.test.tsx`. The
E2E flow `cire-helper-scope.flow.ts` writes a note naming two people, reads the
stored row, the checklist and the run sheet, and checks what a helper is given.

## Assignees

A task can be held by any number of seats of its wedding — owners', editors',
viewers' or helpers' — or by none. A holder is a seat (`wedding_hosts.id`), not
a profile id, because the helper run sheet filters on the seat
(`runSheetVisibleTo`, [[cire-auth#The run-sheet scope]]).

### `task_assignees` table

Built by `0091_task_assignees.sql`: one row per task and seat. The migration
also gave each task whose `assigned_host_id` named a seat of its own wedding one
holder row, stamped with the time it ran.

| Column | Type | Notes |
|---|---|---|
| `task_id` | `text` NOT NULL | the task |
| `host_id` | `text` NOT NULL | the seat holding it |
| `wedding_id` | `text` NOT NULL | the wedding of both |
| `assigned_at` | `integer` NOT NULL | unix seconds, when the seat was put on the task |

Primary key `(task_id, host_id)`, so a seat holds a task once. Two composite
foreign keys, both ON DELETE CASCADE:

| Columns | References |
|---|---|
| `(task_id, wedding_id)` | `tasks(id, wedding_id)` — unique index `tasks_id_wedding_unique` |
| `(host_id, wedding_id)` | `wedding_hosts(id, wedding_id)` — unique index `wedding_hosts_id_wedding_unique` |

`wedding_id` rides in both, so the database refuses a row that pairs a task with
a seat of another wedding, whichever wedding the row names. The service never
sends one (below); the keys are what make "every holder of a task is a seat of
its wedding" true of the table rather than of the code that writes it.

**Indexes.** Each leads with exactly the equalities of the reads it serves.
D1 keeps no planner statistics ([[d1-limits]]), and without them SQLite costs
an equality on any index's first column the same, so an index led by
`wedding_id` alone wins every tie and walks the whole wedding's assignments to
find one task's or one seat's.

| Index | Serves |
|---|---|
| `task_assignees_wedding_task_idx (wedding_id, task_id, assigned_at)` | one task's holders, read by every holder write and every task edit; the task cascade's probe `(task_id, wedding_id)`; the checklist read of the whole wedding, task by task, with no sort |
| `task_assignees_host_wedding_idx (host_id, wedding_id)` | the seat cascade's probe, on every seat removed or co-host leaving |

[`tests/db/task-assignees-index.test.ts`](../../cire/api/tests/db/task-assignees-index.test.ts)
pins the four plans with `EXPLAIN QUERY PLAN`.

**Order.** A task's holders read back by `assigned_at`, then `rowid`.
`assigned_at` is in seconds, so two seats added in the same second would tie;
rowid keeps them in the order they were added. A seat taken off and put back
goes to the end. The checklist read orders by `task_id` first, the index's
order; each task's holders keep the same order within it.

### Routes

| Route | What it does | Answer |
|---|---|---|
| `PUT …/tasks/:taskId/assignees/:hostId` | puts the seat on the task | `{ task }` |
| `DELETE …/tasks/:taskId/assignees/:hostId` | takes the seat off the task | `{ task }` |

Neither takes a body; anything sent is ignored. Both sit in the write group, so
an owner or editor on Gold may call them; a viewer gets 403 `read_only_role`, a
helper 403 `forbidden`, a wedding below Gold 402, and the origin guard covers
both.

A write names one seat, so two people changing different seats of the same task
at once never undo each other — a route that replaced the whole list would drop
a pick a colleague made in between. Both are idempotent: putting on a seat the
task already holds, or taking off one it does not, answers 200 with the task as
it is.

| Case | `PUT` | `DELETE` |
|---|---|---|
| A seat id over 64 characters (Effect Schema, `AssigneeHostId` in `cire/api/src/schemas/tasks.ts`) | 400 `Missing or invalid fields` | 400 |
| An empty seat id | matches no route: 404 | 404 |
| A task that is not this wedding's | 404 `task_not_found` | 404 `task_not_found` |
| A seat that is not this wedding's — another wedding's seat, a guest id, a task id, an id that names nothing | **422 `assignee_not_in_wedding`**, nothing written | 200, unchanged |
| The seat already on the task / not on it | 200, unchanged | 200, unchanged |
| The database fails the write | 500 `Internal error`, nothing written | 500, nothing written |

`tasksService.addAssignee` and `removeAssignee` (`cire/api/src/services/tasks.ts`)
each send one batch of three statements:

1. The write. `INSERT INTO task_assignees SELECT … FROM tasks WHERE id = ? AND
   wedding_id = ? AND EXISTS (a wedding_hosts row with that id and this
   wedding's id) ON CONFLICT DO NOTHING RETURNING host_id` — the task row
   supplies its own id and wedding — or `DELETE … WHERE task_id = ? AND host_id
   = ? AND wedding_id = ? RETURNING host_id`.
2. The task, scoped to the wedding, with its linked event's start and zone.
3. Its holders, in order.

No task is `TaskNotInWedding`. When the INSERT wrote nothing, the holders tell
the other two answers apart: a seat among them was already there; a seat not
among them is not one of the wedding's — the foreign keys make every holder of a
task a seat of its wedding — and is `HostNotInWedding`. The seat check rides in
the write, so a refusal is a 422, never a foreign-key 500, and a seat removed
while a PUT runs is either not found or taken off again by the cascade.

**Every task the API returns carries `assigneeHostIds`**, the holders' seat ids
in that order: `GET /tasks` reads every holder of the wedding in the same batch
as its tasks, two statements however long the checklist; `PATCH /tasks/:taskId`
reads the task's holders in the batch with its UPDATE, so ticking a task done
keeps them; the starter apply reads them with the checklist it answers with; a
task just created has none. No route but the two above writes a holder:
`assigneeHostIds` sent to `POST` or `PATCH` is ignored.

`GET /tasks` also answers `viewerHostId`, the caller's own seat id, which
`weddingMember()` reads in the query that admits them, so the portal can tell
which holder is the reader without a second request.

**A seat that goes takes only its own holds.** Removing a co-host or leaving the
wedding (`hostsService.remove`) deletes the seat, and the cascade deletes its
rows; the tasks stay, with their other holders. A refused last-owner leave
deletes nothing. Deleting a task deletes its rows, and a wedding purge reaches
them through both keys.

`GET …/hosts` names each seat by its id (`hostId`), what `assigneeHostIds`
name, and gives its OSN photo as `avatarUrl` when the profile has an https one
on musubi's identity host ([[cire-auth]]).

The counter `cire.tasks.assignment.changed` (unit `{request}`) counts every
write by `action` (`add`, `remove`) and `result` (`ok`, `unchanged`,
`task_not_found`, `assignee_not_in_wedding`, `error`). The spans are
`cire.tasks.assign` and `cire.tasks.unassign`. A write the database fails is
counted as `error` and logged as `checklist holder write failed`, with the
wedding id and the action, before the route answers 500.

### In the portal

Each row of `ChecklistView.tsx` shows who holds the task as an overlapping stack
of faces (`TaskHolders.tsx`, drawn by `FaceStack.tsx`): the reader's own seat first when they hold it, then
everyone in the order they were put on it — three faces, then a "+N" bubble for
the rest. A face is the person's OSN photo, or the empty avatar — a person's
outline in the page's colour on a disc of faint ink, never initials — when they
have none or it will not load (`@cire/ui`'s `PersonAvatar`, `fallback="blank"`; the portal's CSP admits no
avatar host until englishstreetventures/osn#1207, so today every photo fails and
falls back). The faces are pictures only: the row says "Held by Sam Lee and @jo"
in screen-reader text for every role, and each face shows its name on hover.

An open task nobody holds shows an empty dotted circle, "Nobody assigned yet"
(`role="img"`), and a done one nothing. The stack is not a control.

The reader's seat is `viewerHostId` from `GET /tasks`; `readTaskList` in
`tasks-store.ts` keeps it beside the rows, and both readers of the list — the
checklist and Overview — go through it. Every task the portal reads, from the
list or from a write's answer, goes through `readTaskRow`, which also reads the
API before holders: that API sends one `assignedHostId` and no
`assigneeHostIds`, and the cire stack job uploads the portal and cire-api in one run in no set order
([[production-deploy#5.6 Approval order when a cire release changes what a plan tier opens]]),
so the portal shows that one seat as the task's holder, or nobody. The seats come from `lib/hosts-store.ts`,
a cache with the contract in [[cire-host-portal-layout#Organiser client caches: stale-while-revalidate]];
the checklist reads it only once some task is held or some note mentions
someone, or when an owner or editor opens a task. Until the seats answer, the stack shows an empty avatar per
holder and says "Held by 2 people". A seat the loaded list no longer has has
gone — the server took it off its tasks — and is left off the stack.

An owner or editor changes who holds a task in its details, in the people picker
the filter uses: a list box of everyone on the wedding (`aria-selected`), the
reader first and marked "(you)", then the order `GET /hosts` lists them. A press
puts them on the task or takes them off at once, and the list stays open for the
next. The picker stays usable while writes are out; its button says `aria-busy`
instead. From eight people up it has a search field, which matches the words on
a row: a name, and a handle where the row shows one (a helper's, or one of two
people whose names read the same).

The rows are keyed by task id, and everything on one reads the live task by id.
A change to a task, by anyone, therefore keeps its row, its picker and an open
field; only a task that goes takes its row with it, and the focus it held goes
to the list's heading.

The writes (`lib/holder-writes.ts`) go one at a time **per task and seat**, so
two people's toggles go at once and cannot undo each other. A pick shows at
once: it is laid over the cached holders rather than written into them, so the
cache keeps what the server last said, a refused pick goes back by dropping it
— seat by seat — and a re-read of the tasks cannot wipe a pick still out. A pick
made while its seat's write is out waits; when the write answers, the seat's
latest pick is written if the cache does not already agree with it. An answer is
taken into the cache whole when its write flew alone; one that flew beside
another write of the same task may have been read before the other was stored,
so only its own seat is taken from it. A refusal of a pick the organiser still
wants says so in a toast and reads the tasks again; a 422 also reads the seats
again, whether or not the pick still stands. A 401 or an expired session sends
the organiser to sign in, and nothing more is sent.

The first task opened on a visit to the checklist reads the seats from the
server unless the visit has read them already; later ones use that read. While
they load the details draw two names hollow, unseen for the first 300ms, and a
hidden status says it is finding them; a read that fails says so in their place,
until seats arrive or the next read starts.
The co-host panel hands the checklist the seats it reads on opening, photos
included, and marks them stale after each add, role change and removal. A
removal marks the tasks stale too when a cached task names the removed seat
among its holders, or when the seat was added on this visit and the panel never
saw its id.

The E2E flow `tools/e2e/tests/flows/cire-checklist-holders.flow.ts` drives
this in the portal against the real cire-api: it puts two people on a task
from its details and takes one off, checks the stack of faces against the
`task_assignees` rows, then removes the remaining holder on the co-host panel
and checks their row went with the seat while the task stayed
([[testing-patterns#The end-to-end suite]]). On the same sign-in it then
chooses the wedding's envelope in the invite builder
([[cire-invite-builder#Organiser UI]]).

## Starter list

A short, neutral list of planning tasks a couple can seed their checklist from,
each due a fixed number of days before the wedding's **anchor**: its first event
in or after the month the couple chose, or that month's 1st
([[#Due dates that follow the wedding]]). Seeded tasks are ordinary tasks: the
couple can tick, edit or delete any of them.

### Content: one file

`cire/api/src/lib/checklist-starter.ts` holds every item (`key`, `bucket`,
`title`) and one offset per bucket: 12 months out is 365 days before the
anchor, 9 months 270, 6 months 180, 3 months 90, 1 month 30, 2 weeks 14,
week of 7, day of 0. `cire/api/src/lib/checklist-templates.ts` registers it as
the template `starter`.

- No item assumes a kind of ceremony, a faith or a family role. A couple
  deletes what does not apply, so a short neutral list beats a long specific one.
- A `key` is the item's identity for good. A seeded task stores it, so a
  renamed key would offer the item again to every wedding that already has it.
- A `title` is copied into the task at apply time; rewording one changes only
  weddings that apply the starter afterwards.

`cire/api/tests/lib/checklist-templates.test.ts` fails on a duplicate or
malformed key, an empty title or one over the 200-character task title limit,
an offset after the wedding, and offsets that do not come closer to the wedding
bucket by bucket.

### Preview and apply

| Route | Body | Answer |
|---|---|---|
| `GET …/tasks/templates/:templateId` | — | `{ preview: { templateId, countsFrom, weddingDate, items } }`; each item `{ key, title, timeframeBucket, dueAt, state }` |
| `POST …/tasks/templates/:templateId` | `{ items: string[], undated?: string[] }`: the ticked keys that get their due date, and the ticked keys that get none | `{ added, tasks }`, the whole checklist after the apply |

An unknown template answers 404 `template_not_found`; a key the template does
not have, in either list, or more than 100 keys in one, 400. `items` is required
and may be empty. A key in both lists is added once, undated. With no `undated`
every item follows the wedding's anchor, so a portal from before that key keeps
working.

The portal never puts a key it wants undated in `items` as well. The portal and
the API deploy in no set order, and an API from before `undated` ignores it: it
then leaves the task off the checklist, where a key in `items` would have landed
with its past date. The portal looks for each `undated` key among the
`templateItem`s of the checklist it gets back, and says so when one is missing
("Couldn't add 1 of those tasks. Try again in a few minutes.") instead of
claiming it was added.

`state` is `new` (not on the checklist), `added` (on it) or `removed` (the
couple deleted it). `countsFrom` is the anchor, `YYYY-MM-DD`, and null while the
wedding has neither a month nor an event with a readable day. Every `dueAt` is
null then: nothing is guessed, and the portal asks for a month or an event
instead. `weddingDate` carries the same value as `countsFrom` for a portal from
before the month, until englishstreetventures/osn#2979. The preview is one
SELECT from `weddings`: the anchor, and two `json_group_array` subqueries. Each
binds the wedding id rather than reading `weddings.id`, because drizzle writes a
column in a selected `sql` field without its table, and inside a subquery over
`tasks` a bare `id` is the task's.

The apply is one batch with no read before it
(`cire/api/src/services/task-templates.ts`):

1. Delete the removal records of the picked keys. Picking an item the couple
   removed is their confirmation to bring it back; the portal never pre-ticks one.
2. `INSERT INTO tasks SELECT … FROM json_each(?) WHERE true ON CONFLICT DO
   NOTHING` (SQLite needs the `WHERE` there, or it reads `ON` as a join
   constraint). The picked items ride as one bound JSON array, so
   the statement binds the same handful of parameters whatever the template's
   length ([[d1-limits]]). The unique index skips an item already there. Each
   task's `due_at` is computed in SQL from the stored month and events, or is
   NULL with `due_source = 'manual'` when its key is in `undated`, and its
   `sort_order` puts it after the tasks already in its bucket: SQLite runs the
   whole SELECT before inserting a row when it reads the table it inserts into.
3. Read the checklist back.

`added` is the INSERT's change count, and the counter
`cire.tasks.template.applied` (unit `{task}`, attribute `template`) adds it.

### Removing a seeded task

`DELETE …/tasks/:taskId` writes a `task_template_dismissals` row for a seeded
task and deletes it, in one batch, so a seeded task is never gone without the
record. A typed task records nothing.

| Column | Type | Notes |
|---|---|---|
| `wedding_id` | `text` NOT NULL | FK → `weddings(id)` ON DELETE CASCADE |
| `template_id` | `text` NOT NULL | |
| `template_item` | `text` NOT NULL | |
| `dismissed_at` | `integer` NOT NULL | unix seconds |

Primary key `(wedding_id, template_id, template_item)`.

### Due dates that follow the wedding

A wedding holds a month, `weddings.wedding_month`, `YYYY-MM` or NULL for "not
decided". It holds no day. A seeded task counts from the wedding's **anchor**,
`weddingAnchorDay` in `cire/api/src/services/tasks.ts`:

| The wedding has | The anchor is |
|---|---|
| a month, and an event on or after its 1st | the earliest such event's day |
| a month, and no such event | the month's 1st |
| no month, and an event | the earliest event's day, whatever kind of event it is |
| neither | NULL, so no due date |

An event before the month, an engagement party say, does not move the checklist
of a wedding whose month is chosen. An event's day is the first ten characters
of its `start_at`, the day the couple typed. An event whose `start_at` does not
begin with a real date is passed over; the test is `date(day) = day`, since
SQLite reads `2027-02-30` as 2 March rather than refusing it.

`anchoredDueAt` is the one expression for the date an anchor gives:
`date(<anchor>, <offset> || ' days')`. The preview reads the same anchor and
moves it in JS (`addDays`), and `tests/routes/task-templates.test.ts` holds the
two equal across a leap day.

| Event | What happens to `due_at` |
|---|---|
| Apply | The anchor moved by the item's offset, passed or not; NULL without an anchor. An item in `undated` gets NULL and `due_source = 'manual'`, so neither a new anchor nor a reopen ever dates it |
| A settings save that carries `weddingMonth`, or a `weddingDate` alone | `reanchorTemplateDueDates` re-dates every open task with `due_source = 'template'` whose date is not the one its anchor gives, in the same batch as the month's write; a new date that has already passed is stored as NULL unless it is later than the stored one ([[#A new date that has already passed]]). A save that does not move the anchor writes no task row. A done task keeps its date, a date the couple set is never touched, and a refused save stores no month, so the anchor stays where it was. Clearing the month leaves the first event of any kind as the anchor, and with no event clears these due dates |
| An event is added, changed or removed | The same statement, once, in one group with the last statement that writes `events` in `applyImport` (`cire/api/src/services/import.ts`), so the two commit in one batch and a change too long for one batch cannot store its last event without the new dates. The Events page, the spreadsheet import and a revert all write through it, and nothing else writes an event's day. A change to the guests alone writes no task |
| The couple sends a `dueAt` | The task's `due_source` becomes `'manual'`, unless the date sent is the one already there. The portal sends a date only when the couple changed it |
| Reopening (`status: "open"` with no `dueAt`) | A seeded task done before the anchor moved catches up with it, by the same rule: the new date where it is later than the one it had, passed or not; NULL where an earlier one has passed; and the date it had where the anchor has not moved |

Neither Settings nor a schedule change has a tier gate, so both re-date the
tasks of a wedding below Gold too; they are correct when it comes back to Gold.

**The old date, until englishstreetventures/osn#2979.** `weddings.wedding_date`
is still in the table and no code reads or writes it. Two triggers from
`20261222215205_wedding_month_and_setup.sql` keep it in step for a Worker from
before that migration, should one serve again: `weddings_date_sets_month`
carries a date in another month into `wedding_month`, and
`weddings_month_sets_date` carries a month the date is not in into
`wedding_date`, as its 1st. A date already in the month stays as it is.
`GET …/settings` answers `weddingDate` as the month's 1st beside `weddingMonth`,
and `PUT …/settings` takes a `weddingDate` alone as its month; with both keys,
`weddingMonth` wins. The portal sends both.

#### A new date that has already passed

A couple who choose a month five months away are not late for what is usually
done a year before. So the re-date and the reopen share one expression,
`followingDueAt` in `cire/api/src/services/tasks.ts`:

| The task's stored date | The date its anchor gives | `due_at` becomes |
|---|---|---|
| that same date | passed or not | unchanged. Passed, the task is overdue: the couple left it undone |
| an earlier date | passed or not | the anchor's date. Passed, the task stays overdue, on the new date |
| a later date, or none | today or later | the anchor's date |
| a later date, or none | before today | NULL |

`due_source` stays `'template'` throughout, so a task left with no date gets one
when the wedding moves far enough away. The test against the stored date comes
first: without it, any settings save would clear every overdue task. A task that
was overdue keeps a date when the wedding moves later, since the couple are
still behind on it. It loses its date when the wedding moves nearer and the new
date has passed, or when the wedding has no month or event left to count from,
and stays on the list under No date yet ([[#The page]]). A month chosen
afterwards does not bring a passed date back.

**Any change of the day the tasks count from is a move, even by one day**: the
first event they count from moved a day later is a move later, and an event
added the day before it is a move nearer.
Each move is judged against the date the task holds, not against earlier moves.
So an overdue task whose wedding moves later and then back ends with no date:
the second move is a move nearer. A task with no date gets one only when the
date the anchor gives has not passed.

A reopen compares the date the task was done against with the date the wedding
gives now, and ignores the moves in between. So a task can reopen overdue even
when the last move was nearer.

**Today is the day at UTC+14** (`furthestDay`, [[dates-and-times#In Cire's API]]),
bound from the Worker's clock. The API does not know the couple's zone, and
their own day is that one or an earlier one, so a date it writes is never
overdue on their screen as it lands. The other side has a cost: a date that
falls on the couple's own today can be left empty. The checklist still lists that
task by its bucket's first day, the same day.

A stored date that the anchor still gives is kept however it came to be there, so
a task that got a date already passed from the starter keeps it while the anchor
stands, and takes the new one if the anchor moves later.
`cire/api/tests/routes/task-due-dates-past.test.ts` checks these rules through
the settings, schedule and task routes.

### In the portal

`ChecklistStarter.tsx`, for an owner or editor: "Start from a list", a link under
the button of the Add task form, on an empty checklist and a full one alike. The
form asks for the preview as it opens (`readAhead`), and says nothing if that
read fails. A press opens the dialog once the preview is read, so the dialog has
one height from its first frame; until then the link says "Opening…", and a
press whose read fails says "Couldn't load the list. Try again in a moment."
under it. Closing the form before the read lands opens nothing. The dialog is
drawn by the page and not by the form, so it stays when the page turns from two
columns to one. The
dialog lists each new item whose date is still ahead (or that has none yet)
under its bucket, with its due date, and ticks it. It says
what the due dates count from, taking the month from the settings the rail has
read (`settings-store.ts`): with a month, the first event in or after it, or the
1st until there is one; with an event and no month, the first event of any kind,
and that choosing a month would change that; with the settings unread, only that
the due dates count back from the wedding.

**A late start.** Every item not on the checklist whose date has passed leads
the dialog, under "Check these first", and is in no other group. Each shows its
usual date and starts unticked, since the couple may have done it already. One
they tick is sent in `undated`, so it lands with no due date and never shows as
overdue on the Overview; it stays undated if the wedding moves, further away
too. The dialog decides which dates have passed, by the viewer's own local day,
once, when the preview is drawn: the ticks, the groups and the request agree
even when midnight passes with the dialog open, and the API's apply never judges
it. An item the couple removed whose date has passed is in this
group too, last, with "you removed this earlier" on its row; the removed items
whose date is ahead start unticked under "You removed these earlier". With no
date passed there is no such group.

With nothing to count from (`countsFrom` null) an owner is asked to
set the wedding month in Settings, or add a first event, and an editor is told the
tasks still ahead get due dates when either is added.

**Add reads the preview again before it sends anything**, past the cache, since
another person or tab may have moved the wedding while the dialog was open. The
apply writes the date it is asked for, so what it is asked for must rest on the
day the reader saw.

| The read says | The dialog |
|---|---|
| the same `countsFrom` | posts what was ticked at the press, less any task somebody removed since the dialog was drawn. If that leaves none, it posts nothing, draws the list again and says "Those tasks were removed while this was open, so nothing was added." |
| another `countsFrom` | posts nothing and draws the new dates. A tick changed by hand stays as it was where the item is still offered; every other item, and one somebody removed since, is ticked or not as on opening. A `warn` alert above the buttons says "The wedding date has changed, so these dates are new. Check them, then add.", until the next press or opening. With `countsFrom` now null it says "The wedding date has been removed, so these tasks have no due dates. Check them, then add." |
| nothing: it failed | posts nothing and says "Couldn't add those tasks. Try again in a moment." |
| nothing: a 401 | goes to sign in, with no error |

The button reads "Adding…" and a second press does nothing until the answer is
in. It is `aria-disabled` meanwhile, never `disabled`, so keyboard focus stays on
it through the read, a redraw and a failure. After an add the browser puts focus
back on the link that opened the dialog, if the page still shows it.

After a redraw the line at the top says only that due dates count back from the
wedding, in that opening and later ones, until the settings are read again: the
ones held may be older than the move, so the move marks them stale.

A dialog closed before the read answers still posts when nothing moved. When the
day did move it posts nothing, and a toast says "The wedding date changed, so
nothing was added. Open the list again to see the new dates." What is
posted is always the ticks and dates of the drawing Add was pressed on, even if
the dialog was closed and opened again before the answer. A move that lands
between the read and the post is not caught.

Each opening starts from the preview's own ticks, never from an earlier
opening's picks.
The preview is cached per wedding (`starter-store.ts`,
[[cire-host-portal-layout#View caches: one factory, one minute]]), so a dialog
opened again draws at once with no request, unless the last one had to draw its
list again; every change to the tasks the tasks cache learns of, and a minute's
age, make it read again. After an apply the
answer's list goes into the cache through `setFreshTasks`, so a list read
already in flight is discarded. Every close — Escape and the backdrop included,
even mid-apply — clears the dialog's open state; an apply that fails after the
dialog closed says so in a toast. `SettingsPanel` marks the tasks cache stale
after a save that sent the wedding month, whether or not it moved, and `scheduleChanged`
(`schedule-changed.ts`) does after a schedule change; either makes the preview
read again too.

`tools/e2e/tests/flows/cire-checklist-starter.flow.ts` opens the starter from the
Add task form and applies it on a Gold wedding in June 2099 with no events, in the portal against the
real cire-api, and checks the `tasks` rows it wrote: one per ticked item, seeded
from the template, the first due on 2098-06-01, a year before the month's 1st.
It changes one seeded task's title, which leaves its `due_source` at
`'template'`, and then its date, which makes it `'manual'`.
Later in the same flow it chooses November 2027 in Settings and reads the first
task's new due date on the checklist; adds an event on 20 November in the events
editor and finds the task due a year before it, with the rail's card and the
Overview counting down to the event by name; then removes the event and finds
the task back on the month's 1st.
Last, it opens the starter for a wedding five months out: the first group holds
the nine tasks whose date has passed, none ticked; one is added and its `due_at`
is NULL, What's next on the Overview leaves it out, and it stays undated when
Settings moves the wedding three months later. Then it opens the starter for a
wedding with no month and no event, and writes a month to the database under the
open dialog: Add draws the new dates and adds nothing. With the month removed
again Add says so and adds nothing, and the next press adds the whole starter,
every task with no date. It chooses a month five months away in Settings, and
finds no task due before today, those nine with no date, a task still ahead on
its new date, and nothing overdue on the Overview.

## Booking a vendor

Booking a venue in My vendors ticks the starter's `book-venues` task, if it is
open, in the same batch as the vendor and the budget
([[cire-vendors#Booking a vendor]]). The task is matched by its starter key,
never by its words, so a task the couple typed is never ticked, and renaming the
key breaks the match as well as the starter's own memory of the item. Undo on the
booking opens the task again and dates it as any reopened task is. It stays done
if somebody has changed it since, or while another venue is booked.

A vendor in any other service ticks nothing. `book-key-suppliers` and
`book-other-suppliers` are about several suppliers at once, and the portal cannot
tell when the couple has booked all they want, so both are theirs to tick.

## Live refresh

Every write that changes the checklist tells the wedding's open tabs, through
the realtime hub ([[realtime]]): `tasks-changed` on `cire:wedding:<id>`, after
the write commits, in the request's `waitUntil`, never failing the write. The
signal names the wedding and the kind and nothing else, so a helper scoped to
their own tasks learns that some task changed, never which; the tab re-reads
through the gated API, which filters as it always does.

| Write | Publishes when |
|---|---|
| `POST /tasks` | the task is created |
| `PATCH /tasks/:taskId` (edit, tick, untick) | the patch names a field and the task is the wedding's |
| `DELETE /tasks/:taskId` | the task is deleted |
| `POST /tasks/templates/:templateId` | the apply added at least one task (`added > 0`) |
| `PUT` / `DELETE /tasks/:taskId/assignees/:hostId` | a seat was put on or taken off; one already so publishes nothing |
| `PUT /settings` | the save re-dated at least one seeded task (`weddingSettingsService.save` answers `tasksRedated`, from the re-dating's `RETURNING`) |
| `POST /changes/apply`, `POST /changes/revert` | the change created, updated or removed an event, which moves the derived time of every task linked to it, or freezes or removes them, and re-dates the seeded tasks whose anchor it moved; also after one that failed part way. A change to the guests alone publishes nothing ([[cire-run-sheet#When a schedule change removes an event]]) |

A refused write — 400, 402, 403, 404, 422, 500 — publishes nothing. A seat
that goes takes its holds by cascade and publishes `members-changed`, not
`tasks-changed`: the checklist re-reads the seats on that signal, and a gone
seat leaves every holder stack ([In the portal](#in-the-portal)).

In the portal, `Dashboard` marks the cached tasks stale on `tasks-changed` and
on a reconnect (`markTasksStale`, which leaves a read in flight alone), and
tells the mounted views through `TasksChangedContext`; `ChecklistView` and
Overview's checklist card read `GET /tasks` again through `rereadTasks`. The
re-read waits while a read is in flight or one of the portal's own writes is
out, and one read goes for however many signals arrived meanwhile, once the
read has landed and the last write has ended: a burst costs a tab at most two
reads. Each of the checklist's own writes runs between `beginTaskWrite` and the
function it returns, so a read that lands while one is out, or was sent before
one ended, is dropped, and is sent again once the last write ends. The read
that sees the write therefore always goes, whichever reaches the tab first,
the write's answer or its signal, and no re-read undoes what the organiser did
on screen. See [[cire-host-portal-layout]]. A delete's write is out from its press
until the delete is final: the task leaves the list at once, and the `DELETE`
goes only once its undo toast has gone without Undo ([[toast]]), so no re-read
in that window brings the task back. Undo puts the task back as the list held
it and ends the write, with nothing sent.

The run sheet (`run-sheet-store.ts`) follows the same writes and the same
signals ([[cire-run-sheet#In the portal]]).

The tests are `cire/api/tests/routes/tasks.test.ts` ("task writes publish
tasks-changed"), `organiser-settings.test.ts` ("a month move tells open
checklists"), `organiser-changes.test.ts` ("a schedule change and the checklist
tasks linked to its events"), `cire/host/tests/lib/tasks-store.test.ts` ("the portal's own
writes", "a signal's re-read"), `cire/host/tests/components/ChecklistView.dom.test.tsx`,
`ChecklistView.writes.dom.test.tsx` for the writes from a task's details, and, for the undo window, `ChecklistView.undo.browser.test.tsx` beside it. No E2E flow
reaches the hub ([[realtime#Tests]]).

## Tasks store (organiser client)

`cire/host/src/lib/tasks-store.ts` is a `weddingId`-keyed SolidJS signal
cache — the sibling of `guests-store.ts` and `events-store.ts`. The fetch-lift
pattern means a module switch does not refetch: both the **Overview widget**
(`openTaskCount`) and the **ChecklistView** read from the same signal. This file
deliberately does NOT import Effect (frontend code only).

The cache is a `createRereadCache` (`cire/host/src/lib/reread-cache.ts`): the
coalescing re-read, the generation guard and the rule that no read lands across
one of the portal's own writes live there, and the run sheet's cache is a
second one. The writes are counted by `taskWrites` (`task-writes.ts`), which
both caches follow; `beginTaskWrite` is its `begin`. `tasks-store.test.ts`
covers the factory through the store's own exports.

Public API:

| Export | Purpose |
|---|---|
| `tasksAccessor(weddingId)` | Reactive `Accessor<TaskRow[] \| null>` |
| `hasCachedTasks(weddingId)` | Boolean: are the cached tasks fresh? `false` both before the first load and while the wedding is marked stale (see [[cire-host-portal-layout#Organiser client caches: stale-while-revalidate]]) — it is the refetch trigger, not a render gate |
| `setCachedTasks(weddingId, tasks)` | Populate/replace cache from a fetch. Does not clear the stale mark |
| `setFreshTasks(weddingId, tasks)` | Replace the cache with the whole list a write answered with: bumps the generation (a load in flight discards what it fetches) and clears the stale mark, so no second read follows. Writes nothing for a closed wedding |
| `peekCachedTasks(weddingId)` | Snapshot read; subscribes only once the entry exists — never track it, use `tasksAccessor` |
| `invalidateTasks(weddingId)` | Mark stale after a write, and discard a read in flight (it predates the write). The rows stay on screen and the signal is untouched — the next `ensureTasksLoaded` is what refetches |
| `markTasksStale(weddingId)` | Mark stale because a signal said the tasks changed, leaving a read in flight to land; that read shows its rows but leaves the wedding stale |
| `rereadTasks(weddingId, fetcher)` | A view's re-read on a signal. Waits while a read is in flight or one of the portal's own writes is out; one read follows for every signal meanwhile. Settles as `ensureTasksLoaded` does, or `false` for a wedding forgotten first. See [Live refresh](#live-refresh) |
| `ensureTasksLoaded(weddingId, fetcher)` | Fetch if not fresh; dedupes concurrent callers. On success, writes the rows and clears the stale mark — unless a write of the portal's own is out or started or ended since the fetch started, when it drops them, leaves the wedding stale and reads again once the last write ends; on a refused/failed refetch, blanks the signal and rethrows |
| `beginTaskWrite(weddingId)` | Mark one of the portal's own task writes as out; returns the function that marks it done (idempotent). See [Live refresh](#live-refresh) |
| `openTaskCount(weddingId)` | `number \| null` — open-task count for the Overview widget |
| `taskCounts(weddingId)` | `{ open, done, total } \| null` — reactive counts for the Overview completion bar |
| `readTaskList(weddingId, list)` | Take a `GET /tasks` answer apart: keeps its `viewerHostId` for the wedding and returns the rows, each through `readTaskRow`, for the loader. Keeps nothing for a closed wedding |
| `readTaskRow(task)` | A task from either API shape (`TaskWire`) as a `TaskRow`: its `assigneeHostIds`, else the single `assignedHostId` the API before holders sends as its one holder, else none. The create, tick and starter-apply answers go through it too |
| `viewerHostIdOf(weddingId)` | `string \| null` — the reader's own seat, as the last task read named it; reactive |

`TaskRow` mirrors `TaskDto` from the API (ms-epoch numbers for `createdAt` /
`completedAt`; `timeframeBucket` string key; `status: "open" | "done"`;
`assigneeHostIds`, the holders' seat ids in the order they were put on the task,
empty for nobody; and the six run-time fields, optional, absent from an API
older than them and then read as untimed). `templateItem` is optional too, and
null for a task the couple typed; the starter list looks for its undated tasks by
it, and [[#Booking a vendor]] matches on it. The DTO's `templateId` and
`dueSource` are left out: nothing in the portal reads them.

## Deferred items

The spec notes these items. v1 deliberately leaves them out; add them
additively:

| Item | Notes |
|---|---|
| Category taxonomy | Closed enum (e.g. venue / catering / flowers / admin), and a filter by it |
| Vendor linkage | `tasks.vendor_id`, a key to `vendors`: which vendor a task is about. A booked venue ticks its task without it ([[#Booking a vendor]]); a task for any other service needs it, or a starter task of its own |
| `skipped` status | Third status alongside `open`/`done` for tasks that don't apply |

## Hardening

- **Tenancy (assignees)** — the holder INSERT reads the task by `(id,
  wedding_id)` and admits only a seat of that same wedding, the DELETE is
  scoped by the wedding, and the composite foreign keys refuse any row that
  pairs a task with another wedding's seat. `tests/routes/tasks.test.ts` ("the
  people holding a task") proves another wedding's seat, a guest id, a task id
  and a stray id are each 422 with nothing written, and that a task of another
  wedding is 404 and untouched; `tests/db/d1-integration.test.ts` runs both
  batches, both foreign keys and both cascades on Miniflare.
- **Tenancy (templates)** — every statement of the preview, the apply and the
  re-dating is scoped by the wedding id, and
  `tests/routes/task-templates.test.ts` proves a date change on one wedding
  leaves another wedding's seeded tasks where they were.
- **`TIMEFRAME_BUCKET_KEYS`** is annotated `readonly TimeframeBucket[]` — a
  consumer cannot mutate the single source of truth for bucket keys.
