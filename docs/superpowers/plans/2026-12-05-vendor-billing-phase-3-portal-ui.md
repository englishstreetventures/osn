# Vendor Portal Billing Screen Implementation Plan (phase 3 of vendor billing)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A vendor organisation sees its plan, trial and renewal, subscribes in AUD or INR, monthly or annual, and opens Stripe's portal, from the vendor portal.

**Architecture:** A store over the three phase 2 routes, one panel component, a tab, a return-URL poll. The portal shows the free state without any paywall: nothing is refused.

**Tech Stack:** SolidJS, Astro (`cire/vendor`), `@cire/ui`, `@shared/rp-auth` (`authFetch`).

**Spec:** `docs/superpowers/specs/2026-12-05-vendor-billing-design.md`. Issue: englishstreetventures/osn#1176 (adjusted). Depends on phase 2 merged. This phase changes how a screen looks: dispatch to `designer` and load the `design-system` skill first (`cire/vendor` has a `DESIGN.md` or a wiki page that governs it).

## Global Constraints

- Routes: `GET /api/vendor/orgs/:orgId/billing`, `POST …/billing/checkout { plan, currency }`, `POST …/billing/portal`; each of the last two returns `{ url }` and the client sends the browser there with `location.assign`.
- Amounts come from the server catalogue; the UI hard-codes none.
- The UI always sends the currency it displays. Currencies offered: those the catalogue returns (AUD now; INR when the catalogue includes it).
- Prices are tax-exclusive; the label says so ("+ GST" for AUD, "+ tax where applicable" otherwise).
- Only the webhook grants access. The return URL `/?billing=return#billing` asserts nothing; the page polls status with a bounded backoff, then says "still processing".
- A member who is not an admin sees status and disabled buttons.
- Existing `@cire/ui` primitives only. Every colour and spacing from tokens (`wiki/shared/design-tokens.md`).
- The bundle guard `scripts/bundle-size-budgets.txt` line for `cire/vendor` holds, or is re-baselined under `wiki/conventions/bundle-size-guards.md` with the reason in the commit.
- Tests under `tests/`. A changeset names `@cire/vendor` (and `@cire/api` if a DTO changed).

## Review Focus

- The vendor reloads during the return poll: the param is already stripped and the screen still settles on the true status.
- Webhook late: the poll gives up and the screen says "still processing", never "active".
- Past due with grace left: a banner with the grace end date, no lock.
- A customer already paying in AUD opens the screen: the currency control shows and locks AUD, and says a customer holds one currency.
- Free vendor: the screen explains what the subscription adds in plain words and the listing is untouched.
- Screen-reader and keyboard use of the plan cards and the disabled member buttons.

---

### Task 1: Billing store

**Files:**
- Create: `cire/vendor/src/lib/billing-store.ts`, `cire/vendor/tests/lib/billing-store.test.ts`

**Interfaces:**
- Produces: `fetchBilling(orgId): Promise<BillingView>`, `startCheckout(orgId, plan, currency): Promise<void>` (assigns the location), `openPortal(orgId): Promise<void>`, `pollUntilActive(orgId, { signal }): Promise<"active" | "processing">` with a bounded backoff.

- [ ] **Step 1:** Tests: each call hits its route with `authFetch` and the right body; `pollUntilActive` returns `"active"` as soon as status says so and `"processing"` when the bound runs out (fake timers).
- [ ] **Step 2:** Run `bun run --cwd cire/vendor test:run`; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS. Commit.

### Task 2: Billing panel

**Files:**
- Create: `cire/vendor/src/components/BillingPanel.tsx`, `cire/vendor/tests/components/BillingPanel.test.tsx`

**Interfaces:**
- Consumes: Task 1.
- Produces: `<BillingPanel orgId={string} canManage={boolean} />` rendering: plan cards (monthly, annual) with catalogue amounts and the tax label; a currency control; status text for free, trial (days left), active ("Renews <date>" or "Ends <date>" when cancelling), past due (banner with grace end), lapsed (a resubscribe call to action); a "Manage billing" button.

- [ ] **Step 1:** Tests for each status, admin versus member, the locked currency, the tax label per currency, and that INR is absent when the catalogue omits it.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement with existing `@cire/ui` parts; the designer chooses layout inside the `DESIGN.md`. **Step 4:** Run; expect PASS. Commit.

### Task 3: Entry point and return flow

**Files:**
- Modify: `cire/vendor/src/components/VendorApp.tsx`, `ViewTabs.tsx` or `TopBar.tsx`, `tests/components/VendorApp.test.tsx`

- [ ] **Step 1:** Tests: a billing tab shows the panel; arriving with `?billing=return` strips the param at once and starts the poll; a past-due status shows the banner on every tab.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement. **Step 4:** Run; expect PASS. Commit.

### Task 4: Proof, budget, wiki

- [ ] **Step 1:** Render the panel in each state in a real browser (`wiki/conventions/browser-tests.md`) at phone and desktop width, light and dark; keep the screenshots as the review artifact.
- [ ] **Step 2:** Measure `bun run --cwd cire/vendor build` before and after against the bundle budget; re-baseline only under its rules.
- [ ] **Step 3:** Invoke `write-wiki`; extend `wiki/cire/cire-vendor-billing.md` with the screen, the return rule and the free state. Add the changeset.
- [ ] **Step 4:** Run `bun run typecheck`, `lint`, `fmt`, `bun run --cwd cire/vendor test:run`, and `bun run test:e2e` if phase 2's flow changed. Commit.
