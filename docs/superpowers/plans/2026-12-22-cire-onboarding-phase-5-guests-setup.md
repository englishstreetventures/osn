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
