# Cire onboarding, phase 4: WithJoy files

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Part 2, Guests). **Issue:** #1289, whose three comments of 2026-11-23 correct its body. **Order:** any time; it shares no code with phases 1 to 3.

**Scope.** The Guests import that exists today accepts WithJoy's template and its "Export All Guests" file, and says which columns it ignored and why.

**Files.** `cire/api/src/services/spreadsheet.ts`, `lib/sheet-headers.ts`, `routes/organiser-changes.ts`; `cire/host/src/components/ImportPanel.tsx`; `wiki/cire/cire-guest-event-editor.md`.

**Global Constraints**
- Headers match without regard to case or the ` (Optional)` suffix.
- A `Party` is a household. With none, use `Name on Envelope`; with neither, a household of one.
- `ID` maps to `guests.external_id`, so a second import updates.
- Only `RSVP` and `RSVP / <event>` columns are events. Replies, contact details, tags and question answers are not imported, and the preview says so.
- No real guest data in a fixture, an issue or a pull request.
- An event the wedding does not have is reported, never dropped in silence.
