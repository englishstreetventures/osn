# Cire onboarding, phase 2: the main setup and the wave

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Part 1). **Issue:** #1306, with the owner's comment of 2026-12-22. **Order:** after phase 1 merges.

**Scope.** Five full-window pages (names, partner, month, guests and budget, plan), resuming on any device, and the wave that unveils the dashboard. `CreateWeddingForm.tsx` goes.

**First step: a prototype.** The owner sees the five pages and the full-window wave rendered, light and dark, phone and desktop, and approves them before the plan is written in full.

**Files.** New `cire/host/src/components/setup/`; `OrganiserApp.tsx`, `WeddingList.tsx`, `lib/dashboard-route.ts`, `lib/name-prefill.ts`, `lib/upgrade-return.ts`; the Gilded loader moves out of `invite/NarrowPreview.tsx` so both use it; `cire/api/src/services/weddings.ts` (creation sets `onboarding_step` to `partner`) and `routes/upgrade.ts` (`setup` as a place to return to); `cire/host/DESIGN.md`; `tools/e2e/tests/flows/cire-checklist-starter.flow.ts`.

**Global Constraints**
- Page order: names, `partner`, `month`, `size`, `plan`. Names creates the wedding.
- Plans last; Ivory first and chosen by default. Prices come only from the catalogue.
- The plan page does not show where the catalogue lists nothing or cannot be read. Page 4's button then finishes setup.
- Save first, then the wave. A failed save shows an error and runs no wave.
- The wave is `GildedWave` going from revealed to not, from the button pressed, over the real dashboard. Reduced motion gets its fade. If its code fails to load, setup closes at once.
- Focus moves to the `<h1>` on each page, and to the dashboard's heading after the wave.
- `#/weddings/new` is matched before `#/weddings/<id>`.
- Setup never blocks a module link. Only owners see setup.
- Measure the wave's frame times on a full desktop window before it ships.
- No new organiser sign-in in the E2E suite.
