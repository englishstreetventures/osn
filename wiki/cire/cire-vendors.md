---
title: Vendors — directory, CRM, and email-verification claim
tags: [systems, cire, vendors, phase2]
related:
  - "[[cire-auth]]"
  - "[[cire-budget]]"
  - "[[cire-checklist-tasks]]"
  - "[[access-control]]"
  - "[[cire-billing]]"
  - "[[cire-vendor-billing]]"
  - "[[cire-package-price-laws]]"
  - "[[toast]]"
last-reviewed: 2026-12-30
---
# Vendors — directory, CRM, and email-verification claim

> **Tier gate:** every plan can browse the directory (`GET /api/organiser/weddings/:weddingId/directory`, and a listing's `contact`, `availability` and `reach`) and write to vendors (`/api/organiser/weddings/:weddingId/enquiries/*`). The couple's own vendor list is part of the **Crimson** plan tier (`weddingTier(db, "crimson")`): the Vendor CRM routes (`…/vendors/*`), adding a listing to it (`POST …/directory/:directoryVendorId/add`), putting an enquiry's quote in the budget (`POST …/enquiries/:id/add-to-budget`) and naming a vendor on a budget line. Requests to those from a wedding below it receive `402 { "error": "payment_required", "tier": "crimson" }`. The gate sits after the role check — see [[cire-entitlements]]. A host can buy Crimson from the portal, at an upgrade-from-Gold price when the wedding is on Gold; see [[cire-upgrades]]. What holds enquiries on every plan is a daily limit: [[#How many enquiries a wedding may send]].

The Vendors slice introduces a **three-tier principal model** (guests / organisers / vendors), a wedding-scoped **Vendor CRM** for organisers, a global **directory** of vendor profiles, and an **email-verification claim flow** that lets a vendor bind their directory listing to their OSN org. It landed in two slices — the backend foundation, CRM and claim backend first, then the `vendor.cireweddings.com` portal app (`cire/vendor`) with its CORS allowlist entry and deploy job. **Both are in**: `cire/vendor` builds in `.github/workflows/production-release.yml`'s `sites` job (dev: `deploy.yml`), and `vendor.cireweddings.com` sits in cire-api's `WEB_ORIGIN` allowlist. The portal is `worker` in `shared/infra/src/production-sites.ts`: the cire stack deploys it to the `cire-vendor` Worker, which holds `vendor.cireweddings.com` since release 42329249886 (2026-11-07) moved the domain off the `cire-vendor` Pages project ([[infrastructure-as-code#Production sites]], [[production-deploy#5.7 Rolling a site back 🔑]]).

---

## Database — nine tables

The schema lives in [`cire/db/src/schema.ts`](../../cire/db/src/schema.ts). The enquiries' own table, `vendor_enquiries`, is in [[cire#Vendor enquiries (S4)]].

### `directory_vendors`

Global directory of vendors. One row per vendor business (not per wedding). A vendor creates their own from the portal, or an organiser seeds a draft one from a CRM row (see the claim flow below).

| Column | Notes |
|---|---|
| `id` | `text PRIMARY KEY` — `dv_<uuid>` |
| `owner_org_id` | OSN org id (`org_*`) that owns the listing; null until claimed. Unique (`directory_vendors_owner_uniq`); any number of rows may be null |
| `name` | Business display name |
| `description` | Free-text bio |
| `email`, `phone` | Contact details (sole-trader PII — see compliance) |
| `website`, `instagram`, `location_text` | Optional public details |
| `price_band`, `price_min_minor`, `price_max_minor` | Optional price guide |
| `listed` | `'draft'` (seeded, not browsable) or `'live'`; defaults to `'draft'`. The triggers `directory_vendors_listed_value` and `directory_vendors_listed_value_update` refuse any other value on insert and update. A row already holding another value can still be read, and written in its other columns |
| `lead_forward_email` | Where a new enquiry to an unclaimed listing goes when the listing has no `email`. Nothing in cire-api or the portal writes it — `UpsertListingBody` has no such field — so it is null unless set by hand (englishstreetventures/osn#1622) |
| `claimed_by_profile_id` | The OSN profile that claimed the listing. It records who claimed and decides nothing else: whether an enquiry opens a chat, and who may reply in it, go by `owner_org_id` ([[#Enquiry conversations]]). Null until an operator confirms the claim; only that confirm writes it, so a listing the vendor creates in the portal never has one. Deleting the claimant's Musubi account clears it |
| `review_org_id`, `review_profile_id`, `review_requested_at` | A redeemed claim waiting for an operator: the org and profile that redeemed it, and when. Null when no claim waits. `review_org_id` is unique (`directory_vendors_review_org_uniq`), so an org holds at most one pending claim |
| `created_at`, `updated_at` | Timestamps (second precision) |

### `directory_vendor_categories`

The service categories a listing offers, many per listing: `(directory_vendor_id, category)` is the primary key, and `directory_vendor_id` cascades on delete. `category` is one of the keys in [`cire/api/src/lib/service-categories.ts`](../../cire/api/src/lib/service-categories.ts). The vendor portal keeps its own copy of the list in `cire/vendor/src/lib/service-categories.ts`; change the two together, by hand.

### `directory_vendor_photos`

The photos of a listing, at most 12. The routes that write them, and what is stored, are in [[#Photos and packages]].

| Column | Notes |
|---|---|
| `id` | `text PRIMARY KEY` — `dvp_<uuid>` |
| `directory_vendor_id` | Foreign key to `directory_vendors.id`, cascades on delete |
| `image_key`, `card_image_key` | The two stored sizes in `cire-assets`, at most 1,600 and 800 pixels wide. Each is unique. No answer carries a key |
| `alt_text` | What the vendor says the photo shows, up to 200 characters; empty until it says |
| `position` | Its place, ties broken by `id`. The first photo is the cover |
| `created_at` | Timestamp |

### `directory_vendor_packages`

What a listing sells, at most 6.

| Column | Notes |
|---|---|
| `id` | `text PRIMARY KEY` — `dvk_<uuid>`, new at every save |
| `directory_vendor_id` | Foreign key to `directory_vendors.id`, cascades on delete |
| `name`, `description` | The vendor's words; the description may be null |
| `price_minor`, `currency`, `price_kind` | The price in the currency's minor units, its ISO code, and `from`, `per_person` or `fixed`. All three are set or all are null, by a CHECK: a package with no price has none of them |
| `position` | Its place, unique within the listing |

### `vendor_photo_transforms`

How many Cloudflare Images transformations listing photos have used this month: `(period, org_id)` is the primary key, `period` is `YYYY-MM` in UTC, and `used` is the count. The next charge in a new month deletes the older months' rows. It names an organisation and no person.

### `vendor_availability`

What a vendor says of each day: `(directory_vendor_id, date)` is the primary key, `directory_vendor_id` cascades on delete, `date` is `YYYY-MM-DD`, and `status` is one of `VENDOR_AVAILABILITY_STATUSES`: `available`, `tentative`, `booked` or `blocked`. A day with no row is unknown, never unavailable. See [[#Availability]].

### `vendors`

Wedding-scoped vendor CRM rows. Each is an organiser's record of a vendor they are researching or have booked for **a specific wedding**. Linked to `directory_vendors` through `directory_vendor_id`, which is null for a vendor added by hand.

| Column | Notes |
|---|---|
| `id` | `text PRIMARY KEY` — `ven_<uuid>` |
| `wedding_id` | FK → `weddings.id`, cascades on delete |
| `directory_vendor_id` | Nullable, no FK. At most one row per `(wedding_id, directory_vendor_id)` — the partial unique index `vendors_wedding_directory_uniq` |
| `name` | Organiser's label (may differ from the directory name) |
| `category` | Service category |
| `status` | `researching`, `contacted`, `quoted`, `booked` or `declined` (`VENDOR_STATUSES` in `cire/db/src/schema.ts`). The triggers `vendors_status_stage` and `vendors_status_stage_update` refuse any other value on insert and update |
| `contact_name`, `email`, `phone` | Contact details (sole-trader PII) |
| `notes` | Organiser free text |
| `quoted_minor` | The vendor's quote, in minor units of `weddings.currency` ([[cire-budget#Money]]). Set by the organiser's add and edit forms, or by the vendor's quote on an enquiry ([[cire#Vendor enquiries (S4)]]); the last to write wins. The organiser's edit leaves the enquiry's own `quoted_minor` as the vendor sent it, and no write here touches a linked budget line's quote ([[cire-budget#A line's vendor]]) |
| `sort_order` | Position within its `(wedding_id, status)` group; `vendors_wedding_status_idx (wedding_id, status, sort_order)` serves the board order and the "append to the end of the group" read |
| `created_at`, `updated_at` | Timestamps |

### `vendor_claims`

Claim tokens. Minting one records the target email and the SHA-256 hash of a 256-bit token; the vendor consumes it through the portal, binding the listing to their OSN org.

| Column | Notes |
|---|---|
| `id` | `text PRIMARY KEY` — `clm_<uuid>` |
| `directory_vendor_id` | FK → `directory_vendors.id`, cascades on delete |
| `token_hash` | SHA-256 hash of the raw token, unique (the raw token is never stored) |
| `email` | Address the claim was sent to (sole-trader PII) |
| `created_at` | Timestamp |
| `expires_at` | 7 days after minting, or 1970-01-01T00:00:00Z once an organiser has changed the address the invite goes to |
| `consumed_at` | Null until consumed; a token is live while this is null and `expires_at` is in the future |

### `vendor_enquiry_sends`

When a wedding last opened a new enquiry to a listing, and when that listing was last emailed about it. [[#How many enquiries a wedding may send]] reads it, for one wedding and across the weddings one person made. It holds no person: who made a wedding is read from `wedding_hosts`.

| Column | Notes |
|---|---|
| `wedding_id` | FK → `weddings.id`, cascades on delete |
| `directory_vendor_id` | The listing. No FK, so the row outlives the listing, the couple's CRM row and the enquiry. With `wedding_id` it is the primary key: one row for each wedding and listing |
| `opened_at` | When the last new enquiry opened, in whole seconds. `vendor_enquiry_sends_wedding_opened_idx (wedding_id, opened_at)` serves the count of a day's enquiries |
| `email_at` | When cire-api last set out to email the listing about it. Null when no email has gone, or when the mail service refused the last one |

No scheduled job deletes a row. The wedding's next new enquiry deletes those of its rows that limit nothing any more, and the rest go with the wedding.

---

## Three principals

| | Guest | Organiser | Vendor |
|---|---|---|---|
| Credential | Claim-code → `cire_session` cookie | OSN sign-in via OIDC → `cire_org_session` cookie | Same `cire_org_session` cookie **+ OSN org membership** |
| Token | Opaque 256-bit session (hashed at rest) | Opaque 256-bit session (hashed at rest), row carries the `usr_*` profile id | Same session; org membership resolved over ARC |
| Routes gated | `/api/rsvp` | `/api/organiser/*` | `/api/vendor/*` |
| Middleware | `sessionAuth()` | `osnAuth()` + `weddingOwner/Editor/Member()` | `osnAuth()` + inline org-member check |
| Source of identity | `families.public_id` claim code | OSN account / profile | OSN account + OSN org (`org_*`) |

Guests and the guest cookie path are unchanged (see [[cire-auth]] §Guest path). Vendors are the third principal, and since 2026-07-27 they share the organiser credential: `osnAuth()` reads the `cire_org_session` cookie first and falls back to an `Authorization: Bearer` OSN access token for callers that are not this browser (`cire/api/src/middleware/osn-auth.ts`). Everything downstream still keys on the `usr_*` profile id, so the role gates and ARC bridges did not move.

---

## Vendor principal — OSN org membership via ARC

Each handler under `/api/vendor` that acts for an org checks the caller itself; no middleware does it for them. After `osnAuth()` has given the caller's profile id (401 without one), the handler asks `@osn/api` for that profile's role over ARC: `GET /organisations/internal/membership?orgId=&profileId=` (scope `org:read`), which has 5 seconds to answer. The org comes from the path, from the body for a claim, and from the listing's `owner_org_id` for an enquiry.

| The caller | Is answered |
|---|---|
| an admin of the org | everything |
| a member who is not an admin | the listing, the calendar, billing and the enquiries to read; the calendar to mark; replies and quotes to send. 403 `forbidden` on saving or deleting the listing, changing its photos, consuming a claim, checkout and the customer portal |
| anyone else | 403 `not_org_member` on the listing, photo, claim, availability and billing routes; 404 `enquiry_not_found` on an enquiry, so its id tells nothing |

While osn-api cannot be reached or does not answer in time, nobody can be shown to be a member, so every caller is answered as "anyone else", and nothing is written. `GET /api/vendor/orgs` and the enquiry inbox ask for the caller's whole list of orgs instead, and answer an empty list.

**Scope:** `org:read` — resolves org membership without exposing the org's full member list. cire-api's ARC registration at osn-api must hold this scope with every other one cire-api signs with; on production the production operator workflow sets them ([[production-deploy#6.2 Register cire's ARC public key with osn-api]]).

**ARC bridge pattern:** identical to the existing `graph:read` / `graph:resolve-account` bridges (co-host handle resolution, guest account-linking). Key-optional and fail-closed: with no ARC key every caller is refused as above, never let through.

**One listing per org / many categories per listing:** an org owns at most one directory listing, counting a claim it is waiting on. `directory_vendors.owner_org_id` and `review_org_id` each carry a unique index, so a second listing for the same org fails at the database, and `consumeClaim` refuses a claim into an org that already owns a listing or waits on one (409 `org_has_listing`) before it spends the token. `getListingByOrg` relies on this. `upsertListingForOrg` saves the listing, its categories and its packages in one batch: an insert that becomes an update when the org owns a listing, then the categories replaced, and the packages too when the body holds `packages`. While the org waits on a claim, each statement of the batch matches nothing, so the save writes nothing and answers 409 `listing_awaiting_confirmation`, even for an org that also owns a listing. Such an org cannot end that state itself: confirm refuses an org that owns a listing, so the operator rejects the claim. Deleting the claimant's OSN account also clears it. A category named twice in one save is stored once. Two saves at once leave one listing, holding the later save whole. An org wanting separate listings per line of business (photo vs video) uses a second OSN org. `directory_vendor_categories` holds many service categories per listing.

---

## Email-verification claim flow

The claim flow lets an organiser assert "this CRM entry is the same business as that directory listing" and lets the vendor ask for the listing by clicking a link sent to the business email. The organiser chooses that address, so a redeemed link proves control of an inbox and nothing more. It never binds the listing by itself: the claim waits for an operator, who confirms or rejects it ([[#Operator review of claims]]).

### Step-by-step

1. **Organiser seeds the directory.** `POST /api/organiser/weddings/:weddingId/vendors/:vendorId/list-in-directory` (`weddingEditor()`-gated). cire-api (`directoryService.seedFromCrm`):
   - Links the CRM row to a new listing id with an `UPDATE` that matches only while the row's `directory_vendor_id` is null. In the same batch it inserts the `listed = 'draft'` `directory_vendors` row from the request body, its categories, and a `vendor_claims` row holding the SHA-256 hash of a 256-bit token with a 7-day expiry. Each insert selects from the CRM row linked to that new id, so when the `UPDATE` matches nothing, nothing is written. A batch commits whole or not at all ([[d1-limits]]).
   - Answers 404 `vendor_not_found` when the wedding has no such vendor, and 409 `vendor_has_listing` when the vendor has a listing, which one added from the directory does too. Of two requests at once, one lists the vendor and the other gets the 409. Neither refusal sends an email.

2. **The claim link goes to the vendor by email only.** cire-api sends the `@shared/email` `vendor-claim-invite` template, carrying `/claim/?token=<raw>`, to the address the organiser entered. The response never carries the link. Nothing checks that the address belongs to the vendor, so a claim proves control of that inbox and nothing more. The response is `{ directoryVendorId, invited }`, and the portal says "we emailed <address>" or, when `invited` is false, warns that the invite did not send. The organiser can send the invite again until the vendor claims the listing ([[#Sending the invite again]]). A couple's enquiry to a listing that is `live` and unclaimed mints a further token and emails it to the listing address (`issueClaimForListing`), so a listing can hold several live tokens at once.

3. **Vendor consumes the claim.** The vendor navigates to `vendor.cireweddings.com/claim/?token=<raw>`, signs in with their OSN account, picks an OSN org they are an admin of (creating an org, if they have none, happens in the OSN app first — not the portal), and the portal calls `POST /api/vendor/claims/:token/consume` with the raw token in the path and `{ orgId }` in the body. cire-api:
   - **Refuses anyone who is not an admin of that org**: 403 `forbidden` for a member, 403 `not_org_member` for anyone else. The token stays unspent, so an admin can use the same link.
   - **Then burns the token, in one statement that carries every other check**: `UPDATE vendor_claims SET consumed_at = now WHERE token_hash = ? AND consumed_at IS NULL AND expires_at >= ? AND EXISTS (its listing, unowned and not pending) AND NOT EXISTS (a listing the picked org owns or waits on) RETURNING directory_vendor_id`. The hash is SHA-256 of the raw value presented. Of two concurrent requests, one changes the row and the other matches nothing. Expiry is compared to the millisecond: `expires_at` holds whole seconds, so the burn binds the ceiling of now.
   - **A burn that matches nothing spends nothing.** One read then names the refusal, checking in this order: a token that is unknown, consumed or expired, or a listing that is gone, claimed or already pending, fails `ClaimInvalid` (410); an org that owns or waits on a listing fails `OrgAlreadyHasListing` (409 `org_has_listing`), and the vendor can pick another org with the same token. A claim that passes every check by the time of that read changed in between, and fails `ClaimInvalid`. A failure after the burn leaves the token spent and the listing unbound, never bound with a reusable token.
   - **Then records the pending claim and burns the listing's other tokens**, in one batch. The write sets `review_org_id`, `review_profile_id` and `review_requested_at`, and matches only while `owner_org_id` and `review_org_id` are both null: a second token can never move a claim to another org. It leaves `owner_org_id`, `claimed_by_profile_id` and `listed` alone, so every reader that decides "claimed" on them — `enquiries.open`, the vendor enquiry org gate, browse — still treats the listing as unclaimed: it is not live, enquiries already waiting keep waiting, and none of them opens a chat. The second UPDATE spends every other live token for the listing. The row comes back from the write's `RETURNING`, read beside the listing's categories; a listing that has gone, been claimed or gone pending by then fails `ClaimInvalid`, with the token already spent. If the org gains a listing between the burn and the write, both UPDATEs match nothing, and if it gains a pending claim, the unique index stops the batch. Either way the claim fails `OrgAlreadyHasListing`, with this token spent and the listing's others still live. A claim is four statements over two round trips — the burn, then the batch's two writes beside the category read — and one the burn refuses is two (`directoryService.consumeClaim` in [`directory.ts`](../../cire/api/src/services/directory.ts)).
   - Logs `vendor claim awaiting operator review` with the listing id, and counts `cire.vendor_claim_review.events{event="requested"}`.
   - Returns the listing with `awaitingConfirmation: true`, which the portal carries to its editor so the editor need not fetch it again.

4. **The portal hands the listing to the editor.** The claim page writes the listing, with its contact details, to `sessionStorage` (`cire.vendor.claimed-listing`) and redirects to the dashboard at `/#/orgs/<id>`. The dashboard takes it off storage as the page loads, before anything renders and whether or not the vendor is signed in, and holds it in page memory for the first editor that opens; an editor opened for a different org drops it and fetches. The storage copy therefore lives for that one redirect. Code: `drainClaimedListing` and `takeSeededListing` in [`vendor-store.ts`](../../cire/vendor/src/lib/vendor-store.ts).

### Fail-soft email

The `vendor-claim-invite` email template (`shared/email/src/templates/vendor-claim.ts`) is sent with the claim link, a brief call-to-action, a link to the vendors' privacy notice (`VENDOR_NOTICE_URL` in [`vendor-email.ts`](../../cire/api/src/lib/vendor-email.ts)) and the mailbox that notice gives (`LEGAL_ENTITY.privacyEmail`). A failed send never fails the request: `sendClaimInviteEmail` logs it (`Effect.logWarning`) and resolves to `false`, and the endpoint returns 200 with `invited: false`. The organiser then sends the invite again, as below.

The claim page's preview (`GET /api/vendor/claims/:token`) returns 404 for a token that is spent or expired, or whose listing is gone, claimed or waiting on an operator.

### Sending the invite again

`POST /api/organiser/weddings/:weddingId/vendors/:vendorId/invite` takes `{ email }` and answers `{ invited }`. It mails a new link, good for 7 days, for the listing `list-in-directory` made. Use it when the first email failed, went to a wrong address or lapsed, or when an operator rejected the claim.

**When it may go.** One rule, `invitable` in [`vendor-invitable.ts`](../../cire/api/src/services/vendor-invitable.ts), serves the write and the vendor list:

- The listing is `draft`, with no owner, no claimant and no claim waiting for an operator.
- The CRM row is no younger than its listing (`vendors.created_at <= directory_vendors.created_at`). `list-in-directory` makes the listing after the vendor, and an add from the directory makes the vendor after the listing, so a wedding can't invite someone to a listing it did not make. Both times hold whole seconds, and a tie passes, since a vendor can be listed in the second it was added.

The write also refuses while one of the listing's links was used in the last 60 seconds. `consumeClaim` spends a link in one round trip and records the claim in the next, and an invite between the two would send a link that is already dead, and change the address the operator reads as evidence.

**What it writes**, in one batch (`directoryService.inviteAgain`), each statement carrying the rule above, and the first and last the daily limit too:

1. The listing takes the typed address, and the vendor's current name from the CRM row, which the email greets. The CRM row's own `email` stays as it was.
2. Links sent to another address, compared without case, expire at once: `expires_at` becomes 1970-01-01T00:00:00Z, so a claim that read the clock before the invite is refused too. A link that had already lapsed is left as it was. `consumed_at` stays null, since that column means a vendor used the link. Links to the same address keep working until they lapse, so a second send that fails loses nothing, and two co-hosts who send at once both send a link that works. A claim spends all of them.
3. The new link's hash is stored.

The email goes out after the batch commits.

| Answer | When |
|---|---|
| 404 `vendor_not_found` | The wedding has no such vendor |
| 409 `vendor_not_listed` | The vendor has no listing |
| 409 `vendor_not_invitable` | The rule above refuses it. The answer never says which part |
| 429 `invite_limit` | The listing holds 5 links made in the last 24 hours, the first one included (`MAX_INVITES_A_DAY`). With `addressChanged: true` when the listing took the address all the same |

A 404 or a 409 writes nothing, and no refusal sends anything. **At the daily limit a wrong address can still be corrected:** when the typed address is not the listing's, compared without case, the listing takes it and links sent to any other expire, but no new link is stored and no email goes. The 429 then carries `addressChanged: true`, and the invite can go to the new address once the limit lets it. The same address writes nothing.

The count is of the listing's `vendor_claims` rows, so a link whose email did not send counts. A failed answer can follow an email that arrived, so a failed send is counted like any other.

`GET …/vendors` carries `inviteEmail` on each vendor: the listing's address while the invite may go again, else null. It leaves out the 60 seconds and the daily count, and no other route answers it.

### Operator review of claims

While a claim waits, the listing is `draft` with no owner. The claimant's portal shows it with an "awaiting confirmation" chip and a note, and no form: `GET /api/vendor/orgs/:orgId/listing` returns it with `awaitingConfirmation: true`, and an admin's `PUT` answers 409 `listing_awaiting_confirmation`, since a save always puts a listing live. `issueClaimForListing` mints no further token for it, and a new enquiry to it answers 404.

**How the operator learns of it.** The daily cron (04:00 UTC) counts the claims still waiting. When any are, it logs `cire.claimReview: vendor claims awaiting operator review` with the count (Workers Logs, kept 7 days) and, on a deployed tier whose Worker has both `CIRE_OPS_EMAIL` and `RESEND_API_KEY`, emails that address one reminder (`vendor-claim-review-pending` in `@shared/email`). The email holds the count, the age in days of the oldest claim and the `list` command for the tier; no listing, claimant or contact detail. One email a day at most, so the reminder costs at most 31 sends a month against the Resend free plan's 100 a day and 3,000 a month (resend.com/pricing), which every cire email shares. A per-claim email was rejected: its sends grow with claims, and it would add a mail call to the request path. Each claim also writes a `logWarning` when redeemed. The metric `cire.vendor_claim_review.events` counts claims, hand-offs and reminders (`operator_alerted`, `operator_alert_error`), but cire's metrics export nothing on workerd yet ([[cire-workerd]]).

The same address receives the R2 orphan reconcilers' alerts (`r2-reconcile-alert`): at most three a day, and only while a reconciler is held or stopped or the tier has them disabled ([[backup-dr]]).

`CIRE_OPS_EMAIL` is a secret, not a `[vars]` entry, because the repository is public and the address is a person's. cire-api's production row in `shared/infra/src/secrets/inventory.ts` lists it as optional; the dev row does not list it ([[infrastructure-as-code#Secrets]]). Production secrets stay on the Worker, and no stack uploads one, so set it there ([[production-deploy#5.9 Setting a production secret 🔑]]):

```bash
cd cire/api
printf '%s' "$ADDRESS" | bunx wrangler secret put CIRE_OPS_EMAIL --env production
```

A warm isolate may keep the old value until cire-api deploys again, which a release does only when cire-api's code or declaration changed.

The dev Worker holds no `CIRE_OPS_EMAIL`: the cire stack uploads only the secrets the inventory declares, so dev sends no reminder.

Unset, no reminder is sent and the log line is the only signal.

**Confirm or reject** with `scripts/cire-vendor-claim-review.ts`. It runs SQL on the cire D1 through `wrangler d1 execute`, under the operator's own Cloudflare login, using the wrangler installed in `cire/api`. `--env` (`local`, `dev` or `production`) has no default, and confirm and reject are dry runs until `--apply`. `dev` reaches the dev account's databases by name through the API, so run it with that account's `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` exported, and only after `bun run --cwd shared/infra token:check -- --tier dev` (with `DEV_DOMAIN` set) exits 0 ([[infrastructure-as-code#Accounts]]):

The `--env production` runs are owner steps: an agent runs the script only with `--env local` or `--env dev` ([[agent-tooling#The guard hook]]).

```bash
bun scripts/cire-vendor-claim-review.ts list    --env production
bun scripts/cire-vendor-claim-review.ts confirm dv_… --env production          # dry run: checks, prints the SQL
bun scripts/cire-vendor-claim-review.ts confirm dv_… --env production --apply
bun scripts/cire-vendor-claim-review.ts reject  dv_… --env production --apply
```

- **Before confirming**, decide whether the claimant is the business. The script prints the listing's email and website (both typed by the organiser, so not proof on their own) and, from the OSN D1, the claimant organisation's name and handle, the claiming profile's handle and role, and the email on the claimant's OSN account, with a line saying whether that email's domain matches the listing's website or email. A match is not proof either: the organiser typed those domains, and a mail provider anyone can sign up to matches nothing. Check the claimant against contact details for the business that you find yourself, and contact it that way when in doubt. Every stored string is printed quoted, with control characters escaped.
- **Confirm** refuses a listing with no pending claim, one already owned, an org that already owns another listing, an org OSN does not have, and a profile that has left the org. It moves `review_org_id` and `review_profile_id` into `owner_org_id` and `claimed_by_profile_id` and sets `listed = 'live'`, in one UPDATE that repeats the checked state in its `WHERE`. From then on a new enquiry opens a chat as it is sent ([[#How a chat opens]]).
- **Reject** clears the `review_*` columns. The listing is unowned again, but nobody holds a link to it: the claim spent them all. While the listing is `live`, the next new enquiry mints one; for a `draft` one, the organiser sends the invite again ([[#Sending the invite again]]).
- **Record** each decision (listing id, confirm or reject, why) where the team keeps operator actions, per [[access-control#Internal admin actions on user data]].

Every value the script puts in SQL is checked against a strict id pattern first (`wrangler d1 execute --command` takes no bound parameters), and writes use `RETURNING`, so a claim that changed between the check and the write reports zero rows rather than half-applying. Tests run its SQL against SQLite built from the real cire and OSN migrations (`scripts/tests/cire-vendor-claim-review.test.ts`).

**The daily hand-off.** It hands over and emails no enquiry while a restore's stop stands or cannot be read (`restoreStopState`, [[backup-dr]]); it writes one log line, and still tells the operator of waiting claims. Two kinds of enquiry wait for a chat: one sent while nobody owned the listing, since the confirm is a raw UPDATE and runs no app code, and one Zap did not take as it was sent. The daily cron (04:00 UTC, `claimReviewService.sweep` in [`claim-review.ts`](../../cire/api/src/services/claim-review.ts)) hands them over: every open enquiry with `routing = 'thread'`, no chat and a `pending_body`, on a listing with an `owner_org_id`, gets its chat provisioned and its first message sent (`flushBufferedEnquiry` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts)). It leaves one whose listing may not be emailed yet for a later run, and takes one enquiry a run for each pair of sender and listing among the weddings that sender made ([[#How many enquiries a wedding may send]]). A waiting enquiry is delivered only for a sender who still has a profile and a seat on the wedding that may read enquiries: an owner's, an editor's or a viewer's, never a helper's. The run reads the seat with the enquiry, asks osn-api for the profiles of the senders who have one before it claims any hand-off, and holds the seat again in the claim. It leaves every other enquiry for a later run, with one warning. An enquiry whose sender has no such seat takes no place in the run's cap from one that has: the run considers up to five of them (`UNSEATED_READ`) beside its cap, in one statement whose two halves each walk the same index, sends those whose vendor takes email as an email within the cap, and moves the rest to the back. Each half reads up to 20 rows past its own number (`READ_PAST_CAP`), so that an enquiry which waits for another of its pair takes no place from anyone else's. **Before each thing it sends**, a chat, the first message in it or an email in place of either, the run reads that its own claim on the enquiry stands (`handoff_until` or `email_due_at` as it wrote it), and sends nothing when it does not, or when that read fails. Once the message is in the chat the vendor is emailed, unless the whole enquiry has already gone to them by email (`emailed_at`) or the listing has no address. The email with a claim link, sent while nobody owned the listing, does not set `emailed_at`, so that vendor gets this one too. The work is read from that state, not from a flag, so a failed hand-off stays buffered and is retried the next day. The queue is the partial index `vendor_enquiries_buffered_idx`, oldest `updated_at` first, and a failure bumps `updated_at`, so an enquiry that keeps failing moves to the back rather than holding every run's slots. A re-open of an email enquiry, by a second send or by the couple's move ([[cire-vendor-billing#Moving to a conversation]]), also hands it off, and only for a sender who still has such a seat and, when someone else asks for it, a profile (see [[cire-vendor-billing#The vendor gate]]); before provisioning, each writer claims the enquiry by setting `handoff_until` 15 minutes ahead, in one UPDATE that matches only an open thread with no chat and no claim held, so two writers never provision a chat for one enquiry. The run claims all its enquiries in one UPDATE, which returns each one's message, the chat an earlier attempt left and `emailed_at`; the hand-off and the email go by what it returned, not by what the run read before it. The record and the failure path clear the claim; one a crashed writer left runs out, and the next run hands the enquiry off.

A retry reuses the chat an earlier attempt provisioned:

1. **Chat.** Reuse `handoff_chat_id` when set; otherwise provision one, with the host who sent the enquiry as its only member.
2. **Send the buffered body**, unless the reused chat already holds a message. Only this send can reach that chat, since every reply path refuses while `zap_chat_id` is null, so a message there means an earlier attempt sent it and failed to record it. The send carries the enquiry's id as its `key`, so Zap stores it once however often it is tried.
3. **Record delivery** in one UPDATE: set `zap_chat_id`, clear `pending_body` and `handoff_chat_id`, matching only while the enquiry is an open thread with `zap_chat_id IS NULL`. When the vendor will be emailed, the same batch stores that email's time in `vendor_enquiry_sends`, for the row that UPDATE took alone.

A failure after provisioning writes the new chat to `handoff_chat_id` in the same UPDATE that bumps `updated_at`, so success and failure each cost one trip to D1. That UPDATE matches only while the row still holds the claim this attempt took: an attempt that outlives its 15 minutes changes nothing, since the row may be another writer's by then. Any other failure keeps the chat too, including a transient one on a reused chat, or a send that landed before the attempt failed, whose retry then skips the send. Only a definite refusal from zap for that chat (403, 409, 410, or a 404 that says `Chat not found`; `ZapChatRejected` in [`zap-bridge.ts`](../../cire/api/src/services/zap-bridge.ts)) clears `handoff_chat_id`, so the next attempt provisions a new chat rather than failing on the old one for good. A crash that skips that write can still leave a chat unrecorded in Zap. `zap_chat_id` alone tells readers that a thread exists, and it is set only once the body is delivered, so an open enquiry has exactly one of `zap_chat_id` and `pending_body` at all times. A run takes at most `ENQUIRY_HANDOFFS_PER_RUN` enquiries, 20 on production and 10 where the variable is not set, as on dev. For 20 that is 40 zap-api calls, one osn-api call, 20 emails, the claim, one D1 write for those it leaves, 20 for those it takes and one for the emails refused. The cap is there because the cron shares one invocation's subrequest and D1 query ceilings with the other jobs, and the mail service's day with every other email ([[free-tier-limits]]). A run that fills this cap, or the one on owed emails, or that reads all the rows it may, counts what is left and logs it once ("the run hit a per-run cap; the rest wait for a later run"). `handOffsLeft` and `emailsLeft` count every enquiry it leaves; `handOffsHeld` and `emailsHeld` say how many of the rows it read wait for another of their pair. Emails to vendors start at least 200 ms apart. Until the sweep reaches an enquiry, the vendor sees it in their inbox but a reply answers 409 `awaiting_vendor`: for up to a day, or up to two when the listing was emailed about that wedding, or another its sender made where they made that one, within the 24 hours before the run. Enquiries that one sender has waiting for one listing, from several weddings they made, go one at a time, up to two days apart. Without vendor chat configured (`ZAP_API_URL`, as on dev) nothing is handed off and the cron logs that enquiries are waiting. An enquiry whose wedding is soft-deleted is not taken: it stays buffered, and a restore puts it back in the queue ([[cire-auth#Soft-deleted weddings]]).

---

## Organiser Vendor CRM

Routes: `/api/organiser/weddings/:weddingId/vendors` — gated by `osnAuth()`, then the wedding gate in the table, then the Crimson tier (402 below it).

| Method | Route | Gate | Description |
|---|---|---|---|
| `GET` | `/vendors` | `weddingMember()` | List every CRM entry, with `inviteEmail` on each |
| `POST` | `/vendors` | `weddingEditor()` | Create CRM entry |
| `POST` | `/vendors/reorder` | `weddingEditor()` | Set the order; the portal does not call it |
| `PATCH` | `/vendors/:vendorId` | `weddingEditor()` | Change the fields the body names, `null` to clear one, and answer the whole row |
| `DELETE` | `/vendors/:vendorId` | `weddingEditor()` | Delete the entry, and its enquiry by cascade. Its budget lines stay, linked to nobody, and its `vendor_enquiry_sends` row stays |
| `POST` | `/vendors/:vendorId/book` | `weddingEditor()` | Book the vendor, with their budget line and the task for their service: [[#Booking a vendor]] |
| `POST` | `/vendors/:vendorId/unbook` | `weddingEditor()` | Take that booking back, by the receipt it answered |
| `POST` | `/vendors/:vendorId/budget-lines` | `weddingEditor()` | Put the vendor in the budget: [[cire-budget#A line's vendor]] |
| `POST` | `/vendors/:vendorId/list-in-directory` | `weddingEditor()` | Seed a draft directory listing and email the vendor a claim link, once per vendor: 409 `vendor_has_listing` after that |
| `POST` | `/vendors/:vendorId/invite` | `weddingEditor()` | Send that claim link again: [[#Sending the invite again]] |

**Per organiser.** Past the role and tier gates, every route here but the `GET` spends `vendorWriteLimiter`, 120 requests a minute (`defaultVendorWriteLimiter` in [`app.ts`](../../cire/api/src/app.ts)). `list-in-directory` and `invite`, which send email, also spend one allowance of `vendorListingLimiter` between them, 10 a minute (`defaultVendorListingLimiter`). Past either, 429 with `retry-after: 60`. A request that answers 400, 404 or 409 counts. Each limit counts per OSN profile, in each isolate's memory. `invite` has a limit per listing too, counted in the database ([[#Sending the invite again]]).

Services: `cire/api/src/services/vendors.ts` (`vendorsService`) and `cire/api/src/services/booking.ts` (`bookingService`), both Effect.

### Booking a vendor

`POST /vendors/:vendorId/book` changes the vendor, the budget and the checklist in one D1 batch: all three are written, or none. The body is `{ quotedMinor }`, the quote the page showed. A vendor whose quote is another by then is not booked, since a vendor can send a new quote from their own portal and no signal reaches an open page: 409 `booking_changed`, with nothing written.

**The budget line.** A **free** line is one in the vendor's service with no vendor and no final price.

| The vendor's lines | Free lines in the service | What a booking writes |
|---|---|---|
| None | Exactly one, and the service is not Other | The line becomes theirs, at their quote. For a vendor with no quote it keeps its own figures, and is taken only if it holds no quote |
| None | None, several, or the service is Other | A new line under the vendor's name, at their quote. Nothing for a vendor with no quote |
| One | Any | The line's quote becomes the vendor's, where they have one and it differs |
| Several | Any | Nothing: which of them the quote is for is the couple's to say |

Other is left out because it holds unrelated things: a lone "Marriage licence" there is not the fireworks vendor's.

**The task.** A booked venue ticks the starter checklist's `book-venues` task, if it is open. No other service has a task of its own, so no other booking ticks one ([[cire-checklist-tasks#Booking a vendor]]).

**A second press** finds the vendor booked and answers 200 with `booked: false`, so it makes no second line and ticks nothing. Each statement in the batch checks that the vendor and the line are still as they were read. When one is not, the service reads again and tries once more, so of two vendors booked at once for one free line, one takes it and the other gets a line of its own.

**Undo.** `book` answers a receipt: the status before, and what it did to the line and the task. `unbook` takes the receipt as its body. It refuses with `booking_changed`, and writes nothing, once the vendor has been written since the booking. A line or a task that somebody has changed since stays as it is, and the answer names it in `kept`; a made line with a payment stays too. The task stays done while another vendor of the service is booked, and `heldBy` in the answer names that vendor. The receipt is checked like any other body, and every statement is scoped to the wedding, so it lets an editor do nothing the vendor, budget and task routes do not.

`PATCH /vendors/:vendorId` with `status: "booked"` changes the status alone, and leaving Booked through it leaves the budget and the checklist as they are. Both routes publish `tasks-changed` when a task changed ([[cire-checklist-tasks#Live refresh]]), and count in `cire.vendors.bookings` by action, result and what happened to the line.

### In the portal

The list is part of Crimson; below it the portal shows a card in its place and reads none of these routes ([[cire-entitlements#The portal]]). An enquiry still adds its vendor to the list on every plan, so the vendor is there once the wedding is on Crimson.

[`VendorsView`](../../cire/host/src/components/VendorsView.tsx) lists the wedding's services, those still to book above the booked ones, with the vendors of each service together ([`vendor-services.ts`](../../cire/host/src/lib/vendor-services.ts)). A service is one the couple has a vendor in, or a budget item in with no vendor and no final price. It counts as booked once any vendor in it is, and as still to book when all of them have declined. It is a list with a side column ([[cire-host-portal-layout#A list with a side column]]): a vendor's name opens their details, and with nobody open the column holds the next payments to vendors and the vendors contacted with no quote. How it all looks is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, The Vendors page.

An owner or editor gets Add vendor, Book on each candidate, and in the details a status, Edit, Budget and Delete, with Enquire on a vendor linked to a listing; a viewer gets none of them. A vendor with no listing also has "List in directory". One whose invite can go again has "Send invite again" in its place, and any other listed vendor has neither.

- **Candidates are compared, and an unknown price is never a number.** They stand cheapest first, with those who have no quote last. "A$800 over your estimate" shows only when the service has exactly one free budget line and it has an estimate, since that is the line a booking takes. Every quote is in the wedding's own currency.
- **Booking goes through one function**, [`booking.ts`](../../cire/host/src/lib/booking.ts), for the Book button and for Booked in the status select. It takes the vendor's turn, and first sends any waiting delete that would change the answer: a budget line of the service, or a vendor in it. It then takes the turn of each budget line it may change, as Undo does for the line in its receipt, so its answer and an unlink's or a quote's cannot cross. When the answer names no line and the page shows none that explains it, the budget is read again, since a co-host may have put one there. The answer goes into the vendor, budget and checklist caches at once. One toast names what changed and offers Undo. A status chosen while a booking is out goes after it, in the same turn, and wins. Any later write to the vendor from the page takes the toast down, because its receipt is then out of date.
- **A refusal says that nothing was saved**, in the vendors, the budget or the checklist, because the write is one batch. After a 5xx or no answer the portal says it cannot tell, and in both cases it reads all three lists again.
- **The page waits for the budget with the vendors**, so no service changes place as the budget lands. If the budget cannot be read, the services come from the vendors alone, with a notice.

- **An edit sends only what changed.** [`vendor-words.ts`](../../cire/host/src/lib/vendor-words.ts) compares the form with the row as it stood when the form opened. A cleared field goes as `null`. The answer goes over the cached row, and leaves the row's `inviteEmail`, which no write answers. The list is read again when a read was already out, because that one left before the change and would put the old row back, and when the answer names a listing the row did not have, because only the list says whether its invite can go again. Status changes and saves to one row go one at a time ([`write-queue.ts`](../../cire/host/src/lib/write-queue.ts)), since each answer is a whole row, and a listing or an invite takes its turn with them. The turns are held for the page ([`vendor-turns.ts`](../../cire/host/src/lib/vendor-turns.ts)), so leaving My vendors and coming back keeps them. A save waits for a status change before it, a second status waits for the first, and the row shows the last status chosen throughout. Edit, Cancel and the status all wait while a save is out.
- **The invite panel holds one send at a time for a vendor.** It opens on the vendor's own email for a first listing, and on `inviteEmail` for a send again. The address, and whether to list or to send again, are fixed at the press; the name and category are read when the send's turn comes, so an edit before it counts. When the email does not go, the form stays open and filled, and the next press sends the invite alone. A 409 leaves the form open and reads the list again. What the next press sends follows the row, so once a co-host, or a view since left, has listed the vendor, it sends the invite alone. A send with no answer in 30 seconds (`INVITE_TIMEOUT_MS`) is given up, so the vendor's next write can go: the portal says the invite may have gone, and reads the list again. An answer that comes once the panel has closed changes its own row, and says a failure in a toast that names the vendor. The words are in [`vendor-invite.ts`](../../cire/host/src/lib/vendor-invite.ts); how the panel looks and where focus goes is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, A vendor's invite.
- **A quote goes through one function**, [`quote-entry.ts`](../../cire/host/src/lib/quote-entry.ts), in the add form and the edit form. It reads the typed amount in the wedding's own currency ([[cire-budget#Money]]), and refuses it when the currency has changed since the typing began. The check reads settings at most a minute old, so a co-host's change inside that minute is missed. A quote nobody touched is not sent. Until the currency is known the quote is disabled, and the other fields can still be saved.
- **A delete waits for its undo toast** ([[toast]]). [`deleted-vendors.ts`](../../cire/host/src/lib/deleted-vendors.ts) holds the ids of the vendors being deleted, and the vendor and enquiry caches leave them out as they are read. So a read that lands in the undo window, or crosses the `DELETE`, brings nothing back, and Undo restores the row and its enquiry with no request. A refused `DELETE` restores them too, and reads the list again; it says so above the list, or in a toast when My vendors has been left. A 404 counts as deleted, since a co-host got there first. The toast names the enquiry when the inbox has been read, and otherwise says any enquiry goes too: `GET /vendors` does not say whether there is one. For a vendor with a budget line it adds that the line stays.
- **The details show the vendor's budget lines** in the Budget's own figures, read from the Budget's cache ([`budget-store.ts`](../../cire/host/src/lib/budget-store.ts)), and says where the two quotes differ. Its Budget button opens the panel that adds, links or unlinks a line. What each does is in [[cire-budget#A line's vendor]].
- **A write to the listing sees a waiting delete through.** The server puts an enquiry, or an add from Browse, on the vendor the wedding already has for that listing, so a `DELETE` still to come would take both. [`vendor-writes.ts`](../../cire/host/src/lib/vendor-writes.ts) knows which listing each vendor and each enquiry being deleted came from: Send and "Add to wedding" send that `DELETE` at once, take its toast down and wait for the answer, and only then write. "Add to wedding" waits for the vendor's alone, since an add touches no enquiry. Before Send does this it reads `reach`. When a new enquiry must wait ([[#How many enquiries a wedding may send]]), when the vendor can take none, or when it replies by email and the composer has not said so, Send says that, sends nothing, and leaves the toast and its Undo. When the `DELETE` is refused the write goes on the vendor that stayed. Opening the composer sends nothing, but Undo is out of reach under it ([[toast]]), and the toast can run out meanwhile. An enquiry it finds that goes with the vendor is not mentioned, since Enquiries hides it. Send then reads again once the `DELETE` is answered: if there are events or a guest number to choose from, it stops and shows them before anything goes, since the first read offers none beside an earlier enquiry. When a refused `DELETE` brings the vendor back, the composer says the enquiry stands and sends nothing.
- **Browse follows.** Once the `DELETE` has gone, a Browse page read earlier, or out at the time, offers that vendor's listing again ([`directory-store.ts`](../../cire/host/src/lib/directory-store.ts)). A read made after that is believed, so a listing a co-host has added again says Added. An enquiry adds its vendor to the wedding, so its card says Added as soon as the send is answered, as after an add; below Crimson it says Enquired. A send from My vendors marks the listing too. When the button that was pressed goes with it, focus moves to the card's View, or to Close in the listing's dialog.
- **The rail's count follows.** An enquiry to a vendor the list lacks, or an add whose answer carries no row, marks the vendor list stale and, on Crimson, reads it again at once (`readVendors`), since the rail draws the cache and does not read on its own. A read that was out at the time is dropped.
- **Enquiries follows.** An enquiry goes into the inbox if it is loaded. A read of its first page that is out at the time may lack the enquiry, so it is dropped ([`enquiries-store.ts`](../../cire/host/src/lib/enquiries-store.ts)). When the view is open it reads again, and otherwise it does so when it next opens.

Tests: `VendorsView.dom.test.tsx`, `VendorsView.edit.dom.test.tsx`, `VendorsView.undo.dom.test.tsx`, `VendorsView.writes.dom.test.tsx`, `VendorsView.budget.dom.test.tsx`, `VendorsView.book.dom.test.tsx`, `VendorsView.bench.browser.test.tsx`, `VendorsView.invite.dom.test.tsx`, `VendorsView.invite-late.dom.test.tsx`, `vendor-enquiry-lists.dom.test.tsx`, `row-editor.browser.test.tsx`, `vendor-invite.browser.test.tsx` and `vendor-budget.browser.test.tsx` in `cire/host/tests/components/`. The E2E money flow, `tools/e2e/tests/support/cire-vendor-quote.ts`, edits a vendor in a yen wedding, lists it, sends its invite again to another address, takes a delete back, and lets one go through, checking the `vendors`, `vendor_enquiries`, `directory_vendors` and `vendor_claims` rows; `cire-vendor-budget.ts` beside it follows a vendor's budget lines through both views, books them at a new quote and takes it back, and books a venue, which makes a line and ticks a task that one Undo puts back. The API's cases are in `cire/api/tests/services/booking.test.ts` and `cire/api/tests/routes/booking.test.ts`; the batch also runs on D1 in `cire/api/tests/db/d1-integration.test.ts`.

---

## Vendor portal routes (consumed by `cire/vendor`)

The claim and listing routes, `createVendorPortalRoutes` in [`vendor-portal.ts`](../../cire/api/src/routes/vendor-portal.ts). The enquiry inbox under `/api/vendor` is a separate instance, [`vendor-enquiries.ts`](../../cire/api/src/routes/vendor-enquiries.ts).

| Method | Route | Gate | Description |
|---|---|---|---|
| `GET` | `/api/vendor/claims/:token` | none | Public claim preview; 404 when the token or its listing cannot be claimed |
| `POST` | `/api/vendor/claims/:token/consume` | `osnAuth`, then admin of the body's `orgId` | Consume a claim token; record a claim for that org that waits for an operator (409 `org_has_listing` if the org already owns or waits on one) |
| `GET` | `/api/vendor/orgs` | `osnAuth` | The caller's OSN organisations, over ARC |
| `GET` | `/api/vendor/orgs/:orgId/listing` | `osnAuth`, then org membership (any role) | Read the org's listing: `{ listing, canEdit }`, `canEdit` true for an admin |
| `PUT` | `/api/vendor/orgs/:orgId/listing` | `osnAuth`, then admin of the org | Create or update the org's listing and its packages; 409 while a claim is held, or when `listingId` does not match ([[#Saving over a listing that has changed]]) |
| `DELETE` | `/api/vendor/orgs/:orgId/listing/:listingId` | `osnAuth`, then admin of the org | Delete the listing: [[#Deleting a listing]] |
| `GET` | `/api/vendor/orgs/:orgId/availability` | `osnAuth`, then org membership (any role) | The listing's calendar; `{ "availability": null }` with no listing |
| `PATCH` | `/api/vendor/orgs/:orgId/availability` | `osnAuth`, then org membership (any role) | Mark or clear 1 to 200 days; 404 with no listing, 409 while a claim is held |

**Every route in the table shares one per-IP limiter**, 20 requests a minute (`defaultVendorPortalLimiter` in [`app.ts`](../../cire/api/src/app.ts)), which answers 429 with `Retry-After: 60` before `osnAuth`, the org check and the handler run. A limited claim consume therefore spends no claim statement, makes no ARC call, and does not even read the `cire_org_session` cookie's session row or verify a bearer token. `tests/routes/vendor-portal.test.ts` pins both paths: none of the work runs on a limited bearer request or a limited cookie request.

### Saving over a listing that has changed

The `PUT` body may carry `listingId`, the listing its editor was opened on: an id, or `null` for an editor that found none. The save goes through only while that is still true, so a tab left open does not bring back a listing a colleague has deleted, or write over one a colleague has made. An editor on a listing that is gone gets 409 `listing_gone`, and one that found none where there is one now gets 409 `listing_exists`; nothing is written. A body with no `listingId` is not checked, and one with no `packages` leaves the stored packages alone.

### Photos and packages

A listing holds up to 12 photos (`MAX_LISTING_PHOTOS`) and 6 packages (`MAX_LISTING_PACKAGES`), free, whether or not the organisation has Cire Vendor Pro. An admin of the organisation changes them; a member who is not an admin sees them.

A package's price is typed in the listing's form, stored as a whole number of its currency's smallest unit, and printed to couples from that number. Its rules are proved about a model, and tests tie the model to the form and to what couples read: [[cire-package-price-laws]].

Packages are saved with the listing's form, all of them at once, and only when the form changed them: otherwise the save carries none, so a colleague's change to them stands and the form then shows it. Photos are not part of the form: each change is a request of its own, stored as it is made. The photo routes are in [`vendor-photos.ts`](../../cire/api/src/routes/vendor-photos.ts). The four that write each answer `{ photos }`, all of the listing's photos in their order as `{ id, altText }`:

| Method | Route | Does |
|---|---|---|
| `POST` | `/api/vendor/orgs/:orgId/listing/photos` | Adds the file that is the request's body, last. Answers 201 |
| `PUT` | `/api/vendor/orgs/:orgId/listing/photos` | Puts them in the order of `{ photoIds }`, which must name every photo once; else 409 `photos_changed` |
| `PATCH` | `/api/vendor/orgs/:orgId/listing/photos/:photoId` | Sets `{ altText }` |
| `DELETE` | `/api/vendor/orgs/:orgId/listing/photos/:photoId` | Removes one, and its two stored objects once the answer has gone |
| `GET` | `/api/vendor/photos/:photoId?size=card` or `size=full` | The picture, for anyone signed in, while the listing is live |

- **The writes' order of checks** is `osnAuth` (401), a limit of 30 requests a minute for each person (429), membership of the organisation (403 `not_org_member`), admin (403 `forbidden`), then the body. The limit is Cloudflare's rate limiting binding `VENDOR_PHOTO_RATE_LIMITER`, keyed on the profile id. On a deployed tier without the binding these four answer 503 and every other route works.
- **What a file must be.** At most 5 MB (`MAX_IMAGE_BYTES`; 413 `image_too_large` past it), and a JPEG, PNG or WebP by its own first bytes, whatever its name or `Content-Type` says (415 `unsupported_image_type`).
- **What words they hold.** A photo's description and a package's name refuse a character that cannot be seen, a line break included (400), by the rule a plus-one's name follows ([`no-hidden-character.ts`](../../cire/api/src/schemas/no-hidden-character.ts)). The portal says so before it sends anything. What a package includes may run over several lines.
- **What is kept.** Cloudflare Images makes two still WebP pictures from the file, at most 1,600 and 800 pixels wide, and [`webp-metadata.ts`](../../cire/api/src/lib/webp-metadata.ts) drops every metadata chunk from them, so no place, date or camera detail is stored. The file itself is not stored. Local development has no Images binding and keeps the file as it came, as both sizes; a deployed tier with none answers 503 `photo_unavailable`.
- **What a month may use.** Each photo takes two transformations, counted before they are made. The photos of every listing may use 1,000 in a calendar month (`MONTHLY_PHOTO_TRANSFORMS`) and one organisation 72 of them (`MONTHLY_ORG_PHOTO_TRANSFORMS`), three full sets. Past either, 429 `photo_budget_spent`. One that fails is given back, unless the file is at fault or may be. The account's share is in [[free-tier-limits]].
- **The picture route checks on every request**, a revalidation included: a photo that was removed, or whose listing is not live or is gone, is 404 `photo_not_found`. Nothing goes in Cloudflare's cache. A browser may keep its own copy for up to an hour. The vendor portal and the cards in Browse ask for `card`; an opened listing in Browse offers the browser both sizes, which takes `full` where the photo's width and the screen's density need it.
- **A write on a listing that waits for an operator** answers 409 `listing_awaiting_confirmation`, and with no listing 404 `listing_not_found`.
- **The portal reads the listing again when an answer is lost.** A photo's change, a delete of the listing or a first save with no answer, or a 5xx, may have been stored. It counts as done when the listing read then shows it. What the read does not show failed, if the API itself answered with a fault, since it had finished by then. With no answer of the API's, the Worker may still be at work: the portal says that it can't tell and to reload the page, as it does when the read fails too, and puts what it finds later down to nobody, or, for a delete and a first save, to this vendor. Code: [`listing-photos.ts`](../../cire/vendor/src/lib/listing-photos.ts) and [`first-save.ts`](../../cire/vendor/src/lib/first-save.ts).
- **A save leaves the packages out only when the form knows what is stored** and shows the same, so a colleague's change to them stands. After a save whose answer was lost, every save carries them, an empty list included, until one is answered; so does the one that makes a listing after the last was found gone. The rule is proved about a model: [[cire-package-price-laws]]. Code: `createPackageDrafts` in [`ListingPackages.tsx`](../../cire/vendor/src/components/ListingPackages.tsx).

**The daily clean-up** ([`asset-reconcile.ts`](../../cire/api/src/services/asset-reconcile.ts)) deletes objects under `assets/` that no row names, so it reads both photo keys of every listing beside the invitation, event and gift pictures. It holds back when the number of rows that name a picture has fallen by more than half since it last counted, for up to 7 runs, and emails the operator ([[backup-dr]]). That is one total across every kind of picture. One deleted listing can cause a hold while Cire stores few pictures.

`cire.vendor.photo.count` counts the writes by action (`add`, `describe`, `order`, `remove`) and result. Tests: `vendor-photos.test.ts` and `vendor-packages.test.ts` in `cire/api/tests/routes/`, and the E2E flow [`cire-vendor-listing`](../../tools/e2e/tests/flows/cire-vendor-listing.flow.ts), which adds, orders and saves both, shows them to a couple, then deletes the listing.

### Deleting a listing

`DELETE /api/vendor/orgs/:orgId/listing/:listingId`, for an admin of the organisation, deletes the listing for good. The path names the listing, so a tab left open cannot delete a newer one.

- **What goes:** the listing with its photos, packages, categories, calendar and claim links, and then the photos' objects in R2. From then on the organisation cannot read or answer its enquiries in the portal, since the listing is what ties them to it.
- **What stays:** each couple's own vendor row, with the name and contact details copied onto it, their budget lines, their enquiries and the `vendor_enquiry_sends` rows. A chat stays in Zap, and the couple can still read it. Cire Vendor Pro goes on until the vendor cancels it in Billing, and the portal says so before the delete.
- **The enquiries close.** The batch that deletes the listing first sets `status = 'closed'` on every enquiry to it and clears `email_due_at` and `handoff_until`, so the daily run sends nothing more about it.
- **A deletion record goes first.** `vendor_listing_deleted`, holding the listing's id and the time, is written to the deletion-record bucket before the database is touched, so a restore can delete the listing again ([[backup-dr]]). When it cannot be written the answer is 503 `Could not delete listing, try again`, and nothing is deleted.
- **An operator can run it too**, for a vendor who asks by email because they cannot sign in or nobody has claimed the listing: `POST /internal/delete-vendor-listing` ([`internal-operator-erasure.ts`](../../cire/api/src/routes/internal-operator-erasure.ts)), under a secret put on the Worker for one run. It is the same delete, by [`listing-delete.ts`](../../cire/api/src/lib/listing-delete.ts), whoever owns the listing. Steps: [[dsar#Deleting a vendor's listing by email]].
- **Refusals:** 404 `listing_not_found` when the organisation does not own that listing, and 409 `listing_awaiting_confirmation` while its claim waits for an operator.

`cire.vendor.listing_deleted.count` counts them by result. In the portal it is **Delete listing**, below the form, behind a question ([`DeleteListing.tsx`](../../cire/vendor/src/components/DeleteListing.tsx)).

---

## Enquiry conversations

A couple and a vendor write to each other in one Zap chat of class `c2b` ([[zap#c2b (consumer-to-business) chats]]). No browser calls Zap: cire-api posts and reads for both sides, through [`organiser-enquiries.ts`](../../cire/api/src/routes/organiser-enquiries.ts) and [`vendor-enquiries.ts`](../../cire/api/src/routes/vendor-enquiries.ts), and the rules below are in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts).

### How a chat opens

- **A listing an organisation owns.** The enquiry is stored first, with its message in `pending_body` and the `handoff_until` claim held. Then its chat opens, by the same path the daily hand-off takes (`flushBufferedEnquiry`), whether the organisation claimed the listing or made it. Of two sends at once, the one that loses the insert opens nothing, so a wedding has one chat with a vendor. The host who sent the enquiry is the chat's only member, its title is the wedding's name, and the enquiry is its first message. The vendor is emailed once that message is in the chat. An organisation the vendor gate sends to email gets no chat ([[cire-vendor-billing#The vendor gate]]).
- **When Zap does not take it.** Each call to Zap has 5 seconds. If one is refused or not answered, or no vendor chat is configured (as on dev), the couple still gets 201. The message stays in `pending_body`, with any chat already made in `handoff_chat_id`, and one error line names the enquiry. The daily hand-off then delivers it and emails the vendor ([[#Operator review of claims]]).
- **A send names a category**, one of the service categories, which files the vendor in the couple's list. The listing need not offer it; anything else is a 400.
- **A listing nobody owns.** The message waits in `pending_body`, and the listing's address is emailed at once with a claim link. The daily hand-off takes it once an operator has confirmed a claim.

While an enquiry waits, the couple can read its message, and so can the organisation that owns the listing; a reply or a quote answers 409 `awaiting_vendor`. The couple's thread shows a line in place of the reply box. Where the message was emailed to a listing nobody owns (`emailedUnclaimed`): "We've emailed your message to Rosewood Barn. You can write again here once they join Cire." Where it went by email before the couple moved it to a conversation (`emailed`): "We've emailed your message to Rosewood Barn. You can write again here once the conversation opens, usually within a day." Otherwise: "Your message hasn't reached Rosewood Barn yet. You can write again once it has." Where whoever sent it may not read the wedding's enquiries (`senderLeft`), no conversation can open, and the second sentence is, in each case, "The person who wrote this enquiry can't read this wedding's enquiries any more. To talk to this vendor in Cire, delete it and send a new one." A co-host who can only look reads the first sentence alone.

**When the person who claimed a listing deletes their account**, `claimed_by_profile_id` is cleared ([`account-erasure.ts`](../../cire/api/src/services/account-erasure.ts), [[account-deletion]]) and the listing stays the organisation's. Its enquiries open and are answered as before, and it needs no new claimant.

### How many enquiries a wedding may send

Three limits hold every wedding, whatever its plan and whoever sends. Three more hold what a person sends from a wedding they made and still have a seat on. All count in the database ([`enquiry-limit.ts`](../../cire/api/src/services/enquiry-limit.ts), on [[#`vendor_enquiry_sends`]]):

| Limit | Past it |
|---|---|
| 20 new enquiries from the wedding in any 24 hours (`ENQUIRIES_PER_DAY`) | 429 `{ error: "enquiry_limit", limit: 20, scope: "wedding", nextAt }`, with `retry-after` in seconds |
| One new enquiry to a listing in any 24 hours, and none within 24 hours of an email to it about this wedding | 409 `{ error: "enquired_recently", scope: "wedding", nextAt }` |
| One email to a listing about this wedding in any 24 hours | The email waits for a later daily run |
| 40 new enquiries in any 24 hours across the weddings the sender made and still has a seat on (`SENDER_ENQUIRIES_PER_DAY`) | 429 `{ error: "enquiry_limit", limit: 40, scope: "sender", nextAt }`, with `retry-after` in seconds |
| One new enquiry to a listing in any 24 hours across those weddings, and none within 24 hours of an email to it about any of them | 409 `{ error: "enquired_recently", scope: "sender", nextAt }` |
| One email to a listing in any 24 hours about all of those weddings | The email waits for a later daily run |

- **The weddings a person made** are those they made and still have a seat on: their own seat, at any role, is the one they gave themselves (`added_by_osn_profile_id` is their own id). The three limits on them hold an enquiry sent from one of them by the person who made it. Every new enquiry a wedding opened counts towards its maker's 40, whoever sent it.
- **`nextAt`** is the ISO instant from which the same send opens. When more than one refusal holds, the answer is the one that ends last, and of two that end in the same second, the first in this order: the wedding's 20, the sender's 40, the wedding's listing, the sender's listing.
- **The limits never refuse a stored enquiry, and never count it again.** A second send to a vendor the wedding already wrote to finds the enquiry there, and a send that is about to be refused looks for it once more, so one that another send overtook answers with the enquiry that one stored.
- **Deleting an enquiry does not lift a limit.** Neither does removing the vendor from the couple's list. Each deletes the enquiry but not its record, so a new one to that listing is a new enquiry and waits its 24 hours.
- **A refused send writes nothing and emails nobody.** The route checks the limit before it reads the details or asks billing. The batch that stores an enquiry holds the same test, so sends at the same moment cannot pass it together; the one that loses there gets the same answer, though the vendor may be on the couple's list by then. A claim link is made only once the enquiry is stored, and only for a listing nobody owns that has an address to send it to. If the link cannot be made, the enquiry stays stored, no email goes and one error line names it.
- **The email's time is stored before the email goes**, in the batch that stores the enquiry or its chat, or that claims it for the daily run. Only the mail service's plain refusal clears it: an email never rendered, or one answered with a 4xx. A 5xx, no answer, or one past 5 seconds may still arrive, so it holds the listing's next email back 24 hours (`emailOutcomeOf` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts)).
- **The daily run obeys the limits on emails.** It leaves an enquiry whose listing was emailed about this wedding in the last 24 hours, or about another its sender made where they made this one, unless the enquiry's own email has already gone (`emailed_at`), since its hand-off then sends none. Of the enquiries one sender has for one listing, from weddings they made, a run takes the first that waits for a chat and the first whose email is owed, and leaves the rest untouched. It delivers its hand-offs before it claims the owed emails, so an owed email waits for a hand-off to its listing only when that one has gone. Its claims hold the same test, as a move's write does, so an enquiry sent between the run's read and its claim leaves nothing claimed.

Each refusal is counted by `cire.enquiry.refused.count`, by `reason` (`limit`, `sender_limit`, `recent` or `sender_recent`), and named on its span as `refused`, with its `scope` as `refused_scope`. What the couple reads is in [[cire-vendor-billing#When a send must wait]].

### Deleting an enquiry

`DELETE /api/organiser/weddings/:weddingId/enquiries/:enquiryId` deletes an enquiry on every plan, for an owner or an editor, behind the enquiry writes' limiter. It answers `{ ok: true }`, or 404 `enquiry_not_found` for one that is missing or another wedding's.

- **What goes:** the enquiry, with its message, the details the couple chose and what it says of the email and the hand-off.
- **What stays:** the vendor in the couple's list, its budget lines, and the `vendor_enquiry_sends` row, so the limits above still hold. A chat already open in Zap stays there, as it does when the couple removes the vendor; neither side can open it from Cire.
- **At the same moment as the daily run or a move**, the row is gone for whichever comes second. The run reads its claim on the enquiry just before each email, each new chat and each first message ([[#Operator review of claims]]), so a delete answered before that read sends nothing more to the vendor. A chat made before the delete stays in Zap with no message in it. What has gone to Zap or to the mail service by then cannot be called back. A move answers 404.

In the portal it is **Delete enquiry**, in the header of the enquiry's thread. It waits for its undo toast as a vendor's delete does, and [`deleted-enquiries.ts`](../../cire/host/src/lib/deleted-enquiries.ts) holds the ids meanwhile, so no read brings the row back. The toast says what goes and that the vendor keeps any email they already got. Browse offers Enquire on the listing at once ([`directory-store.ts`](../../cire/host/src/lib/directory-store.ts)). A refused `DELETE` puts the enquiry back and says so; a 404 counts as deleted. Tests: `EnquiriesView.delete.dom.test.tsx` and `vendor-tiers.browser.test.tsx` in `cire/host/tests/components/`, and the E2E flow `cire-vendor-every-plan`. How it looks is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, An enquiry thread.

### When the vendor has deleted its listing

A closed enquiry (`status = 'closed'`) is one whose vendor deleted its listing. Nothing else closes one, and nothing opens it again. The couple keeps it, reads it, and can delete it. A reply answers 409 `listing_gone`.

`closedAfter`, on each row of the couple's inbox, says what became of their message, so that they know whether to expect an answer. It is null on an enquiry that is not closed. The thread's words are `CLOSED_WORDS` in [`enquiries-api.ts`](../../cire/host/src/lib/enquiries-api.ts):

| `closedAfter` | When | The couple reads, for Rosewood Barn |
|---|---|---|
| `conversation` | A chat holds the message | "Rosewood Barn has left Cire, so you can't write to them here any more." |
| `conversation_and_email` | A chat holds it, and it was emailed with the couple's address before that | "Rosewood Barn has left Cire, so you can't write to them here any more. They can still reply to the email we sent them." |
| `email_with_address` | It was emailed with the couple's address | "We emailed your message to Rosewood Barn. They have since left Cire, but can still reply to that email." |
| `email` | It was emailed without that address | "We emailed your message to Rosewood Barn. They have since left Cire." |
| `email_unsure` | An email was tried and nobody can say it arrived | "We tried to email your message to Rosewood Barn, but we can't tell whether it arrived. They have since left Cire." |
| `nothing` | It never left Cire | "Rosewood Barn left Cire before your message reached them." |

Elsewhere a couple meets a deleted listing in these ways:

- **In Browse**, it is not listed. A page read earlier may still hold its card: opening it answers 404, and the card and the opened listing then say that the vendor has left Cire, with no contact details, packages, Enquire or Add.
- **In the composer**, Send stores nothing and answers 404, and the composer says that nothing was sent and why.
- **In My vendors**, `listingGone` on the row is true and the row is marked as gone. Its Enquire goes, and the couple's own copy of the vendor's details stays.

### Who writes in it

- **On the vendor's side, every member of the owning organisation**, admin or not, reads, replies and quotes. On the couple's side, every seat but a helper's reads, and owners and editors reply.
- **A writer joins the chat with their first message.** Zap takes a message only from a member of the chat. A reply is sent first; when Zap answers that the sender is not a member, cire-api adds them and sends it again. A quote adds its sender before the price is stored. Reading adds nobody.
- **The couple's reply answers `{ message, enquiry }`.** `enquiry` is the row as the reply left it, as the couple's inbox lists it but without `vendorName` and `category`. When the enquiry is deleted while a reply to it is on its way, from either side, the answer is 404 `enquiry_not_found`, though the chat in Zap holds the message. The host portal takes the row's time from `enquiry`, and from the message where the answer holds none. The vendor's reply answers `{ message }` alone, since the row names who sent the enquiry.
- **A refused reply stores nothing** and answers 503 `vendor_chat_unavailable`. So does a quote whose sender cannot be added. A quote whose message is refused after that answers 503 too but keeps its price, and sending it again writes the same values. A quote whose chat has gone by then answers 409 `conversation_ended`, and the price it wrote is taken back.
- **A send tried again is one message.** The body of a reply or a quote may carry `key`, 1 to 64 characters from `[A-Za-z0-9_-]`, made once for each draft. cire-api passes it to Zap, which answers a repeat with the message it already holds ([[zap#Internal API surface]]). A quote's key covers its amount, its note and the price its sender had seen as well, so another price under the same key is another message, and so is a quote sent after its sender has seen a colleague's; a reply's does not, so changed words need a new key. Without a key every send is a new message.
- **A quote replaces only the price its sender had seen.** Its body must carry `seenMinor`: the price the sender was last shown on the enquiry, or null for none. The price is stored while the enquiry holds none, holds the amount sent, or holds `seenMinor`; so a quote can be tried again. Any other stored price gets 409 `{ error: "quote_changed", quotedMinor }` with that price, and nothing is written. The portal takes `seenMinor` from the last read of the thread, then from the answer to a sent quote or from a `quote_changed`. If the price in the way is taken back before cire-api reads it, the write is tried once more, and a second miss answers 503 `vendor_chat_unavailable`.
- **Bodies and reads are bounded.** A body past 64 KB is a 413. The inbox and a thread share a budget of 120 reads a minute for each person, on both sides (`enquiryReadLimiter`), apart from the writes'; past it the answer is 429.
- **`canReply`**, on each row of the vendor's inbox, is true once the enquiry has a chat, for every member.
- **`willEmail`**, on the same row, is true when the daily hand-off will email the vendor about the enquiry once it has opened the chat: an open thread with no chat yet, to a listing with an address, that no email has gone about and whose sender has a seat on the wedding that may read enquiries. It is false while the vendor gate is enforced, since the hand-off may then send the enquiry as an email the vendor cannot answer in Cire, and the inbox does not ask billing. When it is true the portal says "We'll email you when you can reply."
- **`emailedUnclaimed`**, on each row of the couple's inbox and in the answer to opening an enquiry, is true when nobody owns the listing, the enquiry is an open thread with no chat, and the mail service took the email about it as it was sent (`unclaimed_emailed_at`, set then and never later). An address added to the listing afterwards changes nothing. An enquiry with no such record reads as one that has not reached the vendor. The answer carries no address and no owner.
- **`senderLeft`**, beside it, is true when the enquiry is open, has no chat, and whoever sent it has no seat on the wedding that may read enquiries, so no chat can open in their name. It says nothing of their Musubi profile, which the inbox does not ask osn-api for.
- **A message holds 1 to 8,000 characters**, which is all Zap takes; a longer one, or an empty one, is 400 on both sides. A quote's note holds up to 2,000. A waiting message already stored longer than 8,000 goes as one message: its start, a blank line and "[This message was too long to send whole. The end is missing.]". The email about it carries the same words.

### What a reader is shown

A thread answers `{ messages, ended }`, with at most the last 50 messages. Each is `{ id, side, mine, senderName, body, createdAt }`:

- **`side`** is `couple` or `vendor`: the side whose route the message came through, which Zap stores with it, so one person can write from both. When Zap gives no side, a message by the enquiry's `created_by` is the couple's and any other the vendor's.
- **`mine`** is true on what the reader wrote, from either side.
- **`senderName`** says who wrote a vendor's message: their Musubi display name, or `@handle` without one, looked up as the thread is read. It is null on every message of the couple's, when Zap gave no side, on a vendor's own messages, when the name does not arrive within 2 seconds, and in the answer to a reply. cire-api remembers a name, or that osn-api knows no such profile, for five minutes; it never remembers a lookup that failed.
- **`quotedMinor`**, beside the messages in the vendor's thread alone, is the price the enquiry holds, or null. It is read before Zap is asked for the messages, so a price stored in between can only make a quote be refused, never overwrite.
- **`ended`** is true when the chat has gone from Zap, as after the erasure of its only member ([[zap#Account deletion]]). The thread then answers 200 with no messages, and a reply or a quote 409 `conversation_ended`.

A vendor's read asks osn-api for the reader's role and Zap for the messages at once. The role is judged first: without one the answer is 404 `enquiry_not_found`, whatever Zap said.

No answer to a vendor carries a couple's profile id or a Zap chat's id.

### The emails

| Email | When it goes | To | Its link |
|---|---|---|---|
| A new enquiry, on a listing an organisation owns | once its message is in the chat: as it is sent, or after the daily hand-off | the listing's address | `/#/enquiries` on the vendor portal |
| A new enquiry, on a listing nobody owns | as it is sent | the listing's address, or its `lead_forward_email` when it has none | the claim link |

Each is tried once. One that is refused writes one error line with the enquiry's id and nothing of the message. So does one that takes more than 5 seconds, sent with the enquiry or by the daily run: nothing waits for it any longer, and a warning names its template. A listing gets at most one of them for one wedding in any 24 hours ([[#How many enquiries a wedding may send]]). The replies and quotes that follow are not emailed: the service has templates for them, with links to `/#/enquiries` for the vendor and `/#/w/<weddingId>/vendors/enquiries` on the host portal for the couple, but no route gives it an address.

The span `cire.enquiries.reply` carries `joined`, true when the reply added its sender to the chat.

---

## Vendor billing

A vendor organisation subscribes to Cire Vendor Pro (`vendor_pro`) through Cire's billing Worker ([[cire-billing]]). With `VENDOR_BILLING_ENFORCED` on, a new enquiry to a listing an organisation owns asks billing first: one to a subscriber opens a thread as above, and one to any other organisation goes to the listing's address by email, with the couple's address, after the composer has told the couple so. The flags, the billing routes, the vendor gate, what the couple sees, the portal's billing view, the email retries and the launch order are in [[cire-vendor-billing]].

---

## Vendor portal (`cire/vendor`)

The vendor self-service portal (`vendor.cireweddings.com`) is a static Astro + SolidJS site living in `cire/vendor/`, served by the `cire-vendor` Worker's static assets. It is the browser surface vendors use after an organiser sends them a claim link.

### Screens (left-to-right user flow)

| Screen | Path | Description |
|---|---|---|
| Sign-in | `/login` | `@cire/ui`'s `SignInCard`, the host portal's page but for the portal's name ("Cire · Vendor portal"). One button. `SignInPanel` calls `startSignIn` from `@shared/rp-auth` — a top-level navigation to cire-api's `/api/auth/oidc/start` — and the passkey ceremony happens on musubi's own origin. A second "Create account with musubi" button (`startCreateAccount`, the same call plus `prompt=create`) was removed 2026-08-06: only the issuer knows whether this person already has an account, its sign-in screen carries its own "No account yet? Create one", and asking here just made cire guess. On mount the panel also calls `resumeSession`, which asks `GET /api/auth/session` behind the rendered page and sends a vendor who still holds a cire session to the page they were bounced off (`?returnTo`, a same-origin path) or the dashboard — the button shows either way. After the press it reads "Connecting to musubi…", and a declined or failed sign-in comes back to this page with its notice |
| Org picker | `/` (authenticated, no listing) | `OrgPicker` island — lists the vendor's existing OSN orgs; on pick, transitions to the listing editor. **The portal does NOT create organisations** — an org is an OSN account-level entity created in the OSN app. A vendor with no org sees an `EmptyState` and must create one in Musubi first, as their main profile, the one Cire signs them in as; its button opens Musubi's Organisations page, `PUBLIC_OSN_ACCOUNT_URL`/organisations, in a new tab. |
| Listing editor | `/` (authenticated, listing found) | `ListingEditor` island — loads the organisation's listing via `GET /api/vendor/orgs/:orgId/listing`; an admin of the organisation can change it, saved via `PUT` on the same path, with its packages in the form, its photos below it and Delete listing last ([[#Photos and packages]]) |
| Availability | `/#/orgs/<id>/availability` (authenticated) | `AvailabilityPanel`, between Listing and Billing in the organisation's strip: pick a status, press days or a weekday heading, and save them together. See [[#Availability]] |
| Organisation billing | `/#/orgs/<id>/billing` (authenticated) | `BillingPanel`, the open organisation's Billing view beside its listing, picked from a strip: Vendor Pro's state, its plans and "Manage billing", and where Stripe sends the vendor back. See [[cire-vendor-billing#What the vendor sees]] |
| Claim landing | `/claim/?token=<raw>` | `ClaimApp` island: takes the token out of the URL with `history.replaceState` as it mounts (**token-strip**) and shows the listing's name from `GET /api/vendor/claims/:token`. A signed-in vendor picks an organisation, which calls `POST /api/vendor/claims/:token/consume` with `{ orgId }`. Sign-in is a redirect to musubi and back, which unloads the page, so the token waits in `sessionStorage`. It goes when the claim lands, when the API answers `claim_invalid` or `claim_not_found`, and when the person signs out, and stays after any other failure, since the link may still work. When the name cannot be read, the page says so with "Try again"; only a 404 `claim_not_found`, or a visit with no token, reads as a dead link |

### API surface

- **osn-api** — the portal does not call it at all. Since the 2026-07-27 OIDC swap the browser holds a cire session cookie, not an OSN token, so it has nothing to send. The caller's orgs come from cire-api's `GET /api/vendor/orgs`, which resolves them over ARC (`profileOrgs` in `cire/api/src/routes/vendor-portal.ts`). **Org creation is still not here** — an org is an OSN account-level entity, created in the OSN app.
- **cire-api** — `/api/vendor/*` routes gated by `osnAuth()` plus an inline ARC org-membership check. Called via the `authFetch` from `@shared/rp-auth`, which sends `credentials: "include"`. Cross-origin (portal → `api.cireweddings.com`), so cire-api's `WEB_ORIGIN` must include `vendor.cireweddings.com`.

`vendor.cireweddings.com` is not in osn-api's production `OSN_CORS_ORIGIN`, which holds `https://musubi.social` alone ([[production-deploy]] §3.1). Nor is it in `OSN_ORIGIN` — that list is the WebAuthn expected-origin allowlist, and with the RP ID on `musubi.social` a ceremony from a cireweddings.com host is illegal whatever the list says.

### Look and feel

**Redesigned 2026-08-06**, bringing across the host-portal work of #372–#378.
The portal now shares `cire/host`'s design system: the two OKLCH ramps
(dark default, light via both `prefers-color-scheme` and an explicit
`data-theme`), self-hosted Schibsted Grotesk + Cormorant Garamond, the shared
`ui/` primitives, and one sticky top bar in place of the old masthead-plus-nav-row.

The deltas — narrower measure, no italic, a four-name haptics vocabulary,
`cire.vendor.*` storage keys, a two-tab strip instead of a command palette, and
account management as a link out rather than an in-portal panel — are recorded
in **`cire/vendor/DESIGN.md`**, which is deliberately a delta document: the
system itself lives in `cire/host/DESIGN.md`.

**The profile menu loads late.** `TopBar.tsx` imports `ProfileMenu` with `lazy()`: the house menu's chunk, UI SDK's menu inside it, is about 54 KB gzip, and the island is `client:only`, so anything on its path holds back the first real frame. Until it loads, the top bar draws a stand-in avatar button; hovering or focusing it starts the load, and so does the first idle moment (`requestIdleCallback`, at most 3 seconds). A press on the stand-in loads the menu and opens it, through its handle so focus moves into it. The organiser portal loads its menu eagerly, since its top bar draws the wedding switcher, also a house menu, in its first frame. The menu that opens on load waits one frame (`ProfileMenu.tsx`): the open runs outside `onSettled`, where Solid 2 refuses to create reactive primitives.

*Measured 2026-12-16 — `bun run --cwd cire/vendor build`, then `gzip -nc dist/_astro/dropdown-menu.*.js | wc -c` in `cire/vendor`: 54315 bytes.*

The ramps are **copied, not imported** (a cross-package CSS import would make
Tailwind scan the other package's source). `cire/vendor/tests/styles/tokens.test.ts`
reads both stylesheets and fails on any drift between them, on top of asserting
the contrast contract.

Two consequences worth knowing about outside the portal:

- **The portal is type-checked.** Its `typecheck` runs `bun check` with the
  `.astro` content mapper over every page and component
  ([[frontend-patterns#Type-checking .astro files]]).
- **The CSP lost both Google Fonts origins.** `style-src` and `font-src` are
  `'self'` now that the faces are self-hosted, which the `_headers` comment had
  been anticipating. It matters most on `/claim`, opened straight from an
  emailed invite: that page used to tell Google about every vendor who followed
  a link, before rendering a word.

### Token-stripping + Referrer-Policy

The `/claim/?token=<raw>` URL carries a 256-bit claim secret. Two defences prevent it leaking:

1. **Token-strip**: `ClaimApp` calls `history.replaceState(null, "", "/claim/")` on mount — the token leaves the address bar before any user action or navigation.
2. **Referrer-Policy: no-referrer** header: set in `cire/vendor/public/_headers`, which the Worker's static assets apply as Pages did ([[infrastructure-as-code#Sites]]). Prevents any remaining `<a>` or `fetch` from forwarding the URL in a `Referer` header to third-party origins.

### Auth flow

**Rewritten 2026-07-27.** The portal no longer runs a passkey ceremony of its own — it cannot, the RP ID is `musubi.social` and `vendor.cireweddings.com` is a different registrable domain. Sign-in is now a redirect:

1. `startSignIn` (`@shared/rp-auth`) navigates the tab to cire-api `/api/auth/oidc/start`, carrying where to come back to. A vendor with no musubi account takes the same navigation and creates one on the issuer's screen. (`startCreateAccount` — the same navigation with `prompt=create` attached — still exists and cire-api still allowlists that parameter to `create`, dropping anything else so a crafted link cannot ask for a silent grant; nothing in the portal calls it since 2026-08-06.)
2. cire-api redirects to `id.musubi.social/authorize` with PKCE S256; the ceremony runs on musubi's own origin, with no consent screen.
3. The issuer redirects back to cire-api's `/api/auth/oidc/callback`. cire-api exchanges the code **server-side**, reads `osn_profile_id` off the ID token, and sets its own opaque session cookie before bouncing the browser back to the portal.

The browser never holds an OSN token. `useAuth` from `@shared/rp-auth/solid` reads the session with `GET /api/auth/session` and gives islands an `authFetch` that sends the cookie; a 401 means the session is gone and the panel offers sign-in again. Account management — passkeys, recovery codes, connected apps — links out to `PUBLIC_OSN_ACCOUNT_URL` (`cire/vendor/src/lib/osn.ts`), because those are bound to the `musubi.social` RP ID.

Full contract in the OSN wiki: `[[cire-auth]]`, `[[oidc-provider]]`, `[[musubi-identity-migration]]`.

---

## Directory browse (organiser, S3)

A **Browse** sub-tab inside the organiser Vendors module, open on every plan and backed by the endpoints below. All but `reach` share one per-person limiter, 60 requests a minute (`defaultDirectoryLimiter` in [`app.ts`](../../cire/api/src/app.ts)). On Crimson a listing offers Add to wedding and Enquire. Below it, it offers Enquire alone, then says "Enquired" with a link to the enquiry; what differs by plan in the portal is in [[cire-entitlements#The portal]].

### `GET /api/organiser/weddings/:weddingId/directory`

Gate: `weddingMember()` (any role — owner, editor, or viewer can browse).

Returns **live-only** (`listed = 'live'`) directory listings. Filters:

| Query param | Behaviour |
|---|---|
| `category` | Exact match against `directory_vendor_categories.category` (EXISTS subquery) |
| `q` | Case-insensitive substring match on `name` + `description` (LIKE with escaped wildcards) |
| `location` | Case-insensitive substring match on `location_text` |
| `limit` / `offset` | Pagination (`limit` clamped 1..50 default 24; `offset` ≥0). `total`, how many listings the filter matches, is a number at `offset` 0 and `null` on a later page, which counts nothing; the portal keeps the first page's number for "Load more" |

Each listing in the response includes an `inWedding` boolean — `true` if a `vendors` CRM row already links this listing to the requesting wedding (it was added via the `/add` endpoint below, or by an enquiry). `enquired` is `true` if the wedding has an enquiry with the listing, which one that was only added does not. No page carries a listing's email or phone: the portal asks for them when a host opens the listing (`contact`, below). `cover` is the listing's first photo, `{ id, altText }`, or null, and no page carries the others or the packages.

Each listing also carries `availability`: the couple's coming events on days this vendor has marked ([[#Availability]]).

Service: `directoryService.browse` in `cire/api/src/services/directory.ts`. Fail-soft: a DB error returns an empty result set rather than a 500, and a failed availability read alone leaves every listing with no availability.

### `GET /api/organiser/weddings/:weddingId/directory/:directoryVendorId/contact`

Gate: as browse, with the same limiter, on every plan. Answers `{ contact: { email, phone }, photos, packages }`: the address and the phone number are null when the listing has none, `photos` holds `{ id, altText }` for each photo in order, and `packages` holds `{ id, name, description, price }` in order, with `price` as `{ amountMinor, currency, kind }` or null. A listing that is missing or not live is 404 `listing_not_found`. Service: `directoryService.getLiveDetails`.

The portal asks once as a host opens the listing, and keeps the answer while the page's cache is fresh, so opening it again asks nothing (`createListingRead` in [`listing-read.ts`](../../cire/host/src/lib/listing-read.ts), `readOpenedListing` in [`directory-store.ts`](../../cire/host/src/lib/directory-store.ts)). [`ListingShowcase.tsx`](../../cire/host/src/components/ListingShowcase.tsx) draws the photos and packages, [`ListingContact.tsx`](../../cire/host/src/components/ListingContact.tsx) the address and phone number. A failure is not kept.

### `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/add`

Gate: `weddingEditor()` (owner or editor; viewers get 403), then Crimson (402 below it), then the limiter, so a 402 spends none of the budget.

Adds a directory listing to the wedding's Vendor CRM. The handler:

1. Reads the listing with `directoryService.getLiveListingById(listingId, weddingId)` — one statement that returns the listing, its categories and `inWedding`, the same "is this listing already in this wedding's CRM" EXISTS test browse makes. A missing or not-`live` listing returns 404 `listing_not_found` (draft listings cannot be added).
2. Validates the request body's `category` is one of the listing's categories (400 `invalid_category` otherwise). This check comes before the duplicate check, so a duplicate add with a wrong category is a 400.
3. Deduplication: `inWedding` true returns **409** `already_in_wedding` without trying the insert. The `vendors_wedding_directory_uniq` **partial unique index** (`UNIQUE (wedding_id, directory_vendor_id) WHERE directory_vendor_id IS NOT NULL`) catches a concurrent race. The route reads the defect through `driverErrorText` (`isDirectoryDuplicate`), so a failure naming `vendors.directory_vendor_id` maps to the same **409** `already_in_wedding` on bun:sqlite and on D1, where the reason sits on the error's `cause` ([[cire-development]]). Any other failure is a 500.
4. Otherwise snapshots the listing's `name`, `email`, `phone` into a new `vendors` CRM row for the wedding under the chosen `category`, with `status = 'researching'`, `directory_vendor_id` linked, and `sort_order` one past the top of its status group (`vendorsService.create` reads that one row, not the group).

Routes in `cire/api/src/routes/vendor-directory.ts`.

### `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach`

Gate: `weddingEditor()` and a per-user limiter of its own (`enquiryReachLimiter`), apart from the enquiry writes', on every plan; it lives beside them in `cire/api/src/routes/organiser-enquiries.ts`. The enquiry composer reads it when it opens, and an email enquiry's thread to learn whether it can move to a conversation: whether the vendor replies by email, and so would get the couple's address, and whether it can take an enquiry at all. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. It also answers `sharing`: what the couple may choose to send ([[#The details a couple sends]]), and `mustWait`: the limit that would refuse a new enquiry to this listing now, or null ([[#How many enquiries a wedding may send]]). A listing that is missing, or not live and never written to by this wedding, is 404 `listing_not_found`. See [[cire-vendor-billing#What the composer asks before a send]].

### `GET /api/organiser/weddings/:weddingId/directory/:directoryVendorId/availability`

Gate: as browse. A live listing's calendar, read when a couple opens the listing: `{ availability: { first, last, days, events } }`, where `events` holds every coming event of the wedding, marked or not. A listing that is missing or not live is 404 `listing_not_found`.

---

## The details a couple sends

With an enquiry a couple can send an event's date, that event's name, an area they type and a guest number. The vendor sees exactly those: in its inbox row, in the enquiry and in the enquiry email. The server's side is [`enquiry-details.ts`](../../cire/api/src/services/enquiry-details.ts), the composer's [`EnquireDetails.tsx`](../../cire/host/src/components/EnquireDetails.tsx).

- **Nothing is chosen for the couple.** Every control starts empty. Settings' guest number is a button to press, never a filled-in value, and the names are a separate, unticked choice from the dates, since a name can show faith or culture.
- **One module words them.** [`@cire/dietary/enquiry-details`](../../cire/dietary/src/enquiry-details.ts) packs, orders and prints the details, for the composer's preview, both threads, the inbox row and the email, so what the couple reads before Send is what the vendor reads. It spells the months itself: `Intl` prints "June" in a browser and "Jun" in Bun.
- **A detail left out has no key** in any answer, and no answer says it was left out. The row holds NULL.
- **It is a copy.** `shared_events` is a JSON list of `{ date, name? }` with no event id, so renaming, moving or deleting the event changes nothing the vendor holds. A stored list that does not parse reads as none.
- **The browser's words are checked, never stored.** `POST …/enquiries` takes `details?: { events?: [{ id, date, name? }], area?, guestCount? }` and `nameConsentVersion?`, where `date` and `name` are what the composer showed. The server compares them with its own rows of that wedding and stores its own. An event of another wedding, a deleted one and one that has changed since all answer 409 `event_details_changed`; the composer reads again, keeps what was typed and asks the couple to check.
- **A name goes only under words the API knows.** The words at the names tick and their version are one constant, `EVENT_NAMES_CONSENT` in `@cire/dietary/enquiry-details`, as the dietary attestations are. The composer sends the version it showed as `nameConsentVersion`; the API stamps it into `shared_names_consent_version` with the names, and NULL when no name goes. The portal and the API deploy apart, so a name under another version, or under none, answers 422 `event_names_consent_outdated` with nothing written, and the portal asks for a reload. The version is in no answer and no email.
- **The server never adds where an event is held.** `sharing` carries no place, only `canSendName`, false for a name that is blank or holds a link, a venue name of the wedding, or a street number of one of its addresses beside the word next to it: that event's date can still go. An area that holds one is 400 `area_names_place`. `placeFinder` compares both sides as the vendor would read them, whatever the capitals, accents, apostrophes, "&" or "the", and whether it is "Road" or "Rd". It is a match of words, so it has limits: a street address with no number, one that is none of the wedding's own, one written the other way round from the stored one, or a number after its street when the address names another street first is not recognised, and the field's hint asks for a suburb or town. A venue named after its town keeps that town out of the area too, except where the venue is a town and its state ("Palm Beach, NSW") and the address says the same. Where the check cannot tell a venue or a street from a town, it refuses, and the couple can still write the area in their message.
- **The day is the event's own**, by the rule [[#Availability]] uses ([`event-day.ts`](../../cire/api/src/lib/event-day.ts)). An event whose start holds no real date is not offered.
- **Limits:** 80 characters of area once control characters, hidden characters and line breaks are out; 1 to 10,000 guests; an event name is one line, cut at 120 characters. An area or a guest number outside those is 400.
- **What was sent stays as sent.** Details for a vendor the wedding already wrote to answer 409 `already_enquired`, before anything is asked, minted, written or mailed. When a co-host's send lands between that check and the write, the answer is the same and the co-host's enquiry stands; a claim link may have been made by then, but no chat. A send without details answers 201 with `created: false` when it found an enquiry rather than wrote one, and the composer then says the couple has already enquired, not "Enquiry sent".
- **The composer offers details only when `sharing` arrives**, so the portal on an older API, which would drop them, asks for none.

`cire-registry-money` proves it end to end ([`cire-enquiry-details.ts`](../../tools/e2e/tests/support/cire-enquiry-details.ts)): one event, its name and an area chosen, the other event and the guest number left out, then the stored row, the email, the vendor's raw answer, its inbox row and the enquiry.

---

## Availability

A vendor marks days in its portal, and a couple sees the answer against each of their events in the directory. The vendor's side is [`vendor-availability.ts`](../../cire/api/src/services/vendor-availability.ts), the couple's [`couple-availability.ts`](../../cire/api/src/services/couple-availability.ts), and both portals draw the calendar with `@cire/ui`'s `AvailabilityCalendar`.

- **Couples get three words.** `available` and `tentative` pass through; `booked` and `blocked` both leave the API as `unavailable`, so no couple learns that a business sold a day.
- **The answer is per event, on the day the event starts**: the first ten characters of `events.start_at`, which are the local day whatever offset follows. `date(start_at)` would give the UTC day, a day early for a morning in Australia. An event whose day is unmarked has no line, and neither does one whose `start_at` holds no real date.
- **Availability never filters or orders the directory.** Most vendors have marked nothing, and unknown is not unavailable.
- **Any member of the owning organisation may save**, not admins alone: whoever takes the bookings keeps the calendar.
- **A save is a set of changes**, applied in one batch, so two members marking different days do not undo each other. Each change is `{ date, status }`, with `null` to clear the day, and at most 200 come in one request; the portal splits a longer save. A body over 16 KB answers 413 before it is read whole. The batch holds only the writes its changes need: always the delete of passed days, then a delete when a day is cleared and an insert when one is marked. Each write repeats the owner check, and a listing that changed owner in between answers 404 with nothing written.
- **A change may carry `from`**, the status its page last read as saved, or `null` for none. The write then applies it only while the day still holds that, checked inside the statement that writes. Without `from` the change replaces whatever is stored, so the last save wins.
- **A press on one day sends no `from`; a weekday heading does.** A heading marks only the days shown unmarked, and changes days nobody pressed one by one, so it must give way to a mark another member saved since the page was read. The answer to a save holds the stored days, so that mark then shows, and the portal says how many days it left: "Calendar saved. 1 day another member had changed was left as it is."
- **The portal settles a day only on an answer that covers its own request** ([`org-availability.ts`](../../cire/vendor/src/lib/org-availability.ts)). A save with no answer, or a 5xx, may have been stored, so the portal reads the calendar again before an undo or Discard counts as done.
- **No code moves an owned listing to another owner.** A path that ever does must delete the listing's days with it: they are the old owner's, and couples would go on seeing them.
- **The calendar runs from yesterday in UTC to three years on** ([`availability-window.ts`](../../cire/api/src/lib/availability-window.ts)). A change to an earlier day is skipped, so a tab left open overnight still saves; one past the last day is a 400. Each save deletes the listing's passed days.
- **The browse read cross joins `events` with `vendor_availability`, in that order.** A cross join makes SQLite read the tables as written, so the marks are looked up by day; with the marks first it would read every mark of every listing on the page. `tests/routes/vendor-availability.test.ts` checks the query plan at 1, 16 and 50 listings, and fails on that order. An inner join gets the same plan there: the cross join only takes the choice away from the planner.
- **A listing with no coming day marked** shows its vendor a prompt on the Listing view.

`cire.vendor_availability.saves` counts saves by outcome: `ok`, `no_listing`, `awaiting_confirmation` or `error`.

---

## Deferred to later cycles

Still open.

- **Pricing estimates** — heuristic engine v1 (`services/pricing.ts` over `pricing-baselines.ts`); directory-informed v2 (median quoted amounts by category, k-anonymity floor ~5).
- **Event linkage** — `events.venue_vendor_id` (englishstreetventures/osn#474).
- **Date / location search** — filter by `vendor_availability` + radius from wedding's canonical geocode point.
- **Vendor moderation** — `suspended` state; cire admin tool.

---

## Related

- [[cire-auth]] — full auth model; organiser JWT verification chain; ARC bridge pattern
- [[cire-budget]] — the budget lines a vendor can be linked to
- [[cire-checklist-tasks]] — the tasks a booking offers to finish
- [[arc-tokens]] — ARC token pattern used by the `org:read` bridge
- [[cire-billing]] — Cire's billing Worker, which the vendor gate and the billing routes ask
- [[cire-vendor-billing]] — Cire Vendor Pro: the billing routes, the vendor gate, what the couple sees and the portal's billing view
- [[compliance/data-map]] — vendor contact PII fields
- [[compliance/retention]] — vendor data retention rows
- [[production-deploy]] — §6.2 cire-api ARC key re-registration with `org:read`
