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
  - "[[toast]]"
last-reviewed: 2026-12-24
---

# Vendors — directory, CRM, and email-verification claim

> **Tier gate:** the Vendor CRM routes (`/api/organiser/weddings/:weddingId/vendors/*`), the Directory browse/add routes (`/api/organiser/weddings/:weddingId/directory/*`) and the couple's enquiry routes (`/api/organiser/weddings/:weddingId/enquiries/*`) all require the wedding to be on the **Crimson** plan tier (`weddingTier(db, "crimson")`). Requests from a wedding below it receive `402 { "error": "payment_required", "tier": "crimson" }`. The gate sits after the role check — see [[cire-entitlements]]. A host can buy Crimson from the portal, at an upgrade-from-Gold price when the wedding is on Gold; see [[cire-upgrades]].

The Vendors slice introduces a **three-tier principal model** (guests / organisers / vendors), a wedding-scoped **Vendor CRM** for organisers, a global **directory** of vendor profiles, and an **email-verification claim flow** that lets a vendor bind their directory listing to their OSN org. It landed in two slices — the backend foundation, CRM and claim backend first, then the `vendor.cireweddings.com` portal app (`cire/vendor`) with its CORS allowlist entry and deploy job. **Both are in**: `cire/vendor` builds in `.github/workflows/production-release.yml`'s `sites` job (dev: `deploy.yml`), and `vendor.cireweddings.com` sits in cire-api's `WEB_ORIGIN` allowlist. The portal is `worker` in `shared/infra/src/production-sites.ts`: the cire stack deploys it to the `cire-vendor` Worker, which holds `vendor.cireweddings.com` since release 42329249886 (2026-11-07) moved the domain off the `cire-vendor` Pages project ([[infrastructure-as-code#Production sites]], [[production-deploy#5.7 Rolling a site back 🔑]]).

---

## Database — five tables

The schema lives in [`cire/db/src/schema.ts`](../../cire/db/src/schema.ts).

### `directory_vendors`

Global directory of vendors. One row per vendor business (not per wedding). A vendor creates their own from the portal, or an organiser seeds a draft one from a CRM row (see the claim flow below).

| Column                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                        | `text PRIMARY KEY` — `dv_<uuid>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `owner_org_id`                                              | OSN org id (`org_*`) that owns the listing; null until claimed. Unique (`directory_vendors_owner_uniq`); any number of rows may be null                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `name`                                                      | Business display name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `description`                                               | Free-text bio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `email`, `phone`                                            | Contact details (sole-trader PII — see compliance)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `website`, `instagram`, `location_text`                     | Optional public details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `price_band`, `price_min_minor`, `price_max_minor`          | Optional price guide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `listed`                                                    | `'draft'` (seeded, not browsable) or `'live'`; defaults to `'draft'`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `lead_forward_email`                                        | A second address a new enquiry to an unclaimed listing is copied to. Nothing in cire-api or the portal writes it — `UpsertListingBody` has no such field — so it is null unless set by hand (englishstreetventures/osn#1622)                                                                                                                                                                                                                                                                                                                                        |
| `claimed_by_profile_id`                                     | The OSN profile that claimed the listing; the vendor-side member of any enquiry chat. Zap takes a message only from a chat member (`zap/api/src/services/messages.ts`, `NotChatMember`), so only this profile can reply or quote, and cire-api answers any other member of the owning org 403 `not_claimant`, though every member can read the thread. Null until an operator confirms the claim; only that confirm writes it, so a listing the vendor creates in the portal never has one, and enquiries to it never reach a chat (englishstreetventures/osn#1621) |
| `review_org_id`, `review_profile_id`, `review_requested_at` | A redeemed claim waiting for an operator: the org and profile that redeemed it, and when. Null when no claim waits. `review_org_id` is unique (`directory_vendors_review_org_uniq`), so an org holds at most one pending claim                                                                                                                                                                                                                                                                                                                                      |
| `created_at`, `updated_at`                                  | Timestamps (second precision)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### `directory_vendor_categories`

The service categories a listing offers, many per listing: `(directory_vendor_id, category)` is the primary key, and `directory_vendor_id` cascades on delete. `category` is one of the keys in [`cire/api/src/lib/service-categories.ts`](../../cire/api/src/lib/service-categories.ts). The vendor portal keeps its own copy of the list in `cire/vendor/src/lib/service-categories.ts`; change the two together, by hand.

### `vendor_availability`

What a vendor says of each day: `(directory_vendor_id, date)` is the primary key, `directory_vendor_id` cascades on delete, `date` is `YYYY-MM-DD`, and `status` is one of `VENDOR_AVAILABILITY_STATUSES`: `available`, `tentative`, `booked` or `blocked`. A day with no row is unknown, never unavailable. See [[#Availability]].

### `vendors`

Wedding-scoped vendor CRM rows. Each is an organiser's record of a vendor they are researching or have booked for **a specific wedding**. Linked to `directory_vendors` through `directory_vendor_id`, which is null for a vendor added by hand.

| Column                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                             | `text PRIMARY KEY` — `ven_<uuid>`                                                                                                                                                                                                                                                                                                                                                                           |
| `wedding_id`                     | FK → `weddings.id`, cascades on delete                                                                                                                                                                                                                                                                                                                                                                      |
| `directory_vendor_id`            | Nullable, no FK. At most one row per `(wedding_id, directory_vendor_id)` — the partial unique index `vendors_wedding_directory_uniq`                                                                                                                                                                                                                                                                        |
| `name`                           | Organiser's label (may differ from the directory name)                                                                                                                                                                                                                                                                                                                                                      |
| `category`                       | Service category                                                                                                                                                                                                                                                                                                                                                                                            |
| `status`                         | `researching`, `contacted`, `quoted`, `booked` or `declined` (`VENDOR_STATUSES` in `cire/db/src/schema.ts`). The triggers `vendors_status_stage` and `vendors_status_stage_update` refuse any other value on insert and update                                                                                                                                                                              |
| `contact_name`, `email`, `phone` | Contact details (sole-trader PII)                                                                                                                                                                                                                                                                                                                                                                           |
| `notes`                          | Organiser free text                                                                                                                                                                                                                                                                                                                                                                                         |
| `quoted_minor`                   | The vendor's quote, in minor units of `weddings.currency` ([[cire-budget#Money]]). Set by the organiser's add and edit forms, or by the vendor's quote on an enquiry ([[cire#Vendor enquiries (S4)]]); the last to write wins. The organiser's edit leaves the enquiry's own `quoted_minor` as the vendor sent it, and no write here touches a linked budget line's quote ([[cire-budget#A line's vendor]]) |
| `sort_order`                     | Position within its `(wedding_id, status)` group; `vendors_wedding_status_idx (wedding_id, status, sort_order)` serves the board order and the "append to the end of the group" read                                                                                                                                                                                                                        |
| `created_at`, `updated_at`       | Timestamps                                                                                                                                                                                                                                                                                                                                                                                                  |

### `vendor_claims`

Claim tokens. Minting one records the target email and the SHA-256 hash of a 256-bit token; the vendor consumes it through the portal, binding the listing to their OSN org.

| Column                | Notes                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `id`                  | `text PRIMARY KEY` — `clm_<uuid>`                                                         |
| `directory_vendor_id` | FK → `directory_vendors.id`, cascades on delete                                           |
| `token_hash`          | SHA-256 hash of the raw token, unique (the raw token is never stored)                     |
| `email`               | Address the claim was sent to (sole-trader PII)                                           |
| `created_at`          | Timestamp                                                                                 |
| `expires_at`          | 7 days after minting                                                                      |
| `consumed_at`         | Null until consumed; a token is live while this is null and `expires_at` is in the future |

---

## Three principals

|                    | Guest                                   | Organiser                                                                   | Vendor                                                  |
| ------------------ | --------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------- |
| Credential         | Claim-code → `cire_session` cookie      | OSN sign-in via OIDC → `cire_org_session` cookie                            | Same `cire_org_session` cookie **+ OSN org membership** |
| Token              | Opaque 256-bit session (hashed at rest) | Opaque 256-bit session (hashed at rest), row carries the `usr_*` profile id | Same session; org membership resolved over ARC          |
| Routes gated       | `/api/rsvp`                             | `/api/organiser/*`                                                          | `/api/vendor/*`                                         |
| Middleware         | `sessionAuth()`                         | `osnAuth()` + `weddingOwner/Editor/Member()`                                | `osnAuth()` + inline org-member check                   |
| Source of identity | `families.public_id` claim code         | OSN account / profile                                                       | OSN account + OSN org (`org_*`)                         |

Guests and the guest cookie path are unchanged (see [[cire-auth]] §Guest path). Vendors are the third principal, and since 2026-07-27 they share the organiser credential: `osnAuth()` reads the `cire_org_session` cookie first and falls back to an `Authorization: Bearer` OSN access token for callers that are not this browser (`cire/api/src/middleware/osn-auth.ts`). Everything downstream still keys on the `usr_*` profile id, so the role gates and ARC bridges did not move.

---

## Vendor principal — OSN org membership via ARC

`vendorOrgMember()` (middleware in `cire/api/src/middleware/vendor-org-member.ts`) gates `/api/vendor/*`. It:

1. Calls `osnAuth()` to verify the caller has a valid `aud:"osn-access"` JWT → `c.var.osnProfileId = sub`.
2. Makes an ARC-gated S2S call to `@osn/api` `GET /organisations/internal/:orgId/membership` (scope `org:read`) to confirm the caller's OSN profile is a member of the org identified by the request context.
3. Sets `c.var.vendorOrgId` and `c.var.directoryVendorId` for downstream handlers.
4. Returns **403** if the profile is not a member; **503** (fail-soft) if the ARC call is unavailable.

**Scope:** `org:read` — resolves org membership without exposing the org's full member list. cire-api's ARC registration at osn-api must hold this scope with every other one cire-api signs with; on production the production operator workflow sets them ([[production-deploy#6.2 Register cire's ARC public key with osn-api]]).

**ARC bridge pattern:** identical to the existing `graph:read` / `graph:resolve-account` bridges (co-host handle resolution, guest account-linking). Key-optional + fail-soft: absent ARC key → 503, never a bypass.

**One listing per org / many categories per listing:** an org owns at most one directory listing, counting a claim it is waiting on. `directory_vendors.owner_org_id` and `review_org_id` each carry a unique index, so a second listing for the same org fails at the database, and `consumeClaim` refuses a claim into an org that already owns a listing or waits on one (409 `org_has_listing`) before it spends the token. `getListingByOrg` and `upsertListingForOrg` rely on this. A first save inserts only while the org owns no listing and waits on none, in one statement; when another first save got there first it updates that listing, and when a claim did it answers 409 `listing_awaiting_confirmation`. An org wanting separate listings per line of business (photo vs video) uses a second OSN org. `directory_vendor_categories` holds many service categories per listing.

---

## Email-verification claim flow

The claim flow lets an organiser assert "this CRM entry is the same business as that directory listing" and lets the vendor ask for the listing by clicking a link sent to the business email. The organiser chooses that address, so a redeemed link proves control of an inbox and nothing more. It never binds the listing by itself: the claim waits for an operator, who confirms or rejects it ([[#Operator review of claims]]).

### Step-by-step

1. **Organiser seeds the directory.** `POST /api/organiser/weddings/:weddingId/vendors/:vendorId/list-in-directory` (`weddingEditor()`-gated). cire-api (`directoryService.seedFromCrm`):
   - Checks the CRM row belongs to the wedding, then inserts a new `listed = 'draft'` `directory_vendors` row from the request body, with its categories, and links the CRM row to it.
   - Mints a 256-bit claim token and stores its SHA-256 hash in `vendor_claims` with a 7-day expiry.

2. **The claim link goes to the vendor by email only.** cire-api sends the `@shared/email` `vendor-claim-invite` template, carrying `/claim/?token=<raw>`, to the address the organiser entered. The response never carries the link. Nothing checks that the address belongs to the vendor, so a claim proves control of that inbox and nothing more. The response is `{ directoryVendorId, invited }`, and the portal says "we emailed <address>" or, when `invited` is false, warns that the invite did not send. A couple's enquiry to an unclaimed listing mints a further token and emails it to the listing address (`issueClaimForListing`), so a listing can hold several live tokens at once.

3. **Vendor consumes the claim.** The vendor navigates to `vendor.cireweddings.com/claim/?token=<raw>`, signs in with their OSN account, picks an OSN org they belong to (creating an org, if they have none, happens in the OSN app first — not the portal), and the portal calls `POST /api/vendor/claims/:token/consume` with the raw token in the path and `{ orgId }` in the body. cire-api:
   - **Burns the token first, in one statement that carries every check**: `UPDATE vendor_claims SET consumed_at = now WHERE token_hash = ? AND consumed_at IS NULL AND expires_at >= ? AND EXISTS (its listing, unowned and not pending) AND NOT EXISTS (a listing the picked org owns or waits on) RETURNING directory_vendor_id`. The hash is SHA-256 of the raw value presented. Of two concurrent requests, one changes the row and the other matches nothing. Expiry is compared to the millisecond: `expires_at` holds whole seconds, so the burn binds the ceiling of now.
   - **A burn that matches nothing spends nothing.** One read then names the refusal, checking in this order: a token that is unknown, consumed or expired, or a listing that is gone, claimed or already pending, fails `ClaimInvalid` (410); an org that owns or waits on a listing fails `OrgAlreadyHasListing` (409 `org_has_listing`), and the vendor can pick another org with the same token. A claim that passes every check by the time of that read changed in between, and fails `ClaimInvalid`. A failure after the burn leaves the token spent and the listing unbound, never bound with a reusable token.
   - **Then records the pending claim and burns the listing's other tokens**, in one batch. The write sets `review_org_id`, `review_profile_id` and `review_requested_at`, and matches only while `owner_org_id` and `review_org_id` are both null: a second token can never move a claim to another org. It leaves `owner_org_id`, `claimed_by_profile_id` and `listed` alone, so every reader that decides "claimed" on them — `enquiries.open`, the vendor enquiry org gate, browse — still treats the listing as unclaimed: it is not live, couples' enquiries keep buffering, and no chat reaches the claimant. The second UPDATE spends every other live token for the listing. The row comes back from the write's `RETURNING`, read beside the listing's categories; a listing that has gone, been claimed or gone pending by then fails `ClaimInvalid`, with the token already spent. If the org gains a pending claim between the burn and the write, the unique index stops the batch and the claim fails `OrgAlreadyHasListing`, also with the token spent. A claim is four statements over two round trips — the burn, then the batch's two writes beside the category read — and a refusal is two (`directoryService.consumeClaim` in [`directory.ts`](../../cire/api/src/services/directory.ts)).
   - Logs `vendor claim awaiting operator review` with the listing id, and counts `cire.vendor_claim_review.events{event="requested"}`.
   - Returns the listing with `awaitingConfirmation: true`, which the portal carries to its editor so the editor need not fetch it again.

4. **The portal hands the listing to the editor.** The claim page writes the listing, with its contact details, to `sessionStorage` (`cire.vendor.claimed-listing`) and redirects to the dashboard at `/#/orgs/<id>`. The dashboard takes it off storage as the page loads, before anything renders and whether or not the vendor is signed in, and holds it in page memory for the first editor that opens; an editor opened for a different org drops it and fetches. The storage copy therefore lives for that one redirect. Code: `drainClaimedListing` and `takeSeededListing` in [`vendor-store.ts`](../../cire/vendor/src/lib/vendor-store.ts).

### Fail-soft email

The `vendor-claim-invite` email template (`shared/email/src/templates/vendor-claim.ts`) is sent with the claim link and a brief call-to-action. A failed send never fails the request: `sendClaimInviteEmail` logs it (`Effect.logWarning`) and resolves to `false`, and the endpoint returns 200 with `invited: false`. There is no other way to deliver the link, and listing the vendor again creates a second draft listing.

The claim page's preview (`GET /api/vendor/claims/:token`) returns 404 for a token that is spent or expired, or whose listing is gone, claimed or waiting on an operator.

### Operator review of claims

While a claim waits, the listing is `draft` with no owner. The claimant's portal shows it with an "awaiting confirmation" chip and a note, and no form: `GET /api/vendor/orgs/:orgId/listing` returns it with `awaitingConfirmation: true`, and `PUT` answers 409 `listing_awaiting_confirmation`, since a save always puts a listing live. `issueClaimForListing` mints no further token for it, so a couple's enquiry email carries no claim link.

**How the operator learns of it.** The daily cron (04:00 UTC) counts the claims still waiting. When any are, it logs `vendor claims awaiting operator review` with the count (Workers Logs, kept 7 days) and, on a deployed tier whose Worker has both `CIRE_OPS_EMAIL` and `RESEND_API_KEY`, emails that address one reminder (`vendor-claim-review-pending` in `@shared/email`). The email holds the count, the age in days of the oldest claim and the `list` command for the tier; no listing, claimant or contact detail. One email a day at most, so the reminder costs at most 31 sends a month against the Resend free plan's 100 a day and 3,000 a month (resend.com/pricing), which every cire email shares. A per-claim email was rejected: its sends grow with claims, and it would add a mail call to the request path. Each claim also writes a `logWarning` when redeemed. The metric `cire.vendor_claim_review.events` counts claims, hand-offs and reminders (`operator_alerted`, `operator_alert_error`), but cire's metrics export nothing on workerd yet ([[cire-workerd]]).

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
- **Confirm** refuses a listing with no pending claim, one already owned, an org that already owns another listing, an org OSN does not have, and a profile that has left the org. It moves `review_org_id` and `review_profile_id` into `owner_org_id` and `claimed_by_profile_id` and sets `listed = 'live'`, in one UPDATE that repeats the checked state in its `WHERE`. New enquiries go straight to the vendor from then on.
- **Reject** clears the `review_*` columns. The listing is unowned and claimable again; its tokens were all spent by the claim, so the next new enquiry thread mints the next one.
- **Record** each decision (listing id, confirm or reject, why) where the team keeps operator actions, per [[access-control#Internal admin actions on user data]].

Every value the script puts in SQL is checked against a strict id pattern first (`wrangler d1 execute --command` takes no bound parameters), and writes use `RETURNING`, so a claim that changed between the check and the write reports zero rows rather than half-applying. Tests run its SQL against SQLite built from the real cire and OSN migrations (`scripts/tests/cire-vendor-claim-review.test.ts`).

**Hand-off after a confirm.** A raw UPDATE cannot run app code, so the daily cron (04:00 UTC, `claimReviewService.sweep` in [`claim-review.ts`](../../cire/api/src/services/claim-review.ts)) hands buffered enquiries over: every open enquiry with `routing = 'thread'`, no chat and a `pending_body`, on a listing with a `claimed_by_profile_id`, gets its chat provisioned and its first message sent (`flushBufferedEnquiry` in [`enquiries.ts`](../../cire/api/src/services/enquiries.ts)). The work is read from that state, not from a flag, so a failed hand-off stays buffered and is retried the next day. The queue is the partial index `vendor_enquiries_buffered_idx`, oldest `updated_at` first, and a failure bumps `updated_at`, so an enquiry that keeps failing moves to the back rather than holding every run's slots. A re-open of an email enquiry also hands it off (see [[cire-vendor-billing#The vendor gate]]); before provisioning, each writer claims the enquiry by setting `handoff_until` 15 minutes ahead, in one UPDATE for the whole run that matches only an open thread with no chat and no claim held, so two writers never provision a chat for one enquiry. The record and the failure path clear the claim; one a crashed writer left runs out, and the next run hands the enquiry off.

A retry reuses the chat an earlier attempt provisioned:

1. **Chat.** Reuse `handoff_chat_id` when set; otherwise provision one.
2. **Send the buffered body**, unless the reused chat already holds a message. Only this send can reach that chat, since every reply path refuses while `zap_chat_id` is null, so a message there means an earlier attempt sent it and failed to record it.
3. **Record delivery** in one UPDATE: set `zap_chat_id`, clear `pending_body` and `handoff_chat_id`, matching only while the enquiry is an open thread with `zap_chat_id IS NULL`.

A failure after provisioning writes the new chat to `handoff_chat_id` in the same UPDATE that bumps `updated_at`, so success and failure each cost one D1 write. That UPDATE matches only while the row still holds the claim this attempt took: an attempt that outlives its 15 minutes changes nothing, since the row may be another writer's by then. Any other failure keeps the chat too, including a transient one on a reused chat, or a send that landed before the attempt failed, whose retry then skips the send. Only a definite refusal from zap for that chat (403, 404, 409 or 410, `ZapChatRejected` in [`zap-bridge.ts`](../../cire/api/src/services/zap-bridge.ts)) clears `handoff_chat_id`, so the next attempt provisions a new chat rather than failing on the old one for good. A crash that skips that write can still leave a chat unrecorded in Zap. `zap_chat_id` alone tells readers that a thread exists, and it is set only once the body is delivered, so an open enquiry has exactly one of `zap_chat_id` and `pending_body` at all times. A run takes at most 10 enquiries (20 zap-api calls, the claim and 10 D1 writes), because the cron shares one invocation's Free-plan subrequest and D1 query ceilings with the other jobs ([[free-tier-limits]]). Until the sweep reaches an enquiry, the vendor sees it in their inbox but a reply answers 409 `awaiting_vendor`, for up to a day. Without vendor chat configured (`ZAP_API_URL`, as on dev) nothing is handed off and the cron logs that enquiries are waiting. An enquiry whose wedding is soft-deleted is not taken: it stays buffered, and a restore puts it back in the queue ([[cire-auth#Soft-deleted weddings]]).

---

## Organiser Vendor CRM

Routes: `/api/organiser/weddings/:weddingId/vendors` — gated by `osnAuth()` + appropriate wedding gate.

| Method   | Route                                  | Gate              | Description                                                                           |
| -------- | -------------------------------------- | ----------------- | ------------------------------------------------------------------------------------- |
| `GET`    | `/vendors`                             | `weddingMember()` | List every CRM entry                                                                  |
| `POST`   | `/vendors`                             | `weddingEditor()` | Create CRM entry                                                                      |
| `POST`   | `/vendors/reorder`                     | `weddingEditor()` | Set the order; the portal does not call it                                            |
| `PATCH`  | `/vendors/:vendorId`                   | `weddingEditor()` | Change the fields the body names, `null` to clear one, and answer the whole row       |
| `DELETE` | `/vendors/:vendorId`                   | `weddingEditor()` | Delete the entry, and its enquiry by cascade. Its budget lines stay, linked to nobody |
| `POST`   | `/vendors/:vendorId/budget-lines`      | `weddingEditor()` | Put the vendor in the budget: [[cire-budget#A line's vendor]]                         |
| `POST`   | `/vendors/:vendorId/list-in-directory` | `weddingEditor()` | Seed a draft directory listing and email the vendor a claim link                      |

Service: `cire/api/src/services/vendors.ts` — `vendorsService` (Effect).

### In the portal

[`VendorsView`](../../cire/host/src/components/VendorsView.tsx) lists the vendors by status. An owner or editor also gets the add form, and on each row a status, Edit, Budget, "List in directory" and a ✕, with Enquire on a vendor linked to a listing; a viewer gets none of them. How the edit form looks and behaves is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, Changing a row in place.

- **An edit sends only what changed.** [`vendor-words.ts`](../../cire/host/src/lib/vendor-words.ts) compares the form with the row as it stood when the form opened. A cleared field goes as `null`. The answer replaces the cached row. The list is read again only when a read was already out, because that one left before the change and would put the old row back. Status changes and saves to one row go one at a time ([`write-queue.ts`](../../cire/host/src/lib/write-queue.ts)), since each answer is a whole row: a save waits for a status change before it, a second status waits for the first, and the row shows the last status chosen throughout. Edit, Cancel and the status all wait while a save is out.
- **A quote goes through one function**, [`quote-entry.ts`](../../cire/host/src/lib/quote-entry.ts), in the add form and the edit form. It reads the typed amount in the wedding's own currency ([[cire-budget#Money]]), and refuses it when the currency has changed since the typing began. The check reads settings at most a minute old, so a co-host's change inside that minute is missed. A quote nobody touched is not sent. Until the currency is known the quote is disabled, and the other fields can still be saved.
- **A delete waits for its undo toast** ([[toast]]). [`deleted-vendors.ts`](../../cire/host/src/lib/deleted-vendors.ts) holds the ids of the vendors being deleted, and the vendor and enquiry caches leave them out as they are read. So a read that lands in the undo window, or crosses the `DELETE`, brings nothing back, and Undo restores the row and its enquiry with no request. A refused `DELETE` restores them too, and reads the list again; it says so above the list, or in a toast when My vendors has been left. A 404 counts as deleted, since a co-host got there first. The toast names the enquiry when the inbox has been read, and otherwise says any enquiry goes too: `GET /vendors` does not say whether there is one. For a vendor with a budget line it adds that the line stays.
- **A row shows the vendor's budget lines** in the Budget's own figures, read from the Budget's cache ([`budget-store.ts`](../../cire/host/src/lib/budget-store.ts)), and says where the two quotes differ. Its Budget button opens the panel that adds, links or unlinks a line. What each does is in [[cire-budget#A line's vendor]].
- **Booking offers the tasks it may finish.** Once a change to Booked has saved, or a vendor is added as Booked, the row lists the starter checklist's open booking tasks, each unticked ([[cire-checklist-tasks#Booking a vendor]]).
- **A write to the listing sees a waiting delete through.** The server puts an enquiry, or an add from Browse, on the vendor the wedding already has for that listing, so a `DELETE` still to come would take both. [`vendor-writes.ts`](../../cire/host/src/lib/vendor-writes.ts) knows which listing each vendor being deleted came from: Send and "Add to wedding" send that `DELETE` at once, take its toast down and wait for the answer, and only then write. When the `DELETE` is refused the write goes on the vendor that stayed. Opening the composer sends nothing, but Undo is out of reach under it ([[toast]]), and the toast can run out meanwhile. An enquiry it finds that goes with the vendor is not mentioned, since Enquiries hides it. Send then reads again once the `DELETE` is answered: if there are events or a guest number to choose from, it stops and shows them before anything goes, since the first read offers none beside an earlier enquiry. When a refused `DELETE` brings the vendor back, the composer says the enquiry stands and sends nothing.
- **Browse follows.** Once the `DELETE` has gone, a Browse page read earlier, or out at the time, offers that vendor's listing again ([`directory-store.ts`](../../cire/host/src/lib/directory-store.ts)). A read made after that is believed, so a listing a co-host has added again says Added. An enquiry adds its vendor to the wedding, so its card says Added as soon as the send is answered, as after an add. When the button that was pressed goes with it, focus moves to the card's View, or to Close in the listing's dialog.
- **The rail's count follows.** An enquiry to a vendor the list lacks, or an add whose answer carries no row, marks the vendor list stale and reads it again at once (`readVendors`), since the rail draws the cache and does not read on its own. A read that was out at the time is dropped.
- **Enquiries follows.** An enquiry goes into the inbox if it is loaded. A read of its first page that is out at the time may lack the enquiry, so it is dropped ([`enquiries-store.ts`](../../cire/host/src/lib/enquiries-store.ts)). When the view is open it reads again, and otherwise it does so when it next opens.

Tests: `VendorsView.dom.test.tsx`, `VendorsView.edit.dom.test.tsx`, `VendorsView.undo.dom.test.tsx`, `VendorsView.writes.dom.test.tsx`, `VendorsView.budget.dom.test.tsx`, `VendorsView.booking.dom.test.tsx`, `vendor-enquiry-lists.dom.test.tsx`, `row-editor.browser.test.tsx` and `vendor-budget.browser.test.tsx` in `cire/host/tests/components/`. The E2E money flow, `tools/e2e/tests/support/cire-vendor-quote.ts`, edits a vendor in a yen wedding, takes a delete back, and lets one go through, checking the `vendors` and `vendor_enquiries` rows; `cire-vendor-budget.ts` beside it follows a vendor's budget lines through both views.

---

## Vendor portal routes (consumed by `cire/vendor`)

The claim and listing routes, `createVendorPortalRoutes` in [`vendor-portal.ts`](../../cire/api/src/routes/vendor-portal.ts). The enquiry inbox under `/api/vendor` is a separate instance, [`vendor-enquiries.ts`](../../cire/api/src/routes/vendor-enquiries.ts).

| Method  | Route                                  | Gate                                             | Description                                                                                                                                   |
| ------- | -------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/api/vendor/claims/:token`            | none                                             | Public claim preview; 404 when the token or its listing cannot be claimed                                                                     |
| `POST`  | `/api/vendor/claims/:token/consume`    | `osnAuth`, then membership of the body's `orgId` | Consume a claim token; record a claim for that org that waits for an operator (409 `org_has_listing` if the org already owns or waits on one) |
| `GET`   | `/api/vendor/orgs`                     | `osnAuth`                                        | The caller's OSN organisations, over ARC                                                                                                      |
| `GET`   | `/api/vendor/orgs/:orgId/listing`      | `osnAuth`, then org membership                   | Read the org's listing                                                                                                                        |
| `PUT`   | `/api/vendor/orgs/:orgId/listing`      | `osnAuth`, then org membership                   | Create or update the org's listing; 409 while a claim is held                                                                                 |
| `GET`   | `/api/vendor/orgs/:orgId/availability` | `osnAuth`, then org membership                   | The listing's calendar; `{ "availability": null }` with no listing                                                                            |
| `PATCH` | `/api/vendor/orgs/:orgId/availability` | `osnAuth`, then org membership (any role)        | Mark or clear 1 to 200 days; 404 with no listing, 409 while a claim is held                                                                   |

**Every route here shares one per-IP limiter**, 20 requests a minute (`defaultVendorPortalLimiter` in [`app.ts`](../../cire/api/src/app.ts)), which answers 429 with `Retry-After: 60` before `osnAuth`, the org check and the handler run. A limited claim consume therefore spends no claim statement, makes no ARC call, and does not even read the `cire_org_session` cookie's session row or verify a bearer token. `tests/routes/vendor-portal.test.ts` pins both paths: none of the work runs on a limited bearer request or a limited cookie request.

---

## Vendor billing

A vendor organisation subscribes to Cire Vendor Pro (`vendor_pro`) through Cire's billing Worker ([[cire-billing]]). With `VENDOR_BILLING_ENFORCED` on, a new enquiry to a listing an organisation owns asks billing first: one to a subscriber opens a thread as above, and one to any other organisation goes to the listing's address by email, with the couple's address, after the composer has told the couple so. The flags, the billing routes, the vendor gate, what the couple sees, the portal's billing view, the email retries and the launch order are in [[cire-vendor-billing]].

---

## Vendor portal (`cire/vendor`)

The vendor self-service portal (`vendor.cireweddings.com`) is a static Astro + SolidJS site living in `cire/vendor/`, served by the `cire-vendor` Worker's static assets. It is the browser surface vendors use after an organiser sends them a claim link.

### Screens (left-to-right user flow)

| Screen               | Path                                        | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign-in              | `/login`                                    | `@cire/ui`'s `SignInCard`, the host portal's page but for the portal's name ("Cire · Vendor portal"). One button. `SignInPanel` calls `startSignIn` from `@shared/rp-auth` — a top-level navigation to cire-api's `/api/auth/oidc/start` — and the passkey ceremony happens on musubi's own origin. A second "Create account with musubi" button (`startCreateAccount`, the same call plus `prompt=create`) was removed 2026-08-06: only the issuer knows whether this person already has an account, its sign-in screen carries its own "No account yet? Create one", and asking here just made cire guess. On mount the panel also calls `resumeSession`, which asks `GET /api/auth/session` behind the rendered page and sends a vendor who still holds a cire session to the page they were bounced off (`?returnTo`, a same-origin path) or the dashboard — the button shows either way. After the press it reads "Connecting to musubi…", and a declined or failed sign-in comes back to this page with its notice |
| Org picker           | `/` (authenticated, no listing)             | `OrgPicker` island — lists the vendor's existing OSN orgs; on pick, transitions to the listing editor. **The portal does NOT create organisations** — an org is an OSN account-level entity created in the OSN app. A vendor with no org sees an `EmptyState` and must create one in musubi first. _Follow-up closed 2026-08-06:_ the empty state is now a **link** to `PUBLIC_OSN_ACCOUNT_URL`/settings/organisations, not two paragraphs of instructions with nothing to click.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Listing editor       | `/` (authenticated, listing found)          | `ListingEditor` island — loads the vendor's directory listing via `GET /api/vendor/listing` and lets them update name, description, category, website URL; saves via `PUT /api/vendor/listing`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Availability         | `/#/orgs/<id>/availability` (authenticated) | `AvailabilityPanel`, between Listing and Billing in the organisation's strip: pick a status, press days or a weekday heading, and save them together. See [[#Availability]]                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Organisation billing | `/#/orgs/<id>/billing` (authenticated)      | `BillingPanel`, the open organisation's Billing view beside its listing, picked from a strip: Vendor Pro's state, its plans and "Manage billing", and where Stripe sends the vendor back. See [[cire-vendor-billing#What the vendor sees]]                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Claim landing        | `/claim`                                    | `ClaimApp` island — renders a claim preview (listing name + organiser) from `GET /api/vendor/claim/preview?token=<raw>`; on "Accept" calls `POST /api/vendor/claim` with the raw token + selected org id; strips the token from the URL via `history.replaceState` immediately on mount (**token-strip**). Sign-in is a redirect to musubi and back, which unloads the page, so the token waits in `sessionStorage` until the claim lands, then goes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### API surface

- **osn-api** — the portal does not call it at all. Since the 2026-07-27 OIDC swap the browser holds a cire session cookie, not an OSN token, so it has nothing to send. The caller's orgs come from cire-api's `GET /api/vendor/orgs`, which resolves them over ARC (`profileOrgs` in `cire/api/src/routes/vendor-portal.ts:52`). **Org creation is still not here** — an org is an OSN account-level entity, created in the OSN app.
- **cire-api** — `/api/vendor/*` routes gated by `osnAuth()` plus an inline ARC org-membership check. Called via the `authFetch` from `@shared/rp-auth`, which sends `credentials: "include"`. Cross-origin (portal → `api.cireweddings.com`), so cire-api's `WEB_ORIGIN` must include `vendor.cireweddings.com`.

`vendor.cireweddings.com` is not in osn-api's production `OSN_CORS_ORIGIN`, which holds `https://musubi.social` alone ([[production-deploy]] §3.1). Nor is it in `OSN_ORIGIN` — that list is the WebAuthn expected-origin allowlist, and with the RP ID on `musubi.social` a ceremony from a cireweddings.com host is illegal whatever the list says.

### Look and feel

**Redesigned 2026-08-06**, bringing across the host-portal work of #372–#378.
The portal now shares `cire/host`'s design system: the two OKLCH ramps
(dark default, light via both `prefers-color-scheme` and an explicit
`data-theme`), self-hosted Schibsted Grotesk + Cormorant Garamond, the shared
`ui/` primitives, and one sticky top bar in place of the old masthead-plus-nav-row.

The deltas — narrower measure, no italic, a three-name haptics vocabulary,
`cire.vendor.*` storage keys, a two-tab strip instead of a command palette, and
account management as a link out rather than an in-portal panel — are recorded
in **`cire/vendor/DESIGN.md`**, which is deliberately a delta document: the
system itself lives in `cire/host/DESIGN.md`.

**The profile menu loads late.** `TopBar.tsx` imports `ProfileMenu` with `lazy()`: the house menu's chunk, UI SDK's menu inside it, is about 54 KB gzip, and the island is `client:only`, so anything on its path holds back the first real frame. Until it loads, the top bar draws a stand-in avatar button; hovering or focusing it starts the load, and so does the first idle moment (`requestIdleCallback`, at most 3 seconds). A press on the stand-in loads the menu and opens it, through its handle so focus moves into it. The organiser portal loads its menu eagerly, since its top bar draws the wedding switcher, also a house menu, in its first frame. The menu that opens on load waits one frame (`ProfileMenu.tsx`): the open runs outside `onSettled`, where Solid 2 refuses to create reactive primitives.

_Measured 2026-12-16 — `bun run --cwd cire/vendor build`, then `gzip -nc dist/_astro/dropdown-menu.*.js | wc -c` in `cire/vendor`: 54315 bytes._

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
2. cire-api redirects to `id.musubi.social/authorize` with PKCE S256; the ceremony and consent run on musubi's own origin.
3. The issuer redirects back to cire-api's `/api/auth/oidc/callback`. cire-api exchanges the code **server-side**, reads `osn_profile_id` off the ID token, and sets its own opaque session cookie before bouncing the browser back to the portal.

The browser never holds an OSN token. `useAuth` from `@shared/rp-auth/solid` reads the session with `GET /api/auth/session` and gives islands an `authFetch` that sends the cookie; a 401 means the session is gone and the panel offers sign-in again. Account management — passkeys, recovery codes, connected apps — links out to `PUBLIC_OSN_ACCOUNT_URL` (`cire/vendor/src/lib/osn.ts`), because those are bound to the `musubi.social` RP ID.

Full contract in the OSN wiki: `[[cire-auth]]`, `[[oidc-provider]]`, `[[musubi-identity-migration]]`.

---

## Directory browse (organiser, S3)

A **Browse** sub-tab inside the organiser Vendors module, backed by the endpoints below.

### `GET /api/organiser/weddings/:weddingId/directory`

Gate: `weddingMember()` (any role — owner, editor, or viewer can browse).

Returns **live-only** (`listed = 'live'`) directory listings. Filters:

| Query param        | Behaviour                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `category`         | Exact match against `directory_vendor_categories.category` (EXISTS subquery)             |
| `q`                | Case-insensitive substring match on `name` + `description` (LIKE with escaped wildcards) |
| `location`         | Case-insensitive substring match on `location_text`                                      |
| `limit` / `offset` | Pagination (`limit` clamped 1..50 default 24; `offset` ≥0; `total` count returned)       |

Each listing in the response includes an `inWedding` boolean — `true` if a `vendors` CRM row already links this listing to the requesting wedding (i.e. it was already added via the `/add` endpoint below). The response includes organiser contact details (`email`, `phone`) from `directory_vendors`; they are displayed to the wedding's authenticated organisers.

Each listing also carries `availability`: the couple's coming events on days this vendor has marked ([[#Availability]]).

Service: `directoryService.browse` in `cire/api/src/services/directory.ts`. Fail-soft: a DB error returns an empty result set rather than a 500, and a failed availability read alone leaves every listing with no availability.

### `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/add`

Gate: `weddingEditor()` (owner or editor; viewers get 403).

Adds a directory listing to the wedding's Vendor CRM. The handler:

1. Reads the listing with `directoryService.getLiveListingById(listingId, weddingId)` — one statement that returns the listing, its categories and `inWedding`, the same "is this listing already in this wedding's CRM" EXISTS test browse makes. A missing or not-`live` listing returns 404 `listing_not_found` (draft listings cannot be added).
2. Validates the request body's `category` is one of the listing's categories (400 `invalid_category` otherwise). This check comes before the duplicate check, so a duplicate add with a wrong category is a 400.
3. Deduplication: `inWedding` true returns **409** `already_in_wedding` without trying the insert. The `vendors_wedding_directory_uniq` **partial unique index** (`UNIQUE (wedding_id, directory_vendor_id) WHERE directory_vendor_id IS NOT NULL`) catches a concurrent race. The route reads the defect through `driverErrorText` (`isDirectoryDuplicate`), so a failure naming `vendors.directory_vendor_id` maps to the same **409** `already_in_wedding` on bun:sqlite and on D1, where the reason sits on the error's `cause` ([[cire-development]]). Any other failure is a 500.
4. Otherwise snapshots the listing's `name`, `email`, `phone` into a new `vendors` CRM row for the wedding under the chosen `category`, with `status = 'researching'`, `directory_vendor_id` linked, and `sort_order` one past the top of its status group (`vendorsService.create` reads that one row, not the group).

Routes in `cire/api/src/routes/vendor-directory.ts`.

### `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach`

Gate: `weddingEditor()`, Crimson and a per-user limiter of its own (`enquiryReachLimiter`), apart from the enquiry writes'; it lives beside them in `cire/api/src/routes/organiser-enquiries.ts`. The enquiry composer reads it when it opens: whether the vendor replies by email, and so would get the couple's address, and whether it can take an enquiry at all. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. It also answers `sharing`: what the couple may choose to send ([[#The details a couple sends]]). A listing that is missing, or not live and never written to by this wedding, is 404 `listing_not_found`. See [[cire-vendor-billing#What the composer asks before a send]].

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
- **What was sent stays as sent.** Details for a vendor the wedding already wrote to answer 409 `already_enquired`, before anything is asked, minted, written or mailed. When a co-host's send lands between that check and the write, the answer is the same and the co-host's enquiry stands; a claim link or a chat may have been made by then. A send without details answers 201 with `created: false` when it found an enquiry rather than wrote one, and the composer then says the couple has already enquired, not "Enquiry sent".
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
