# Cire onboarding, phase 3: the Events setup

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Part 2). **Issue:** #2972. **Order:** after phase 3a, the city on each event (#2473, `2026-12-28-cire-onboarding-phase-3a-event-city.md`), and after the Events page in date order (#3121) merges, since that page replaces `EventsEditor.tsx` and `EventTable.tsx`. The issue's comment of 28 December 2026 holds the owner's two changes.

**Scope.** The pattern for a module's first-time setup, and its first use, in Events: choose events, date them, check, add. A Cire events sheet is the other way in.

**Files.** New `cire/host/src/components/module-setup/` (the pattern) and `EventsSetup.tsx`; `EventsView.tsx` and `EventForm.tsx` (from #3121), `ModuleShell.tsx`, `lib/dashboard-route.ts`, `cire/host/DESIGN.md`, `wiki/cire/cire-guest-event-editor.md`, the E2E flow phase 2 extended.

**Global Constraints**
- It opens on each visit by an owner or editor while the module is empty. Viewers and helpers never see it.
- "Not now" is on every page, saves nothing, and shows the empty state, whose button opens the setup again.
- Nothing is stored about it. It writes only on the last page's button, through `/changes/preview` and `/changes/apply` with `scope: "events"`. No new route.
- It opens inside the module's panel, with no wave.
- An event with no date is not added, and the last page names it.
- Page 2 asks for a date, a start time, a city (`CityField`, from phase 3a) and an optional venue. The city is optional too.
- The date picker opens on the wedding's month. The time zone is the picked city's, and the browser's for an event with no city. Owner, 2026-12-28: "The city's zone (Recommended)".
