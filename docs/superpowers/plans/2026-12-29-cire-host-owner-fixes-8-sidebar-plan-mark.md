# Cire host owner fixes, phase 8: the wedding card carries the plan

Status: outline

**Issue:** englishstreetventures/osn#3219

**Spec:** `docs/superpowers/specs/2026-12-29-cire-host-owner-fixes-design.md` §8

**Scope:** rendered versions of the card for the owner to choose from, then the card, the sidebar footer without the plan line, and the move from welcome to card.

**Files:** `cire/host/src/components/ModuleSidebar.tsx`, `SettingsPanel.tsx`, `cire/host/src/styles/global.css`, `cire/host/DESIGN.md` (the rail's cards and footer)

**Global Constraints**

- No source change before the owner has chosen from renders of all three plans, in light and dark, on the open rail, the collapsed rail and a phone.
- The plan is never told by colour alone: the gem has a name for screen readers and a tip.
- An owner on Ivory or Gold can still reach Upgrade from Settings and from any locked page.
- The wedding card's text keeps 4.5:1 on each material.
- Reduced motion gets a cross-fade with no movement.

**Order:** after `feat/cire-host-form-columns` has merged, since it changes Settings. Otherwise free.
