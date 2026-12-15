---
title: Stripe webhooks (cire-api)
tags: [runbooks, cire, stripe, payments, deploy]
related:
  - "[[production-deploy]]"
  - "[[dev-environment]]"
  - "[[cire-upgrades]]"
  - "[[cire-registry]]"
  - "[[cire-entitlements]]"
  - "[[subprocessors]]"
last-reviewed: 2026-12-14
---

# Stripe webhooks (cire-api)

`cire-api` registers **two** Stripe webhook endpoints, and they are not
interchangeable. Every question about which secret, which events or why a
delivery is being refused resolves to which of the two you are holding.

| | Gifts | Upgrades |
|---|---|---|
| Path | `/api/stripe/webhook` | `/api/stripe/platform-webhook` |
| Stripe scope | **Connected accounts** | **Your account** (the platform) |
| Merchant of record | the couple | **cire** |
| Charge type | direct, on the couple's account | platform charge |
| Signing secret | `STRIPE_WEBHOOK_SECRET` | `STRIPE_PLATFORM_WEBHOOK_SECRET` |
| `event.account` | always present | must be **absent** |
| Unset or blank secret ⇒ | route not mounted, and guests are offered no money gift | route not mounted, and no tier is sold: the upgrade routes are not mounted either |
| System page | [[cire-registry]] | [[cire-upgrades]] |

A Stripe endpoint is scoped to one or the other, each carries its own signing
secret, and a verifier holds exactly one. That is why there are two routes
rather than one route with a branch on `event.account`: a platform event is
never delivered to a Connect-scoped endpoint at all, so the branch would be
one no event could reach — and green in every test, because a test signs with
whatever secret it is handed.

> [!warning]
> Swapping the two secrets is the failure that costs the most time. Every
> delivery to the mis-keyed endpoint is refused with a 400, Stripe retries for
> days, and nothing settles or grants. The dashboard shows a wall of failed
> deliveries and the Worker logs show a signature error, with no hint that the
> cause is the *other* endpoint's secret. One value in both variables is the
> one mistake a deployed tier catches when it builds the app: it sells no tier
> and logs `upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value
> as STRIPE_WEBHOOK_SECRET`.

---

## Where the dashboard keeps this

Webhook management lives in **Workbench**, which replaced the Developers
Dashboard. `Settings → Developers` does not hold it.

- **Developers → Workbench → Webhooks**, or press <kbd>~</kbd> anywhere in the
  dashboard, or go straight to `dashboard.stripe.com/workbench/webhooks`.
- Endpoints are scoped to the **sandbox or mode you are currently in**. Switch
  first (top-left switcher), then create. A sandbox issues its own `whsec_`,
  and it will not verify a live delivery.
- Retry behaviour differs by mode: a sandbox retries three times over a few
  hours, live retries for days. A sandbox that stops retrying has not
  succeeded — it has given up.

---

## API version

cire-api pins `2026-08-26.dahlia` on every call it makes (`STRIPE_API_VERSION`
in [`cire/api/src/services/stripe.ts`](../../cire/api/src/services/stripe.ts)).
That sets which parameters those calls may send and the shape of Stripe's
answers to them. It does not set the version of any webhook event. An endpoint
created with an API version delivers its events in that version, and Stripe
does not let it change after that. One created without a version shows
`api_version` as `null` and delivers its events in the account's default
version, which moves whenever someone changes that default in Workbench
([Stripe: how events work](https://docs.stripe.com/events/how-events-work),
[the `api_version` parameter](https://docs.stripe.com/api/webhook_endpoints/create)).

The two handlers read the same event types, fields and refusal codes in every
version from `2025-03-31.basil` through `2026-08-26.dahlia`, so an endpoint on
any of them works. Versions after dahlia are not checked. Create every new
endpoint with the pinned version set on it:

- In Workbench, **Create new destination** offers at most two versions: the
  account's default and the latest one (`2026-11-18.endive` on 2026-12-07).
  Choose `2026-08-26.dahlia` when it is one of them, then check that the new
  endpoint's `api_version` (below) reads the pin and not `null`. This route
  needs no key that can write endpoints, which is why Stripe prefers it.
- Otherwise use the API, which takes any version, through the Stripe CLI
  signed in to that tier's account (`stripe login`; it makes sandbox requests
  for dev, and `--live` ones for production). The session must be allowed to
  write webhook endpoints in that mode; `stripe reauth` changes what it may do.
  `connect=true` makes the Connect endpoint; leave it out for the platform one.
  Add one `enabled_events[]` per event in that endpoint's table below:

  ```bash
  stripe post /v1/webhook_endpoints --live \
    -d url=https://api.cireweddings.com/api/stripe/webhook \
    -d connect=true \
    -d api_version=2026-08-26.dahlia \
    -d "enabled_events[]=account.updated"
  ```

  The answer carries the endpoint's signing secret as `secret`. Paste it
  straight into step 5 of that endpoint's Recreate section and keep no other
  copy: Workbench shows it again under **Reveal secret**. Then run
  `stripe logout`, which revokes the session and clears its credentials from
  the machine, so no key that can write live endpoints stays on it.

To see which version an endpoint is on, open it in Workbench, or run
`stripe get /v1/webhook_endpoints` (with `--live` for production) and read
each one's `url` and `api_version`. An endpoint whose `api_version` is `null`
follows the account's default; move it to one with the pinned version set.

To move an endpoint to another version, create a new one at the same URL and
the version you want, set its secret on the tier and deploy it (step 5 of its
Recreate section, then [[#After either secret changes]]), and only then delete
the old endpoint. Until that deploy, the new endpoint's deliveries fail their
signature check and Stripe retries them; after it, the old one's do. Each
event goes to both, and every handler already takes a repeat, since Stripe
delivers each event at least once. No event is lost as long as the deploy
finishes within Stripe's retry window for the new endpoint's first
deliveries, and the old endpoint is deleted only after that deploy has
finished. A repeat can arrive hours after a later event for the same gift: a
late `charge.dispute.created` after a won dispute's close moves the gift back
to `disputed` until englishstreetventures/osn#2705 lands.

The nightly Stripe test-mode run needs its sandbox's default version to equal
the pin ([[testing-patterns#A gift against Stripe's test mode]]).

**Before moving the pin past dahlia**, read Stripe's changelog for every
version in between, as for this one. `2026-09-30.endive` removes
`payment_method_types` from Checkout Sessions, which
`createPlatformCheckoutSession` sends to keep upgrades card-only, so that call
has to change first.

---

## Recreate — the Connect endpoint (gifts)

Needed for the registry's card contributions. Without its secret cire-api
offers guests no money gift at all — no contribute route, no money form, no
cash fund — and, where `STRIPE_SECRET_KEY` is set, logs `money gifts disabled:
STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET` when it builds the app.
A couple's Connect capabilities then change only when the portal's refresh
reads them, and a revoked account is never noticed. With the secret set but
the endpoint missing at Stripe, gifts are offered and each stays `pending`.

1. Create the endpoint at the API version cire-api pins: Workbench → Webhooks
   → **Create new destination** when it offers that version, otherwise the
   API ([[#API version]]).
2. URL:
   - dev — `https://api.cire.<DEV_DOMAIN>/api/stripe/webhook`, the dev cire-api host derived from the `dev` Environment's `DEV_DOMAIN` ([[infrastructure-as-code#Dev hosts]]); every dev stack run prints it in its summary as `stripe_webhook_url`
   - production — `https://api.cireweddings.com/api/stripe/webhook`
3. Events from: **Connected accounts**. This is the whole point of this
   endpoint; an account-scoped one hears nothing a couple's account does.
4. Subscribe to these nine, and nothing else — an unrecognised type is
   acknowledged and dropped, so extra subscriptions are noise rather than
   breakage:

   | Event | What it does |
   |---|---|
   | `account.updated` | caches `charges_enabled` / `payouts_enabled` on every wedding naming the account |
   | `account.application.deauthorized` | the couple revoked cire, or cire handed an account back; clears the account id from every wedding connected to it at or before the event (`stripe_connected_at`; a row connected later is a newer connection and stays), and, by the same guard, releases every `registry_retired_accounts` row naming it that is not released yet |
   | `checkout.session.completed` | **writes the gift** — the only place a contribution settles |
   | `checkout.session.async_payment_succeeded` | a delayed debit (BECS, SEPA) that landed |
   | `checkout.session.async_payment_failed` | a delayed debit that bounced |
   | `checkout.session.expired` | guest opened checkout and walked away |
   | `charge.refunded` | marks a settled gift refunded |
   | `charge.dispute.created` | a guest's bank pulled a gift back |
   | `charge.dispute.closed` | how the dispute went, in `status` |

   An account event names an account and never a wedding, and one account can
   take gifts for several weddings of the owner who connected it
   ([[cire-registry#One account, several weddings]]), so the first two write
   every `registry_settings` row naming it. A gift event acts on its own gift,
   and must arrive on the account that gift was paid into
   (`registry_contributions.stripe_account_id`), whether or not the wedding
   still names it; a gift with no recorded account must arrive on the
   account its wedding names now. So an account a wedding retired
   ([[cire-registry#Retiring an account]]) stays connected, and refunds and
   disputes on its gifts still reach them: an Express one for good, a Standard
   one until cire hands it back, 120 days after its last retire.

   A **Standard** account — the couple's own, connected through OAuth — is a
   working Stripe account, and this endpoint hears its own shop's events as
   well as gifts. A completed session whose id is not one of cire's (`rct_…`)
   is acknowledged before any read. A refund or dispute that matches no gift
   is counted (`cire.registry.stripe.unmatched`, `account: standard`) and
   logged at info, since it is that account's own business and liability.
   The type is read from any settings row naming the account or any retired
   row recording it, so a retired Standard account's own sales are not raised
   as missing gifts. A
   session there settles or closes only the gift that stored its id: the
   holder has API keys and can write `client_reference_id`. Each event is
   still one Worker request, and its payload can carry that shop's customers'
   names and emails, which cire drops unread ([[data-map]]).

5. Copy that endpoint's signing secret, then, on dev, put it in the `dev`
   Environment and dispatch **Deploy**; the cire stack uploads it:

   ```bash
   printf '%s' "$SECRET" | gh secret set STRIPE_WEBHOOK_SECRET --env dev --repo englishstreetventures/osn
   ```

   On production, once the paperwork gate allows it, follow the order in
   [[access-control]]: add the name to cire-api's production row in
   `shared/infra/src/secrets/inventory.ts`, then
   `cd cire/api && bunx wrangler secret put STRIPE_WEBHOOK_SECRET --env production`.
   No `production` Environment copy: the cire stack uploads no production secret,
   and every deploy keeps the live one
   ([[production-deploy#5.9 Setting a production secret 🔑]]).

The Connect **platform** side also has to exist before any of this does
anything: Connect enabled on the account, and the platform profile complete
enough for Stripe to mint Express accounts. `POST …/registry/stripe/session`
creates them with `card_payments` + `transfers`, in the country
`STRIPE_ACCOUNT_COUNTRY` names (an ordinary var, default `AU` in code). Stripe
fixes an account's country at creation, so that is a per-deployment decision,
not one a couple can change later.

## Turn on Connect OAuth

Needed only for "Connect a Stripe account you already have" in the registry
settings ([[cire-registry#An account the couple already have]]). Stripe offers
OAuth to platforms and does not recommend it for new ones; it is still the only
way to connect an account made outside cire.

1. Settings › Connect › **Onboarding options** › **OAuth**, in the mode the
   tier uses (test for dev). Turn on onboarding with OAuth.
2. Copy that mode's **client id** (`ca_…`).
3. Add the redirect URI — cire-api's own callback, built on `CIRE_API_ORIGIN`:
   - dev — `https://api.cire.<DEV_DOMAIN>/api/organiser/stripe/oauth/callback`
   - production — `https://api.cireweddings.com/api/organiser/stripe/oauth/callback`
4. On dev, put the id in the `dev` Environment and dispatch **Deploy**:

   ```bash
   printf '%s' "$CLIENT_ID" | gh secret set STRIPE_CONNECT_CLIENT_ID --env dev --repo englishstreetventures/osn
   ```

   On production, in the same order as the webhook secrets: the inventory row,
   then `bunx wrangler secret put STRIPE_CONNECT_CLIENT_ID --env production`.

The client id is not secret — it is in every authorize URL — but it sits with
the other Stripe values. The tier's `STRIPE_SECRET_KEY` makes the token call,
so it must be allowed to: a `sk_test_` key, or an `rk_test_` key with Connect
permissions. Unset, the portal offers no such choice; set but not a `ca_` id,
the same, and the Worker logs `stripe connect oauth disabled:
STRIPE_CONNECT_CLIENT_ID is not a ca_ id` when it builds the app.

**Check it on a tier**: as an owner of a Gold wedding with no account, press
**Connect an account**, then **Connect a Stripe account you already have**,
then **Continue to Stripe**, sign in with a test Standard account, approve. You
should land back on the wedding's registry settings with "Your Stripe account
is connected" and a link to your Stripe Dashboard, through Cloudflare Access on
dev. Then `SELECT stripe_account_id, stripe_account_type FROM registry_settings WHERE wedding_id = '<id>'`
names the account as `standard`. Connecting the same account on a second
wedding with the same owners should not deliver `account.application.deauthorized`.

## Recreate — the platform endpoint (upgrades)

Needed for every self-serve upgrade. Without its secret cire-api sells no tier
at all — the upgrade routes are not mounted, and the portal's dialog says
upgrades are not available — and, where `STRIPE_SECRET_KEY` and a
`STRIPE_UPGRADE_PRICE_*` are set, logs `upgrades disabled: STRIPE_SECRET_KEY is
set without STRIPE_PLATFORM_WEBHOOK_SECRET` when it builds the app. With the
secret set but the endpoint missing at Stripe, a paid purchase stays `pending`.

1. Create the endpoint at the API version cire-api pins: Workbench → Webhooks
   → **Create new destination** when it offers that version, otherwise the
   API ([[#API version]]).
2. URL:
   - dev — `https://api.cire.<DEV_DOMAIN>/api/stripe/platform-webhook` (`stripe_platform_webhook_url` in the run summary)
   - production — `https://api.cireweddings.com/api/stripe/platform-webhook`
3. Events from: **Your account**. Not connected accounts.
4. Subscribe to exactly four:

   | Event | What it does |
   |---|---|
   | `checkout.session.completed` | **raises the wedding's tier** and writes the `platform_sales` row, or refunds a payment that cannot upgrade the wedding |
   | `checkout.session.expired` | closes the pending purchase so the tier can be bought again |
   | `checkout.session.async_payment_failed` | the same, for a debit that bounced |
   | `refund.failed` | marks an automatic refund the bank returned `refund_failed`, and logs it for a person |

5. Copy **that** endpoint's secret — not the Connect one — and set it the same
   way. On dev:

   ```bash
   printf '%s' "$SECRET" | gh secret set STRIPE_PLATFORM_WEBHOOK_SECRET --env dev --repo englishstreetventures/osn
   ```

   On production, in the same order as the Connect secret: the inventory row
   first, then
   `bunx wrangler secret put STRIPE_PLATFORM_WEBHOOK_SECRET --env production`.

The upgrade path also needs **three Prices**, or nothing is for sale: one
product per paid tier, each with a one-off Price, plus a second Price on the
Crimson product for a wedding upgrading from Gold. Test-mode Prices for dev,
live-mode for production; a test id in production fails at checkout. They are
ordinary vars: production's in `cire/api/wrangler.toml` under
`[env.production.vars]`, commented out until the Prices exist, and dev's in the
cire stack's declaration (`cire/infra/src/declaration.ts`), which sets none
until then:

```toml
STRIPE_UPGRADE_PRICE_GOLD              = "price_..."
STRIPE_UPGRADE_PRICE_CRIMSON           = "price_..."
STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD = "price_..."
```

Leave `CRIMSON_FROM_GOLD` unset and a Gold wedding is simply not offered
Crimson — never charged its full price a second time. Which Price sells which
move is in [[cire-upgrades]] §Pricing.

cire-api refunds an upgrade payment it cannot grant (`POST /v1/refunds`, as the
platform), with the same `STRIPE_SECRET_KEY`. A standard secret key may do so
already. A restricted key needs, on the platform account, **Checkout Sessions:
write** (create, read and expire a session), **PaymentIntents: read** and
**Charges: read** (the reconciliation reads a session with its payment and
charge expanded), and **Refunds: write** (refund, and list a payment's refunds).
Without them each call is refused, the session probe answers 409 `processing`
to a press of Upgrade, and a refund waits for a person; the logs carry Stripe's
status and code ([[cire-upgrades#The refund]]). Turn on **Refunds** under Settings, Customer emails,
too: Stripe's receipt is the only notice a couple who deleted their
wedding gets.

## After either secret changes

On dev, the **Deploy** run that uploads the new value is the redeploy. On
production, treat `wrangler secret put` as not reaching warm isolates: the old
value may keep serving until cire-api deploys again. To deploy it now, dispatch
Production release with `force` and `surfaces: cire_api`, which uploads the cire
stack's Workers again ([[production-deploy#5.9 Setting a production secret 🔑]]).

Both secret names are already in cire-api's inventory rows, so the build has
compiled the routes they mount and a new value needs no code change. A secret
under a new name goes into the inventory and ships in a release before
`wrangler secret put`: the build compiles only the routes a listed secret mounts
([[backend-patterns#Elysia AOT build on Workers]]).

---

## Local development

One `stripe listen` covers both endpoints, with two different flags:

```bash
stripe listen --forward-connect-to localhost:8787/api/stripe/webhook \
              --forward-to         localhost:8787/api/stripe/platform-webhook
```

`--forward-connect-to` carries events that happened on a connected account —
the gifts. `--forward-to` carries the platform's own — the upgrades. They are
two flags because they carry two different things, not two spellings of one.

It prints **one** signing secret for everything it forwards, so locally both
secrets take the same value:

```bash
STRIPE_SECRET_KEY=sk_test_… \
STRIPE_WEBHOOK_SECRET=whsec_… STRIPE_PLATFORM_WEBHOOK_SECRET=whsec_… \
STRIPE_UPGRADE_PRICE_GOLD=price_… STRIPE_UPGRADE_PRICE_CRIMSON=price_… \
STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD=price_… \
  bun run --cwd cire/api dev:app
```

Two secrets holding one value is a **local-only** property. Deployed tiers have
two dashboard endpoints and two different secrets, and that difference is what
the wrong-secret test pins — so a change that only ever ran locally can still
be wrong in dev.

Fire one by hand without touching a card, to check the route is mounted and the
signature verifies:

```bash
stripe trigger checkout.session.completed
```

It will not settle anything real — the handlers find no row for the session id
Stripe invents — but a 200 in `stripe listen`'s output proves mounting and
signature. A 400 there is a secret mismatch; a 404 means the route is not
mounted, so the secret is unset.

A nightly job does the same against a Stripe sandbox, end to end: a guest's
gift opened by cire-api, paid with a test card, its event forwarded by
`stripe listen` to the Connect webhook, and the gift settled
([[testing-patterns#A gift against Stripe's test mode]]).

---

## Verify a deployed tier

Work down this list; each step rules out the failure the next one would
otherwise be blamed for. The commands below check dev: `<D>` is the `dev`
Environment's `DEV_DOMAIN`, and every `wrangler` command needs the dev account's
credentials exported as `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
([[dev-environment]] §7). On dev the cire stack uploads the Stripe secrets from
the `dev` Environment, so set or rotate one there and dispatch **Deploy**.

**1. The routes exist.** An unmounted route 404s, and a mounted one refuses an
unsigned body with a 400. That difference is the whole check:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  https://api.cire.<D>/api/stripe/platform-webhook -d '{}'
# 400 ⇒ mounted, signature refused (correct)
# 404 ⇒ STRIPE_PLATFORM_WEBHOOK_SECRET is unset, or the deploy has not cycled
```

**2. Watch the Worker while you test.** The deliveries and the refusals both
show here, and this is the first thing to read rather than the last:

```bash
bunx wrangler tail cire-api-dev --format pretty
```

**3. Buy something.** As a wedding **owner** on Ivory, open a locked module's
nav row → **Upgrade to Gold** → pay with a Stripe test card
(`4242 4242 4242 4242`, any future expiry and CVC) → you should land back in
the portal with a toast naming Gold, and the wedding's Gold modules open. Then buy Crimson from the Vendors row:
the dialog should read **Upgrade from Gold** at the from-Gold Price.

**4. Prove it was the webhook that granted it, not the browser.** The return
from Stripe only polls; nothing in the query string can grant. So check the
rows:

```bash
bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT id, tier, tier_source, tier_granted_by FROM weddings WHERE tier_source = 'purchase'"

bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT id, entitlement, from_tier, status, checkout_session_id, price_amount_minor, amount_minor, currency FROM wedding_upgrade_purchases ORDER BY created_at DESC LIMIT 5"

bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT purchase_id, entitlement, amount_minor, currency FROM platform_sales ORDER BY settled_at DESC LIMIT 5"
```

A purchase stuck at `pending` with a real `checkout_session_id` is the
signature that the endpoint is wrong, mis-keyed or unmounted — the money was
taken and nothing granted yet. The daily reconciliation settles it once its
session is a day old, but the endpoint still needs fixing; it is also what the
observability gap measures: `cire.upgrade.checkout.started` without a matching
`cire.upgrade.purchase.settled`. A purchase at `refunding` or `refund_failed` is
the other state worth alerting on: money cire owes back ([[cire-upgrades]]).

**5. Read the delivery log.** Workbench → Webhooks → the endpoint → recent
deliveries. A 400 there names the secret; a 404 names the mounting; a timeout
names the handler. Stripe gives a webhook handler twenty seconds.

**6. For gifts, the same shape.** A contribution that stays `pending` after a
successful test payment means the Connect endpoint is missing, scoped to the
platform by mistake, or holding the wrong secret:

```bash
bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT id, status, stripe_payment_intent_id, stripe_account_id FROM registry_contributions ORDER BY created_at DESC LIMIT 5"
```

---

## How each failure looks

| Symptom | Cause |
|---|---|
| Endpoint 404s, nothing is delivered | its signing secret is unset, so the route is not mounted |
| Guests see no money option though the couple's settings take money | `STRIPE_WEBHOOK_SECRET` is unset or blank beside a `STRIPE_SECRET_KEY`; the Worker logs `money gifts disabled: …` when it builds the app. Set the secret, then deploy |
| Every delivery 400s in the dashboard | wrong secret — most often the other endpoint's |
| Gifts settle, upgrades never do | the platform endpoint is missing at Stripe or scoped to connected accounts, or `STRIPE_PLATFORM_WEBHOOK_SECRET` holds a wrong value other than the Connect one, which nothing can tell from a right one when the app is built (with the secret unset or equal to the Connect one, no tier is sold at all) |
| Upgrades settle, gifts never do | the Connect endpoint is missing at Stripe or scoped to the platform, while its secret is set (with the secret unset, guests are offered no money gift at all) |
| Upgrade endpoint 200s but grants nothing | the delivery carried `event.account` — a Connect event reached the platform route, which refuses it by design. Or the body's `outcome` says why: `auto_refunded` (the payment could not upgrade the wedding and was refunded: the `upgrade settle refunding a payment it cannot grant` log names the reason), `refund_failed` (that refund was refused; the daily reconciliation asks again), `refunded` (a person refunded the purchase), `unknown` (no such purchase, or a session the purchase does not hold — not cire's checkout) |
| Every automatic refund comes back `refund_failed` | the key cannot refund: a restricted key without Refunds: write. The `upgrade refund failed` log carries Stripe's code |
| Every press of Upgrade answers 409 `processing` after a first checkout, or the reconciliation never settles a lost webhook | the key cannot read a session: a restricted key without Checkout Sessions, PaymentIntents or Charges read. `upgrade session probe failed` carries Stripe's status and code |
| Dialog says upgrades are not available | `STRIPE_PLATFORM_WEBHOOK_SECRET` is unset or blank, or on a deployed tier the same value as `STRIPE_WEBHOOK_SECRET`, so no upgrade route is mounted; the Worker logs `upgrades disabled: …` when it builds the app (for an unset one, if a Price is set). Set the platform endpoint's own secret, then deploy. Or no `STRIPE_UPGRADE_PRICE_*` for that move in this tier — for a Gold wedding buying Crimson, `STRIPE_UPGRADE_PRICE_CRIMSON_FROM_GOLD`. Absent configuration never means free |
| Checkout 404s | the same, from the session route: `{ "error": "Not found" }` when the route is not mounted, `not_purchasable` when the move has no Price |
| Secret changed and nothing changed | warm isolates. Redeploy |

---

## Related

- [[cire-upgrades]] — the upgrade purchase lifecycle, the double-charge guard, retention
- [[cire-registry]] — gifts, Connect onboarding, the seven gift events in context
- [[cire-entitlements]] — what each tier unlocks
- [[production-deploy]] §3.8, §3.9 — where these sit in the deploy checklist
- [[dev-environment]] — what the dev tier is and how a merge reaches it
- [[subprocessors]] — Stripe's standing as a processor
