# Cire onboarding, phase 6: the getting-started list and the counts

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Phases, item 6). **Issues:** #1307 and #1311, with the owner's comments of 2026-12-22. **Order:** after phase 5.

**Scope.** The getting-started list follows the tier, opens each module's setup, and is dismissed for both owners at once. Counters show where couples stop, and how long the first shared invite code takes.

**Files.** `cire/host/src/components/GettingStarted.tsx`, `Overview.tsx`; a migration for `weddings.getting_started_dismissed_at` in the three places phase 1 used; `cire/api/src/services/onboarding.ts`, `metrics.ts`; `wiki/cire/cire-organiser.md`, `wiki/shared/observability/`.

**Global Constraints**
- Steps are done when the real data says so, never by a stored tick.
- Ivory: events, guests, invite design, share codes. Gold and Crimson add the budget and the checklist.
- The `localStorage` key goes, with no fallback.
- Counter attributes are fixed lists: the page, the tier. Never an id. No `planning_stage`.
- Activation is counted once per wedding, at its first `families.code_shared_at`.
