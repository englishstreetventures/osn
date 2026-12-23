# Cire onboarding, phase 3: the Events setup

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Part 2). **Issue:** #2972. **Order:** after phase 2 merges.

**Scope.** The pattern for a module's first-time setup, and its first use, in Events: choose events, date them, check, add. A Cire events sheet is the other way in.

**Files.** New `cire/host/src/components/module-setup/` (the pattern) and `EventsSetup.tsx`; `EventsEditor.tsx`, `lib/dashboard-route.ts`, `cire/host/DESIGN.md`, `wiki/cire/cire-guest-event-editor.md`, the E2E flow phase 2 extended.

**Global Constraints**
- It opens on each visit by an owner or editor while the module is empty. Viewers and helpers never see it.
- "Not now" is on every page, saves nothing, and shows the empty state, whose button opens the setup again.
- Nothing is stored about it. It writes only on the last page's button, through `/changes/preview` and `/changes/apply` with `scope: "events"`. No new route.
- It opens inside the module's panel, with no wave.
- An event with no date is not added, and the last page names it.
- The date picker opens on the wedding's month; the time zone is the browser's.
