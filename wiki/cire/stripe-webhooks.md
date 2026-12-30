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
last-reviewed: 2026-12-30
---

# Stripe webhooks (cire-api)

`cire-api` registers **one** Stripe webhook endpoint, for gifts, and it is
scoped to connected accounts:

| | Gifts |
|---|---|
| Path | `/api/stripe/webhook` |
| Stripe scope | **Connected accounts** |
| Merchant of record | the couple |
| Charge type | direct, on the couple's account |
| Signing secret | `STRIPE_WEBHOOK_SECRET` |
| `event.account` | always present |
| Unset or blank secret ⇒ | route not mounted, and guests are offered no money gift |
| System page | [[cire-registry]] |

Wedding upgrades are sold by Cire's billing Worker, on its own Stripe account
and its own endpoint ([[cire-billing]], [[cire-upgrades#Buying through the billing Worker]]).
Cire's own Stripe account sells nothing and needs no endpoint: cire-api mounts
no `/api/stripe/platform-webhook` and reads no `STRIPE_PLATFORM_WEBHOOK_SECRET`.
Production's secret inventory forbids that name, and a release refuses
cire-api while it is set ([[production-deploy]]).

A Stripe endpoint is scoped to your own account or to connected accounts, and
an event that happens on a couple's account is never delivered to one scoped
to yours. An endpoint at the gift URL scoped to your account therefore hears
no gift, and the route refuses any event without `event.account` that does
reach it.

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

The handler reads the same event types, fields and refusal codes in every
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
  `connect=true` scopes the endpoint to connected accounts.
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
Recreate section, then [[#After the secret changes]]), and only then delete
the old endpoint. Until that deploy, the new endpoint's deliveries fail their
signature check and Stripe retries them; after it, the old one's do. Each
event goes to both, and every handler already takes a repeat, since Stripe
delivers each event at least once. No event is lost as long as the deploy
finishes within Stripe's retry window for the new endpoint's first
deliveries, and the old endpoint is deleted only after that deploy has
finished. A repeat can arrive hours after a later event for the same gift: a
late `charge.dispute.created` after a won dispute's close leaves the gift
`succeeded`, as long as cire recorded the win and can read the late event's
`created` ([[cire-registry#Giving money (built)]]).

The nightly Stripe test-mode run needs its sandbox's default version to equal
the pin ([[testing-patterns#A gift against Stripe's test mode]]).

**Before moving the pin past dahlia**, read Stripe's changelog for every
version in between, as for this one, against each call in
[`cire/api/src/services/stripe.ts`](../../cire/api/src/services/stripe.ts) and
[`cire/api/src/services/stripe-connect-oauth.ts`](../../cire/api/src/services/stripe-connect-oauth.ts).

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
   | `charge.dispute.created` | a guest's bank pulled a gift back, or asked about it (an inquiry) |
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

## What the secret key must be allowed to do

Every call cire-api makes to Stripe uses the tier's `STRIPE_SECRET_KEY`. A
standard secret key may make them all. A restricted key needs, on the platform
account, Connect permissions for these, or Stripe refuses each call it cannot
make:

| Call | For |
| --- | --- |
| `POST /v1/accounts`, `GET /v1/accounts/{id}`, `POST /v1/account_links` | Express accounts: create one, read its capabilities, send the couple to onboarding |
| `POST /v1/checkout/sessions`, `GET /v1/checkout/sessions/{id}`, on a connected account | A guest's gift: open its page, and hand back an open one |
| `POST /oauth/token`, `POST /oauth/deauthorize` | Standard accounts: connect one, and hand it back ([[#Turn on Connect OAuth]]) |

## After the secret changes

On dev, the **Deploy** run that uploads the new value is the redeploy. On
production, treat `wrangler secret put` as not reaching warm isolates: the old
value may keep serving until cire-api deploys again. To deploy it now, dispatch
Production release with `force` and `surfaces: cire_api`, which uploads the cire
stack's Workers again ([[production-deploy#5.9 Setting a production secret 🔑]]).

`STRIPE_WEBHOOK_SECRET` is already in cire-api's inventory rows, so the build
has compiled the route it mounts and a new value needs no code change. A secret
under a new name goes into the inventory and ships in a release before
`wrangler secret put`: the build compiles only the routes a listed secret mounts
([[backend-patterns#Elysia AOT build on Workers]]).

---

## Local development

`stripe listen` forwards the events that happen on connected accounts to the
gift webhook:

```bash
stripe listen --forward-connect-to localhost:8787/api/stripe/webhook
```

`--forward-connect-to` carries only events on a connected account — the gifts.
It prints a signing secret for what it forwards; give that to cire-api:

```bash
STRIPE_SECRET_KEY=sk_test_… STRIPE_WEBHOOK_SECRET=whsec_… \
  bun run --cwd cire/api dev:app
```

Fire one by hand without touching a card, on a test connected account, to check
the route is mounted and the signature verifies:

```bash
stripe trigger checkout.session.completed --stripe-account acct_…
```

It will not settle anything real — the handler finds no row for the session id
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

**1. The route exists.** An unmounted route 404s, and a mounted one refuses an
unsigned body with a 400. That difference is the whole check:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  https://api.cire.<D>/api/stripe/webhook -d '{}'
# 400 ⇒ mounted, signature refused (correct)
# 404 ⇒ STRIPE_WEBHOOK_SECRET is unset, or the deploy has not cycled
```

**2. Watch the Worker while you test.** The deliveries and the refusals both
show here, and this is the first thing to read rather than the last:

```bash
bunx wrangler tail cire-api-dev --format pretty
```

**3. Buy something.** A purchase now goes through the billing Worker, not this
endpoint. As a wedding **owner** on Ivory, open a locked module's nav row,
press **Upgrade to Gold**, and pay with a Stripe test card (`4242 4242 4242 4242`, any
future expiry and CVC). You should land back in the portal with a toast naming
Gold, and the wedding's Gold modules open. Then buy Crimson from the card
on Vendors › My vendors, or from the rail footer's Upgrade: the dialog should
read **Upgrade from Gold** at 50.00. Its rows read
`billing_shape = 'billing_worker'`; the Worker's purchase change settled them
([[cire-upgrades#Settling a purchase the billing Worker holds]]).

**4. Prove the browser granted nothing.** The return from Stripe only polls;
nothing in the query string can grant. So check the rows:

```bash
bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT id, tier, tier_source, tier_granted_by FROM weddings WHERE tier_source = 'purchase'"

bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT id, entitlement, from_tier, status, checkout_session_id, price_amount_minor, amount_minor, currency FROM wedding_upgrade_purchases ORDER BY created_at DESC LIMIT 5"

bunx wrangler d1 execute cire-db-dev --remote --command \
  "SELECT purchase_id, entitlement, amount_minor, currency FROM platform_sales ORDER BY settled_at DESC LIMIT 5"
```

A purchase stuck at `pending` after a paid page means the billing Worker's
change has not reached cire-api: its webhook at billing's Stripe account, or
the queue to cire-api ([[cire-billing]]). The portal's return poll settles it
while the organiser waits; the gap is what
`cire.upgrade.checkout.started` without a matching
`cire.upgrade.purchase.settled` measures. A purchase at `refunding` or
`refund_failed` is the other state worth alerting on: money cire owes back
([[cire-upgrades]]).

**5. For gifts, read the delivery log.** Workbench → Webhooks → the endpoint →
recent deliveries. A 400 there names the secret; a 404 names the mounting; a
timeout names the handler. Stripe gives a webhook handler twenty seconds. A
contribution that stays `pending` after a successful test payment means the
Connect endpoint is missing, scoped to your own account by mistake, or holding
the wrong secret:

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
| Every delivery 400s in the dashboard | wrong secret: `STRIPE_WEBHOOK_SECRET` is not this endpoint's |
| Gifts never settle, the secret set | the Connect endpoint is missing at Stripe or scoped to your own account (with the secret unset, guests are offered no money gift at all) |
| Upgrades never settle | not this endpoint: the billing Worker's webhook or its queue to cire-api ([[cire-billing]], [[cire-upgrades#Settling a purchase the billing Worker holds]]) |
| Every press of Upgrade on one wedding answers 409 `processing`, with `upgrade start held by a purchase on Cire's own Stripe account` in the logs | a purchase from before the billing Worker holds the wedding; a person closes it ([[cire-upgrades#Old rows]]) |
| Dialog says upgrades are not available | the tier has no `BILLING` binding (production), or `WEDDING_UPGRADES_ENABLED` is not `"true"`, or the billing Worker lists the move's product as unavailable or refuses purchases (`BILLING_PURCHASE_ENABLED`) ([[cire-upgrades#Buying through the billing Worker]]). Absent configuration never means free |
| Checkout 404s | the same, from the session route: `{ "error": "Not found" }` when the route is not mounted, `not_purchasable` when the move is not for sale; `BILLING_PURCHASE_RETURN_ORIGINS does not hold the portal origin` in the logs means the Worker refused the return URL |
| Secret changed and nothing changed | warm isolates. Redeploy |

---

## Related

- [[cire-upgrades]] — the upgrade purchase lifecycle, the double-charge guard, retention
- [[cire-registry]] — gifts, Connect onboarding, the seven gift events in context
- [[cire-entitlements]] — what each tier unlocks
- [[production-deploy]] §3.8, §3.9 — where these sit in the deploy checklist
- [[dev-environment]] — what the dev tier is and how a merge reaches it
- [[subprocessors]] — Stripe's standing as a processor
