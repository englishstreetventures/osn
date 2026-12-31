---
title: Cire plan tiers
aliases:
  - cire tiers
  - plan tiers
  - Ivory Gold Crimson
  - unlock codes
tags: [systems, cire, entitlements, tiers, phase1]
related:
  - "[[cire-upgrades]]"
  - "[[cire-auth]]"
  - "[[cire-budget]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-registry]]"
  - "[[cire-vendors]]"
  - "[[cire-plus-ones]]"
  - "[[cire-invite-designs]]"
  - "[[cire-invite-builder]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-seating]]"
last-reviewed: 2026-12-31
---
# Plan tiers — what a wedding has paid for

Every wedding is on exactly one plan tier, stored on the wedding row itself as
`weddings.tier`. The tier decides which portal modules open, how many guests
the wedding may hold, and how many people besides the couple may help run it.
The API enforces it, a 402 from a tier gate, and the organiser portal reads the
same rule only so it never offers a module the API would refuse.

## The tiers

The list is ranked lowest first, and the order **is** the ranking:
`tierAtLeast(held, min)` compares positions, so a higher tier includes
everything a lower one does.

| Tier | Price | Opens | Guest cap | People limit |
|---|---|---|---|---|
| `ivory` | free | The invite and its design, events, the guest list, RSVPs, import, settings, co-hosts, the vendor directory and enquiries to vendors | 100 | 6 |
| `gold` | paid | Everything in Ivory, plus the budget, the checklist, the run sheet, the gift registry, the seating chart and the couple's own RSVP questions | 500 | 15 |
| `crimson` | paid | Everything in Gold, plus the couple's own vendor list (the CRM), a vendor or its quote in the budget, and an envelope for the invitation | 1,000 | 40 |

`cire/api/src/services/tiers.ts` is the authority (`TIERS`, `tierAtLeast`,
`TIER_GUEST_CAP`, `TIER_PEOPLE_LIMIT`). `cire/host/src/lib/tiers.ts` mirrors the list and the
ranking for the portal, and `cire/host/tests/lib/tiers.test.ts` pins the order.
On both sides a stored value that is not a known tier reads as `ivory`
(`normaliseTier`, `tierOf`), the tier that opens nothing paid, so an unknown
string can never unlock a module.

What a tier costs is not in this repository: each paid tier is a Stripe Price
configured per deployment — see [[cire-upgrades]].

---

## Database

### `weddings` — the tier itself (migration 0073)

| Column | Type | Notes |
|---|---|---|
| `tier` | `text NOT NULL DEFAULT 'ivory'` | `ivory` \| `gold` \| `crimson` |
| `tier_source` | `text` | How the wedding reached its tier: `purchase`, `comp`, `code` or `migration`. NULL on a wedding that has never left Ivory |
| `tier_granted_by` | `text` | `stripe:<purchase id>` for a purchase (the buyer is on that purchase row), `script:<operator>` for a comp, `code:<unlock code id>` for a code (the owner who redeemed it is on the redemption row). NULL on a migrated wedding |

There is no guest-cap column: the cap is derived from the tier, so the two
cannot drift.

**A tier only ever moves up on its own.** The grant is one conditional
`UPDATE … WHERE id = ? AND tier IN (<tiers below the target>)`
(`tierGrantStatement` in `tiers.ts`), so a wedding already on the target or
above it is left alone, with its attribution. A purchase change settled
twice, or a late one for a Gold purchase on a wedding that has since reached
Crimson, changes nothing. Lowering a tier — after a refund — is a deliberate operator act with
`grant-tier.ts --lower` (below); nothing lowers a tier automatically. A
purchase priced as an upgrade from a tier adds one condition: its grant matches
only while the wedding still holds that tier, so a from-Gold Crimson paid after
the wedding was lowered to Ivory raises nothing ([[cire-upgrades]]).

Migration 0073 lifted every wedding whose legacy entitlement rows had already
paid for more: `vendors` or `capacity_1000` to Crimson, then `registry` or
`capacity_500` to Gold, each with `tier_source = 'migration'`.

### `wedding_entitlements` — one-off capabilities

A row-presence table: a row `(wedding_id, entitlement)` means the wedding holds
that one-off capability. Primary key `(wedding_id, entitlement)`; `source` is
`purchase` or `comp`; `provider_ref` carries the provider reference on a
purchase.

**The only key the API reads is `premium_templates`.** A wedding below Crimson
may hold it as a one-off; Crimson includes every envelope anyway. The rule,
"Crimson, or the row", is one function,
`mayUsePremiumTemplates(tier, holdsRow)` in `cire/api/src/services/tiers.ts`,
and every check below decides through it:

| Where | When | How it reads the tier and the row |
|---|---|---|
| `PUT …/invite/design` (a premium design) and `PUT …/invite/envelope` (any envelope; `null` reads nothing) | On save; 403 `premium_design` or `premium_envelope` | `tierService.hasPremiumTemplates`, handed the tier `weddingEditor` already read: no statement on Crimson, the primary-key probe of the row below it. Called without a tier it reads both in one statement |
| The guest read `GET /api/invite/:slug` (and `POST /api/invite/resolve`) | On every guest load: a wedding not allowed serves `envelopeId: null` | The tier and an `EXISTS` on the row (`holdsPremiumTemplatesSql`), inside the read's one statement |
| The organiser read `GET …/invite` | On every load, as `envelopeEntitled` | The same columns, in its one statement |

So an envelope is gated on read as well as on write: a wedding whose tier is
lowered (`grant-tier.ts --lower`) and holds no row stops showing guests its
envelope at once, while the organiser still sees the stored choice, switched
off. A premium design is gated on save only. `premiumTemplateHolders` reads the
key for the wedding list. It is comp-only: nothing sells it today, and every
design is free while the premium designs are dormant ([[cire-invite-designs]]).
Every envelope is premium ([[cire-invite-builder#API surface]]).

The other keys in the enum (`vendors`, `registry`, `capacity_500`,
`capacity_1000`, `ai`) are what 0073 read to set each wedding's tier. Their rows
are still in the table and nothing reads them. englishstreetventures/osn#1315
deletes them and narrows the enum once the tier release is deployed.

---

## The tier gate — `weddingTier(db, min)`

`cire/api/src/middleware/wedding-tier.ts`. An Elysia plugin (scoped resolve plus
`onBeforeHandle`) mounted per route group. Every step is a before-handle hook,
run in `.use` order:

```
per-IP rate limiter, where the route has one  ← 429, before any credential work
osnAuth()                                     ← organiser session or OSN access JWT (401)
weddingMember / Editor / Owner / RunSheet     ← role gate (403)
weddingTier(db, "gold" | "crimson")           ← tier gate (402)
per-organiser rate limiter                    ← 429
```

**402 response contract:**

```json
{ "error": "payment_required", "tier": "gold" }
```

`tier` is the tier the route needs, which is what the portal's upgrade offer
names. A 402 means the caller's role is enough and the wedding's tier is not.

**It costs no query.** Every role gate already selects the wedding row to
authorise the caller; it selects `weddings.tier` in the same statement and
parks it on the context as `weddingTier`. The tier gate reads that
(`readWeddingTier` in `middleware/upstream-context.ts`). Mounted standalone —
which only tests do — it reads the tier itself with `tierService.tierOf`, and a
read that fails denies, logging a warning that names the wedding.

**It reads nothing when the role gate has refused.** The role gate's own
`onBeforeHandle` answers its refusal before the tier gate runs, so a stranger's
request never reaches a tier read, and the status order stays 401, then 403,
then 402. A refusal parked as `weddingGateError` but not yet answered still
stops the tier gate reading. A missing `weddingId` (the role gate has
already validated it) degrades to the 402 rather than throwing.

### Where it is mounted

| Tier | File | Mounts | Covers |
|---|---|---|---|
| Gold | `routes/budget.ts` | 3 | Every `/budget/*` route but the vendor link, reads included ([[cire-budget]]) |
| Gold | `routes/tasks.ts` | 2 | Every `/tasks/*` route, reads included ([[cire-checklist-tasks]]) |
| Gold | `routes/registry.ts` | 6 | The organiser registry, its link preview and the preview's thumbnails ([[cire-registry]]) |
| Gold | `routes/run-sheet.ts` | 2 | The day-of run sheet and the same thing as a file (`run-sheet.csv`), behind `weddingRunSheet()`, so a helper below Gold is refused 402 too. The file is gated where `tasks.csv` is not because it holds nothing the couple would lose: its tasks are in `tasks.csv`, its events in `events.csv`, and the archive carries the file itself at any tier ([[cire-run-sheet]]) |
| Gold | `routes/registry-stripe.ts` | 1 | Connect onboarding for gift payouts |
| Gold | `routes/registry-stripe-oauth.ts` | 1 | Starting the connection of a Stripe account the couple already have |
| Gold | `routes/seating.ts` | 4 | The seating chart's four groups: the read; making and deleting plans; choosing and renaming a plan; and every seat and table write with the room's layout ([[cire-seating]]) |
| Gold | `routes/rsvp-questions.ts` | 1 | Every write to an RSVP question or option; the reads are open at any tier ([[cire-rsvp-questions]]) |
| Crimson | `routes/budget.ts` | 1 | Linking a budget line to a vendor ([[cire-budget#A line's vendor]]) |
| Crimson | `routes/vendors.ts` | 3 | The vendor CRM ([[cire-vendors]]), putting a vendor in the budget, and listing a vendor in the directory or sending its invite again |
| Crimson | `routes/vendor-directory.ts` | 1 | Adding a listing to the vendor list. The directory and a listing's calendar are open at any tier ([[cire-vendors#Directory browse (organiser, S3)]]) |
| Crimson | `routes/organiser-enquiries.ts` | 1 | Putting an enquiry's quote in the budget (`add-to-budget`). Every other enquiry route is open at any tier, and a daily limit holds the new ones ([[cire-vendors#How many enquiries a wedding may send]]) |

`cire/api/tests/routes/tier-gate-pairing.test.ts` parses every file under
`cire/api/src/` and fails when a `weddingTier(` mount is not directly behind a
`weddingMember`, `weddingEditor`, `weddingOwner` or `weddingRunSheet` mount, or
when its tier is not the string literal `"gold"` or `"crimson"`. It also pins
the table above — which files mount the gate and how many times — so a new
gated route, or one that loses its gate, changes that list on purpose.

The guest side of the registry checks Gold inside the one statement that
resolves the wedding from its slug (`services/registry.ts`). A wedding below
Gold gets the same 404 as an unknown slug or an unpublished registry, so the
guest surface never tells a caller which of those it is.

The RSVP questions check Gold the same way, inside the claim's own statement: a
guest of a wedding below Gold sees no question, only the answers their household
has already given, and a save that gives an answer gets 409 `question_changed`.
A save that only clears answers passes at any tier, so a household can take back
what it gave. The organiser's reply route checks the tier only when the body
gives an answer, and answers 402.

### Ungated on purpose

| Route | Why |
|---|---|
| The upgrade routes (`/upgrade/*`) | Gating the route that sells a tier on that tier is a 402 loop ([[cire-upgrades]]) |
| `POST …/unlock-code` | The route that raises a tier with a code; a gate on it would be the same loop ([[#Unlock codes]]) |
| `GET …/gifts.csv` | The couple's own record of gifts; they can take it away whatever tier the wedding is on ([[cire-registry]]) |
| `GET …/budget.csv`, `GET …/tasks.csv` | The budget lines, payments and tasks the couple entered; they can take them away whatever tier the wedding is on ([[cire-budget]], [[cire-checklist-tasks]]) |
| `GET …/seating.csv` | The seating plans the couple set out: each event's plan in use, or every plan with `?plans=all` (the archive's `seating-plans.csv`), the file the locked card offers; they can take them away whatever tier the wedding is on ([[cire-seating]]) |
| `GET …/rsvp-questions`, `GET …/rsvp-answers`, `GET …/rsvp-answers.csv`, `GET …/catering.csv`, `GET …/catering-totals.csv` | What the couple asked and what their guests answered; a wedding that leaves Gold keeps both, and its owners can take them away ([[cire-rsvp-questions#Leaving Gold]]) |
| `GET` and `PUT …/guests/:guestId/rsvps/:eventId` | One reply, as an organiser reads and records it. Below Gold the read offers no question and still shows the answers on file, and the save may clear one; giving one is the 402 above ([[cire-rsvp-questions#One reply, for an organiser]]) |
| `GET …/module-rows` | How many rows `budget.csv`, `tasks.csv`, `gifts.csv` and `seating.csv?plans=all` would carry (`{ budgetLines, tasks, gifts, seats }`; `seats` counts a row for each seat in every plan, so a guest seated in two plans is two, and one for each table nobody sits at), so a locked card offers a download only when there is something in it |
| `POST …/archive` | The whole wedding as one ZIP, the gift, budget, checklist, seating, vendor and registry rows included: how an owner takes the wedding away, at any tier, before deleting it or their account ([[cire-development#CSV exports]]). `cire/api/tests/routes/wedding-archive.test.ts` downloads it for an Ivory wedding |
| `PUT …/settings` with `budgetTotalMinor` | A single number written by onboarding, not the budget module ([[cire-budget]]) |

A wedding whose tier no longer includes a module keeps that module's rows; it
cannot read them through the module until it is back on the tier. The budget,
the checklist and the seating chart hand them back as CSV instead, through the
routes above: owner only and limited per user, like every CSV export, in the
shared export group (`createOrganiserExportRoutes` in
`cire/api/src/routes/organiser-weddings.ts`). `cire/api/tests/routes/organiser-weddings.test.ts`
downloads the budget and checklist files, and `cire/api/tests/routes/seating.test.ts`
the seating file, for an Ivory wedding whose module reads answer 402, so a tier
gate added to that group fails them.

---

## Guest cap

| Tier | Cap (`TIER_GUEST_CAP`) |
|---|---|
| `ivory` | 100 (`BASE_GUEST_CAP`, the floor) |
| `gold` | 500 |
| `crimson` | 1,000 |

The cap counts real guests: the synthetic host-preview family is excluded, and
a named plus-one counts ([[cire-plus-ones]]). It is enforced in five places,
each reading the tier rather than a stored number:

- **`tierService.assertGuestCapacity(weddingId, incoming, precomputedCap?)`**
  reads the tier and counts real guests in one statement, and fails with
  `CapacityExceeded { limit, current, requiredTier }` when the write would pass
  the cap. `requiredTier` is
  the lowest tier whose cap holds the result (`tierForGuests`), or `null` when
  even Crimson's would not. `precomputedCap` only ever skips re-reading the
  tier, never the check.
- **The import preview** (`diffAgainstDb` in `services/import.ts`) warns when an
  import would pass the cap. It reads the tier on the wedding row it already
  reads for the claim-code style, so the cap costs no statement of its own. It
  leaves the cap unset while existing guests plus creates come to at most
  `BASE_GUEST_CAP` — no tier could make that import breach — and otherwise
  carries it on the plan as `derivedCap`, which `applyImport` hands to
  `assertGuestCapacity` in the same request. A missing `derivedCap` is never
  treated as "no cap". Before writing anything, `applyImport` checks the net
  delta (`creates − removes`) of every plan that adds a guest, so a refusal
  there writes nothing. Removals land before new guests, so a swap at the cap
  passes, and a wedding already over its cap passes only an import that ends
  within it.
- **The import's guest inserts** check the cap as they write. The last guest
  insert in each D1 batch (`MAX_STATEMENTS_PER_BATCH`, 50 statements) names its
  household only while `roomForOneMoreGuest` holds, counting the batch's own
  earlier guests; without room it writes NULL into the NOT NULL `family_id`,
  and D1 rolls the batch back. So no batch commits past the cap, whatever
  another writer committed after the check above. `applyImport` then fails
  with an `ImportError` carrying `capacity`, a `CapacityExceeded` that names
  the tier above the current one (`tierService.capacityRefusal`). Batches
  before the refused one stay committed, as with any failed apply, so the
  change head moves.
- **Naming a plus-one** checks the cap inside its `INSERT … SELECT`:
  `roomForOneMoreGuest` compares the real-guest count with a scalar subquery
  that reads the wedding's tier as a `CASE`. D1 runs batches one at a time, so
  two namings, or a naming and an import, racing for the last place cannot
  both win.
- **The plus-one context read** (`readGuestContext` in `services/plus-one.ts`)
  selects the tier in its one statement and derives the cap with `capForTier`.

**402 from the change routes** (`routes/organiser-changes.ts`, which carry
imports and editor saves):

```json
{ "error": "payment_required", "entitlement": "capacity", "tier": "gold", "limit": 100, "current": 140 }
```

`tier` is `requiredTier` — the portal names it in the capacity message of a
sheet import and of a guests-editor save ("upgrade to Gold", `capacityMessage`
in `cire/host/src/lib/import-errors.ts`) and says plainly when it is `null`. `entitlement: "capacity"` stays
for a portal build that reads it, until englishstreetventures/osn#1315. Naming a
plus-one past the cap answers `409 guest_capacity` instead.

A 402 from the check before the write leaves the change head where it was, so
the same preview applies after an upgrade, and the portal keeps it open. When
the guest inserts refused it instead, the apply's body adds
`"reason": "head_moved"`: the change may have written part of its data and its
preview is spent, as with a 409 `head_moved`, so a retry answers that 409. On
that reason the portal drops the preview and adds that some of the change may
already be saved. The spreadsheet import drops its cached events, guests and
households, and keeps the sheet chosen so Preview uploads it again; the guests
editor drops its cached guests and households, marks its draft stale and offers
**Reload and keep my edits** ([[cire-guest-event-editor]] §8). A revert's 402
never carries a reason, because a revert has no preview and reads the head
afresh on every request.

---

## People limit

How many people besides the couple a wedding may hold: 6 on Ivory, 15 on Gold,
40 on Crimson (`TIER_PEOPLE_LIMIT`).

**Who counts:** every `wedding_hosts` seat below owner — editor, viewer, helper,
the legacy `host` value and any role the code does not recognise — plus every
owner beyond the first two (`EXEMPT_OWNER_SEATS`). The first two owners are the
couple and never count; a third owner counts like a co-host, so promoting a
co-host to owner frees no place. One SQL expression, `peopleFrom` in
`cire/api/src/services/hosts.ts`, is the definition, and every guard and every
read of the count embeds it. `peopleCountSql` wraps it as a subquery for a
statement over another table: Settings' read of the plan
([[#The portal]]) puts it beside the guest count. `seatUsage`, behind
`GET /hosts` and the refusals, applies it to its own select over
`wedding_hosts`. Claimed vendors do not count yet
(englishstreetventures/osn#1457).

**Where it is enforced** — inside the statement that writes, with the limit
read from the wedding's tier in the same statement (`peopleLimitSql`), so two
requests racing for the last place cannot both win. D1 runs each batch as one
transaction, one at a time. `cire/api/tests/db/d1-integration.test.ts` stages
two adds racing for the last place, and an add racing an owner's demotion.

| Write | Checked when | Refusal |
|---|---|---|
| `POST /hosts` at a role below owner | always | 409 `people_limit_reached` |
| `POST /hosts` as owner | the wedding already has two owners, or is over its limit | 409 `people_limit_reached` |
| `PUT /hosts/:id/role`, one owner moving another below owner | the wedding has no more than two owners | 409 `people_limit_reached` |
| `PUT /hosts/:id/role`, an owner stepping down from their own seat | never: always allowed, even past the limit | — |
| Any promotion, a change between roles below owner, a removal | never: none of them raises the count | — |

The 50-seat cap (`MAX_HOSTS_PER_WEDDING`, [[cire-auth#Equal owners]]) stays as
the ceiling behind the limit. `add` can seat at most the top tier's 40 plus the
two exempt owners, so the cap binds only a wedding seeded past both, and it is
the refusal named first when both apply.

**A wedding over its limit keeps everyone.** Lowering a tier
(`grant-tier.ts --lower`) touches no seat, and an owner may step down past the
limit. Until it is back under, such a wedding can re-role its people, promote
them and remove them, but adds nothing — not even a second owner. That is what
bounds step-downs: the partner joins at the limit and may step down to one
past it, and no further owner joins until someone is removed. Without it,
seating owners who then step down would climb to the seat cap.

`add` reads the target's seat in its batch too, so re-adding someone already
seated answers `already_host` even when the limit refused the insert first.
Leaving (`DELETE /hosts/me`) reads no count: `remove` reads one only when the
owner's route asks for it.

**The count travels with every answer.** `GET /hosts` and the responses of
`POST`, `PUT …/role` and `DELETE /hosts/:id` carry `peopleLimit`, read in the
same statement or batch as the write, and every refusal carries the same three
fields:

```json
{ "error": "people_limit_reached", "used": 6, "limit": 6, "tier": "gold" }
```

`tier` is the lowest tier, at or above the wedding's own, with room for one
more person (`peopleLimitOf` in `tiers.ts`): the wedding's own tier while it has
room, the tier to upgrade to at the limit, and `null` when no tier has room. It
is a 409 rather than a 402 because the top tier has nothing to sell, and every
other seat refusal is a 409 too.

**The portal** holds no copy of the limits. The co-host panel
(`cire/host/src/components/HostsPanel.tsx`, read through
`cire/host/src/lib/people-limit.ts`) shows every member "4 of 6 people". At the
limit, an owner sees why and an **Upgrade to Gold** button that opens
`UpgradeDialog` in place of the add form; with only one owner and the count
exactly at the limit, the form stays as **Add as owner**, behind a
confirmation, so the partner can still be seated. When an add the owner just
made takes the form away, focus moves to the notice and it is announced. A
payload without `peopleLimit` leaves the panel as it was.

---

## The wedding list

`GET /api/organiser/weddings` returns, per wedding, `tier`, `guestCap` (the
tier's cap) and `entitlements`. Until englishstreetventures/osn#1315,
`entitlements` carries the legacy keys the tier stands for
(`legacyEntitlementKeys`): Gold → `registry`, `capacity_500`; Crimson →
`vendors`, `registry`, `capacity_1000`, `premium_templates`; plus
`premium_templates` wherever that row is held. A portal build that locks by key
then locks exactly what the tier leaves locked. `POST /weddings` answers a new
wedding with `tier: "ivory"`, `entitlements: []`, `guestCap: 100`.

## The portal

`isModuleLocked(id, tier)` (`cire/host/src/lib/module-nav.ts`) is the one
predicate every surface uses for a whole module: each `MODULE_NAV` entry with a
`lock` names its `tier`, and all five are `gold`: Checklist, Run sheet, Budget,
Registry and Seating. No module is locked to Crimson.

Vendors opens on every plan, and one part of it locks: the couple's own list,
"My vendors". `VENDOR_LIST_LOCK` beside `MODULE_NAV` names that part's tier,
`vendorListOpen(tier)` asks about it, and `vendorsOpensOn(tier)` picks the view
Vendors opens on: My vendors on Crimson, Browse below it. Below Crimson:

- **My vendors** shows a card in place of the list (`LockedVendorList.tsx`):
  "Included with Crimson", what the list does, and, for an owner, **Upgrade to
  Crimson**; a co-host reads that an owner can upgrade. The tab loads none of
  the list's code and asks for no settings of its own.
- **Browse and Enquiries work.** A listing offers Enquire and no Add to
  wedding; once the wedding has written to it, it says "Enquired" and links to
  the enquiry (`ListingEnquiry.tsx`). A quote in an enquiry shows without Add
  to budget. An owner or editor can delete an enquiry
  ([[cire-vendors#Deleting an enquiry]]).
- **No view asks for what the plan refuses.** The rail's vendor count, the
  Overview's Vendors card, the Budget's vendor names and the enquiry's budget
  line all come from routes behind the tier gate, so none is drawn or read.

On every surface:

- **`tierOf(summary)`** (`cire/host/src/lib/tiers.ts`) reads the list's `tier`.
  With no `tier` at all the list came from an API that predates tiers, and the
  legacy keys stand in for it with the same mapping 0073 used
  (`legacyTierFromEntitlements`), so a portal deployed ahead of its API locks
  nothing the couple paid for. The fallback goes with englishstreetventures/osn#1315.
- **`ModuleShell`** coerces a locked module to Overview: a deep link or a stale
  hash lands on a real view, and a locked module's panel never mounts.
- **The rail and the sheet** keep a locked row visible but dimmed, its icon
  faded; on the expanded rail a pill at its right names the plan that opens it
  ("Gold"), and a phone's tile carries a lock. Its accessible
  name and its card name the tier that includes it ("Included with Gold");
  the card's **Upgrade to Gold** button opens the purchase dialog
  ([[cire-upgrades]]), and a press on the row (Enter included) moves focus
  straight to it. For an owner, the Budget, Checklist, Registry and Seating
  cards also offer the rows the wedding holds there: they ask `GET …/module-rows` when
  first opened (cached per wedding in `cire/host/src/lib/module-rows-store.ts`)
  and show **Download as CSV** when the module holds rows, or when the count
  could not be read. `LOCKED_EXPORTS` in `cire/host/src/lib/locked-exports.ts`
  maps each module to its file. Settings lists the same downloads for an owner
  in one place, the "Downloads" card after the plan (`LockedModuleDownloads.tsx`). See [[cire-host-portal-layout]].
- **Setup's plan page** draws a card for Ivory and one for each plan the catalogue
  sells, from the names, limits and lists in `@cire/ui/plans` and the catalogue's
  prices. With nothing for sale setup has no plan page. It buys through the same
  checkout ([[cire-upgrades#The portal]]).
- **Guests → Questions** is not a locked module: below Gold it opens, shows the
  questions read only and offers an owner the upgrade
  ([[cire-rsvp-questions#The page that writes them]]).
- **The Guests Answers page** is not a locked module either: below Gold it still shows
  and downloads what guests answered, with the same offer to an owner, and
  offers no "Edit reply" ([[cire-rsvp-questions#The page that shows them]]).
- **Overview** shows no card for a locked module, nor one for vendors where
  the vendor list is locked, and makes no read for them:
  `/tasks`, `/budget` and `/vendors` answer 402 below their tier, and a refused
  tasks read would reject the whole snapshot and blank the guest and event
  counts with it. `cire/host/tests/components/Overview.dom.test.tsx` answers those
  routes 402 and pins that an Ivory wedding's counts survive and none of them
  is requested.
- **The command palette** offers no row for a locked module.
- **Premium designs** lock by `premium_templates` in the list's `entitlements`,
  which Crimson includes; the API answers `403 premium_design` regardless.
- **Envelopes** lock in the invite builder's envelope picker by
  `envelopeEntitled` from `GET …/invite`, the same rule read with the invite.
  A stored envelope the wedding may not use shows as switched off; the
  API answers `403 premium_envelope` regardless, and the picker then locks the
  card. See [[cire-invite-builder#Organiser UI]].

---

## Changing a wedding's tier by hand

`cire/api/scripts/grant-tier.ts` is an operator tool, not a network route. It
validates its arguments and prints the SQL rather than running it:

```bash
# Raise only — a wedding already on the tier or above it is untouched:
bun run cire/api/scripts/grant-tier.ts <weddingId> <gold|crimson> <operator>
# Set outright — how a refund takes a wedding back down:
bun run cire/api/scripts/grant-tier.ts <weddingId> <ivory|gold|crimson> <operator> --lower
# The same, for a wedding whose guests have already answered its RSVP questions:
bun run cire/api/scripts/grant-tier.ts <weddingId> <ivory|gold|crimson> <operator> --lower --allow-answers
```

Every change records `tier_source = 'comp'` and
`tier_granted_by = 'script:<operator>'`.

`--lower` to Gold or Ivory prints three statements, one per line, and all must
be applied in the same `--command`. The first is a guard: a wedding that holds
answers to its RSVP questions gets no refund, so the statement fails with
`refused: this wedding holds <n> RSVP answers; lower it anyway with
--allow-answers`, and D1 rolls the whole command back. `--allow-answers` leaves
the guard out, for a refund the law requires; the answers stay stored either
way ([[cire-rsvp-questions#Leaving Gold]]). The second marks the wedding's
`succeeded` purchases of anything above the new tier `refunded`; the third
lowers the tier. Settle grants nothing for a `refunded` purchase, so the
refund holds when the billing Worker sends the purchase's change again, and
marking first means a change settled between the last two statements already
finds the purchase refunded. Setting Crimson, or raising
without `--lower`, prints one statement and refunds nothing.

A checkout still open when the wedding is lowered settles on its own once
paid: a from-Gold Crimson page paid after a lowering below Gold is refunded
automatically, never granted, and any other page grants the tier it sold
([[cire-upgrades#Taking money and granting nothing]]). Expire the wedding's
open Checkout Session in billing's Stripe dashboard first if neither is wanted.

> [!warning]
> A production D1 write is an owner step: an agent never runs it, and it needs explicit authorisation naming `cire-db`.
> The owner gets that before applying the printed SQL with
> `wrangler d1 execute cire-db --env production --remote --command "<printed SQL>"`
> from `cire/api`, naming the env as every production D1 command in
> [[production-deploy]] does.

## Unlock codes

A code moves a wedding to Gold or Crimson with no payment: for friends and comps.
The platform owner mints it; any **owner** of a wedding redeems it from Settings.

### The code

A code is a recovery code in form: 32 hex characters in eight groups
(`3f9a-0c1e-b7d2-48aa-…`), 128 bits from `generateRecoveryCode` in
`@shared/crypto/recovery`. The owner can type it in any case, with or without
the dashes or with spaces; `hashRecoveryCode` folds all of those before hashing.
Only the SHA-256 is stored, so the table holds no code as written. Treat a D1
export, and the shell history the mint SQL was applied from, as sensitive.

### Minting

`cire/api/scripts/mint-unlock-code.ts`, an operator tool that prints rather than
writes, like `grant-tier.ts`:

```bash
bun run --cwd cire/api mint-unlock-code --tier gold --by <operator> [--uses 3] [--expires 2027-06-30]
```

| Flag | Meaning |
|---|---|
| `--tier` | `gold` or `crimson`. Never `ivory`: a code only raises |
| `--by` | The operator, recorded as `created_by = 'script:<operator>'` |
| `--uses` | How many weddings may redeem it, 1 to 1,000. Default 1 |
| `--expires` | The last day it works, through the end of that day in UTC. Left out, it never expires |

It prints two lines: `code: <code>`, to hand over, and `sql: INSERT INTO
unlock_codes …`, to apply. The SQL carries only the hash, not the code; clear
the command from shell history once it is applied, since the hash can be
searched offline (above). The code is shown once and stored nowhere: keep it
until it has been handed over.

> [!warning]
> A production D1 write is an owner step: an agent never runs it, and it needs explicit authorisation naming `cire-db`.
> The owner gets that before applying the printed SQL with
> `wrangler d1 execute cire-db --env production --remote --command "<printed SQL>"`
> from `cire/api`.

### Redeeming

`POST /api/organiser/weddings/:weddingId/unlock-code`, body `{ "unlockCode": "…" }`.
Behind `osnAuth()`, `weddingOwner()` and a per-organiser limiter of five tries a
minute (`unlockCodeLimiter` in `app.ts`). No tier gate. The limiter is the
in-memory one the other organiser routes use, so it counts in each Worker
isolate: it slows one caller's loop of D1 batches but does not cap an account
across isolates.

| Answer | When | The code |
|---|---|---|
| 200 `{ tier }` | The wedding is on the code's tier now | Spent |
| 404 `{ error: "unlock_code_invalid" }` | Unknown, expired, used up, or already used by this wedding | Untouched |
| 409 `{ error: "tier_already_held", tier }` | The wedding is already on the code's tier or above; `tier` is the **wedding's** | Untouched |
| 409 `{ error: "purchase_in_flight" }` | An upgrade checkout for the wedding can still be paid ([[cire-upgrades]]) | Untouched |
| 400 `Missing or invalid fields` | No code, or one longer than 64 characters | — |

Every unusable code gets the one 404, so a caller guessing codes learns nothing
about which exist. The two 409s answer only for a live code with a use left,
so they do tell someone already holding such a code that it is live, without
spending it. Finding one by guessing is out of reach whatever the limiter
does: at a million tries a second, one live code takes about 2^127 / 10^6
seconds, far beyond the age of the universe.

**One D1 batch, one round trip** (`unlockCodeService.redeem`,
`cire/api/src/services/unlock-codes.ts`). D1 runs a batch as one transaction,
one batch at a time, so each rule is checked inside the statement that writes:

1. The redemption row, inserted from the code's row only while the code is
   unexpired, has a use left and has not been redeemed by this wedding, the
   wedding is live and on a tier below the code's (`tierRankSql`), and no
   upgrade checkout for it can still be paid (`purchaseInFlight`).
2. The code's `redeemed_count`, raised through that row.
3. The wedding's tier, `tier_source = 'code'` and `tier_granted_by`, also only
   through that row.
4. A read of the outcome, and of why nothing happened.

Of two weddings racing for a code's last use, the second batch runs after the
first, finds no use left, and writes nothing. The CHECK
`redeemed_count <= max_redemptions` would fail any batch that overspent, and
the whole batch with it. With the owner gate's own read, a redemption costs two
D1 round trips. On bun:sqlite (tests and `local.ts`) the four statements run in
one transaction too ([[d1-limits]]); `d1-integration.test.ts` stages the race.

**An open checkout holds a code back.** A checkout opened before a code was
redeemed and paid after it would take money for a tier the wedding already
held, which settle then refunds
([[cire-upgrades#What a paid purchase settles to]]). A code is therefore refused with `purchase_in_flight` while a
checkout can still be paid, up to a day (`PURCHASE_SESSION_LIFETIME_S`). The
other order is already safe: the upgrade service refuses a checkout for a tier
the wedding holds.

### Tables (migration 0082)

| Table | Columns | Notes |
|---|---|---|
| `unlock_codes` | `id` (`ulc_<uuid>`), `code_hash` (unique), `tier` (`gold` \| `crimson`, CHECK), `max_redemptions`, `redeemed_count`, `expires_at` (seconds, NULL never), `created_by`, `created_at` | No foreign key, so outside the wedding cascade, like `platform_sales` |
| `unlock_code_redemptions` | `id` (`ulr_<uuid>`), `code_id`, `wedding_id`, `redeemed_by_osn_profile_id` (nullable), `redeemed_at` | Unique per (`code_id`, `wedding_id`). `ON DELETE CASCADE` from both parents |

**Why a counter rather than counting rows:** the daily purge deletes a
soft-deleted wedding with every row that hangs off it, its redemptions included.
A use counted from redemption rows would come back once the wedding that spent
it is purged; `redeemed_count` keeps it spent.
`cire/api/tests/services/wedding-purge.test.ts` pins that.

### The portal

Settings › Profile shows every role that has Settings the wedding's plan
(`WeddingPlan.tsx`), a card in the column beside the form: "This wedding is on Gold.", "62 of 500 guests" and "4 of 15
people", and a line for each count that is over its limit. The numbers come from
`GET …/settings?include=plan`, which any member may read. It answers `plan`
beside the profile:

| Key | Holds |
|---|---|
| `tier` | The wedding's tier |
| `guests` | Its guests, by the guest cap's own count (`realGuestCountSql`) |
| `people` | Its people, by [[#People limit]]'s count |
| `limits` | Every tier's guest and people limits (`PLAN_LIMITS` in `services/tiers.ts`), so the portal holds no number of its own |

The counts and the tier are one statement, so they are of one moment. Without
the parameter the answer is the profile alone. When `plan.tier` is not the tier
the portal locks by, `SettingsPanel` calls `onTierOutdated` and `OrganiserApp`
reads the wedding list again (`rereadTier`). An answer with any part of `plan` missing leaves
the numbers out and keeps the rest of the card.

Below Crimson an owner is offered each higher plan, with its limits, what it
adds and an "Upgrade to Gold" or "Upgrade to Crimson" that opens `UpgradeDialog`
([[cire-upgrades#The portal]]), and under them a **Have a code?** link that
opens `UnlockCodeDialog` (`cire/host/src/components/UnlockCodeDialog.tsx`).
Anyone else reads "An owner can upgrade this wedding." Nothing in the portal
lowers a plan.

Once a code is taken the tier is written into the wedding list at once, so the
locked modules open, with `premium_templates` among the wedding's entitlement
keys when the tier is Crimson (`raisedTo` in `lib/wedding-summary.ts`). The list
is not read again for that. The dialog stands on its own: setup's plan page
places it under the tier cards, and a code used there is written into the list
the same way.

The E2E flow `cire-checklist-holders` redeems seeded codes on a Gold wedding of
its own: one that names nothing (404), a Gold code (409 `tier_already_held`,
left unspent) and a Crimson code, which moves the wedding to Crimson, and reads
the redemption back from cire's database. Around the codes it reads the plan's
counts against Gold's limits, then Crimson's, and opens and leaves Crimson's offer
([`cire-checklist-holders.flow.ts`](../../tools/e2e/tests/flows/cire-checklist-holders.flow.ts),
[[testing-patterns#The end-to-end suite]]).

## How a wedding reaches a tier

| Path | `tier_source` | `tier_granted_by` | Who |
|---|---|---|---|
| Self-serve purchase | `purchase` | `stripe:<purchase id>` | Any **owner** of the wedding, from the portal — [[cire-upgrades]] |
| Comp, or a refund lowering it | `comp` | `script:<operator>` | An operator, with `grant-tier.ts` |
| Unlock code | `code` | `code:<unlock code id>` | Any **owner**, with a code an operator minted — [[#Unlock codes]] |
| The tier migration | `migration` | NULL | Migration 0073, from legacy entitlement rows |

The tier is one value per wedding, so it cannot hold purchase history: the money
side lives in `wedding_upgrade_purchases` and `platform_sales`
([[cire-upgrades]]). Refunds do not lower a tier automatically; the customer
wording for that is englishstreetventures/osn#1317.

## Deploying a change to tiers

The cire stack job deploys the portal and the API in one run, in no set order,
and every cire release deploys whatever `main` holds for both. So in production
ship them in **two pull requests and two releases, host first**: merge the portal
side and release the cire stack, then merge the API side and release again. The new portal
reads either list shape, while the old portal on the new API would request
`/tasks` for an Ivory wedding, get a 402 and blank its Overview. The order and the pre-flight
queries are in [[production-deploy]] §5.6.

## Observability

| Signal | Shape |
|---|---|
| `cire.tier.gate.payment_required` | Counter, `required_tier`: `gold` \| `crimson` |
| `cire.tier.gate payment required` | Warning log, `{ weddingId, requiredTier, tier }` |
| `cire.tier.unlock_code.redemptions` | Counter, `outcome`: `redeemed` \| `refused` \| `already_held` \| `purchase_in_flight` |
| `unlock code redeemed` | Info log, `{ weddingId, profileId, codeId, tier }` |
| `unlock code refused` | Warning log, `{ weddingId, profileId }`. Never the code or its hash; `unlockCode` is on the redaction list |
| Spans | `cire.tier.tierOf`, `cire.tier.grant`, `cire.tier.hasPremiumTemplates`, `cire.tier.premiumTemplateHolders`, `cire.tier.assertGuestCapacity`, `cire.tier.redeemUnlockCode` |
| `cire.host.added`, `cire.host.role_changed` | Counters; `result: people_limit_reached` is a write the people limit refused |
| `host add refused`, `host change refused: people limit` | Warning logs, `{ weddingId, reason: "people_limit_reached" }` |

A rise in `payment_required` on a tier nobody is being offered usually means a
portal build and an API build disagree about which modules a tier opens. A
sustained rise in unlock-code `refused` is someone guessing codes rather than
owners mistyping them; the warning log names the wedding. `people_limit_reached`
is couples meeting their limit, which is demand for the next tier rather than
abuse; the people-limit checks ride the existing `cire.host.add` and
`cire.host.setRole` spans.

## Related

- [[cire-upgrades]] — buying a tier: catalogue, checkout, the settle that grants
- [[cire-auth]] — the role gates the tier gate sits behind
- [[cire-host-portal-layout]] — the locked nav row and its popover
- [[cire-budget]], [[cire-checklist-tasks]], [[cire-registry]], [[cire-seating]] — the Gold modules
- [[cire-vendors]] — the directory and enquiries, on every tier, and the vendor list, on Crimson
- [[cire-plus-ones]] — the cap check inside a plus-one insert
