# Billing Worker Implementation Plan (phase 1 of vendor billing)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Cloudflare Worker, `@musubi/billing-api`, that holds vendor subscriptions in its own D1 database, answers `check` over a service binding, takes the Stripe webhook, and runs the cron.

**Architecture:** The Worker wraps `@shared/billing` (merged, `wiki/shared/billing.md`). One `WorkerEntrypoint` class exposes the calls over service bindings. The webhook is the only public route. Products pull with `check`; the Worker pushes nothing, so `onAccess` is a no-op.

**Tech Stack:** Bun, TypeScript, Effect v4, Drizzle, Cloudflare D1, `@shared/billing`, Alchemy stacks.

**Spec:** `docs/superpowers/specs/2026-12-05-vendor-billing-design.md`. Issue: englishstreetventures/osn#2683. Epic: #1173.

## Global Constraints

- Plans: `vendor_pro_monthly` and `vendor_pro_annual`, group `vendor`, 30-day trial, one feature `vendor_pro`.
- Prices in minor units: AUD 4900 monthly and 49000 annual; INR 199900 monthly and 1999000 annual. Default currency AUD. Prices are tax-exclusive.
- Currencies accepted at checkout: `AUD` and `INR`. Anything else is refused.
- Customer reference: `<issuer>:<organisation id>`; the issuer is an origin such as `https://id.musubi.social`.
- Policy: 7 days of grace while past due, 48 hours of period leeway, one trial per customer.
- Webhook: 64 KB body cap, 300 s tolerance, Connect events refused, no payload stored.
- No `stripe` SDK. No `console.*`. No metric attribute holds a customer, subscription or event id.
- Never put billing code, tables or secrets in `osn-api`.
- Cron order is reconcile, then sweep, then prune.
- Checkout refuses unless `BILLING_CHECKOUT_ENABLED` is `true`.
- Tests live in `tests/` mirroring `src/`. D1-tier tests live in `tests/d1/`.
- `bun install --frozen-lockfile` only; new workspace entries in `bun.lock` are spliced by hand as #1174 did.
- A changeset names `@musubi/billing-api` and any versioned package touched. Check with `scripts/changeset-required.sh`.

## Review Focus

- A webhook for an organisation the Worker has never seen: it creates the customer row and does not fail.
- Two webhook deliveries for one event racing: one applies, the other answers 200 or 500 by lease, never applies twice.
- A customer reference with no issuer prefix, an empty organisation id or an extra colon: refused with a named error, never stored.
- `check` for a reference with no row: `allowed: false`, no error.
- A `checkout` return URL outside the allowed origins: refused before any Stripe call.
- A Stripe outage during `checkout`: a typed error the caller can map, never a hang past the 10 s timeout.

---

### Task 1: Package skeleton and plan file

**Files:**
- Create: `musubi/billing-api/package.json`, `tsconfig.json`, `wrangler.toml`, `src/plans.ts`, `src/refs.ts`, `tests/plans.test.ts`, `tests/refs.test.ts`
- Modify: `bun.lock` (workspace entry), root workspace list if it names packages

**Interfaces:**
- Produces: `plans` (the two plans, from `definePlan`), `FEATURE_VENDOR_PRO`, `CURRENCIES = ["AUD","INR"] as const`, `customerRef(issuer: string, orgId: string): string`, `parseCustomerRef(ref: string): { issuer: string; orgId: string }`.

- [ ] **Step 1: Write failing tests.** `plans.test.ts`: each plan's `price.amounts` equals the Global Constraints figures; the default currency is `AUD`; both plans grant `vendor_pro`; `trialDays` is 30. `refs.test.ts`: `customerRef("https://id.musubi.social", "org_1")` round-trips through `parseCustomerRef`; an empty issuer, an empty org id, and an org id containing `:` each throw `InvalidCustomerRef`.
- [ ] **Step 2:** Run `bun run --cwd musubi/billing-api test:run`; expect FAIL (package absent).
- [ ] **Step 3:** Create the package, `src/plans.ts` and `src/refs.ts` as the Interfaces say. Copy the package layout from `shared/billing` and a Worker's `package.json` scripts from `cire/api/package.json`.
- [ ] **Step 4:** Run the tests; expect PASS. Run `bun install --frozen-lockfile`; expect no lockfile change beyond the new workspace.
- [ ] **Step 5:** Commit.

### Task 2: D1 schema, migration and storage

**Files:**
- Create: `musubi/billing-api/src/db/schema.ts`, `src/db/setup.ts`, `drizzle.config.ts`, `migrations/0000_*.sql` (generated), `tests/d1/storage.test.ts`, `tests/db/ddl-lockstep.test.ts`
- Modify: none outside the package

**Interfaces:**
- Consumes: `createBillingSqliteSchema({ prefix: "billing_" })` and `createSqliteBillingStorage({ db, schema })` from `@shared/billing`.
- Produces: top-level named exports `billingCustomers`, `billingSubscriptions`, `billingWebhookEvents`, `billingGrants` from `src/db/schema.ts`; `createStorage(db: D1Database): BillingStorage`.

- [ ] **Step 1:** Write `ddl-lockstep.test.ts`: the DDL string in `src/db/setup.ts` creates the same tables and columns as the generated migration (follow `cire/api/tests/db/ddl-lockstep.test.ts`). Write `storage.test.ts` by running the package's storage contract suite against bun:sqlite and, in the D1 tier, against Miniflare D1.
- [ ] **Step 2:** Run both; expect FAIL.
- [ ] **Step 3:** Re-export the four tables from the package schema as named top-level exports (drizzle-kit finds only those). Generate the migration with `bunx --bun drizzle-kit generate --name vendor_billing`. If drizzle-kit cannot load the workspace import, declare the tables here from the package's column builders and say so in the commit.
- [ ] **Step 4:** Run `bun run --cwd musubi/billing-api test:run` and `test:d1`; expect PASS.
- [ ] **Step 5:** Commit.

### Task 3: Billing instance and the binding surface

**Files:**
- Create: `musubi/billing-api/src/billing.ts`, `src/service.ts`, `src/entry.ts`, `tests/service.test.ts`
- Modify: `wrangler.toml`

**Interfaces:**
- Consumes: Task 1 and 2 exports; `createBilling` from `@shared/billing`; `createStripeProvider` from `@shared/billing/stripe`.
- Produces: `class BillingService extends WorkerEntrypoint<Env>` with
  - `check(ref: string, feature: "vendor_pro"): Promise<{ allowed: boolean; reason: string; status: string | null; until: number | null }>`
  - `status(ref: string): Promise<SubscriptionStatus | null>`
  - `checkout(input: { ref: string; plan: "vendor_pro_monthly" | "vendor_pro_annual"; currency: "AUD" | "INR"; successUrl: string; cancelUrl: string }): Promise<{ url: string; reused: boolean }>`
  - `portal(input: { ref: string; returnUrl: string }): Promise<{ url: string }>`
  - `catalogue(): Promise<Catalogue>`
  - `forget(ref: string): Promise<{ providerCustomerId: string | null }>` (wraps `forgetCustomer`)
- Env: `DB`, `STRIPE_SECRET_KEY`, `STRIPE_BILLING_WEBHOOK_SECRET`, `BILLING_CHECKOUT_ENABLED`, `BILLING_RETURN_ORIGINS` (comma list), `OSN_ENV`.

- [ ] **Step 1:** Write `service.test.ts` with a stubbed `fetch`: `check` on an unknown ref is `allowed: false`; `checkout` with currency `USD` rejects with `CurrencyRefused`; `checkout` with `BILLING_CHECKOUT_ENABLED` unset rejects with `CheckoutDisabled`; `checkout` with a `successUrl` off the allowed origins rejects with `ReturnUrlRefused` and the stub saw no request; `checkout` for AUD sends `mode=subscription`, `currency=aud`, `automatic_tax[enabled]=true`, `tax_id_collection[enabled]=true`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement `billing.ts` (build the `Billing` once per isolate, with `returnOrigins` from `BILLING_RETURN_ORIGINS`, `onAccess` a no-op) and `service.ts` with each method decoding its argument with `parseCustomerRef` first. The entry exports `BillingService` as the default entrypoint and a `fetch` handler for the webhook (Task 4).
- [ ] **Step 4:** Run the tests; expect PASS.
- [ ] **Step 5:** Commit.

### Task 4: Webhook route and cron

**Files:**
- Create: `musubi/billing-api/src/webhook.ts`, `src/cron.ts`, `tests/webhook.test.ts`, `tests/cron.test.ts`
- Modify: `src/entry.ts`, `wrangler.toml` (cron trigger)

**Interfaces:**
- Consumes: `billing.handleWebhook`, `billing.reconcile`, `billing.sweepAccess`, `billing.pruneWebhookEvents`.
- Produces: `POST /webhook` and a `scheduled` handler. `scheduled` runs `reconcile({ limit })`, then `sweepAccess({ limit })`, then `pruneWebhookEvents({ before: now minus 30 days, limit })`.

- [ ] **Step 1:** Tests: a body signed with the test secret makes a stubbed subscription active (D1 tier); a body over 64 KB answers 400; a bad signature answers 400; an event with `account` set is refused; the cron calls reconcile before sweep before prune (assert call order).
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Mount the route with the package's Elysia adapter (`@shared/billing/elysia`, `parse: () => ({})` so the raw body survives). Read the cron limits from constants. Let the cron schedule be the builder's call (spec §Left to the builder).
- [ ] **Step 4:** Run; expect PASS.
- [ ] **Step 5:** Commit.

### Task 5: Infra stack, service binding and secrets

**Files:**
- Modify: `shared/infra/src/worker.ts` and the `BindingDescription` types in `cire/infra/src/declaration.ts:42`, `musubi/infra/src/declaration.ts:37` and `pulse/infra`; `musubi/infra/src/declaration.ts`, `musubi/infra/alchemy.run.ts`; `shared/infra/src/secrets/`
- Create/extend tests: `musubi/infra/tests/declaration.test.ts`, `cire/infra/tests/declaration.test.ts`

**Interfaces:**
- Produces: a binding kind `{ kind: "service"; worker: string }`; `API_LOGICAL_IDS.billing_api`; a `BillingApiDeclaration` with its D1 database `BillingDb`, its domain, its cron and its secrets `STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET`.

- [ ] **Step 1 (first check):** Confirm Alchemy can bind a Worker in the Cire stack to a Worker in the Musubi stack by name (`cire/infra/tests/cross-stack.test.ts` is the nearest precedent). If it cannot, stop and put the options to the owner: one stack holding both Workers, or the billing Worker declared in each consumer's stack.
- [ ] **Step 2:** Write declaration tests: the Musubi stack declares the Worker and its database for the dev tier and for production; the production declaration names no literal host; the secrets are required by the stack; a Cire Worker declaring a `service` binding resolves it.
- [ ] **Step 3:** Implement the binding kind in `toBindings` and the declarations. Follow the existing `osnApi` declaration for hosts, domains and production adoption.
- [ ] **Step 4:** Run `bun run --cwd musubi/infra test:run` and `cire/infra`; expect PASS. Run the stacks' plan dry run for the dev tier if the stack tests name one.
- [ ] **Step 5:** Commit.

### Task 6: Plan sync, wiki and changeset

**Files:**
- Create: `wiki/musubi/billing-api.md`, a changeset
- Modify: `wiki/index.md`, `wiki/shared/monorepo-structure.md`

- [ ] **Step 1:** Run `STRIPE_SECRET_KEY=sk_test_… bun run --cwd shared/billing sync-plans -- --plans musubi/billing-api/src/plans.ts` (dry run). Expected: two plans, AUD and INR amounts, no `--apply`. Record the output in the pull request.
- [ ] **Step 2:** Invoke `write-wiki`. Write the page: the calls, the flags, the launch order from the spec, the reference format, the Worker's one public route. Link it from `wiki/index.md` and add the package to `wiki/shared/monorepo-structure.md`.
- [ ] **Step 3:** Add the changeset. Run `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh`.
- [ ] **Step 4:** Run `bun run typecheck`, `lint`, `fmt` and the two test tiers for the package. Commit.
