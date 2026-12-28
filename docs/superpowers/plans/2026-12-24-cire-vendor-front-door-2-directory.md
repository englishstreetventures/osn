# Cire vendor front door 2: the directory on every tier

Status: outline

**Spec:** `docs/superpowers/specs/2026-12-24-cire-vendor-front-door-design.md`, section 2. **Order:** after phase 1 merges, since both change `organiser-enquiries.ts`.

**Scope:** couples on every tier browse the directory, see availability, send an enquiry, and read and answer its thread. Crimson keeps the couple's own vendor list, adding a vendor by hand, and the budget links. A wedding opens at most 20 enquiries in 24 hours.

**Files**

- `cire/api/src/routes/vendor-directory.ts`, `organiser-enquiries.ts`: the `weddingTier(db, "crimson")` gates. `add-to-budget` keeps its gate, so it needs a group of its own.
- `cire/api/tests/routes/tier-gate-pairing.test.ts`
- `cire/host/src/lib/module-nav.ts`, the Vendors module and its locked card
- `cire/landing/src/lib/plans.ts`, `components/sections/Pricing.astro`, `Faq.astro`, `pages/terms.astro`, `refunds.astro`, `privacy/vendors.astro`
- `wiki/cire/cire-entitlements.md`, `wiki/cire/cire-vendors.md`

**Global Constraints**

- Role checks and rate limits stay as they are.
- The 20 are counted in the database, over a rolling 24 hours, and two requests at once cannot pass the limit. The refusal says when the next can be sent. The count has a record of its own, which outlives the vendor row and the enquiry, and it holds on every tier.
- One wedding causes at most one email to one listing about a new enquiry in those 24 hours.
- An enquiry still writes the couple's vendor row, which a couple sees after they upgrade.
- What each plan says it includes changes in the same pull request as the gates.
- No price changes here. The owner is settling prices elsewhere: ask them before this merges whether the new plan wording fits.
