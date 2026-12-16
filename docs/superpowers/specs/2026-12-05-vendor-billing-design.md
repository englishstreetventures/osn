# Vendor subscriptions and the billing Worker — design

Date: 2026-12-05 · Status: every decision below is the owner's unless marked "my call"; awaiting the owner's read · Epic: englishstreetventures/osn#1173

This note designs; it builds nothing. The owner approves it before any plan or code.

## Goal

Vendors pay one recurring subscription, as an OSN organisation, to run their business through our products. One subscription covers Cire and Pulse. The subscription buys tools, not visibility: the directory stays free to couples and the basic listing stays free to vendors.

## Why

- Free vendor directories already exist. Two new ones, `evntly.com` (US and Canada) and `evntlyapp.com` (Sydney), charge vendors nothing, and Wedshed and Easy Weddings charge for a listing that delivers an email. A paywall on the listing is the weakest thing we could sell.
- Directories sell leads and send an email. Vendor software sells tools and sends no leads. No directory we found bundles both. Cire can, because it already keeps the enquiry, the quote and the wedding in one place.
- Over time the owner wants vendors, venues and couples to collaborate in ways a directory cannot: a venue's modelled hall shown in the couple's seating planner, and a venue and a decorator producing an AI concept of the room together. Those features need accurate data a vendor only supplies if the platform is worth their time. A subscription tied to tools is how they pay for that.

## Decisions

### Owner, 2026-09-24 (epic #1173, still in force)

- The vendor's OSN organisation pays. Its admins pay and manage billing.
- Prices are exclusive of tax. GST goes on through Stripe Tax. Tax ids are collected at Checkout.
- A trial lasts 30 days, takes a card, and runs once per organisation.
- A subscription that is past due keeps access for 7 days. When Stripe's retries end, Stripe cancels.
- No grandfathering: no vendors are live.
- Stripe is the source of truth for amounts at run time. A price change gets a new versioned lookup key.
- The launch order is: close #1177, run the plan sync, turn on checkout, then turn on enforcement.

### Owner, 2026-12-04 and 2026-12-05 (this session)

1. **Introductions are out.** No qualified-introduction product, allowance or A$20 purchase exists in any phase. This drops #1485 and the introduction parts of #1477.
2. **The pilot offer in #1477 otherwise stands**: a free basic listing, and A$49 a month, tax-exclusive, for the paid tier.
3. **Currencies are AUD (default) and INR only.** Annual prices are in. The five other currencies in #1173 are out until the owner adds them.
4. **One subscription covers Cire and Pulse.** It is a plan on the organisation. Each product declares the features it gates.
5. **The directory is free to couples and to vendors.** The subscription is paid for booking through Cire and for the centralised organisation tooling. No listing is ever hidden because of billing.
6. **The roadmap vendor features are filed as issues and are not part of this spec's build.** They are listed under Roadmap.
7. **Billing lives in its own Worker**, not in the identity core and not in Cire's API. (Owner, 2026-12-09: the Worker moves into the cire stack, as `billing-api-cire`, a deployment of the shared `@shared/billing-worker` with Cire's catalogue, `@cire/billing`. It stays its own Worker with its own database.)
8. **The Worker must be able to serve more than one operator**: our company, which runs Musubi, and other OSN networks.
9. **A subscribed vendor gets an in-app conversation. A vendor without a subscription gets an email from Cire about the enquiry.**

### My calls, for the owner to correct

- **Prices.** A$49 a month and A$490 a year (ten months for twelve) in AUD. ₹1,999 a month and ₹19,990 a year in INR. Stripe stores them as 4900, 49000, 199900 and 1999000. The evidence is thin: Indian directories publish no prices. The agency estimates put WeddingZ at ₹5,000 to ₹18,000 a year and a sponsored WedMeGood listing at ₹12,000 to ₹30,000 a month. In AUD, Wedshed charges A$120 a month and one review reports Easy Weddings at A$99 a month on a 12-month term. A$49 sits under both, and the paid tier includes tools they lack.
- **What the paid tier gates.** One feature, `vendor_pro`, for both products. At launch it gates handling an enquiry inside Cire: the thread, the quote, the booking record, the calendar and team seats. A free vendor stays fully listed and visible, and an enquiry to a free vendor reaches them by email. A vendor whose subscription ends becomes a free vendor: its threads stay open and readable, and it receives new enquiries by email.
- **Where the code lives.** First `musubi/billing-api`, under the rule in `wiki/shared/osn-and-musubi.md` that puts a thing no independent implementation must share on the Musubi side. The owner reversed this on 2026-12-09: the generic Worker is `shared/billing-worker` (`@shared/billing-worker`), and Cire's plans and Worker entry are `cire/billing` (`@cire/billing`), deployed by the cire stack.
- **What the email holds.** Cire has no inbound email, so a free vendor cannot reply inside Cire. The email carries the couple's message, their name and their email address, so the vendor can answer them directly. The couple sees, when they send the enquiry, that this vendor replies by email and receives their address. The email also says that a subscription moves the conversation into Cire. Cire holds no message back, and the vendor receives each enquiry in full.
- **Existing threads.** The check runs when an enquiry opens, and its answer fixes whether that enquiry is a Cire thread or an email. A thread, once open, keeps working for replies and quotes whether or not the vendor still pays. Only a new enquiry consults billing. If the call to the Worker fails when an enquiry opens, Cire retries once, then opens the enquiry as a Cire thread and logs an error. A short outage then costs us a free tool given away, and never a paying vendor sent to email.
- **Who picks the currency.** The vendor picks AUD or INR at checkout, and the product API refuses any other value. A customer holds one currency at Stripe, so the portal says so before the vendor chooses. Phase 2 ships with INR prices configured but hidden from the catalogue until #1177 closes.
- **Who tells the vendor.** Stripe's own emails are enough for the first release: trial ending, a failed payment, a receipt. Neither the Worker nor a product sends a billing email. The Worker therefore pushes nothing to a product, and products pull with `check`.
- **Deleting an organisation.** The deletion path must cancel the subscription at Stripe and call the Worker's `forgetCustomer` over the binding. The account-deletion work owns the deletion fan-out, so Phase 2 files the wiring as an issue with that session instead of building it. Until it exists, the launch checklist holds back turning checkout on.
- **Issuer-keyed references.** Every customer reference the Worker stores has the form `<issuer>:<org id>`, where the issuer is the OSN network's issuer origin. One operator ships first. A second operator then needs a new Stripe key set and a new row of configuration, and no schema change.

## Goals

- A vendor admin starts a subscription through Stripe Checkout in AUD or INR, pays monthly or annually, manages it in the Stripe portal, and cancels it there.
- Cire and Pulse each ask one question, "does this organisation hold this feature", and get an answer from our database alone.
- Adding a plan, a feature or a product edits one plan file and one product. It touches no schema.
- Every roadmap feature below gates on `vendor_pro` without a change to billing.

## Non-goals

- Introductions, leads, per-booking fees, commissions and customer booking fees.
- Currencies other than AUD and INR.
- Stripe Connect. Gift payments stay in Cire. `@shared/billing` never handles Connect.
- Moving Cire's wedding upgrades onto the Worker (#1180). It follows once the Worker is stable. Its design: `2026-12-09-wedding-upgrades-billing-worker-design.md`.
- The planner work (#2018), which waits on this and #1180.
- Building any roadmap feature.

## Anti-goals

- A vendor losing its listing, its reviews or its threads because a payment failed.
- A product trusting a client-supplied plan name or feature claim.
- Billing code, tables or secrets inside `osn-api`.
- A customer reference that cannot tell two networks' organisations apart.

## Constraints

- Cloudflare Workers, D1, Drizzle, Effect v4 in the core and no `stripe` SDK, as `@shared/billing` is built (`wiki/shared/billing.md`).
- Production ships through the Alchemy stacks and waits for the two `production` approvals.
- Checkout and tax stay off until #1177 closes. #1177 must also settle two questions this spec raises and does not answer: whether our Stripe account can present and settle INR, and Indian GST on a cross-border digital service sold to an Indian business. Neither has been verified.
- No agent reads a production database.
- Observability follows `wiki/shared/observability/overview.md`.

## Approaches

Where billing lives:

1. **In `osn-api`, next to organisations.** One source of truth, but it puts commerce in the identity core, which the owner does not want.
2. **In Cire, with Pulse calling Cire.** The smallest change now. It makes Pulse depend on a sibling product and the home is hard to move.
3. **A separate Worker.** The cleanest boundary, with one more Worker to deploy. `@shared/billing` is storage-agnostic, so the cost is small. **The owner chose this.**

How a product reaches the Worker:

1. **Service bindings.** The Worker has no public route for products. Cire and Pulse call it over a Cloudflare service binding, and the binding is the trust.
2. **Signed service tokens over public HTTPS.** More moving parts and a public surface. The existing ARC format signs only calls from `osn-api` to an app, so it does not fit as it stands.

I recommend service bindings. The Worker's only public routes are the Stripe webhook and nothing else. Whether Alchemy declares a service binding as the stacks stand today is the builder's first check.

## Design

### Parts

- **The billing Worker** (`billing-api-cire`, built from `shared/billing-worker` and `cire/billing`). It owns its own D1 database, the Stripe webhook route, the cron (reconcile, then sweep, then prune), and the plan file. It holds the Stripe secret key and the webhook secret. No product holds either.
- **Plans.** Two plans, `vendor_pro_monthly` and `vendor_pro_annual`, each priced in AUD and INR. Both grant one feature, `vendor_pro`, and every product checks that one id. A vendor never buys a second subscription. If a product ever needs a tier of its own, it adds a feature and a plan then; the plan ids are literal types in `@shared/billing`, so renaming one after Stripe holds a product named `billing_<planId>` is costly, and these two names are fixed now.
- **The calls a product makes**, all over the binding and all taking the customer reference:
  - `check(ref, feature)` and `status(ref)`, which read the database only.
  - `checkout({ ref, plan, currency, successUrl, cancelUrl })` and `portal({ ref, returnUrl })`, which return a Stripe URL.
  - `catalogue()`, which returns the plans with amounts read from Stripe.
- **Who may ask.** The product API checks the person: OSN sign-in and membership as an admin of the organisation, as `vendor-portal.ts` does today. It then calls the Worker with the reference it derived itself. The Worker does no user authentication.
- **The gate in Cire.** Where Cire opens the in-platform enquiry thread, it calls `check(ref, "vendor_pro")` once, when the enquiry opens. On "no" it sends the email path instead. A failed call to the Worker counts as "no" and logs an error, so an outage degrades a vendor to free and never exposes paid tools to a free one.
- **The vendor portal** shows the plan, the trial, the next charge and a button to Stripe's portal. It is its own phase.

### Data

`@shared/billing`'s four tables, in the Worker's own D1 database. `customer_ref` carries the issuer prefix. The consumer of the package owns the migration, as `wiki/shared/billing.md` says.

### Phases

1. **The billing Worker.** New issue. Package, D1 schema and migration, the plan file, the binding surface, the webhook, the cron, the flag `BILLING_CHECKOUT_ENABLED`, which makes `checkout` refuse until #1177 closes, the Alchemy stack for the dev tier and production, a wiki page, and the plan sync run in test mode. Done when a signed test webhook makes a subscription active and `check` answers from the Worker's database.
2. **Cire's backend** (#1175, rewritten). The Cire side: the binding, checkout and portal routes for a vendor organisation's admins, the gate on the enquiry thread, the free-vendor email path, and Cire's two flags: `VENDOR_BILLING_CHECKOUT_ENABLED` mounts the routes and `VENDOR_BILLING_ENFORCED` turns the gate on. With the gate off, every claimed vendor keeps an in-app thread as today. No listing is hidden or changed.
3. **The vendor portal billing screen** (#1176, adjusted). Plan, trial, next charge, Stripe portal link, and the free-tier state.

#1180 (one-off purchases, and wedding upgrades onto the Worker) and #2018 (the planner) follow, each its own design. #1180's is `2026-12-09-wedding-upgrades-billing-worker-design.md`.

Phases 1 and 2 are two pull requests stacked in that order. Phase 3 follows them.

## Roadmap

Each item is an issue. Each gates on `vendor_pro` and none is built here.

- Venue spatial models: a venue's accurately measured halls and spaces.
- Seating on an accurate hall: the couple's visual seating planner uses the modelled space, so table sizes and fit are true.
- Venue and decorator collaboration: a workspace where the venue, the decorator and the couple combine the modelled space with decoration styles and see an AI-generated concept of the setup.
- Availability calendar, with a block on double booking.
- Booking pipeline tied to the wedding's details.
- Quote to invoice.
- Contracts and signing.
- Team seats and roles inside a vendor organisation.
- Pulse vendor tools for venues and promoters on the same subscription, gated by the same `vendor_pro`.
- More than one operator on the billing Worker, for other OSN networks.

## Left to the builder

The names of the Worker's routes and tables, the cron schedule, the cache time on `check`, how the flags are read, the stack's resource names, and the order of work inside each phase.

## Open items outside this spec

- #1177 settles tax: GST registration, Stripe Tax, the international position, INR, and the Indian GST question.
- #1178 (directory country and listing currency) needs INR added.
- The 30-day trial and 7-day grace are set. Whether INR vendors need a different grace is not decided.
