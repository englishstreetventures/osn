# Cire host owner fixes, phase 7: Guests, and one place for each control

Status: outline

**Issue:** englishstreetventures/osn#3220

**Spec:** `docs/superpowers/specs/2026-12-29-cire-host-owner-fixes-design.md` §7 and §Where controls sit

**Scope:** the places rule on every page, search in Edit and My vendors, plus ones in Edit's save, the deactivated household, the row hover, and the RSVPs Replies bar in solid fills to match Budget's from phase 2 (`split-yes`, `split-no` and `split-maybe` in `global.css`, drawn by `RsvpGlance.tsx`, both from #3203).

**Files:** `cire/host/src/components/`: `ViewBar.tsx`, `ModuleShell.tsx`, `FilterField.tsx`, `SectionIntro.tsx`, `GuestTable.tsx`, `GuestsEditor.tsx`, `EditWorkspace.tsx`, `RsvpView.tsx`, `AnswersView.tsx`, `QuestionsView.tsx`, `VendorsView.tsx`, `DirectoryBrowseView.tsx`, `RegistryView.tsx`; `cire/host/src/lib/guest-event-draft.ts`; `cire/api/src/routes/organiser-changes.ts`, `services/import.ts`; `cire/host/DESIGN.md`; `wiki/cire/cire-host-portal-layout.md`

**Global Constraints**

- Search is always the last thing in the bar's first row, and a full row under the views on a phone. One browser test walks every page and checks it.
- The whole-household and one-guest plus-one routes go once nothing calls them.
- Turning off a named plus one always passes the review step.
- Deactivate acts at once and offers Undo. Text in a faded household keeps 4.5:1 against its background.
- Check whether RSVP totals count a deactivated household. If they do, bring it to the owner; do not change it here unasked.

**Order:** after #3203 and the branch stacked on it have merged, and after phase 6. Closes englishstreetventures/osn#2641.
