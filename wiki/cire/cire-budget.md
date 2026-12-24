---
title: Cire budget
tags: [system, budget, phase-1, cire]
related:
  - "[[cire-platform-plan]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-vendors]]"
  - "[[drag-and-drop]]"
  - "[[decisions/deferred-decisions]]"
  - "[[cire-rsvp-deadline]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-registry]]"
  - "[[cire-entitlements]]"
  - "[[toast]]"
last-reviewed: 2026-12-24
---
# Budget

Phase 1 Budget v1 module. Organisers add line items under a service category, track estimate → quoted → actual per item, attach payment schedule rows (deposit/balance with due + paid dates), and edit the overall cap from the Budget tab. A line can be priced per head, so its estimate follows the RSVPs (see [[#Per-head lines]]).

## Database Schema

### `budget_items` table (additive migration 0039)

Per-wedding line-item tracker, keyed by category.

- `id` — primary key
- `wedding_id` — foreign key to `weddings`, cascade delete
- `category` — service category string key (e.g., `venue`, `catering`, `photography`)
- `name` — the line's name (free text)
- `estimate_minor` — optional estimate amount (minor currency units, NULL allowed). Always NULL on a per-head line
- `quoted_minor` — optional quoted amount from vendor
- `actual_minor` — optional actual amount paid
- `unit_price_minor` — price per guest (migration 0067). Non-null marks a per-head line
- `per_head_event_ids` — JSON array of the event ids a per-head line counts; NULL means every event (migration 0067). NULL whenever `unit_price_minor` is NULL
- `vendor_id` — the wedding's vendor this line is with (`20261222233226_budget_item_vendor.sql`); nullable, a foreign key to `vendors(id)` ON DELETE SET NULL, with the partial index `budget_items_vendor_idx`. See [[#A line's vendor]]
- `notes` — free text
- `sort_order` — reorder within category
- `created_at`, `updated_at` — timestamps

Spend rule: `actual ?? quoted ?? estimate ?? 0` (`itemSpend` on client, `computeRollup` on server), where a per-head line's estimate is its computed amount.

### `payments` table (additive migration 0039)

Payment schedule rows (deposit/balance) linked to budget items.

- `id` — primary key
- `budget_item_id` — foreign key to `budget_items`, cascade delete
- `label` — e.g., `deposit`, `balance`
- `amount_minor` — payment amount (minor units)
- `due_date` — ISO date string
- `paid_date` — ISO date string (nullable; NULL means unpaid)
- `created_at`, `updated_at` — timestamps

## Service-Category Enum

**Single source of truth:** `cire/api/src/lib/service-categories.ts` (server definition, closed enum).

**Organiser mirror:** `cire/host/src/lib/service-categories.ts` — read-only enum re-export for UI rendering.

The enum serves four domains:
- Budget (item category grouping + rollup subtotals)
- Checklist (task categorization)
- Vendors (Phase 2: vendor CRM category filter)
- Pricing (Phase 3: heuristic engine category × region baselines)

All four consumers read the same enum key strings — no duplication, no drift.

## Route Surface

`POST/GET/PUT/DELETE /api/organiser/weddings/:weddingId/budget` family:

**Gold, reads included.** Every route below but one group sits behind
`weddingTier(db, "gold")`, after its role gate: a wedding below Gold gets
`402 { "error": "payment_required", "tier": "gold" }`, and its rows stay where
they are until it is back on Gold; the owner can still download them (see
[[#Downloading the budget]]). The two routes that put a vendor on a line need
Crimson instead, and their 402 says `"tier": "crimson"`. The one budget figure outside the gate is the
total written through `PUT …/settings` (`budgetTotalMinor`): onboarding writes
it, and it is a single number rather than the module. In the portal the Budget
row is locked below Gold, and Overview neither reads `/budget` nor shows the
Budget card — see [[cire-entitlements]].

### Member read (any role)
- `GET /api/organiser/weddings/:weddingId/budget` — fetch full snapshot: all items + payments, category rollups (sum per category + total), budgetTotalMinor cap, the wedding's `events` (`{ id, name }` by `sort_order`, for the per-head picker) and `rsvpsClosed`. Each item carries `unitPriceMinor`, `eventIds` and `headcount` (see [[#Per-head lines]])

### Editor writes (owner or `editor` role)
- `POST .../budget/items` — create item (auto-increment sortOrder). Optional `perHead: { unitPriceMinor, eventIds? }` makes it per head
- `PATCH .../budget/items/:itemId` — update name/category/estimate/quoted/actual/notes, and `perHead` (`null` makes the line fixed again)
- `DELETE .../budget/items/:itemId` — remove item (deletes cascade to payments)
- `PATCH .../budget/items/reorder` — `{ category, orderedIds }`: the category's new order, written as `sortOrder` = array index. Registered before `.../items/:itemId` so the literal path wins
- `POST .../budget/items/:itemId/payments` — add payment row
- `PATCH .../budget/items/:itemId/payments/:paymentId` — update payment label/amount/due/paid dates
- `DELETE .../budget/items/:itemId/payments/:paymentId` — remove payment row

### Vendor link (owner or `editor`, on Crimson)
- `PUT .../budget/items/:itemId/vendor` — `{ vendorId, from }` links or unlinks a line; see [[#A line's vendor]]
- `POST .../vendors/:vendorId/budget-lines` — `{ name? }` puts a vendor in the budget; 201 `{ item, created: true }`, or 200 `{ item, created: false }` with the line that was there

### Owner cap gate (owner role only)
- `PUT /api/organiser/weddings/:weddingId/budget/total` — update `weddings.budget_total_minor` (moved from Settings module)

### Downloading the budget

`GET /api/organiser/weddings/:weddingId/budget.csv` hands the owner the whole budget as a spreadsheet **at any tier**: it sits in the owner-only, per-user-limited export group, with no tier gate, like `gifts.csv`, because a wedding below Gold keeps rows its tier does not open (see [[cire-entitlements]]). `planningExportService.budgetCsv` (`cire/api/src/services/planning-export.ts`) builds it from `budgetService.exportSnapshot`, which prices per-head lines exactly as the module's own read (`budgetService.get`) does, so an estimate is the figure the portal shows.

- One row per line, in the portal's order (category in `SERVICE_CATEGORIES` order, then `sortOrder`), each followed by its payments (oldest first, ties by id). A **Kind** column says `Budget line` or `Payment`; a payment row repeats its line's category and item.
- Columns: Kind, Category, Item, Vendor (the linked vendor's name, at any tier), Estimate, Quoted, Actual, Price Per Guest, Guests, Payment, Amount, Due, Paid At, Currency, Notes. Category prints its label; money prints as a bare decimal in the wedding's currency (`minorToDecimal`); **Guests** is the headcount a per-head line priced.
- Every cell goes through `serialiseCsv`, so a `=`, `+`, `-` or `@` (or a full-width form of one) that starts a cell, or starts any `;`, tab or line-break segment of it (a dash list in Notes, say), gets a `'` before it.
- Capped at `MAX_PLANNING_EXPORT_ROWS` (1,000) rows, payments included; a longer budget is cut and logs a warning. The cut happens in D1, not the Worker: `exportSnapshot` orders lines by category position (`displayRank` in `cire/api/src/lib/display-rank.ts`) and reads at most one line and one payment past the ceiling, so the Worker never receives a row it will not print. The comment on the constant gives the CPU reasoning.
- `GET …/module-rows` answers `{ budgetLines, tasks, gifts, seats }`, counted in one statement, for the locked Budget, Checklist, Registry and Seating cards and the Settings list, which offer a download only when there is something in it.

**Tenancy:** `BudgetItemNotInWedding` + `PaymentNotInItem` error tags prevent cross-wedding/cross-item access. `EventNotInWedding` refuses a per-head line naming another wedding's event (400 `unknown_event`).

## Rollup Spend Rule

**Server rule** (`services/budget.ts::computeRollup`, fed `lineEstimate`):
```
estimate = per-head line ? unit price × headcount : estimate_minor
itemSpend = actual ?? quoted ?? estimate ?? 0
categorySpend = sum of itemSpend per category
totalSpend = sum of itemSpend across all items
```

**Client rule** (organiser `lib/budget-store.ts` `lineEstimate` / `itemSpend` + `BudgetView` component):
```
same rule, computed from local state and the snapshot's rsvpsClosed
```

Both sides use the **same precedence** — no disagreement on what "spent" means. Live budget vs cap comparison: `totalSpend` vs `weddings.budget_total_minor`.

## Per-head lines

A line with a `unit_price_minor` is priced per guest. The couple enters the price and can limit the line to some of the wedding's events. The amount is never stored: every read counts the guests from the RSVPs.

**Who counts.** The count runs over invitations (`guest_events`) of the line's events, joined to the guest's reply for that event, if any (`services/budget.ts::countHeads`):

| Figure | A guest counts when |
|---|---|
| Expected | They are invited to at least one of the line's events and have not declined all of those invitations. Attending, maybe and no reply yet all count |
| Confirmed | They replied "attending" to at least one of the line's events |

- A guest invited to several of the line's events counts once. A supplier who charges per guest per event gets one line per event.
- The host preview household and households whose invite was withdrawn (`families.deactivated_at` set) are not counted. The Budget tab's figures can therefore sit below the attending counts on Overview and the RSVP table, which count withdrawn households; the per-head panel says so.
- A reply left on an event the guest is no longer invited to is ignored, because the count starts from `guest_events`.
- A named plus-one is a `guests` row with its inviter's invitations, so it counts like any other guest.
- The count is done in code, not SQL: `status != 'declined'` in SQL is unknown for the NULL of an unanswered invitation and would drop exactly the guests "expected" counts.

**Which figure prices the line.** While RSVPs are open, expected × price; once the wedding's RSVP deadline has passed (`isRsvpClosed`, see [[cire-rsvp-deadline]]), confirmed × price. A wedding with no deadline stays open. The Budget tab shows both figures while RSVPs are open and the confirmed one after. A quote or actual on the line still wins in the spend rule.

**Picked events.** `per_head_event_ids` is a column rather than a join table with a cascading foreign key: deleting the only picked event would empty the set, and an empty set would read as "every event". A stale id matches no invitation, so a line whose picked events were all deleted counts nobody and the Budget tab says so. The item DTO's `eventIds` is `null` for every event and otherwise lists only the picked events that still exist.

**Write rules** (`schemas/budget.ts`, `services/budget.ts`):
- `perHead.eventIds` absent keeps the line's current events; `null` counts every event; a list (1 to 50 ids) counts only those. `[]` is a 400, so an empty list cannot widen a line by accident.
- Making a line per head clears `estimate_minor`. A body carrying both `perHead` and a non-null `estimateMinor` is a 400, and an `estimateMinor` patch on a line that is already per head is dropped in the same UPDATE.
- `perHead: null` makes the line fixed and clears its events. The Budget tab's "Use a fixed amount" sends the line's current computed amount as the new estimate with it.
- The price is capped at 100,000,000,000 minor units, the same ceiling as the budget total, so price × headcount stays a safe integer.

**Cost.** The invitation read (`cire.budget.headcount` span) runs only for a wedding with at least one per-head line; a fixed-only budget reads what it always did plus the event list, all in one concurrent round. A per-head write checks its picked events against the wedding's event list, which it reads anyway for the headcount, and runs the invitation read alongside the INSERT or UPDATE.

**Deploy order.** The organiser portal can deploy before the API. The Budget tab offers per-head controls only when the snapshot carries `events`, because an older API would drop `perHead` from a write and still answer 200.

## A line's vendor

A line can be with one of the wedding's vendors, and a vendor can have several lines: a deposit now and an extra later are two lines. `budget_items.vendor_id` holds the link, and nothing else does. The vendor's quote stays in `vendors.quoted_minor`; the line's quote, actual and payments stay on the line. Neither write copies into the other after the line is made.

**Only a vendor of the same wedding.** Each write checks it inside the statement that writes. Another wedding's vendor gets the same 404 `vendor_not_found` as one that does not exist, and another wedding's line the same 404 `budget_item_not_found`.

**Putting a vendor in the budget** (`budgetService.addVendorLine`):

- With no `name` it makes the vendor's **first** line and no other: one `INSERT … SELECT` that inserts only while no line is linked to the vendor. It takes the vendor's name, category and quote. A second press, or a co-host at the same moment, inserts nothing and gets the line that is there.
- With a `name` it always makes a line, with no quote. The vendor's one quote on two lines would count twice.
- The enquiry's Add to budget (`POST .../enquiries/:id/add-to-budget`) makes the same first line at the enquiry's quote, and answers `{ budgetItemId, created, item }`: 201 for a new line, 200 for the one that was there.

**Linking an existing line** (`budgetService.linkVendor`). The body names the vendor to link (`vendorId`, `null` to unlink) and the one the page showed (`from`). A line that somebody has linked to a third vendor meanwhile is left alone: 409 `line_has_another_vendor`. A line linked to nobody, or already to the vendor asked for, takes the link, so a repeat succeeds.

**Nothing is linked by a match.** The migration links no line, and the portal picks no line and no vendor by name or category: it lists those of the same category first and waits for a choice. When the wedding has an unlinked line in the vendor's category, Add to budget asks whether that line is theirs before it makes another.

**When the two quotes differ**, both views say both figures. With one line, an owner or editor also gets a button that writes the vendor's quote on to the line. With several, the vendor's quote stands against the lines' total, said once, and there is no button. No quote changes without a press.

**Deleting the vendor** sets `vendor_id` to NULL. The line, its figures and its payments stay.

**Tiers.** Vendors belong to Crimson, so both link writes sit behind `weddingTier(db, "crimson")`. On Gold the line and its figures are all there; the Budget view reads no vendor list, names no vendor and shows no link control. The link stays in the database and shows again on Crimson.

**Deploy order.** The portal can deploy before the API, so it shows link controls only when the snapshot carries `vendorLinks: true`.

How it looks is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, A vendor's budget. The code: [`vendor-budget.ts`](../../cire/host/src/lib/vendor-budget.ts) picks and compares lines, [`budget-writes.ts`](../../cire/host/src/lib/budget-writes.ts) sends one line's writes one at a time and folds in only the fields each one sent, [`VendorBudget.tsx`](../../cire/host/src/components/VendorBudget.tsx) and [`BudgetVendor.tsx`](../../cire/host/src/components/BudgetVendor.tsx) draw it.

## Client-Store Fetch-Lift

**`cire/host/src/lib/budget-store.ts`** — the `weddingId`-keyed cache of one wedding's budget snapshot (`GET /api/organiser/weddings/:weddingId/budget`), shared by the Budget view, My vendors, the enquiry inbox and the Overview's budget widget, so they make one request between them. A failed read throws and caches nothing: an empty budget in its place would say of a vendor that they have no line.

- **Writes** — a new line is folded into the cached snapshot whole, and an edit folds in only the fields it sent. The estimate and the per-head price count as one field, since the server works out one from the other. A write that lands while a read is out reads the budget again (`landBudget`), since that read left before it. A failed write reads it again too, to undo the optimistic change.
- **A read overtaken by a write** answers `false` and touches nothing, whether it landed or failed, since a newer read owns the entry. A 401 still throws, so the sign-in prompt shows.
- **Deleting a line** — the ✕ hides the line and its payments at once and sends `DELETE .../budget/items/:itemId` only once its undo toast has gone without Undo, about five seconds later or longer while the toast is hovered or focused, or as the page is left (`keepalive`). Until then the line is still on the server, so co-hosts still see it. The store holds the ids of the lines being deleted and leaves them out as the snapshot is read (`hideLine`), so a read that crosses the DELETE brings nothing back, and Undo puts back the same line and payments with no request, with the vendor it has by then. Adding the line's vendor to the budget meanwhile also sends the `DELETE` at once and takes the toast down (`settleDelete`), when the add is answered with that same line, so it can make a new one. See [[toast]] and `cire/host/src/lib/undo-delete.ts`.
- **Lifetime** — the same contract as its siblings (`guests-store.ts`, `events-store.ts`, `tasks-store.ts` and the rest): stale-while-revalidate after a write, and every row dropped when the wedding's dashboard closes. See [[cire-host-portal-layout#Organiser client caches: stale-while-revalidate]]. A reread asked for by My vendors or the inbox after a write (`rereadBudget`) keeps the rows on any failure but a 401, 403 or 404, which still blank them.
- **Per-head refetch** — a per-head line's figures change as RSVPs arrive, with nobody touching the budget. So the Budget view loads through `revalidateBudget`: when the cached snapshot holds a per-head line it is marked stale and refetched each time the view opens, with the old rows on screen meanwhile; a refused refetch blanks them as any other does. An open while a load is already in flight joins that load rather than discarding it. A budget with no per-head line loads once. The Overview card, My vendors and the inbox do not refetch; they show whatever was last loaded. This exception is the budget module's alone, not part of the shared cache contract.

## Money

Every amount is an integer in minor units of `weddings.currency`, and a minor unit is not always a hundredth: JPY has none, and KWD, BHD and JOD have three. The organiser portal converts with the currency's own exponent everywhere but the vendor directory, whose listing prices are still read as hundredths (`DirectoryBrowseView.tsx`, englishstreetventures/osn#1178).

- **Inputs** — the add-item estimate or per-head price, the Est, Quote and Actual cells, the payment amount, the budget total and the per-head panel's price parse with `parseMinor` and open at their stored figure with `minorToInput`, both in `cire/host/src/lib/money.ts`. A cleared field saves as no amount, except a payment's, which is required. `parseMinor` rounds a half-way amount up by decimal rules (1.005 AUD is 101 cents) and refuses a positive amount that rounds to zero minor units, so ¥0.4 shows "Amounts between 0 and ¥1 are not allowed." A typed 0 still saves as 0. Anything else `parseMinor` refuses, such as a negative number, shows an error and sends nothing.
- **`step="any"`** on every money input, as on the gift list's price inputs ([[cire-registry]]): a hundredths step makes a valid three-decimal amount invalid, and the browser then refuses to submit the add-item and payment forms. A JPY amount typed with decimals is rounded to whole yen.
- **Display** — the Budget tab, the Overview's budget card and the agenda's payment rows format through `formatMinor`.
- **Vendor quotes** — the forms that add and edit a vendor in My vendors parse a quote the same way, through `quote-entry.ts`, and the vendor list, the enquiry list and the enquiry's quote card print quotes in full. Their currency comes from the wedding's settings (`settings-store.ts`), never from the budget snapshot. The quote field's label names the currency. Until the settings are read the field is disabled and no figure is drawn, and a failed read says so above the list. A vendor saved with a new quote reads the settings again first when the copy is over a minute old, and is not sent if the read fails or the currency is not the one the quote was typed in. An edit that leaves the quote alone skips the check and does not send it.
- **The vendor portal** has its own `parseMinor` and `formatMinor` in `cire/vendor/src/lib/money.ts`, which reads the exponent from `Intl` too. How a quote names its currency is in [[cire#Vendor enquiries (S4)]].
- **Where the currency comes from.** A new wedding holds AUD until setup's country page gives it the couple's own ([[cire-organiser#Setup]]). An owner changes it on setup's size page or in Settings › Profile, from the list in `@cire/places`; cire-api refuses a currency off that list (`unknown_currency`) unless the wedding already holds it.
- **Changing currency rescales nothing.** A settings change writes the new code and leaves every stored amount as it was, so the same integers are read in the new unit.
- **Changing currency waits for money gifts.** While money gifts are on and the couple's Stripe account pays out in anything but the new currency, the change answers 409 `currency_locked_by_cash_gifts`: every gift is charged in the wedding's currency. See [[cire-registry#One currency, held three ways]].

## Reordering items

Within a category only. Each row has a grip to drag or to move with the arrow keys, plus move-up and move-down buttons for screen readers, all from `@shared/sortable` through `cire/host/src/components/ReorderControls.tsx`; the move is announced in the category's own live region and focus stays on the moved row. A move rewrites only the items whose position changed, so an open payments panel on any other row keeps what was typed in it. See [[drag-and-drop]].

## Cap Moved Out of Settings

Previously: `Budget` v0 (Phase 1 spec artifact) had the cap editor in the Settings tab.

**Decision:** Settings is for profile + co-host roles; budget cap is domain-specific and grows with the feature (vendor links, and pricing seeding in Phase 3). Putting it in the Budget tab keeps the concerns separate and mirrors the "upcoming payments" widget on Overview (another Phase 1 surface).

**Governance:** `weddingOwner()` gate on the `PUT .../budget/total` endpoint (organiser can only set their own wedding's cap).

## End to end

`cire-registry-money` drives the Budget module on two seeded weddings
([`cire-registry-money.flow.ts`](../../tools/e2e/tests/flows/cire-registry-money.flow.ts),
[[testing-patterns#The end-to-end suite]]). On Money Wedding the owner adds a
line with an estimate, records its actual cost, sets a total the line runs
over, schedules a deposit and ticks it paid, then deletes the line and lets its
Undo toast run out; the flow reads `budget_items` and `payments` at each step.
On a Crimson wedding it adds a vendor's quote from an enquiry with Add to
budget, and finds the line in the module at the quoted figure. There
[`cire-vendor-budget.ts`](../../tools/e2e/tests/support/cire-vendor-budget.ts)
sends the same add again and counts one line, reads the line's payment in My
vendors, changes the vendor's quote and takes it, books the vendor and ticks a
checklist task, then deletes the vendor and finds the line and its payment
still there with no vendor. On a wedding in yen the
vendor portal sends a quote of 50,000, the host portal prints it, and a vendor
added by hand takes one of 30,000 with the Budget never opened; the flow reads
`vendor_enquiries` and `vendors` for both.

## Deferred Items

The following are **intentionally NOT implemented** in v1; tracked in `[[decisions/deferred-decisions]]`:

- **Pricing seeding** — Phase 3 engine will prefill estimates via heuristic baseline (v1 is all manual entry)
- **Multi-currency** — v1 accepts `wedding.currency` only; Phase 3 optional v2 adds display-only `original_currency` + `original_amount_minor` for reference (weddings span countries, but the couple budgets in one currency they think in)
- **Recurring payments** — v1 supports due/paid snapshots; automated recurring series deferred (Phase 4 candidate)
- **Payment reminders** — no outbound email/SMS alerts on due dates (Phase 4: comms automation)
- **Cross-category drag-reorder** — items reorder within their category only; dragging an item to another category (a change of category, not of order) is deferred
