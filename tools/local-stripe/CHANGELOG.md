# @tools/local-stripe

## 0.1.3

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.1.2

### Patch Changes

- c9d6fcc: The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.

## 0.1.1

### Patch Changes

- f4ff675: Deliver the events an API request or the clock sets off one at a time, in the order they were made: each waits until the one before has had its first attempts, so a trial that turns active sends `customer.subscription.updated` before its `invoice.paid` on every run. A refused event still holds the next back only for its first attempts; its background retries run on their own. An event that cannot be sent at all, as when the store fails to save, is given up with one stderr line, and the events after it still go out. An admin call still sends its own events as it goes.

## 0.1.0

### Minor Changes

- d736c13: Run Cire's billing Worker locally. `@tools/local-billing` bundles `cire/billing`'s entry as the cire stack does and runs it in workerd through Miniflare, with a local D1 migrated at boot, the tick and purchase-change queues, and a loopback-only bridge for the webhook, the `BillingService` calls, `forget` and the `/__local/*` admin routes (`bun run --cwd tools/local-billing start`). It refuses a Stripe key that is not test-mode, a listen host that is not loopback, and a `BILLING_EVENTS_URL` that is not a loopback origin, and follows no redirect from that URL. The webhook signing secret, and the Stripe key when none is set, are drawn at each boot; local Stripe answers only requests that carry the Worker's key. Local Stripe's objects are saved beside the D1, so a restart keeps both. `@tools/local-stripe` answers the Stripe calls the Worker makes, in process: it expires sessions, ends trials and renews periods by its clock, pays a subscription's invoices with `invoice.paid`, cancels a deleted customer's subscriptions, answers 409 to a second request under an idempotency key in flight, and signs and delivers its events, retrying a refused one in the background. `@cire/infra` exports the billing Worker's compatibility and build options as `BILLING_WORKER_COMPATIBILITY` and `BILLING_WORKER_BUILD` from `@cire/infra/billing-worker`, which the stack's Worker props match and the local runner reads; the deployed Worker does not change.
