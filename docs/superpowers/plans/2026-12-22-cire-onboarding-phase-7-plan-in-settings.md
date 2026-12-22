# Cire onboarding, phase 7: your plan in Settings

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Phases, item 7). **Issue:** #1310. **Order:** after phase 2; independent of 3 to 6.

**Scope.** Settings shows the wedding's plan with its limits and what is used of them, and offers a higher plan, a code, or a cheaper plan. The names, month and code style are editable there too.

**Files.** `cire/host/src/components/SettingsPanel.tsx`, `cire/api/src/services/tiers.ts` and a route to lower the tier, `cire/host/DESIGN.md`, `wiki/cire/cire-entitlements.md`.

**Global Constraints**
- A cheaper plan locks modules. It deletes nothing and removes no one, and the page says so before the couple confirms.
- Only owners change the plan. Other roles see it read-only.
- Limits: guests 100, 500, 1,000; people 6, 15, 40.
- Whether lowering a paid plan refunds anything is the owner's decision. Ask before planning it.
