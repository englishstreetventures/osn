# Cire onboarding, phase 5: the Guests setup

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Part 2, Guests). **Issue:** #1309, with the owner's comment of 2026-12-22. **Order:** after phases 3 and 4.

**Scope.** The Guests module's first-time setup: a WithJoy file, a Cire guests sheet, or adding guests by hand; matching the file's events to the wedding's; checking; adding.

**Files.** New `cire/host/src/components/GuestsSetup.tsx` on phase 3's pattern; `GuestsEditor.tsx`, `ImportPanel.tsx` (shared upload and preview), `wiki/cire/cire-guest-event-editor.md`, the E2E flow.

**Global Constraints**
- Phase 3's constraints on when a module setup opens, cancelling and storing nothing.
- For each event only the file names: choose one of the wedding's, add it with a date and time, or leave it out. WithJoy's plain `RSVP` column is "the main event".
- New events and guests go in one preview and one apply.
- A list over the plan's cap is said on the last page before anything is pressed, with the upgrade dialog where a plan is for sale. A list is never cut to fit.

## What phase 4 leaves to use

Phase 4 (`2026-12-22-cire-onboarding-phase-4-withjoy-files.md`) reads the file and asks about its guests. `wiki/cire/cire-guest-event-editor.md` §5.1 says how.

- **`POST …/changes/preview` tells a WithJoy file by its headers.** The setup's *A WithJoy file* and *a spreadsheet* can be one upload.
- **`mainEvent`** in the body is the name of the Cire event everyone in the file is invited to. The answer's `withJoy.mainEvent` is `null` when none is picked or the schedule no longer has it, and `withJoy.eventOptions` lists the names to choose from.
- **`answers`** in the body is `{ row, about, person?, place? }[]`: one entry for each row that asks who a guest is or whether they move, with the `about` its question carried. On a first import into an empty wedding there are no questions.
- **The report** is `withJoy` on the answer, drawn by `cire/host/src/components/WithJoyReport.tsx`: the counts of households and guests, `sideEvents` with the Cire event each one matched or `null`, the ignored columns by reason, and the rows with no first name. The setup's last page can draw it as it is. `picksBody` and `picksOf` turn picks into a body and back.
- **An events sheet in the same request** is read first, and the file's events are matched to that sheet's. So new events and guests already go in one preview and one apply.

## What it must add

- **A choice for each side event.** The API matches `RSVP / <name>` to a Cire event by name alone. The setup's page 2 needs a third body field, such as `sideEvents: { name, event }[]`, that says which Cire event a column of the file is, or that it is left out. Preview validates it as it does `mainEvent`, `translateWithJoy` takes it beside the name match, and the report says which events were matched by hand. The stored translation already holds the result, so apply needs nothing.
- **The names the page asks about come cut.** `sideEvents[].name` is cut to 64 characters and the list to 50, so the choice needs a key that is not the shown name, such as the column's place among the file's side events.
- **Adding an event the file names** with a date and time: the setup sends it as an events sheet, or the preview takes both halves another way. An events sheet is the whole schedule, so it must carry the events the wedding already has.
- **The main event is a required page here.** The import does not make Apply wait for it (phase 4, decision 9), so the setup says what no pick means: nobody is invited to anything.
- **The plan's cap before anything is pressed.** The preview's report has the count of guests; the cap comes from the wedding's tier.
