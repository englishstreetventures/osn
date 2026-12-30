# Cire host owner fixes, phase 2: Checklist and Budget

**Goal:** the Checklist and Budget pages show who, when and where at a glance: one people picker, one date picker, months that open and close, a plain Budget bar, and an animation that shows where a new line landed.

**Issue:** englishstreetventures/osn#3218 (complexity 3)

**Spec:** `docs/superpowers/specs/2026-12-29-cire-host-owner-fixes-design.md` §2, and its §Where controls sit

**Branch:** `feat/cire-checklist-budget-clarity`, base `origin/main`

`stress-plan: skipped, complexity 3` and no area that forbids the skip. The premises below were checked on `origin/main` at `d8f640239b` instead; the builder checks again any that its base has moved past.

## Global Constraints

- No API or database change.
- The bar's three parts are solid, with a gap between them; patterns only in forced colours. Each amount keeps its word beside it.
- The row animation is CSS only, and does not run under reduced motion.
- Do not change the 20 starter tasks: their replacement is englishstreetventures/osn#3014.
- `DatePicker.tsx` also changes in #3207, and `ChecklistView.tsx` on `feat/cire-host-form-columns`. Read both before planning.
- `cire/host/DESIGN.md`, `cire/host/src/styles/global.css` and the host's lines in `scripts/bundle-size-budgets.txt` are shared with the seating track, which has a branch open beside this one. Change only the sections named here.
- Gold that marks a state is `--gold-mark`; a filled button is `--gold`. The owner settled this on 2026-12-29.

## The owner's words

- The new budget item: "there should be a wipe animation to add it to the budget list, where the line above is duplicated and then one line is translated downwards to make space for the new budget item."
- The Checklist: "if you add a task within the next 30 days then it animates to unveil the Next 30 days side".
- The bar: "Both go clean" (Budget's, and the RSVPs Replies bar, which is phase 7's).
- "We need to build more UI consistency in terms of people being able to better anticipate where things will be."

## Decided

Calls this plan makes, for the pull request's `## Decisions`. The owner approved the spec, not these.

1. **A month whose tasks are listed above Later stays a way there, not a toggle.** Overdue, Next 30 days and No date yet never close, so a press on that month scrolls to them each time. Only a month that opens a closed line (its own, or Done) carries `aria-expanded` and closes on a second press.
2. **Done is ordered by the month a task was due, latest first, then by when it was finished.** Today it is ordered by finish time alone, so one month's done tasks are scattered through it, and "opens Done at that month's tasks" would have no one place to go. A done task with nothing to place it by comes last.
3. **A second finished month moves, it does not close.** With Done open at March, a press on April goes to April's tasks; a second press on April closes Done.
4. **While nothing is overdue, due soon or undated, "Nothing due in the next 30 days" stands at the end of Later's heading**, at every width, and the first column is not drawn. If Later is empty as well (a filter that leaves nothing), the page says it as it does today.
5. **The column slides only when a write filled or emptied it**: a task added, a date changed, a delete or its Undo. A change of the person filter sets the columns at once.
6. **The starter list has one way in: the link in the Add task form.** The toolbar button and the empty checklist's card both go. The empty page says where to find it.
7. **The dialog opens only once its tasks have been read.** Pressed before then, the link says "Opening…" and the dialog follows when the answer lands; a failed read is said under the link.
8. **A row put back by Undo keeps its fade** (`row-return`), and so does a vendor added in My vendors. The new animation is for a line added on Budget or Checklist.
9. **`RunTimeEditor`'s date goes over too.** It is a browser date field inside a Checklist task, and the issue asks for none there. Its time field is phase 6's.
10. **The people picker is UI SDK's `Select`**, with its own search field from eight people up. One primitive does both. Measured on 2026-12-29, it adds 6.7 KB gzip over the popover and combobox the portal already ships.
11. **The picker stays in the page, not the top bar, in this phase.** The spec puts "person" in the bar's second row, but the Checklist has no bar yet and three open branches change `ModuleShell.tsx`. Phase 7 moves it with the other pages' controls.

## Premises, checked on `origin/main` at `d8f640239b`

| Claim                                                                                                                                                                                    | Where                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The month panel's heading is "The run to the wedding"; a month with nowhere to lead is already a plain `div`                                                                             | `ChecklistRun.tsx:31`, `:39-45`                                                              |
| `placeOfMonth` looks in `months`, then `late`, `soon`, `undated`, never in `done`                                                                                                        | `checklist-groups.ts`, the last function but `monthWords`                                    |
| `goTo` only ever opens: `setFold(place, true)`                                                                                                                                           | `ChecklistView.tsx`, `goTo`                                                                  |
| Done is sorted by `completedAt`, newest first                                                                                                                                            | `checklist-groups.ts`, `checklistGroups`                                                     |
| The side column lists this month onward; a done task of a past month is in no month                                                                                                      | `checklist-groups.ts`, `monthsAhead`                                                         |
| Browser date fields: `BudgetLine.tsx:432`, `ChecklistTask.tsx:251` and `:380`, `RegistrySettingsView.tsx:909`, `RunTimeEditor.tsx:553`                                                   | `git grep 'type="date"'`                                                                     |
| `readDate` in `lib/due-dates.ts` has no reader but `ChecklistTask.tsx`                                                                                                                   | `git grep -nw readDate`                                                                      |
| `DatePicker` has no way to show an error on `main`; #3207 adds `errors`, drawn by its new `FieldErrors.tsx`                                                                              | `DatePicker.tsx`, `git diff` of that branch                                                  |
| A row's fade is `row-return`, set by `arrive(key)` and cleared by `returned(key)`; Checklist and My vendors call it on an add, Budget does not                                           | `lib/undo-delete.ts`, `ChecklistView.tsx`, `VendorsView.tsx:349`, `BudgetView.tsx` `addItem` |
| A line between rows is the lower row's own top border (`border-t first:border-t-0`)                                                                                                      | `Bench.tsx`, `PickRow`                                                                       |
| `split-paid`, `split-agreed` and `split-estimated` have one reader, `BudgetFigures.tsx`, on `main` and on #3203, whose Replies bar has its own `split-yes`, `split-no` and `split-maybe` | `git grep 'split-'`                                                                          |
| The starter preview is cached for each wedding, and every change to tasks invalidates it                                                                                                 | `lib/starter-store.ts`, `lib/tasks-store.ts:6`                                               |
| Organiser sign-ins in the E2E suite are at their cap of 7                                                                                                                                | `tools/e2e/tests/flows.test.ts`                                                              |

The starter dialog's stutter was read, not measured: it opens at its skeleton's height and grows as the tasks arrive. Task 5's first test measures it before the change.

## Files

Created:

- `cire/host/src/components/PeoplePicker.tsx`: the button and the list of people
- `cire/host/src/components/RowEnter.tsx`: the shared animation of a line that is added
- `cire/host/src/components/FaceStack.tsx`: the overlapping faces and the "+N", for `TaskHolders` and `PeoplePicker`

Changed, under `cire/host/src/`:

- `components/`: `ChecklistView.tsx`, `ChecklistTask.tsx`, `ChecklistRun.tsx`, `ChecklistStarter.tsx`, `BudgetView.tsx`, `BudgetFigures.tsx`, `BudgetLine.tsx`, `DatePicker.tsx`, `RegistrySettingsView.tsx`, `RunTimeEditor.tsx`, `Bench.tsx`
- `lib/`: `checklist-groups.ts`, `undo-delete.ts`, `due-dates.ts` (loses `readDate`)
- `styles/global.css`: the `split-*` utilities, the row animation beside `row-return`, and the Checklist's columns beside `bench-halves`

`Bench.tsx` also changes on `feat/cire-host-form-columns`, in `createPick`, `SidePanel` and `SideColumn`. Touch only `PickRow` and `ServiceGroup`.

Docs: `cire/host/DESIGN.md` (§4 the undo row's paragraph; §7 The Checklist, The Budget, Who holds a task, A task's time; the lines that name the starter's button, its skeleton and `readDate`'s fields), `wiki/cire/cire-checklist-tasks.md` (§The page, §In the portal, §Starter list), `wiki/cire/cire-budget.md` (§The page, §End to end), `wiki/cire/cire-registry.md` if it describes the address date, `wiki/cire/cire-host-portal-layout.md:806`, `wiki/conventions/browser-tests.md:1144-1150`, `wiki/shared/component-library.md:2351`. Search again for each name removed; this list is where the search landed today.

## Not covered by the spec

Each needs a test in the task that owns the code.

- A person whose name is long or shared, a helper, and a wedding of 20 people: the picker's button is one line, cut with an ellipsis, and never widens its row. (Task 1)
- A pick made while an earlier one is still out: the list stays usable, as today. (Task 1)
- The date picker inside another open popover (`RunTimeEditor`): Escape closes the calendar and leaves the outer one open. (Task 2)
- The server refuses a date chosen in the picker: the reason stands under it, and the row goes back. (Task 2)
- A month pressed whose line was already open in the list: it closes. (Task 3)
- The new line is outside the window, or in a month that is closed. (Task 6)
- A line added to a service that has none yet, and the first item of all. (Task 6)
- A second line added while the first is still opening. (Task 6)

## Tasks

One builder does all six in this order, in one branch. Tests written before code are locked in files of their own (`wiki/conventions/testing-patterns.md` §Locked tests); an old case this plan changes is edited before the lock commit.

### Task 1: the people picker

**Files:** `PeoplePicker.tsx`, `ChecklistView.tsx`, `ChecklistTask.tsx`; tests `cire/host/tests/components/PeoplePicker.browser.test.tsx`

**Produces:**

```ts
export interface PersonChoice {
  value: string;
  /** What the row and the button say. */
  label: string;
  /** Beside the label: a handle where two names match, "(you)", "(helper)". */
  aside?: string;
  /** The person's face. Absent for "Everyone" and "Nobody yet". */
  seat?: SeatFace;
  /** How many open tasks, for a filter. */
  count?: number;
}
type PeoplePickerProps = { label: string; choices: readonly PersonChoice[] } & (
  | { value: string; onChange: (value: string) => void }
  | { values: readonly string[]; onToggle: (value: string) => void; none: string; busy?: boolean }
);
```

Phase 6 uses it for the people on a run sheet line, so nothing in it names a task.

- [ ] Browser tests first, at 390 and 1280px: the button's accessible name says the label and the choice ("Whose tasks: Everyone, 3 to do"; "Who: Ana Okafor (you) and Sam Lee"; "Who: Nobody yet"); seven people draw no search field and eight do; typing "sam" leaves Sam, whatever the case or accents; a filter choice closes the list and gives the button focus; an assign choice keeps the list open and calls `onToggle` once with that person; 20 people scroll inside the list and the page does not move; Escape closes it with focus on the button.
- [ ] Build it on `@ui-sdk/solid/select` with `SelectInput`, in the portal's menu look (`menuPanelClass("accent")`, `menuRowClass("accent")`, 44px rows for a thumb, as `cire/ui/src/combobox.tsx` does). Rows carry `PersonAvatar` with `fallback="blank"`; the assign button carries the overlapping faces that `TaskHolders` draws, three and then "+N".
- [ ] Filter: it replaces `SegmentedTabs` in `ChecklistView`, with today's choices, order and counts, and shows under the same condition. It stands at the start of the row, Add task at the end.
- [ ] Assign: it replaces the row of toggle buttons in `ChecklistTask`. Every seat is offered, the reader first. `sharedNames` and `tellingHandle` still decide who shows a handle. `holderWrites` does not change: a change of the list becomes one `toggle` per person.
- [ ] While the seats load, the button is drawn hollow through `HollowWait` with today's words. The refusal notice stays as it is.

**Check:** `bun run --cwd cire/host test:run`, and the new browser file through the package's browser tier.

### Task 2: one date picker

**Files:** `DatePicker.tsx`, `ChecklistTask.tsx`, `BudgetLine.tsx`, `RegistrySettingsView.tsx`, `RunTimeEditor.tsx`, `due-dates.ts`

**Shares with #3207:** the prop names `errors?: readonly string[]` and `hint` on `DatePicker`, which that branch's callers pass. `Field` from `@shared/ui/ui/field` draws the label, the hint and the errors, and hands the button its `id`, `aria-describedby` and `aria-invalid`; #3207's `FieldErrors.tsx` is not copied, and whichever branch merges second keeps `Field`. The "Who" picker in `ChecklistTask` stands in a `Field` too. Do not bring over `opensOn` or `required`: nothing here reads them.

**Produces:** `words?: "long" | "short"` on `DatePicker`, `"long"` when left out. Short draws "30 Dec 2026" on the button; the accessible name always says the long form.

- [ ] Browser tests first: a payment's due date, a new task's, an open task's, the registry's address date and a run time's date are each chosen from the calendar with the mouse and with the keys, and stored; "Clear date" sends `null`; a refused date says why under the picker and the row goes back; in `RunTimeEditor` Escape closes the calendar alone, and a day chosen leaves the time popover open.
- [ ] `ChecklistTask`'s `DueField` becomes a `DatePicker` that saves on `onChange`. The code for a date typed part by part goes, with `readDate`.
- [ ] `AddTask` and the payment form keep the day in a signal. The payment's label stays `optionalLabel("Due")`.
- [ ] A short date is never cut at 320px of window with text at 200%.

**Check:** `git grep -n 'type="date"' cire/host/src` prints nothing.

### Task 3: Tasks by month

**Files:** `ChecklistRun.tsx`, `ChecklistView.tsx`, `checklist-groups.ts`

**Produces:** `placeOfMonth` answers `"done"` when every place before it is empty and Done holds one of the month's tasks. `ChecklistRun` takes `leads: (month) => "toggle" | "go" | null` and `isOpen: (month) => boolean`.

- [ ] Tests first. In `checklist-groups`: a finished month's place is `done`; a month with one open and one done task leads to its own line; Done's order as Decided 2 says. In the browser: a press opens the month, brings its line into the window and moves focus there, as today; a second press closes it and focus stays on the month; a finished month opens Done with that month's first task in the window; another finished month moves there; a month with only an event is not a button and has no pointer.
- [ ] The heading is "Tasks by month". A month's button carries `aria-expanded` only where it toggles.
- [ ] One signal holds the month Done was last opened at, so `isOpen` is true for that month alone. Closing Done from its own line clears it.

### Task 4: Later at full width

**Files:** `ChecklistView.tsx`, `global.css`

- [ ] Browser tests first, at 1600px of panel: with only later tasks, Later is as wide as the list; adding a task due in 10 days opens the first column, and sampled frame by frame its width only grows and no text in it changes its line breaks; under reduced motion both are at rest on the first frame; choosing another person moves the columns with no frames between; the open task's details and the focus are untouched throughout.
- [ ] The two tracks go from `0fr 1fr` to `1fr 1fr` on `--dur-slow` with `--ease-in-out`, from 80rem of panel. What is in the first column is laid out at its final width all along and clipped at the track's edge. Below 80rem the page has one column, and the section opens downwards as a `Reveal` does.
- [ ] A column that is shut holds nothing: no heading, no control, nothing for a screen reader.
- [ ] When the column opens for a new task, that is the animation: the row inside does not also run Task 6's.

### Task 5: the starter list on demand

**Files:** `ChecklistStarter.tsx`, `ChecklistTask.tsx` (`AddTask`), `ChecklistView.tsx`

- [ ] Browser test first, and run it on today's code to record the stutter: with the preview's answer held back 400ms, sample the dialog's height from its first frame. Today it should grow; note the two heights in `NEW-FEAT.md`. After the change the first frame's height is the height at rest.
- [ ] `ChecklistView` renders the dialog itself, outside the form and outside the `Portal` that moves with the page: a dialog moved in the document closes, and a button inside a form submits it.
- [ ] Opening the Add task form reads the preview (`ensureStarterPreviewLoaded`). The link "Start from a list" (`Button`, `variant="link"`, `type="button"`) is under the form's Add task button, for an owner or editor. It opens the dialog as Decided 7 says.
- [ ] The dialog is headed "Start from a list". Its skeleton, sample rows and `LateIn` go. What Add does, reading again before it sends included, does not change. Focus goes back to the link.
- [ ] The empty page's sentence, for someone who can edit: "Press Add task to add one with a date or a rough time, or to start from a list."

### Task 6: the Budget bar and the line that opens

**Files:** `BudgetFigures.tsx`, `BudgetView.tsx`, `RowEnter.tsx`, `Bench.tsx`, `undo-delete.ts`, `ChecklistView.tsx`, `global.css`

**Produces:** `arrive(key: string, how?: "fade" | "open")` in `undo-delete.ts`, `"fade"` when left out; `isReturning(key)` stays true for a fade alone; `isOpening(key)` is true for the other; `returned(key)` ends either. `RowEnter` draws the `li` or `section` and calls back when it is done.

The bar:

- [ ] Paid, Agreed and Estimated are three solid shades from `--gold-mark` down towards the track, darkest first in light and brightest first in dark. A gap of at least 2px in the track's own colour stands between parts. Paid holds 3:1 on the track in both themes. Each part's swatch sits beside its word with an edge at 3:1 on the card. The designer picks the two lighter shades, renders them in both themes and writes the measured contrast in the pull request.
- [ ] In forced colours the parts keep today's three patterns.
- [ ] The three notes go, at every width. The bar stays `aria-hidden`, and its parts still slide to their share.

The line:

- [ ] Browser tests first, sampled frame by frame at 390 and 1280px, on Budget and Checklist: on the first frame the new row takes no height and one line shows where it will open; the lower line then moves down, never up, until the row is whole; the row's words stay still against the upper line; at rest there is one line between rows and none doubled; under reduced motion the row is whole on the first frame; a row put back by Undo still fades.
- [ ] The new row grows from `0fr` to `1fr` in a wrapper that clips, on `--dur-slow` with `--ease-out`, in keyframes, so nothing is measured in script. When no row follows it, the wrapper draws the lower line itself until it is done.
- [ ] A line in a service with none yet opens the whole service that way, heading and row together. The first item of all takes the empty page's place with no animation.
- [ ] A line that lands outside the window is brought to the middle of it at once, before it opens. A task that lands in a closed month opens the month, and that is its animation.

## End to end

No new sign-in. Each step ends in a screenshot in `e2e-artifacts/`.

| Flow                     | Change                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cire-checklist-by-date` | the filter through the picker; a month pressed twice; a finished month; Later at full width, then a task due in 10 days and the first column there; dates through the calendar |
| `cire-checklist-holders` | two people put on and one taken off through the picker, against `task_assignees` as now                                                                                        |
| `cire-checklist-starter` | in through Add task and "Start from a list"                                                                                                                                    |
| `cire-registry-money`    | the payment's date through the calendar; the bar and the new line, pictured                                                                                                    |

One helper in `tools/e2e/tests/support/` chooses a day in a `DatePicker` from an ISO date, for every flow. `taskDueDate` in `cire-checklist.ts` reads the date from the field's value today and must read it from the button.

## Tests that go

| Cases                                                                                              | Covered afterwards by                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ChecklistView.dates.browser`, "a date typed part by part", all but its last case                  | Task 2's tests; there are no parts to type                                                                                                                                                       |
| the same block's last case, the row that keeps its place under it                                  | kept, its date chosen in the calendar                                                                                                                                                            |
| the same file, "sends no date in hand" as the page changes width                                   | nothing to lose: a chosen date is already sent                                                                                                                                                   |
| `ChecklistView.side.dom`, a year nobody means, too far ahead, and on an add                        | nothing: the calendar opens on today or the stored day and takes no typing, so a slip can no longer make such a year. The API never refused one (`CalendarDate` checks only that the day exists) |
| `ChecklistStarter.dom`, the card on an empty checklist, the quiet button, and "says it is loading" | Task 5's tests                                                                                                                                                                                   |
| `ChecklistStarter.browser`, no line across the panel as the card arrives                           | the card is gone                                                                                                                                                                                 |
| `ChecklistView.popovers.browser`, an added task fades in                                           | Task 6's tests                                                                                                                                                                                   |
| `BudgetView.bench.browser`, the parts told apart in forced colours                                 | kept                                                                                                                                                                                             |

Every other case in those files is kept, changed only where it presses something this plan moved. The builder lists the final table in `NEW-FEAT.md` after reading each case.

## Observability

No new service, route or metric: the change is all in the portal, over routes that already have theirs.

## Changeset

`@cire/host` minor, and `@tools/e2e` patch for the flows.

## Check, for the whole phase

`bun run --cwd cire/host test:run`, the host's browser tier for the files changed, `bun run test:e2e` for the four flows, `typecheck`, `lint`, `fmt:check`, the host's bundle guard with its line raised by what the build measures, and `bun run --cwd cire/host test:mutation --changed`. Heavy runs go through the queue, in the background.
