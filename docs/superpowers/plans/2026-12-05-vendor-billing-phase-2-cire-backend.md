# Cire Vendor Billing Backend Implementation Plan (phase 2 of vendor billing)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cire asks the billing Worker whether a vendor's organisation holds `vendor_pro`. A subscribed vendor gets an in-app enquiry conversation; any other claimed vendor gets an email from Cire. Vendor admins can start a subscription and open Stripe's portal.

**Architecture:** A typed client over the `BILLING` service binding. Three routes under `/api/vendor/orgs/:orgId/billing`. One check when an enquiry opens, in `cire/api/src/services/enquiries.ts`. Two flags: `VENDOR_BILLING_CHECKOUT_ENABLED` mounts the routes, `VENDOR_BILLING_ENFORCED` turns the gate on. Nothing about a listing changes.

**Tech Stack:** Elysia, Effect v4, Drizzle, D1, Cloudflare service bindings.

**Spec:** `docs/superpowers/specs/2026-12-05-vendor-billing-design.md`. Issue: englishstreetventures/osn#1175 (rewritten). Depends on phase 1 (issue #2683) merged. Epic: #1173.

## Global Constraints

- Gate feature: `vendor_pro`. Plans: `vendor_pro_monthly`, `vendor_pro_annual`. Currencies a vendor may pick: `AUD`, `INR`; any other value is refused.
- Customer reference: `<issuer>:<organisation id>`, built from the OSN issuer origin and the vendor's `directory_vendors.owner_org_id`.
- Only an admin of the organisation may start checkout or open the portal. Members may read status.
- With `VENDOR_BILLING_ENFORCED` unset, every claimed vendor gets a Zap thread exactly as today.
- The check runs once, when an enquiry opens. An open thread keeps working for replies and quotes whatever its vendor pays.
- A failed call to the Worker: retry once, then open a Zap thread and log an error through the logger. A failed call never routes a paying vendor to email.
- INR prices stay out of the catalogue the routes return until #1177 closes.
- A listing is never hidden, changed or refused because of billing. The `listed` column keeps its values.
- An unclaimed listing behaves exactly as today (buffered message, claim email).
- Free-vendor email carries the couple's message, name and email address. The couple sees this before they send.
- Three DDL surfaces move together: `cire/db/src/schema.ts`, the generated migration, `cire/api/src/db/setup.ts` (no `--` comments in the string). Regenerate `cire/db/seed/dev-reset.sql` with `cire/db/seed/generate.ts`.
- Tests under `tests/`, never beside source. A changeset names `@cire/api` and `@cire/db` (version-less; one file) and, if a versioned package changes, a separate one.

## Review Focus

- A vendor whose subscription ends between a couple's two enquiries: the first stays a thread, the second goes by email.
- The Worker times out when an enquiry opens: the enquiry opens as a thread and logs one error, and no email goes out.
- A claimed vendor with no email address on the listing and no subscription: the enquiry is refused up front with a named error, not stored with nobody told.
- A non-admin member posting to checkout: 403, and the Worker saw no call.
- A currency of `usd` or `AUD ` (case or space): refused, never forwarded.
- `VENDOR_BILLING_ENFORCED` on with the `BILLING` binding absent: every new enquiry opens as a thread and logs an error (deny the gate's paid claim, never hide a listing).

---

### Task 1: Billing client over the binding

**Files:**
- Create: `cire/api/src/services/billing.ts`, `cire/api/tests/services/billing.test.ts`
- Modify: `cire/api/wrangler.toml` (service binding `BILLING`), `cire/api/src/app.ts` (dependency wiring, near line 894 where options are read)

**Interfaces:**
- Produces: `createBillingClient(binding: BillingBinding | undefined, issuer: string): BillingClient` with
  - `holdsVendorPro(orgId: string): Effect<"yes" | "no" | "unavailable">`
  - `status(orgId): Effect<BillingStatusDto>`
  - `checkout(orgId, plan, currency, urls): Effect<{ url: string }>`
  - `portal(orgId, returnUrl): Effect<{ url: string }>`
  - `catalogue(): Effect<CatalogueDto>`
  where `BillingBinding` is the Worker's `BillingService` type (phase 1, Task 3).

- [ ] **Step 1:** Tests with a fake binding: `holdsVendorPro` maps `allowed: true` to `"yes"`, `false` to `"no"`, a thrown call to `"unavailable"`; an absent binding gives `"unavailable"`; `checkout` builds the reference `<issuer>:<orgId>`.
- [ ] **Step 2:** Run `bun run --cwd cire/api test`; expect FAIL.
- [ ] **Step 3:** Implement the client. Import the binding's types from `@musubi/billing-api` as types only.
- [ ] **Step 4:** Run; expect PASS. Commit.

### Task 2: Billing routes for vendor admins

**Files:**
- Create: `cire/api/src/routes/vendor-billing.ts`, `cire/api/tests/routes/vendor-billing.test.ts`
- Modify: `cire/api/src/app.ts` (mount when `STRIPE`-free but `VENDOR_BILLING_CHECKOUT_ENABLED === "true"` and the binding exists)

**Interfaces:**
- Produces: `GET /api/vendor/orgs/:orgId/billing` → `{ status, plans, canManage }`; `POST …/billing/checkout` with `{ plan, currency }` → `{ url }`; `POST …/billing/portal` → `{ url }`. Same auth and org gate as the listing routes in `cire/api/src/routes/vendor-portal.ts`. Error bodies carry a code: `forbidden`, `currency_refused`, `billing_unavailable`, `already_subscribed`.

- [ ] **Step 1:** Tests: a member gets status with `canManage: false` and a 403 from checkout; an admin's checkout with `AUD` returns the Worker's URL; `usd` answers 400 `currency_refused`; with `VENDOR_BILLING_CHECKOUT_ENABLED` unset the routes answer 404; the catalogue omits INR while the INR flag is off.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement. Success and cancel URLs come from `vendorPortalOrigin` (`cire/api/src/app.ts:894`), never from the request. Admin detection reuses the portal's org-role check.
- [ ] **Step 4:** Run; expect PASS. Commit.

### Task 3: Enquiry routing

**Files:**
- Modify: `cire/api/src/services/enquiries.ts` (the open path around lines 540 to 620), `cire/db/src/schema.ts` (`vendorEnquiries`), `cire/api/src/db/setup.ts`, a new migration, `cire/db/seed/dev-reset.sql` (regenerated), the `enquiry-new` template in `@shared/email` (locate with `git grep -n "enquiry-new" -- shared/email`)
- Test: `cire/api/tests/services/enquiries.test.ts`, `cire/api/tests/db/ddl-lockstep.test.ts`

**Interfaces:**
- Consumes: `BillingClient.holdsVendorPro`.
- Produces: a `routing` column on `vendor_enquiries`: `"thread" | "email"`, not null, default `"thread"`. A new `enquiry-new` variant flag `emailOnly: true` that adds the couple's name and email and a line saying a subscription moves the conversation into Cire.

- [ ] **Step 1:** Tests, one per Review Focus line and per rule: enforced off → thread for a claimed vendor; enforced on and `"yes"` → thread; enforced on and `"no"` → no Zap chat, `routing = "email"`, one email with the couple's message, name and address; enforced on and `"unavailable"` → retry once then thread, one error logged; claimed, `"no"`, no listing email → refusal before any write; unclaimed → unchanged; an existing thread's reply and quote routes ignore billing.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Branch the claimed path of `open` on `routing`. For `"email"` skip `provisionC2bChat` and `sendC2bMessage`, store no `zapChatId`, and send the `emailOnly` variant. Refuse a claimed `"email"` route with no deliverable address before the CRM row insert, so nothing is orphaned. Update the three DDL surfaces together and regenerate the seed.
- [ ] **Step 4:** Run `bun run --cwd cire/api test`, `test:d1` and `bun run --cwd cire/db test`; expect PASS. Commit.

### Task 4: Disclosure to the couple

**Files:**
- Modify: the enquiry composer in `cire/host/src` (find it with `git grep -n "enquir" -- cire/host/src/components`), its tests
- Modify: `cire/api/src/routes/vendor-directory.ts` or the directory DTO so a listing says whether replies come by email

**Interfaces:**
- Produces: a listing field `repliesByEmail: boolean` on the directory detail response, true when enforcement is on, the listing is claimed and the organisation does not hold `vendor_pro`. The composer shows "This vendor replies by email and will receive your email address" when it is true.

- [ ] **Step 1:** Tests: the DTO field for each of the four cases (enforced off, subscribed, free, unclaimed); the composer shows the line only when true.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement, with one check per directory detail request and no check in browse lists. **Step 4:** Run; expect PASS. Commit.

### Task 5: Launch, deletion wiring and end-to-end proof

**Files:**
- Modify: `cire/api/wrangler.toml` and the Cire Alchemy declaration (flags as vars, off), `wiki/cire/cire-vendors.md`, a new `wiki/cire/cire-vendor-billing.md`, `wiki/index.md`, `wiki/shared/production-deploy.md` (launch order)
- Create: an end-to-end test under `tools/e2e` with a stubbed billing Worker; a changeset

- [ ] **Step 1:** End-to-end test: with enforcement on, a vendor org with no subscription receives an email and no thread; after a signed test webhook to the stubbed Worker makes `vendor_pro` active, the next enquiry opens a thread. The test writes its trace under `e2e-artifacts/`.
- [ ] **Step 2:** File an issue for the deletion wiring (cancel at Stripe and call the Worker's `forget` when an organisation is deleted) and tell the account-deletion session, which owns the deletion fan-out. Add the item to the launch order: checkout stays off until it ships.
- [ ] **Step 3:** Invoke `write-wiki`; document the routes, flags, routing rule and launch order. Update `wiki/deferred-decisions.md`'s "Free (invites) vs paid" row.
- [ ] **Step 4:** Run `bun run typecheck`, `lint`, `fmt`, the `cire/api` and `cire/db` tiers, `test:mutation --changed` in `cire/api`, and `bun run test:e2e`. Commit.
