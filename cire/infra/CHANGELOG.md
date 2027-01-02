# @cire/infra

## 0.14.1

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/infra@0.22.1

## 0.14.0

### Minor Changes

- 8f1d75f: `/api/support/open` takes a request for help from the invite and from cireweddings.com, which may call no other route of cire-api from a browser. Its read says whether the form may be offered, and its send opens a ticket with no profile on it, after a Turnstile check and at most 5 times a minute from one address. Without `SUPPORT_TURNSTILE_SECRET_KEY` the form stays shut on a deployed tier, and no tier opens it yet.

### Patch Changes

- Updated dependencies [8f1d75f]
- Updated dependencies [8f1d75f]
  - @shared/infra@0.22.0

## 0.13.1

### Patch Changes

- cac1044: The cire database refuses a value outside the set in `weddings.tier` and `tier_source`, `wedding_hosts.role` and `run_sheet_scope`, `families.source`, `guests.source` and `email_source`, and `tasks.due_source`. A migration adds a pair of triggers for each table. A new seat in `wedding_hosts` names its role: `owner`, `editor`, `viewer` or `helper`. The migration changes no stored row, and a row that already holds another value can still be edited. `tasks.status`, which the database already guards, declares `open` and `done` in the schema.

## 0.13.0

### Minor Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.

### Patch Changes

- Updated dependencies [f3a09a5]
  - @shared/infra@0.21.3

## 0.12.3

### Patch Changes

- Updated dependencies [2abc668]
  - @shared/infra@0.21.2

## 0.12.2

### Patch Changes

- 1ebd7a9: The kept item an account erasure answers now links the hosts' privacy notice. The cire stack gives cire-api the marketing site's origin as `MARKETING_ORIGIN`.

## 0.12.1

### Patch Changes

- e4550bc: An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.
- Updated dependencies [e4550bc]
  - @shared/infra@0.21.1

## 0.12.0

### Minor Changes

- 29f3a9b: Dev's cire-api now requires `RESEND_API_KEY`, the same value as osn-api's, and `CIRE_GUEST_LINK_SECRET`, and takes `CIRE_OPS_EMAIL` where it is set. Both tiers' cire-api gets an `OPS_EMAIL` email binding and an hourly cron trigger in place of the one at 04:30 UTC, which the hourly one covers.

### Patch Changes

- Updated dependencies [29f3a9b]
  - @shared/infra@0.21.0

## 0.11.1

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.

## 0.11.0

### Minor Changes

- 55103a1: cire-api is bound to the Musubi AI Worker on dev. It can run a feature through it, ends what a host lends a wedding when their seat goes, and has a purged wedding forgotten, from a queue it sends until the Worker answers: 200 rows a call and at most 1,000 a daily run. `CireAi.endAccess` ends up to 200 loans and forgets up to 200 weddings in one call, in place of `endLoans` and `forgetGroup`. An operator's route, on dev and local alone, sends one probe. A host's removal of their Cire data takes at most 6 owner seats a call, always whole weddings, and answers `not_finished` until the rest are gone. An account's erasure takes at most two owned weddings a call where the Worker is expected, and three elsewhere.

### Patch Changes

- Updated dependencies [55103a1]
  - @shared/infra@0.20.7

## 0.10.11

### Patch Changes

- c0655ac: Every plan can browse the vendor directory and write to vendors. The couple's own vendor list, with its quotes and its links to the budget, stays part of Crimson.

  - **API**: the directory, a listing's calendar and the enquiry routes need no plan. `POST …/directory/:id/add`, the vendor list's own routes and `POST …/enquiries/:id/add-to-budget` still answer 402 below Crimson. A directory listing says whether the wedding has written to it (`enquired`). A directory page holds no email or phone: `GET …/directory/:id/contact` answers them for one listing. Its `total` is null after the first page.
  - **`DELETE …/enquiries/:id`** deletes an enquiry on every plan, for an owner or editor. The vendor, its budget lines and the record of the send stay. The daily run checks for a delete just before each email, chat and first message it sends.
  - **Limits**: a wedding opens at most 20 new enquiries in any 24 hours (429 `enquiry_limit`) and one to a listing in that time (409 `enquired_recently`), each with `nextAt`. A listing gets at most one email about a wedding in 24 hours, the daily run's included. What a person sends from a wedding they made and still have a seat on is also held to 40 new enquiries in 24 hours, and to one enquiry and one email to a listing in that time, across all such weddings. Each refusal says which it is in `scope`: `wedding` or `sender`. The new `vendor_enquiry_sends` table holds the times, and these limits never refuse an enquiry already stored. `POST …/directory/:id/reach` says in `mustWait` what a new enquiry would be refused with, and takes `{ "for": "thread" }` from a thread, which asks billing nothing when no answer could move its enquiry.
  - **An unclaimed listing gets one email** for an enquiry: at its address, or at its forwarding address when it has none. An enquiry's category must be one of the service categories.
  - **`POST …/enquiries/:id/move`** moves an enquiry that went by email to a conversation in Cire once its vendor takes them there. It answers `outcome`: `moved`, `by_email` or `sender_left`, or 503 `move_undecided` when nobody can say yet.
  - **A chat opens in the name of whoever sent the enquiry** only while they have a profile and a seat on the wedding that may read enquiries, so not a helper's. The vendor's `willEmail` says so too. For an enquiry whose sender has no such seat, `reach` answers `enquired: "sender_left"`, the couple's inbox carries `senderLeft`, and the thread says to delete it and send a new one.
  - **The daily run's caps** come from `ENQUIRY_HANDOFFS_PER_RUN` and `ENQUIRY_OWED_EMAILS_PER_RUN`: 20 and 10 on production, 10 and 5 where they are not set. A run that fills one logs what is left, takes up to five enquiries whose sender has no seat beside its cap, and starts at most five vendor emails a second.
  - **Host portal**: Vendors opens on every plan, on Browse below Crimson, where My vendors says what the plan adds. A listing says "Enquired" and links to the enquiry. A refused enquiry says whether the wedding's limit or the sender's holds it and when the next can go, and keeps the message. An email enquiry's thread offers the move to a conversation, and says why when nothing changed. An owner or editor deletes an enquiry from its thread, with Undo. An opened listing asks for its email and phone. The enquiry dialog says as it opens when a new enquiry must wait, announces each answer in a notice of its own, and at large text on a narrow screen an event's name wraps whole over its mark. While a delete of that vendor or its enquiry waits for Undo, Send first checks that the vendor can take a new enquiry and that the couple has read how it replies. The enquiries list and the page's panel show the focus ring.
  - **Marketing site**: the plans, the terms, the refund policy and the hosts' and vendors' notices say what each plan opens, the limits, and how long a couple's copy of a vendor's details stays.
  - **E2E**: `cire-vendor-every-plan` follows a couple on the free plan from the directory to a vendor's reply, a deleted enquiry and the day's limit, and `cire-registry-money` moves an emailed enquiry to a conversation.

## 0.10.10

### Patch Changes

- 6c73a1d: Add `@shared/infra/no-alchemy`, an entry that loads without Alchemy, and import from it wherever a stack is not being built
- Updated dependencies [6c73a1d]
  - @shared/infra@0.20.6

## 0.10.9

### Patch Changes

- c9d6fcc: The cached D1 and Worker tests run again when `@cire/places` changes, and a change to that package alone deploys the Cire API.

## 0.10.8

### Patch Changes

- Updated dependencies [9081f85]
  - @shared/infra@0.20.5

## 0.10.7

### Patch Changes

- 14f7643: Mutation runs and end-to-end runs on a Mac wait for one turn shared by every worktree. A mutation run starts four test runners, three for `@cire/api`, and gives each mutant at least 30 seconds beyond its expected time, so a busy machine does not report mutants as killed by timing them out. A second stop signal within 15 seconds does not cut short the end-to-end suite's shutdown.

## 0.10.6

### Patch Changes

- Updated dependencies [9c163d5]
  - @shared/infra@0.20.4

## 0.10.5

### Patch Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.10.4

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @shared/infra@0.20.3

## 0.10.3

### Patch Changes

- Updated dependencies [f0ef9f2]
  - @shared/infra@0.20.2

## 0.10.2

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/infra@0.20.1

## 0.10.1

### Patch Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

- Updated dependencies [b7e26d6]
  - @shared/infra@0.20.0

## 0.10.0

### Minor Changes

- ca45152: Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

  `@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.

### Patch Changes

- Updated dependencies [ca45152]
  - @shared/infra@0.19.0

## 0.9.1

### Patch Changes

- bf774ad: Make Temporal available everywhere. New `@shared/temporal` exports `Temporal` and a matching `DateTimeFormat` on every runtime: workerd's own in a Worker, else the runtime's global or temporal-polyfill's side-effect-free build, writing no global. Every deployed Worker gains the `temporal` compatibility flag, with tests that boot each one as Alchemy uploads it, and the root `workerd` override moves every Miniflare and Alchemy copy to 1.20261117.1. Lint refuses the global `Temporal` outside the package, and the new `house/no-date` and `house/fake-temporal-with-date` rules run at error outside the paths that still use `Date`.
- Updated dependencies [bf774ad]
  - @shared/infra@0.18.2

## 0.9.0

### Minor Changes

- 99ff893: Cire settles a wedding upgrade the billing Worker holds the payment for. On dev, cire-api consumes the Worker's purchase changes and grants the tier, or claims the refund, and tells the Worker what it recorded. Each purchase and refund record says who holds its payment. A daily count logs the refunded upgrades whose wedding still holds the tier, so a person can lower it. The billing package and Worker answer the Checkout session's id when a purchase starts, and list the products on sale with their prices; one whose price names no amount is listed as not available. Nothing starts a purchase through the Worker yet.

## 0.8.2

### Patch Changes

- f083986: An API Worker bundled without the Elysia AOT plugin now fails at plan time, before any upload: `apiBundleOptions` aliases the capture import so that only the plugin's `resolveId` resolves it. `bundle-worker.ts` builds each stack-declared Worker through the provider's own `diff`, so the workerd tiers boot the bundle a deploy uploads.
- Updated dependencies [f083986]
  - @shared/infra@0.18.1

## 0.8.1

### Patch Changes

- d736c13: Run Cire's billing Worker locally. `@tools/local-billing` bundles `cire/billing`'s entry as the cire stack does and runs it in workerd through Miniflare, with a local D1 migrated at boot, the tick and purchase-change queues, and a loopback-only bridge for the webhook, the `BillingService` calls, `forget` and the `/__local/*` admin routes (`bun run --cwd tools/local-billing start`). It refuses a Stripe key that is not test-mode, a listen host that is not loopback, and a `BILLING_EVENTS_URL` that is not a loopback origin, and follows no redirect from that URL. The webhook signing secret, and the Stripe key when none is set, are drawn at each boot; local Stripe answers only requests that carry the Worker's key. Local Stripe's objects are saved beside the D1, so a restart keeps both. `@tools/local-stripe` answers the Stripe calls the Worker makes, in process: it expires sessions, ends trials and renews periods by its clock, pays a subscription's invoices with `invoice.paid`, cancels a deleted customer's subscriptions, answers 409 to a second request under an idempotency key in flight, and signs and delivers its events, retrying a refused one in the background. `@cire/infra` exports the billing Worker's compatibility and build options as `BILLING_WORKER_COMPATIBILITY` and `BILLING_WORKER_BUILD` from `@cire/infra/billing-worker`, which the stack's Worker props match and the local runner reads; the deployed Worker does not change.

## 0.8.0

### Minor Changes

- 070ee2a: Sell one-off products from the billing Worker. A catalogue names one consumer and its products; the Worker sells them only when `BILLING_EVENTS` and `BILLING_TICK` are bound and `BILLING_PURCHASE_RETURN_ORIGINS` names an origin, and otherwise answers every purchase call `purchases_off`. `BillingService` gains `purchase`, `purchaseStatus`, `completePurchase`, `refundPurchase` and `acknowledgePurchase`; `purchase` stays off until `BILLING_PURCHASE_ENABLED` is `true`. Checkout and `purchase` accept a test-mode Stripe key only when `OSN_ENV` is `dev` or `local`; any other value, or none, needs a live-mode key. Each change goes to `BILLING_EVENTS` as its reference and status, and the cron drops a tick on `BILLING_TICK`, which the Worker consumes to run the purchase cron, with each purchase gap a minute short of the 15-minute ticks. A migration adds `billing_purchases`. `@shared/billing`: an instance with no products over a storage that has the purchases table answers a purchase event for a purchase it holds 500 `selling_off` before any claim, so Stripe delivers it again, and still answers 200 `ignored` when it holds none. `@cire/billing` sells the three wedding upgrades to `cire`, and the cire stack gives the dev billing Worker its two queues and the tick consumer; production and investigation stages sell nothing.
- 0219166: Move the billing Worker into the cire stack. `@shared/billing-worker` holds the Worker for any product, built from a catalogue the product supplies, and names its metrics `osn.billing_worker.*`. `@cire/billing` holds Cire's vendor plans and the entry the cire stack deploys as `billing-api-cire-<stage>`, at `billing.cireweddings.com` on production and `billing.cire.<DEV_DOMAIN>` on dev, with `billing-db-dev` and `billing-db-prod` adopted by the cire stack. cire-api binds it inside the stack. The musubi stack declares neither the Worker nor its database, and osn-api's `BILLING` binding waits for englishstreetventures/osn#2773. The musubi, zap and pulse stacks' tests skip billing Worker changes.

### Patch Changes

- Updated dependencies [0219166]
- Updated dependencies [070ee2a]
  - @shared/infra@0.18.0

## 0.7.3

### Patch Changes

- 6437210: The check of what cire-api reads on dev names `CIRE_DELETION_REPLAY_SECRET` as deliberately unset there: without it the replay of the deletion records answers 501.
- Updated dependencies [6437210]
  - @shared/infra@0.17.1

## 0.7.2

### Patch Changes

- Updated dependencies [29ffbe2]
  - @shared/infra@0.17.0

## 0.7.1

### Patch Changes

- Updated dependencies [024ec23]
  - @shared/infra@0.16.1

## 0.7.0

### Minor Changes

- 8890164: Move every Elysia app to Elysia 2 (`elysia` 2.0.0-rc.7, `@elysia/cors`, `@elysia/openapi`, `@elysia/eden`, pinned exactly) and ship each API Worker with its routes compiled at build time by Elysia's AOT plugin, since Elysia 2's runtime compiler uses `new Function`, which workerd refuses. `@shared/infra` adds the plugin to every API Worker that declares an `aot` entry, refuses a Worker whose source imports `elysia` without one, refuses `ELYSIA_AOT_BUILD` as a var or secret name before it checks the secrets inventory, and gains the `bundle-worker.ts` helper the workerd tests and each API's `build` run. Each API Worker gains the `enable_weak_ref` compatibility flag, and builds its app, which claims the AOT manifest once per isolate, after every other step of its first build that can fail, so a failed build is retried by the next request. Unknown request properties are now dropped instead of answered with 422, and Elysia's own 404, 400 and 422 bodies are `problem+json`. pulse-api normalises responses with TypeBox; osn-api keeps the default normaliser, and its deletion-replay body is one object whose mixed or incomplete forms answer 422 from the handler. cire-api's error log `code` is now Elysia's lowercase error code or `unknown`. The `dev:wrangler` and pulse-api `deploy:*` scripts are removed: Wrangler's own build cannot serve these Workers.

### Patch Changes

- Updated dependencies [8890164]
  - @shared/infra@0.16.0

## 0.6.3

### Patch Changes

- Updated dependencies [fe07abc]
  - @shared/infra@0.15.4

## 0.6.2

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/infra@0.15.3

## 0.6.1

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.6.0

### Minor Changes

- a83dff2: cire-api asks the billing Worker about vendor organisations over the `BILLING` service binding, which the cire stack declares on dev and investigation stages only. With `VENDOR_BILLING_CHECKOUT_ENABLED` on, `GET /api/vendor/orgs/:orgId/billing` answers an organisation's billing state and plans to any member, and `POST …/billing/checkout` and `…/billing/portal` answer a Stripe URL to an admin. The currency must be exactly `AUD` or `INR`, the return URLs come from the vendor portal's origin, and a Worker refusal keeps its own code. `VENDOR_BILLING_INR_ENABLED` lists INR prices.

  With `VENDOR_BILLING_ENFORCED` on, an enquiry to a listing whose organisation does not hold `vendor_pro` is sent as an email, with the couple's address and Reply going to them, and no thread in Cire; `vendor_enquiries` gains `routing` (`thread` or `email`) for it. When billing cannot answer, after a second try inside the first call's 3 seconds, the enquiry opens as for a subscriber. Opening an email enquiry again once its organisation subscribes turns it into a thread. The daily hand-off asks the gate too, and sends a buffered enquiry to an organisation without `vendor_pro` as an email without the couple's address or a reply-to, asking the vendor to subscribe. The email path refuses with 409 `vendor_cannot_receive`, 503 `couple_email_unavailable` or 409 `couple_email_missing` before any write. Two opens of one listing at once answer the same enquiry. Dev turns the routes on and leaves the gate and INR off; production declares none of it.

  A refused email stays owed (`email_due_at`) and the daily run tries it again, up to five a run, least recently tried first; it is given up (`email_failed_at`) after five refused sends, or at once when its listing has no address. A retry carries the couple's address only for an email routed at open whose creator still holds a seat on the wedding. `vendor_enquiries` also gains `email_carries_address`, `emailed_at` (so an email is sent once), `email_attempts` and `handoff_until` (so one writer at a time hands an enquiry to Zap).

### Patch Changes

- d70c3d7: The couple is told before they send when a vendor replies by email. `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind a per-user limiter of its own (`enquiryReachLimiter`, 20 a minute), for live listings only. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. The enquiry composer reads it when it opens, and aborts the read if it closes first: under the message box, above Send, it says "This vendor replies by email and will receive your email address." when that holds, and for a vendor that cannot take an enquiry it turns off the box and Send and says why. `POST …/enquiries` takes `repliesByEmailShown`, a boolean; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line, announced, ending "Send again to go ahead.", with no toast, and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals. A new enquiry to a listing that is not live answers 404 before billing is asked.

  An email enquiry's thread shows what happened in place of a reply box: sending, sent with the sender's address (named as such to the other hosts), sent without it, or given up. The enquiry answer gains `emailed`, `emailCarriesAddress` and `emailFailed` for this, and every writer keeps `email_carries_address` true to the email that went: the sweep records an address-less retry as such, and its thread-to-email conversion keeps what an email already sent carried. `open` answers what the row holds after its send.

  The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.

- Updated dependencies [d70c3d7]
  - @shared/infra@0.15.2

## 0.5.18

### Patch Changes

- Updated dependencies [b8fc677]
  - @shared/infra@0.15.1

## 0.5.17

### Patch Changes

- Updated dependencies [b7099d7]
  - @shared/infra@0.15.0

## 0.5.16

### Patch Changes

- Updated dependencies [9c34059]
  - @shared/infra@0.14.2

## 0.5.15

### Patch Changes

- 8c83c61: An operator can erase a person's Cire data at their written request while they hold a wedding's payout account: `POST /internal/erase-cire-data`, behind a bearer secret (`CIRE_OPERATOR_ERASURE_SECRET`, at least 32 characters) the operator puts on the Worker for one run and deletes after; without it the route answers 503. The body names the account's profile ids; osn-api must place them all in one account (404 `unknown_account`, 409 `several_accounts`). Each live wedding the account alone owns needs a `delete` answer first (409 `open_actions`, naming each). The call records the request outside the database (kind `cire_data_erased`), then runs the account erasure in a new `all_but_payout` scope: everything an account's erasure takes, organiser sessions, guest account links, Stripe OAuth states, budget rows and every column naming the profiles, except each owner seat that holds a live wedding's payout account beside another owner, which keeps its notice row and the wedding's record of who holds the account. It answers 202 `not_finished` past three owned weddings, and once done names each wedding whose seat it kept, with its Money gifts link. It deletes only a wedding the person answered `delete` for: one the account comes to own alone during the call keeps its seats and the next call asks, and "Remove my Cire data" now does the same. Each wedding a seat went from re-reads its members and closes the person's sockets. New counter `cire.operator_erasure.requests`. The hosts' privacy notice says what an emailed request keeps.
- Updated dependencies [8c83c61]
  - @shared/infra@0.14.1

## 0.5.14

### Patch Changes

- Updated dependencies [809dad7]
  - @shared/infra@0.14.0

## 0.5.13

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/infra@0.13.4

## 0.5.12

### Patch Changes

- 89a664e: The email that tells a wedding's remaining owners an account erasure took their payout account's holder now reaches each owner once per wedding and account, even after a D1 restore puts the holder's seat back, for the 31 days its mark lasts. Before sending, cire-api reads a mark in its deletion-record bucket (`owner-notices/payout-holder-erased/<SHA-256 of the wedding and account ids>.json`) and mails only the owners it does not hold; after the send it writes the mark with the two ids, the time, a fixed kind and an HMAC-SHA-256 of `<wedding id>:<profile id>` for each owner a copy went to, under the new cire-api secret `CIRE_OWNER_NOTICE_MARK_SECRET`, which the stacks now require on every deployed tier. Without the key, no mark is read or written and every owner is mailed. So an owner a restore seats again, whom the first email never reached, is told by the next call. A mark that cannot be read lets the email go; one that cannot be written costs at most one more email each after a restore; neither changes the erasure, its record or its answer. No log line or span of the notice or its mark names an id, the wedding's included. The bucket's existing rule deletes each mark 31 days after its last write. The cire stack's tests check that the rule covers the marks' prefix as well as the records'.
- Updated dependencies [89a664e]
  - @shared/infra@0.13.3

## 0.5.11

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.5.10

### Patch Changes

- Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

## 0.5.9

### Patch Changes

- cire-api records each erasure request it accepts outside `cire-db` before writing it: "Remove my Cire data", a wedding's delete and restore, a guest's removal of their own email address, and osn-api's account erasure. The two erasures of an account then write their outcome over the record — the weddings deleted, each seat removed (the clean-up's included, at most 200 below owner a call), a wedding batch that failed or did not answer (left to a person), whether the clean-up ran and whether the erasure finished — also when they fail part way, so a replay after a restore applies no more than they did. A request whose record cannot be written answers 503 and erases nothing; a wedding restore goes ahead and logs the failure. The cire stack declares `cire-deletion-records`, private, each record deleted after 31 days, bound as `DELETION_RECORDS`, and production adopts it. The erasure's clean-up takes at most 200 seats below owner a call and answers not finished past them; an account's erasure ends the person's organiser sessions first, on every call, and a host's removal keeps them until no seat is left. The host portal shows a removal that could not be recorded as "Cire couldn't finish this. Try again." rather than as Musubi out of reach.

## 0.5.8

### Patch Changes

- When a payout account's holder deletes their Musubi account, the deletion preview warns them on each wedding with another owner, without blocking, and the erasure emails each remaining owner once that money gifts need a new Stripe account. A daily sweep on a second cron trigger (04:30 UTC) hands back retired Standard Stripe accounts 120 days after their last retire, at most three a run.

## 0.5.7

### Patch Changes

- cire-api checks osn-api's ARC key ids with `OSN_ARC_KID_SECRET` when it holds it: the account deletion's preview and erasure and the account export refuse, before any fetch of osn-api's keys, a token whose key id carries no MAC that verifies under it, and look a key up only by the part of the key id that MAC covers. Unset, no key id is checked, as before; set but under 32 characters, it is treated as unset and logged once per app build, never with the value. cire-api never holds `INTERNAL_SERVICE_SECRET`.

## 0.5.6

### Patch Changes

- The cross-stack test passes the organiser portal's origin to the musubi stack's `osnSeedSql`, which now seeds cire's manage-your-data link from it.

## 0.5.5

### Patch Changes

- Squash the cire D1 migration chain into a new baseline,
  `cire/db/migrations/0001_initial.sql`, generated by
  `scripts/cire-db-baseline.ts`. A new database builds the whole schema in one
  migration of 150 schema statements instead of replaying 200; the D1 cost line
  stays at 200.

  The 26 files the squash moved, the October baseline among them, live in
  `cire/db/migrations-archive/long-lived/` with their names and bytes unchanged.
  Dev's and production's ledgers recorded each by name and hash, so the cire
  stack hands both databases that chain as written (`CIRE_DB_LONG_LIVED_MIGRATIONS`,
  `CIRE_DB_PRODUCTION_MIGRATIONS`): the release that ships the squash writes
  nothing to either, and needs no production step first. An investigation stage
  gets the baseline. One whose database was built before the squash is refused
  before any write; delete that database in the dev account and deploy the
  stage again.

  `db:push` accepts a local database built from the October baseline that holds
  every long-lived migration, and refuses one that lags, as before.

## 0.5.4

### Patch Changes

- Tests only: 187 `@cire/api` test cases go (184 that another test already checks, each cover seen failing with the deleted case's line broken, and 3 that could not fail), and one `@cire/infra` case that KP3 already checks. `bun run --cwd cire/api test` skips the Miniflare D1 suite, which `test:d1` runs. Six cases stop waiting on the real clock, and about 30 checks that could not fail now can.

## 0.5.3

### Patch Changes

- The E2E organiser seed adds Fund Wedding (`wed_e2e_fund`): on Gold, a published gift list with nothing on it, money gifts on, an Express account its second owner connected, and one household of one guest, for the suite's guest gift through the Stripe stand-in. Local and E2E only; no deployed tier runs this seed. The local server listens on the address `CIRE_LOCAL_HOSTNAME` names, which the E2E stack sets to `127.0.0.1`; unset, it listens on every interface as before. `@cire/infra`'s check of what cire-api reads on dev lists `CIRE_LOCAL_HOSTNAME` among the names the dev stack leaves unset.

## 0.5.2

### Patch Changes

- Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

## 0.5.1

### Patch Changes

- cire-api takes osn-api's account-deletion calls over ARC: `POST /internal/account-deletion-preview` (scope `account:deletion-preview`) and `POST /internal/account-deleted` (scope `account:erase`), each a token osn-api signed for audience `cire-api`, checked against osn-api's published keys before the body is read; cire-api holds no kid secret. The preview lists each live wedding a profile of the account alone owns as an action, `cire:wedding:<id>`, with one choice, `delete`, no default, and a link to the wedding's owners in the host portal; a wedding with another owner is not an action. The erasure removes the account's seats and their RSVP notice rows, soft-deleting in the same batch any wedding left with no owner, at most three owned weddings a call (503 `not_finished` while more remain); then it deletes the account's organiser sessions, guest account links, Stripe OAuth states and budget rows, deletes an enquiry it opened that never reached a chat, and clears every column that names a profile (`'deleted'` where the column cannot be NULL or sits beside a time that stays, `''` on the RSVP change log). It answers `kept: []`. The purge takes a deleted wedding with no owner seat at once, money holds still applying. `GET /hosts` lists no adder for a seat whose adder was erased. New counters `cire.account_deletion.previews`, `.erasures` and `.weddings`.

## 0.5.0

### Minor Changes

- The cire stack migrates the production `cire-db` with Alchemy: it declares the database with its migrations (the live chain, a refusing placeholder under each archived name production's ledger holds, and the file that freezes Wrangler's `d1_migrations`), and `migrate:production` deploys the database alone before each release's deploy. The live read counts the database's migration ledger, counts only. `cire/api/wrangler.toml`'s `[env.production]` D1 block names no `migrations_dir` and its top-level block a local-only id (`local:cire-db`), so Wrangler's migrator reaches no deployed database; local data moves to a new file, rebuilt with `bun run --cwd cire/db db:reset`. `cire/db` drops `db:migrate:prod`.

## 0.4.0

### Minor Changes

- The cire stack declares cire-api, the guest site, the database and both buckets on production, adopting each by its existing name, so every cire Worker deploys through the stack. A release migrates the database with Wrangler before the deploy, and production secrets stay on the Worker. `read:live` reads what the stack's adopted resources hold live, for the plan guard and for the check after a deploy. cire-api has no hand-deploy script, and the guest site's build ships through the stack on every tier.

## 0.3.0

### Minor Changes

- The cire stack declares a site whose production host `PRODUCTION_HOST_HOLDS` holds with no custom domain, keeping its Worker and build. `PRODUCTION_SITE_DOMAINS` is the host the production declaration gives each cire site's Worker, which `plan:guard` hands the guard in place of the site logical ids. A site is `off` or `worker`; the `staged` mode and its spare hosts are gone. `scripts/d1-latency-probe.ts` names what `scripts/smoke-check.ts` now imports. The `musubi-passkey` E2E flow expects Musubi's served policy to hash one inline script, the theme script.

## 0.2.12

### Patch Changes

- The cire `plan:guard` usage comment drops `--flip` and `--unflip`, and its tests follow the guard's record and refusal without them.

## 0.2.11

### Patch Changes

- The cire stack's tests follow cire landing serving from its Worker: the production declaration puts the apex `cireweddings.com` on the `cire-landing` Worker, and the guard tests read that Worker at the apex. The marketing site's comments say its Worker's static assets serve it, or its Pages project until the apex moves.

## 0.2.10

### Patch Changes

- The cire stack's tests follow cire host serving from its Worker: the production declaration puts `host.cireweddings.com` on the `cire-host` Worker, and the guard tests read that Worker at its production host. The organiser portal's comments say the static-asset layer serves it, its Worker or its Pages project until the host moves, and name no deploy job.

## 0.2.9

### Patch Changes

- The cire API, database package and stack run `effect` 4.1.2 (`@cire/infra`
  with `@effect/platform-bun` and `@effect/platform-node` 4.1.2), and the stack
  runs `alchemy` and `@alchemy.run/cloudflare` 2.0.0-beta.85. The cire stack's
  `plan:guard` reads beta.85's plan lines, and refuses a portal Worker giving up
  any host but its current spare host unless `unflip` names the site.

## 0.2.8

### Patch Changes

- The cire stack's tests follow cire vendor serving from its Worker: the production declaration puts `vendor.cireweddings.com` on the `cire-vendor` Worker, and the guard tests read each Worker at the host its mode declares, with the retired spare host case moved to the organiser portal.

## 0.2.7

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.2.6

### Patch Changes

- An owner can connect a Stripe account they already have to a wedding's gift registry, through Stripe Connect OAuth. The account question gains a third answer, "Connect a Stripe account you already have", which says that Stripe's fees come out of each gift at the account's own rates and that refunds and disputes are the couple's, in their own Stripe Dashboard. `POST …/registry/stripe/oauth` sends the owner to Stripe's authorize page with a state bound to them and the wedding. It is single-use, lasts 30 minutes and is kept only as its SHA-256 in the new `registry_stripe_oauth_states` table. `GET /api/organiser/stripe/oauth/callback` exchanges the code on the organiser session cookie, stores only the account id, and always answers a redirect to the portal with `?stripe_connect=<outcome>`.

  `registry_settings.stripe_account_type` (`express` or `standard`, NULL read as `express`) tells the two apart. A Standard account gets no onboarding link: `…/stripe/session` answers 409 `stripe_standard_account`, and the panel links its connector to their Stripe Dashboard. A completed Checkout Session on one settles only a gift that stored its id. Unmatched refunds and disputes on one are counted, not raised. An account another wedding names joins only under the reuse rules. An account cire connects and cannot use is handed back unless a wedding names it, and so is a purged wedding's. A deauthorization clears only rows that knew the account before Stripe's event.

  Off unless `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` and `CIRE_API_ORIGIN` are all set. The E2E suite gains a Stripe stand-in and checks the connect in `cire-registry-money`.

## 0.2.5

### Patch Changes

- The organiser and vendor portal Workers serve the portal's own page at a path no file answers, as their Pages projects do, so the enquiry emails' `/vendors/enquiries/<id>` links open the organiser portal; the marketing site still answers such a path 404. Both portals send `Cache-Control: no-store` on every page, wherever it is served, and keep the year-long cache on their hashed bundles alone.

## 0.2.4

### Patch Changes

- The cire stack's production plan stages the organiser and vendor portals on `next.host.cireweddings.com` and `next.vendor.cireweddings.com`, and its `plan:guard` passes the move off the old spare hosts with no `flip` or `unflip`.

## 0.2.3

### Patch Changes

- The cire stack runs on Alchemy `2.0.0-beta.84` and imports its Cloudflare resources and Worker bundler from `@alchemy.run/cloudflare`. Its `plan:*` and `deploy:*` scripts set `CI=true`, so a run by hand takes Cloudflare credentials from the environment alone and a plan never deploys a missing state store.

## 0.2.2

### Patch Changes

- A wedding can now store an envelope for its guests to open before the invite. `@cire/envelope` is a new package holding the envelope catalog (one envelope, the premium "Wax seal") and how its seal breaks. Migration `20261102053336_add_envelope_id` adds a nullable `envelope_id` to the invite customisation; none is every wedding's default. Organisers save it with `PUT /api/organiser/weddings/:weddingId/invite/envelope`, as owners and editors only: an id outside the catalog is refused with a 422, and a wedding without Crimson or the `premium_templates` entitlement with a 403. Choosing none always saves. Both invite reads carry `envelopeId`. Guests are served none once a wedding loses premium templates, and the organiser read keeps the stored choice and says whether it is allowed (`envelopeEntitled`). The design save and these reads share one premium rule. The E2E stack seeds a Crimson wedding whose guests open the envelope. cire/infra's tests rerun when `@cire/envelope` changes. Nothing shows the envelope to guests yet.

## 0.2.1

### Patch Changes

- Dependency bumps within the caution window: `astro` 7.4.4, `@astrojs/solid-js`
  7.1.0, `@astrojs/cloudflare` 14.4.3, `motion` 13.5.1, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `effect` 4.0.7, `jose` 6.2.14, `oxlint` and
  `@oxlint/plugins` 1.88.0, `oxfmt` 0.73.0,
  `lefthook` 2.2.2, `turbo` 2.11.9, `bun-types` 1.4.4, `portless` 0.15.12,
  `@opentelemetry/*` 0.223.0 and 2.12.0, `vitest` and the `@vitest/*` packages
  5.0.5. `@shadcn/lint` stays on 0.1.0: 0.2.3 flags the `AccountMenu` trigger
  classes in `musubi/social`.

  `cropperjs` 2.3.1 adds a named `Cropper` export beside the default, so
  `ImageCropModal` imports the named one.

  `bun-types` 1.4.4 widens `Subprocess.signalCode` to `number | Signals | null`.
  The dev-urls test now normalises the signal to a string before comparing.

  `solid-js` stays on 1.9.15: 1.9.18 changes effect timing that two component
  suites assume (the URL fragment write and a list count).

## 0.2.0

### Minor Changes

- The cire stack runs on production, declaring the organiser portal, the vendor portal and the marketing site alone, each staged on a spare host (`next-host.cireweddings.com`, `next-vendor.cireweddings.com`, `next.cireweddings.com`) while their Pages projects keep the production hosts. cire-api, the guest site, the database and the buckets stay with their Wrangler jobs. `plan:production`, `deploy:production` and `plan:guard` scripts run the production plan, the deploy and the plan guard, which takes the sites' live custom domains with `--domains`.

## 0.1.6

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.1.5

### Patch Changes

- The cire stack stages the guest site's Astro server output before uploading it, so cire-invites on dev carries its source maps as production's Wrangler deploy does, and a staging refusal leaves no file behind. cire-invites takes one observability value on every tier, `GUEST_OBSERVABILITY`, held equal to the block `cire/invites/wrangler.jsonc` deploys to production. That file's comment now says dev runs the same block.

## 0.1.4

### Patch Changes

- cire's organiser sessions now end when the OSN account signs out everywhere else or revokes cire's connection: osn-api calls cire-api's `POST /internal/revoke-organiser-sessions` with the `CIRE_INTERNAL_REVOKE_SECRET` both hold. The route checks the secret before its per-IP limiter, which only refused callers spend, so osn-api is never limited; it answers 503 while the secret is unset or shorter than 32 characters, and decodes its body with Effect Schema (`osnProfileId`, a `usr_` id of at most 64 characters). cire-api's Bun dev server now reads the secret as the Worker does, so the route works locally. The cire stack declares the secret as optional, and a cross-stack test holds osn-api's cire client id and URL equal to cire-api's own. The E2E suite gives both APIs the secret, and the `cire-registry-money` flow now ends by signing the account out everywhere else and checking cire-api holds none of the organiser's sessions and refuses the old cookie.

## 0.1.3

### Patch Changes

- The env-reads test skips the probe file the house lint test plants under cire-api's source, so the two suites no longer race in parallel CI runs.

## 0.1.2

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.1.1

### Patch Changes

- The cire stack's `REALTIME_HUB` binding now says what removing it does: Alchemy asks Cloudflare to delete the `TopicHub` class on the first deploy in which no binding names it, so removing the entry is not how realtime push turns off. The steps for each tier are in `wiki/cire/cire.md`, "Turning realtime push off". No behaviour change.

## 0.1.0

### Minor Changes

- The cire stack builds cire's dev tier in its own Cloudflare account: cire-api with its database, seeds, buckets and realtime hub (its `TopicHub` Durable Object), cire-invites from its Astro build, and the host, vendor and landing sites as static-assets Workers, each with version preview URLs off. cire-api's `[env.dev]` Wrangler block and cire/db's `db:migrate:dev`, `db:seed:dev` and `db:reset:dev` are gone with the nightly rebuild; the D1 latency probe takes its origin from the dev hosts. Production configs are unchanged.
