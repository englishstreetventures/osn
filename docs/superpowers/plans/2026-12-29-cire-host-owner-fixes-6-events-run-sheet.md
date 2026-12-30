# Cire host owner fixes, phase 6: Events and Run sheet

Status: outline

**Issue:** englishstreetventures/osn#3222

**Spec:** `docs/superpowers/specs/2026-12-29-cire-host-owner-fixes-design.md` §6

**Scope:** the time field, the run of show row's alignment, the event's plus-one setting removed, the run sheet's tabs and editing.

**Files:** `cire/host/src/components/TimeField.tsx` (new), `EventForm.tsx` and `RunOfShowField.tsx` (from #3207), `RunTimeEditor.tsx`, `RunSheetView.tsx`, `RunSheetPrint.tsx`, `ChecklistView.tsx`, `ChecklistTask.tsx`; `cire/api/src/schemas/import.ts`, `services/import.ts`, `services/spreadsheet.ts`, `services/state-export.ts`; `cire/invites/src/components/event-details.ts`; `wiki/cire/cire-plus-ones.md`

**Global Constraints**

- A line added on the run sheet is a task with a time. It never reaches a guest: a test on the guest site's answer proves it.
- An event's run of show is read-only on the run sheet, marked "On the invitation", and links to the event.
- `events.plus_one_policy` is neither read nor written after this phase. Its column is dropped in a later release, under its own issue.
- A guest who may not bring a plus one is never told that they may.
- A co-host who sees only their own tasks still sees only those lines.

**Order:** after #3207 has merged, and after phase 2 for the people picker.
