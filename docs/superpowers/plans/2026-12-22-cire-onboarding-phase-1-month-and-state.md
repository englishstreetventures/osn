# Cire onboarding, phase 1: the wedding's month, and setup state

**Goal:** a wedding holds a month in place of a date everywhere Cire reads one, the starter checklist counts from the couple's first wedding event once there is one, and the server can record how far a couple is through setup.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (§3 Month, §Data and API). **Issue:** englishstreetventures/osn#1305, with the owner's comments of 2026-12-22, which override its body. Facts read on `origin/main` at 3750fda9e and, after #2968 merged, at 213581654.

## Global Constraints

- A month is the text `YYYY-MM`, `01` to `12`, or null. Null means "not decided" and is never an error.
- A starter task's due date counts from the **anchor**. With a month: the earliest event day on or after the 1st of that month, or else the 1st. With no month: the earliest event day of all. With neither: nothing, so no due date.
- An event's day is the first ten characters of `start_at`: the wall-clock day the couple typed, as the portal and the sheet both store it. An event whose `start_at` does not begin with a real date is passed over; `2027-02-30` is not one, so the test is `date(day) = day`, not `IS NOT NULL`.
- Anything else that needs a day from the month uses the 1st.
- `weddings.wedding_date` stays in the table. After this phase no code reads or writes it; two triggers keep it in step for one release. No migration drops it here.
- A wedding is in setup when `onboarding_step` is set and `onboarding_completed_at` is null. A wedding with no `onboarding_step` is never in setup. This phase creates none: `POST /weddings` is unchanged until phase 2.
- Setup pages, in order: `partner`, `month`, `size`, `plan`. A write only moves forward. A finished setup never reopens. Both rules sit in the write's `WHERE`, never in a read before it.
- Only an owner writes setup state, and only an owner is sent it.
- A due date the couple set (`due_source = 'manual'`) is never changed, and neither is a finished task's.
- One release carries both sides of the change, so for that release every pairing works: old portal with new API, new portal with old API, and an old API on the migrated database.
- No agent reads a production database. The migration guards itself.

## Files

| File | Change |
|---|---|
| `cire/db/migrations/<stamp>_wedding_month_and_setup.sql` | New, made with `bun run --cwd cire/db db:generate --name wedding_month_and_setup --custom`, then filled with the SQL in Task 1 |
| `cire/db/src/schema.ts` | Three columns and two checks on `weddings` |
| `cire/api/src/db/setup.ts` | The same in `DDL`, with the four triggers; `seedE2eOrganiser` and the cache wedding (lines 1484, 2552) take a month |
| `cire/db/seed/data/wedding.ts`, `cire/db/seed/generate.ts`, `cire/db/seed/dev-seed.sql` | The seed writes `wedding_month` `2026-11`; regenerate with `bun run --cwd cire/db seed:generate` |
| `cire/api/src/schemas/settings.ts` | `CalendarMonth`; `weddingMonth` added; `weddingDate` kept for one release |
| `cire/api/src/services/wedding-settings.ts` | Reads and writes `weddingMonth`; answers `weddingDate` as the 1st of the month for one release |
| `cire/api/src/services/tasks.ts` | `weddingAnchorDay` (new) and `anchoredDueAt`, which counts from it |
| `cire/api/src/services/task-templates.ts` | The preview returns `countsFrom`, the anchor day or null, and the same value as `weddingDate` for one release |
| `cire/api/src/services/import.ts` | `applyImport` re-dates the starter tasks when the plan touches an event |
| `cire/api/src/services/settings-export.ts` | The row "Wedding month" |
| `cire/api/src/schemas/onboarding.ts`, `services/onboarding.ts`, `routes/onboarding.ts` | New: setup state. Mounted in `cire/api/src/app.ts` beside `createUnlockCodeRoutes`; phase 2's pages call it |
| `cire/api/src/services/weddings.ts` | `listForMember` returns `setup` to owners |
| `cire/api/src/metrics.ts` | `cire.onboarding.state_saved` |
| `cire/host/src/components/MonthField.tsx` and `.story.tsx` | New: a month and a year `Select` (`@shared/ui`). Read by `SettingsPanel.tsx` now and phase 2 later |
| `cire/host/src/lib/wedding-month.ts` | New: `formatMonth`, `monthOf`, `legacyDate`, `firstUpcomingEvent` |
| `cire/host/src/components/SettingsPanel.tsx`, `Overview.tsx`, `ChecklistStarter.tsx`, `lib/settings-store.ts`, `lib/starter-store.ts` | The month in place of the date |
| `cire/host/src/lib/rail-card.ts`, `components/ModuleSidebar.tsx`, `components/ModuleShell.tsx` | The rail's wedding card counts to the next event and shows the month |
| `tools/e2e/src/config.ts`, `tools/e2e/tests/flows/cire-checklist-starter.flow.ts` | `weddingMonth: "2099-06"`; the first starter task is due `2098-06-01` |
| `scripts/bundle-size-budgets.txt` | `cire/host`'s line, measured again on a clean build |

`<input type="month">` is not used: Firefox and Safari on a computer draw it as a plain text box.

## One release, both shapes

The cire stack deploys the API and the portal together in no set order, a migration lands before either, and a failed smoke check rolls the Worker back without undoing the migration (`wiki/shared/production-deploy.md` §4, §5.6). So:

| Pairing | What makes it work |
|---|---|
| New portal, old API | The portal reads `weddingMonth ?? weddingDate?.slice(0, 7) ?? null`. It always sends both: `weddingMonth`, and `weddingDate` as the date it was given while that date is in the chosen month, or else the 1st of the chosen month |
| Old portal or an open old tab, new API | The API answers `weddingDate` as the 1st of the month. A body with `weddingDate` and no `weddingMonth` sets the month from the date's first seven characters. With both, `weddingMonth` wins. Both keys are owner-only, which `ownerOnlySettingsIn` gives any key in the struct |
| The starter preview, either way | The new API answers `countsFrom` and, with the same value, `weddingDate`, so an old portal still shows its notice when there is no date. The new portal reads `countsFrom ?? weddingDate ?? null` |
| Old API, migrated database, before the new Worker or after a rollback | The trigger `weddings_date_sets_month` carries a date into another month into `wedding_month`, and `weddings_month_sets_date` carries a month the date is not in into `wedding_date`, as its 1st. A date already in the month is left alone, so an exact day survives unless its couple changes the month |

What is left: while an old Worker serves on the migrated database, a Settings save re-dates that wedding's open starter tasks from `wedding_date`, without looking at its events, and an event change re-dates nothing. The month and the date stay right, no due date is lost, and the next Settings save or event change under the new Worker puts the tasks right. A wedding inserted with only a month, which only the seeds do, has no date for an old Worker, because the two triggers fire on updates; production inserts neither column. A tab that loaded Settings from the new Worker holds the month's 1st as the date, so if the Worker is then rolled back, an unchanged save from that tab writes the 1st over the exact day. Accepted.

The follow-up that removes `weddingDate` from both sides, then the two triggers and the column, is englishstreetventures/osn#2979. Each legacy line in the code carries `// DEFER: weddingDate is sent beside weddingMonth until englishstreetventures/osn#2979 lands.`, worded for its line.

## Not covered by the spec

- **A malformed stored date** must not stop the migration. Its month stays empty (Task 1).
- **Due dates already on screen** move once, when the migration runs. Without this they would move at the couple's next Settings save, with nothing to explain it.
- **Someone without a month but with events** gets due dates (Tasks 1 and 2).
- **An early event**, such as an engagement party nine months before, must not pull the checklist to its own date (Tasks 1 to 3).
- **Two weddings in one**, such as a Hindu wedding in May and a church wedding in June: the month the couple chose decides which one the checklist counts to, and Overview counts down to each in turn (Tasks 2 and 5).
- **An event with a start time Cire cannot read** must not break the countdown or the due dates (Tasks 1, 2 and 5).
- **An apply that spans several D1 batches and fails part way** can leave events written and tasks not re-dated. The history already treats that apply as failed; the next event change or Settings save re-dates them.
- **The events read failing** on Overview shows the month and no number, as with no events (Task 5).
- **Two owners** saving setup state at once: the further page wins (Task 4).
- **The countdown's day** is the event's day where the reader is, as the agenda under it counts, so the two always agree (Task 5).

## Decided

- The month replaces the date across Cire. Owner, 2026-12-22, approving the spec.
- One release, with both shapes, not two releases. Owner, 2026-12-22, choosing "One release, both shapes".
- Starter due dates count from an event's day when there is one, and from the 1st of the month otherwise, in this phase. Owner, 2026-12-22, choosing "Count from the first event now".
- That event is the first one in or after the wedding's month; with no month chosen, the first of all. Owner, 2026-12-22, choosing "First event in or after the wedding's month", and: "the wedding date is in the event so it doesn't matter too much, sometimes these days with inter-cultural weddings things get complex with say a hindu wedding and a church wedding for example".
- A new wedding's Overview stays as it is: the month shows once there is an event or a household. Owner, 2026-12-22, choosing "Only once they add events or guests".
- Two selects, not a picker that shows days: nothing here has a day. This plan.
- Choosing a month with no year yet fills in the year of its next occurrence, so the field never holds half an answer and Save needs no error for one. The year select is disabled and empty until there is a month. "Not decided" empties it, and a month chosen again takes back the year it last showed. This plan.
- With no month chosen, the checklist still counts from the first event of any kind, an engagement party included. Owner, 2026-12-22, told what that does and choosing "Count from the first event anyway".
- The countdown counts to the first event of any kind that has not passed, as the spec says, so it can count to an engagement party the checklist passes over. It names the event. Owner, 2026-12-22, choosing "Whatever comes next", twice.
- One month, meaning when the wedding starts, and no end month. An event before it is a pre-wedding event, and nothing marks it. Owner, 2026-12-22, choosing "One month, the start" and "By the month". The guest side of pre-wedding events is englishstreetventures/osn#2980.
- Overview no longer says "12 days ago". The spec counts only to an event that has not passed. "Today!" and "Tomorrow!" stay. This plan.
- The step list is held by a trigger pair, not a CHECK, as `20261218011039_seating_floor.sql` does for value lists on parent tables, so a later phase can widen it without rebuilding `weddings`. This plan.
- Saving setup state does not stamp `updated_by_osn_profile_id`: it records progress, not an edit, and one column fewer names a person. This plan.
- `wedding_date` is dropped in a later release, and the exact days go with it. Owner, 2026-12-22, choosing "Yes, in a later release".

## Existing tests this changes

| Test today | Afterwards |
|---|---|
| `SettingsPanel.dom.test.tsx:230` saves a date picked through the DatePicker | Saves a month chosen in `MonthField` |
| `SettingsPanel.dom.test.tsx:162`, `:265` the cache after a save; a cleared field sends null | The same, by month |
| `SettingsPanel.dom.test.tsx:685`, `:690` tasks read again, or kept, after a save | The same, by month |
| `Overview.dom.test.tsx:137` renders a countdown | The countdown is to the first event, with its name; the fixture's events gain a `startAt` |
| `Overview.dom.test.tsx:289`, `:300` "No date yet" | "No month yet" |
| `Overview.dom.test.tsx:371` prompts to set a date | Prompts to set a month |
| `Overview.dom.test.tsx:535` counts a date gone by in days ago, one event in the singular | The "days ago" half goes with the behaviour; past events show the month and no number. The singular half stays |
| `Overview.agenda.dom.test.tsx:105`, `:123`, `Overview.look.browser.test.tsx` | The event's name now shows in the countdown too, so each looks inside the agenda |
| `styles/readable-gold.browser.test.tsx:170` "Today!" from `weddingDate` | "Today!" from an event that starts today |
| `organiser-settings.test.ts:135`, `:182`, `:347` to `:379`, `:619` to `:648` | The same cases, by month |
| `organiser-settings.test.ts:394` refuses impossible dates | Refuses the months `2027-13`, `2027-00`, `2027-6` and `2027-06-01`, and still refuses `20-03-2027` and `2027-02-31` as a `weddingDate` |
| `organiser-settings.test.ts:616` to `:649`, `task-templates.test.ts:311` to `:350` and its "moving the wedding date" block | The same cases, by month, on a wedding whose events the test deletes first. `seedDb` gives the bootstrap wedding five events from 2026-10-31, and an event would hide the month. The events get cases of their own (Task 2) |
| The rest of `task-templates.test.ts`, `schemas/settings.test.ts`, `archive-exports.test.ts` | The same cases, with a month and dates counted from the anchor |
| `services/import-linked-tasks.test.ts:411` expects one `update "tasks"` for a removal | Two: the unlink, in the same batch as the event delete, and the re-date after it. The checks on batches below it look at the unlink |
| `tests/db/d1-integration.test.ts:1875` to `:1957` | The same, on real D1; only `bun run test:d1` runs this file |
| Fixtures that name `weddingDate`: `ChecklistStarter.dom`, `starter-store`, `BudgetView.dom`, `Overview.budget.dom`, `Overview.checklist.dom`, `skeletons.browser` | `weddingMonth`, or `countsFrom` for the preview |

## Task 1: the columns and the migration

**Files:** the migration, `schema.ts`, `setup.ts`, the seed files, new `cire/api/tests/db/migration-<stamp>.test.ts` (copy the shape of `migration-20261218011039.test.ts`).

**Produces:** `weddings.weddingMonth: string | null`, `weddings.onboardingStep: "partner" | "month" | "size" | "plan" | null`, `weddings.onboardingCompletedAt: Date | null`.

This SQL was run against the whole chain in memory on 2026-12-22, with `recursive_triggers` on and off, and did what the tests below ask; the cost guard passed it at 213 schema writes of 250. `--custom` is needed: `db:generate` without it rebuilds `weddings` for a new check and refuses. No trigger uses `CASE`: the guard's splitter reads the `END` of a `CASE` as the end of the trigger.

```sql
ALTER TABLE `weddings` ADD `wedding_month` text CONSTRAINT `weddings_wedding_month_ck` CHECK(wedding_month IS NULL OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-0[1-9]' OR wedding_month GLOB '[0-9][0-9][0-9][0-9]-1[0-2]');
--> statement-breakpoint
ALTER TABLE `weddings` ADD `onboarding_step` text;
--> statement-breakpoint
ALTER TABLE `weddings` ADD `onboarding_completed_at` integer CONSTRAINT `weddings_onboarding_completed_ck` CHECK(onboarding_completed_at IS NULL OR onboarding_step IS NOT NULL);
--> statement-breakpoint
UPDATE `weddings` SET `wedding_month` = substr(`wedding_date`, 1, 7) WHERE date(substr(`wedding_date`, 1, 7) || '-01') = substr(`wedding_date`, 1, 7) || '-01';
--> statement-breakpoint
UPDATE `tasks` SET `due_at` = date(coalesce(
	(SELECT min(substr(due_event.start_at, 1, 10)) FROM `events` due_event JOIN `weddings` due_wedding ON due_wedding.id = due_event.wedding_id
		WHERE due_event.wedding_id = `tasks`.`wedding_id`
		AND date(substr(due_event.start_at, 1, 10)) = substr(due_event.start_at, 1, 10)
		AND (due_wedding.wedding_month IS NULL OR substr(due_event.start_at, 1, 10) >= due_wedding.wedding_month || '-01')),
	(SELECT month_wedding.wedding_month || '-01' FROM `weddings` month_wedding WHERE month_wedding.id = `tasks`.`wedding_id`)
), `due_offset_days` || ' days') WHERE `due_source` = 'template' AND `status` = 'open' AND `due_offset_days` IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known` BEFORE INSERT ON `weddings`
WHEN NEW.`onboarding_step` NOT IN ('partner', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_onboarding_step_known_update` BEFORE UPDATE OF `onboarding_step` ON `weddings`
WHEN NEW.`onboarding_step` IS NOT OLD.`onboarding_step` AND NEW.`onboarding_step` NOT IN ('partner', 'month', 'size', 'plan')
BEGIN
	SELECT RAISE(ABORT, 'wedding onboarding step is not a known step');
END;
--> statement-breakpoint
-- For one release a Worker before this file may still serve, or serve again
-- after a rollback. These two keep the old date and the month in step.
CREATE TRIGGER `weddings_date_sets_month` AFTER UPDATE OF `wedding_date` ON `weddings`
WHEN NEW.`wedding_date` IS NOT OLD.`wedding_date` AND substr(NEW.`wedding_date`, 1, 7) IS NOT NEW.`wedding_month`
BEGIN
	UPDATE `weddings` SET `wedding_month` = iif(date(substr(NEW.`wedding_date`, 1, 7) || '-01') = substr(NEW.`wedding_date`, 1, 7) || '-01', substr(NEW.`wedding_date`, 1, 7), NULL) WHERE `id` = NEW.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `weddings_month_sets_date` AFTER UPDATE OF `wedding_month` ON `weddings`
WHEN NEW.`wedding_month` IS NOT OLD.`wedding_month` AND substr(NEW.`wedding_date`, 1, 7) IS NOT NEW.`wedding_month`
BEGIN
	UPDATE `weddings` SET `wedding_date` = NEW.`wedding_month` || '-01' WHERE `id` = NEW.`id`;
END;
```

- [ ] Write the migration test, a wedding a row. `wedding_date` is unchanged and every `onboarding_step` null after it.

  | Wedding date | Events start | Month | Open starter task at offset 0 |
  |---|---|---|---|
  | `2027-06-20` | none | `2027-06` | `2027-06-01` |
  | `2027-06-20` | `2027-06-19T09:00:00+10:00`, `2027-06-18T06:00:00+10:00` (the 17th in UTC) | `2027-06` | `2027-06-18` |
  | `2027-06-20` | `2026-09-12T18:00:00+10:00`, `2027-06-20T15:00:00+10:00` | `2027-06` | `2027-06-20` |
  | `2027-06-20` | `2026-09-12T18:00:00+10:00` | `2027-06` | `2027-06-01` |
  | none | `2027-06-19T15:00` | null | `2027-06-19` |
  | `2027-06-20` | `to be confirmed` | `2027-06` | `2027-06-01` |
  | `2027-02-20` | `2027-02-30T10:00:00Z` | `2027-02` | `2027-02-01` |
  | none, `soon`, `2027-13-01` | none | null | null |

- [ ] On the first wedding too: the task at offset -365 goes to `2026-06-01`; a done one stays on `2026-06-20`; an open `manual` one stays on `2026-09-09`.
- [ ] In the same file: the database refuses the months `2027-13` and `2027-06-01`, the step `later` on an insert and on an update, and a completion time with no step.
- [ ] And the two columns in step: a date in another month moves the month; a date in the same month moves nothing; a month the date is not in moves the date to its 1st; the month saved again keeps the exact day; clearing either clears both; an update with `RETURNING` still answers its one row.
- [ ] Run it and see it fail. Commit the test.
- [ ] Add the columns to `schema.ts` with `check()` for the month and the completion time under the same names, make the migration with `--custom`, fill it with the SQL above, and mirror `setup.ts`, triggers included.
- [ ] Move the seed to `wedding_month`, and regenerate it.
- [ ] Commit the code.

**Check:** `bun run --cwd cire/api test tests/db` passes, `ddl-lockstep.test.ts` included; `bun run --cwd cire/db test` passes; `bun run scripts/guard-d1-migration-cost.ts --all` exits 0.

## Task 2: the API reads and writes the month

**Files:** `schemas/settings.ts`, `services/wedding-settings.ts`, `services/tasks.ts`, `services/task-templates.ts`, `services/settings-export.ts`, and their tests in the table above.

**Consumes:** `weddings.weddingMonth`. **Produces:** `UpdateSettingsBody.weddingMonth?: string | null` and the legacy `weddingDate?: string | null`; `GET` and `PUT …/settings` return `wedding.weddingMonth` and the legacy `wedding.weddingDate`; the template preview returns `countsFrom: string | null`; `weddingAnchorDay(weddingId): SQL`, the anchor as `YYYY-MM-DD` or NULL; `anchoredDueAt(weddingId, offset)` and `reanchorTemplateDueDates(db, weddingId)` keep their signatures.

- [ ] Change the listed tests first, taking the events off the bootstrap wedding where the table says. Add, for the month, with no events: month `2027-06` with offset -365 gives `2026-06-01`; an editor's `PUT` with `weddingMonth`, and one with `weddingDate`, each answers 403 `owner_only_fields`; clearing the month clears the due dates of open starter tasks.
- [ ] Add, for the anchor: with events on `2027-05-15` and `2027-06-19`, the month May counts from `2027-05-15`, June from `2027-06-19`, July from `2027-07-01`, and no month from `2027-05-15`; a Settings save that changes the month between them re-dates the open tasks and publishes `tasks-changed`; an event on `2026-09-12` changes none of the first three; an unreadable event and `2027-02-30` are passed over; the preview's dates equal the applied tasks' dates in each of these, and `countsFrom` is null only when there is neither a month nor a readable event.
- [ ] Add, for the old shape: a `PUT` carrying only `weddingDate: "2027-09-14"` sets the month `2027-09`; with both keys the month wins; `GET` answers `weddingDate` `2027-09-01`; the preview answers `weddingDate` equal to `countsFrom`, null included.
- [ ] Run them, see them fail, and commit them.
- [ ] Write the code. `anchoredDueAt` becomes `date(<weddingAnchorDay>, offset || ' days')`: null stays null. `weddingAnchorDay` is Task 1's `coalesce` with the wedding id bound twice, as `anchoredDueAt`'s comment says it must be, and the preview selects it in its one statement. A settings save re-dates when it carries either key.
- [ ] Rename the export row to "Wedding month".
- [ ] Commit the code.

**Check:** `bun run --cwd cire/api test` passes, and `bun run --cwd cire/api test:d1` passes. `git grep -nw 'weddings.weddingDate' -- cire/api/src` prints nothing; `git grep -nw weddingDate -- cire/api/src` prints only the legacy key in `schemas/settings.ts`, `services/wedding-settings.ts` and `services/task-templates.ts`.

## Task 3: an event change re-dates the starter tasks

**Files:** `services/import.ts`, and its tests beside the ones that cover `applyImport` and `revertImport`.

**Consumes:** `reanchorTemplateDueDates`. **Produces:** nothing new to call.

Every write to an event's day goes through `applyImport`: the events editor, the spreadsheet import and the revert (`services/revert.ts:113`, `:354`). `event-image.ts`, the only other writer of `events`, sets image columns. The routes already send `tasks-changed` whenever a plan touches an event, and the portal already drops its tasks cache then (`lib/schedule-changed.ts`), so neither changes.

- [ ] Tests first, through the change routes, on a wedding in `2027-06` with one open starter task at offset 0: adding an event on `2027-06-19` dates it `2027-06-19`; adding an earlier one on `2027-06-18` moves it; moving that event to `2027-06-21` puts it on `2027-06-19`; removing every event puts it back on `2027-06-01`. An event on `2026-09-12` moves nothing. On a wedding of its own, reverting the change that added the only event puts the task back on `2027-06-01`; the event is still there when the revert runs, or the revert touches no event and the test proves nothing. A `manual` task and a done one stay where they are throughout. Another wedding's tasks are untouched. A guests-only apply writes no task.
- [ ] Run them, see them fail, and commit them.
- [ ] In `applyImport`, when the plan creates, updates or removes an event, push one `reanchorTemplateDueDates(db, weddingId)` after the last statement that writes `events`. Commit the code.
- [ ] Add the removal and the revert to `d1-integration.test.ts`, where batches are real.

**Check:** `bun run --cwd cire/api test` and `bun run --cwd cire/api test:d1` pass.

## Task 4: setup state

**Files:** new `schemas/onboarding.ts`, `services/onboarding.ts`, `routes/onboarding.ts`, `cire/api/tests/routes/onboarding.test.ts`; `app.ts`, `services/weddings.ts`, `metrics.ts`; `tests/routes/second-owner.test.ts` gains the route (`soft-deleted-wedding.test.ts` walks the mounted routes and picks it up).

**Produces:**

- `ONBOARDING_STEPS = ["partner", "month", "size", "plan"] as const`, `type OnboardingStep`.
- `onboardingService.save(weddingId, input: { step: OnboardingStep } | { completed: true })`, answering `{ setup: { step: OnboardingStep } | null }`. `null` means the wedding is not in setup.
- `PUT /api/organiser/weddings/:weddingId/onboarding`, with that body and that answer.
- `WeddingSummary.setup?: { step: OnboardingStep }`, sent only to an owner of a wedding in setup.

Ways it can fail, one test each, written before the code:

- [ ] `month` after `partner` moves forward; `partner` after `month` answers 200 with `month`.
- [ ] The same step twice answers the same and leaves the row as it was.
- [ ] `completed` ends setup. A step sent afterwards answers `{ setup: null }`, and `onboarding_completed_at` keeps its first value when `completed` is sent again.
- [ ] A wedding with no step stays out of setup whether it is sent a step or `completed`.
- [ ] An editor, a viewer and a helper get 403; someone with no seat gets what `weddingOwner()` gives other routes; no session gets 401.
- [ ] `{ "step": "later" }`, `{}`, `{ "completed": false }`, `{ "step": "month", "completed": true }` and a body that is not JSON get 400.
- [ ] `GET /weddings` carries `setup` for an owner of a wedding in setup. It does not for an editor of it, for a finished one, or for one with no step.
- [ ] Commit the tests, then write the code and commit it. Both writes share `WHERE id = ? AND onboarding_step IS NOT NULL AND onboarding_completed_at IS NULL`. A step sets `onboarding_step` and adds `AND <rank of the new step> > <rank of the stored step>`, the rank a `CASE` over `ONBOARDING_STEPS`. `completed` sets `onboarding_completed_at` alone. Then one read, in the same batch, for the answer.

**Gates:** `osnAuth`, then `weddingOwner`. No limiter of its own, as `PUT …/settings` has none.

**Observability:** span `cire.onboarding.save`; `Effect.logError("onboarding save failed", { weddingId })` on a failed write; counter `cire.onboarding.state_saved` with `result: "ok" | "error"` and `kind: "step" | "completed"`. No new secret field.

**Check:** `bun run --cwd cire/api test tests/routes` passes.

## Task 5: the month in the portal

**Files:** the host files above and their tests, and `scripts/bundle-size-budgets.txt`. Load the `design-system` skill first; `cire/host/DESIGN.md` governs the look.

**Consumes:** `wedding.weddingMonth` and the legacy `wedding.weddingDate`, `preview.countsFrom`, `EventRow.startAt`, `toLocalDateKey` from `lib/overview-agenda.ts`, and the day clock #2968 passes to `Overview` (`props.today`, `lib/day-clock.ts`).

**Produces:** `<MonthField label value onChange readOnly disabled />`, with `value: string | null` as `YYYY-MM` and `onChange(value: string | null)`. `formatMonth("2027-06")` gives `June 2027`. `monthOf(profile)` gives the month from either shape. `legacyDate(month, givenDate)` gives the date to send beside it. `firstUpcomingEvent(events, nowMs)` gives `{ name, date } | null`.

- [ ] Tests first. `MonthField`: choosing June with no year on 22 December 2026 reports `2027-06`, and choosing December reports `2026-12`; changing the year then reports the new year with the same month; the year is disabled until there is a month; "Not decided" in the month reports null and empties the year; a month chosen again after a year of 2028 reports 2028; a stored `2099-06` arriving after the first draw shows June and 2099, from the select's `value` alone; years run from this year to ten ahead, plus the stored year when it is outside that; both selects are named to a screen reader; read-only draws the month as text.
- [ ] `monthOf` and `legacyDate`: an answer with only `weddingDate: "2027-06-20"` reads as `2027-06`; saving it with the month unchanged sends `2027-06-20` back, and with September chosen sends `2027-09-01`; not decided sends null for both; an answer with `weddingDate: null`, with and without a `weddingMonth` key, reads as null and does not throw.
- [ ] `firstUpcomingEvent`: the earliest event today or later; null when all have passed or there are none; an unreadable start time is skipped.
- [ ] Overview, on a wedding with a household: with the Ceremony in 12 days, "12 days to go" and "Ceremony"; once that has passed and the Church wedding is in 40 days, "40 days to go" and "Church wedding"; the Ceremony today, "Today!" and "Ceremony"; with only past events, "June 2027" and no number; with the events read failing, the same; with no month and no upcoming event, "No month yet", and for an owner "Set your wedding month". A wedding with no events and no households still shows Getting started alone.
- [ ] The rail's wedding card (englishstreetventures/osn#2939, which merged after this plan was written). It shows the wedding's date and counts to it, so it changes with the Overview and by the same rule. `railCard` in `lib/rail-card.ts` takes the settings, the replies and the events, and answers one of these:
  - An event today or later: its day count, and its name where the date stood. The collapsed tile keeps its count over "days", and its tooltip gives the name and the day in full.
  - No such event, and a month: "June 2027" and no number. The collapsed tile shows "Jun" over "2027".
  - Neither: the owner's link reads "Set a month" and goes where "Set a date" went; anyone else reads "No month yet".
  - The events read failed: the month alone. The settings read failed: the event if there is one, or else nothing, since a wedding is said to have no month only when that is known.
- [ ] The card takes the events from `events-store.ts`, which the Overview fills already. `ModuleShell` asks for them when that store is empty, beside the settings and the replies and by the same effect, and leaves them to the events pages' own read where one makes it. The card waits for all three to answer or fail. That is one more `GET /events` for a host who opens a wedding on another page, and none after it. It follows the owner's rule for the rail's counts (https://github.com/englishstreetventures/osn/issues/2941#issuecomment-7931828550): one shared store, read once when empty, and nothing waits for it but the card. The card's own tests and the request lists in `cire-checklist-starter` change with it.
- [ ] `lib/event-day.ts` came with the card, as `wedding-date.ts`: use its `daysUntil` and `countdownWords`, whose "ago" half goes. `formatWeddingDate` prints an event's day for the rail's tooltip, so it becomes `formatEventDay`.
- [ ] Settings: label "Wedding month"; hint "Leave this as not decided if you haven't chosen yet. If you have ceremonies in different months, choose the first one your checklist should count to."; the panel's description says "the month" where it says "the date", and names the currency, which the registry shows, among what guests see.
- [ ] `ChecklistStarter` says what the due dates count from, taking the month from the settings store through `monthOf` with no request of its own. While the preview loads it reads as if `countsFrom` were set.
  - A month is chosen: "Each task is due a set time before the first event in or after your wedding month. Until you add one, dates count from the 1st."
  - No month, and `countsFrom` is set: "Each task is due a set time before your first event." Then, for an owner, "Choose your wedding month in Settings to count from the first event in or after it instead."; for anyone else, "Once an owner chooses the wedding month, dates count from the first event in or after it."
  - The settings are unread or failed, and `countsFrom` is set: "Each task is due a set time before your wedding.", since nothing says which rule applied.
  - `countsFrom` is null: "Each task is due a set time before the first event in or after your wedding month.", with no sentence about the 1st, and a notice. An owner reads "Add your wedding month in Settings, or your first event, and these tasks get due dates. Until then they are added without one.", and an editor "When the wedding month or a first event is added, these tasks get due dates. Until then they are added without one."
- [ ] The doc comments that say "wedding date" where the month or the anchor is now meant: `ChecklistStarter.tsx:28` and `:40`, `ChecklistView.tsx:81`, and in the API `lib/checklist-starter.ts:3`, `lib/checklist-templates.ts:8`, `services/tasks.ts:43`.
- [ ] A test, with no code expected: after an events change the starter preview is read again, not drawn from its cache.
- [ ] Commit the tests, write the code, commit it.
- [ ] Look at Settings, Overview and the starter dialog in light and dark, at 390 and 1280 wide, and keep the screenshots for the pull request.
- [ ] Build `cire/host` clean and alone, and set its line in `scripts/bundle-size-budgets.txt` to the measured size, with a comment as the lines above it have.

**Check:** `bun run --cwd cire/host test:run`, `bun run --cwd cire/host test:browser` and `bun run --cwd cire/host build` pass. `git grep -nw weddingDate -- cire/host tools/e2e` prints only `lib/wedding-month.ts`, `lib/settings-store.ts`, `lib/starter-store.ts`, `SettingsPanel.tsx` where they carry the legacy key, and their tests.

## Task 6: the end-to-end flow, the wiki and the changeset

- [ ] `cire-checklist-starter` uses the month and expects the first task due `2098-06-01`. On the same wedding it then chooses another month in Settings and sees the starter task move; adds an event in the events editor, and sees the task count from that event's day and Overview count down to it by name; then removes the event and sees the task back on the 1st. Deleting an event asks through `window.confirm`, which Playwright refuses unless the flow accepts it, and removing the last one goes through the preview's own confirmation. It leaves the wedding with no events and no households, because `cire-surfaces.ts` opens it as a fresh wedding. It adds no sign-in: the suite is at its limit of seven. A Settings save placed before the request-log checks #2968 added would change the reads they expect.
- [ ] Update with the `write-wiki` skill: `wiki/cire/cire-checklist-tasks.md` (lines 23, 51, 52, 432 to 439, 459, 483, 509 to 549, the "follow the wedding date" section above all), `cire-organiser.md` (46 and Countdown), `cire-host-portal-layout.md` (Countdown), `cire-auth.md` (the route table), `cire-platform-plan.md` (26, 56, 138, 199, 292), `wiki/shared/dates-and-times.md` (54), `wiki/compliance/data-map.md` (208) and `retention.md` (90), and `cire/host/DESIGN.md` (`MonthField`, 203 to 205 on "No date yet", and §The rail's wedding card).
- [ ] `wiki/shared/production-deploy.md` §5.6: a contract change in which every pairing works may ship in one release, as this one does. Two sentences.
- [ ] A changeset for `@cire/api`, `@cire/db`, `@cire/host` and the E2E package, by each one's exact name.
- [ ] `bun run --cwd cire/api test:mutation --changed` and `bun run --cwd cire/host test:mutation --changed`; a surviving mutant on a changed line gets a test or a line saying why not.

**Check:** `bun run test:e2e` passes, with no other run holding port 4000; `bun run lint`, `bun run fmt:check` and `bun run typecheck` pass.

**Branches only the flow reaches:** a month saved in the portal re-dating a task in a real database, and an event added in the editor doing the same. Every other branch has a test above.
