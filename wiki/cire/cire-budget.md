---
title: Cire budget
tags: [system, budget, phase-1, cire]
related:
  - "[[cire-platform-plan]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-vendors]]"
  - "[[decisions/deferred-decisions]]"
  - "[[cire-rsvp-deadline]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-registry]]"
  - "[[cire-entitlements]]"
  - "[[toast]]"
last-reviewed: 2026-12-30
---
# Budget

The wedding's costs. Organisers add items under a service, track each from an estimate to a quote to a final price, schedule its payments, and see what is paid, agreed and estimated against one total. An item can be priced per head, so its estimate follows the RSVPs (see [[#Per-head lines]]). The code and this page call an item a line, after `budget_items`.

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
- `extra_key` — the cost couples often miss that this line was added from (`20261230074318_budget_extras.sql`); NULL on every other line. The partial unique index `budget_items_wedding_extra_unique` allows one line for each cost in a wedding. See [[#Costs couples often miss]]
- `notes` — free text
- `sort_order` — the line's place in its category; a new line takes the next number, and nothing else writes it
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

### `budget_extra_dismissals` table

One row for each cost a wedding has dismissed: `wedding_id` (foreign key to `weddings`, cascade delete) and `extra_key`, together the primary key, and `dismissed_at`.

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
- `GET /api/organiser/weddings/:weddingId/budget` — fetch full snapshot: all items + payments, category rollups (sum per category + total), budgetTotalMinor cap, the wedding's `events` (`{ id, name }` in date order, [[cire-guest-event-editor#8.1 One order everywhere]], for the per-head picker) and `rsvpsClosed`. Each item carries `unitPriceMinor`, `eventIds` and `headcount` (see [[#Per-head lines]]), and `extraKey`. `extras` lists the costs couples often miss, each `{ key, category, name, ask, state }`

### Editor writes (owner or `editor` role)
- `POST .../budget/items` — create item (auto-increment sortOrder). Optional `perHead: { unitPriceMinor, eventIds? }` makes it per head
- `PATCH .../budget/items/:itemId` — update name/category/estimate/quoted/actual/notes, and `perHead` (`null` makes the line fixed again)
- `DELETE .../budget/items/:itemId` — remove item (deletes cascade to payments)
- `POST .../budget/items/:itemId/payments` — add payment row
- `PATCH .../budget/items/:itemId/payments/:paymentId` — update payment label/amount/due/paid dates
- `DELETE .../budget/items/:itemId/payments/:paymentId` — remove payment row

- `POST .../budget/extras` — `{ keys }`, 1 to 50 of them, adds costs couples often miss; answers `{ added, items }`
- `POST .../budget/extras/:key/dismiss` — takes a cost off the wedding's list. See [[#Costs couples often miss]]

### Vendor link (owner or `editor`, on Crimson)
- `PUT .../budget/items/:itemId/vendor` — `{ vendorId, from }` links or unlinks a line; see [[#A line's vendor]]
- `POST .../vendors/:vendorId/budget-lines` — `{ name? }` puts a vendor in the budget; 201 `{ item, created: true }`, or 200 `{ item, created: false }` with the line that was there

### Owner cap gate (owner role only)
- `PUT /api/organiser/weddings/:weddingId/budget/total` — update `weddings.budget_total_minor` (moved from Settings module)

### Downloading the budget

`GET /api/organiser/weddings/:weddingId/budget.csv` hands the owner the whole budget as a spreadsheet **at any tier**: it sits in the owner-only, per-user-limited export group, with no tier gate, like `gifts.csv`, because a wedding below Gold keeps rows its tier does not open (see [[cire-entitlements]]). `planningExportService.budgetCsv` (`cire/api/src/services/planning-export.ts`) builds it from `budgetService.exportSnapshot`, which prices per-head lines exactly as the module's own read (`budgetService.get`) does, so an estimate is the figure the portal shows.

- One row per line, in the portal's order (category in `SERVICE_CATEGORIES` order, then `sortOrder`), each followed by its payments (oldest first, ties by id). A **Kind** column says `Budget line` or `Payment`; a payment row repeats its line's category and item.
- Columns: Kind, Category, Item, Vendor (the linked vendor's name, at any tier), Estimate, Quoted, Actual, Price Per Guest, Guests, Payment, Amount, Due, Paid At, Currency, Notes. Category prints its label; money prints as a bare decimal in the wedding's currency (`minorToDecimal`); **Guests** is the headcount a per-head line priced.
- Money is a number cell (`numberCell` in `cire/api/src/lib/csv.ts`): a plain decimal prints as it is, a negative one included. Every text cell goes through `serialiseCsv`'s formula guard, so a `=`, `+`, `-` or `@` (or a full-width form of one) that starts a cell, or starts any `;`, tab or line-break segment of it (a dash list in Notes, say), gets a `'` before it.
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

**Client rule** (`cire/host/src/lib/budget-store.ts`, computed from the cached snapshot):
```
price    = itemSpend: the same rule
lineCost = max(price, sum of the line's payments, paid or not)
```

Both sides rank the three amounts the same way. The portal then counts a line at its payments where they add up to more than its price: a A$3,000 deposit on a line with no price has still been spent. The server's `rollup.spentSoFarMinor` leaves payments out, and no page prints it. The Budget page and the Overview's budget card both sum `lineCost`, so they agree.

### Paid, agreed and estimated

`cire/host/src/lib/budget-figures.ts` splits what the budget comes to into three figures that add up to it:

| Figure | What it counts |
|---|---|
| Paid | Every payment marked paid |
| Agreed | What is still to pay on lines whose price is agreed |
| Estimated | What is still to pay on every other line |

A price is **agreed** when the line has a final price, or has a quote and its vendor is booked. A quote alone is an estimate until then, and so is the couple's own figure, whoever the line is with. So booking a vendor in My vendors moves their quote from estimated to agreed; what the booking writes to the line is in [[cire-vendors#Booking a vendor]]. Marking a payment paid moves its amount to paid and changes neither the sum nor what is left.

Whether a vendor is booked comes from the vendor list, so the figures wait for that list where a quoted line has a vendor. If it cannot be read, every quote counts as estimated and the card says so. Below Crimson the list is never read, and a quote stays an estimate until the line has a final price.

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

**Which figure prices the line.** While RSVPs are open, expected × price; once the wedding's RSVP deadline has passed (`isRsvpClosed`, see [[cire-rsvp-deadline]]), confirmed × price. A wedding with no deadline stays open. The Budget page shows both figures while RSVPs are open and the confirmed one after. A quote or final price on the line still wins in the spend rule.

**Picked events.** `per_head_event_ids` is a column rather than a join table with a cascading foreign key: deleting the only picked event would empty the set, and an empty set would read as "every event". A stale id matches no invitation, so a line whose picked events were all deleted counts nobody and the Budget tab says so. The item DTO's `eventIds` is `null` for every event and otherwise lists only the picked events that still exist.

**Write rules** (`schemas/budget.ts`, `services/budget.ts`):
- `perHead.eventIds` absent keeps the line's current events; `null` counts every event; a list (1 to 50 ids) counts only those. `[]` is a 400, so an empty list cannot widen a line by accident.
- Making a line per head clears `estimate_minor`. A body carrying both `perHead` and a non-null `estimateMinor` is a 400, and an `estimateMinor` patch on a line that is already per head is dropped in the same UPDATE.
- `perHead: null` makes the line fixed and clears its events. The Budget tab's "Use a fixed amount" sends the line's current computed amount as the new estimate with it.
- The price is capped at 100,000,000,000 minor units, the same ceiling as the budget total, so price × headcount stays a safe integer.

**Cost.** The invitation read (`cire.budget.headcount` span) runs only for a wedding with at least one per-head line; a fixed-only budget reads what it always did plus the event list, all in one concurrent round. A per-head write checks its picked events against the wedding's event list, which it reads anyway for the headcount, and runs the invitation read alongside the INSERT or UPDATE.

**Where it is set.** In an item's details, never as it is added: the add form takes a name, a service and an estimate, and opens the new item's details.

**Deploy order.** The organiser portal can deploy before the API. The Budget page offers per-head controls only when the snapshot carries `events`, because an older API would drop `perHead` from a write and still answer 200.

## A line's vendor

A line can be with one of the wedding's vendors, and a vendor can have several lines: a deposit now and an extra later are two lines. `budget_items.vendor_id` holds the link, and nothing else does. The vendor's quote stays in `vendors.quoted_minor`; the line's quote, actual and payments stay on the line. After the line is made, only a booking copies the vendor's quote on to it.

**Only a vendor of the same wedding.** Each write checks it inside the statement that writes. Another wedding's vendor gets the same 404 `vendor_not_found` as one that does not exist, and another wedding's line the same 404 `budget_item_not_found`.

**Putting a vendor in the budget** (`budgetService.addVendorLine`):

- With no `name` it makes the vendor's **first** line and no other: one `INSERT … SELECT` that inserts only while no line is linked to the vendor. It takes the vendor's name, category and quote. A second press, or a co-host at the same moment, inserts nothing and gets the line that is there.
- With a `name` it always makes a line, with no quote. The vendor's one quote on two lines would count twice.
- The enquiry's Add to budget (`POST .../enquiries/:id/add-to-budget`) makes the same first line at the enquiry's quote, and answers `{ budgetItemId, created, item }`: 201 for a new line, 200 for the one that was there.

**Linking an existing line** (`budgetService.linkVendor`). The body names the vendor to link (`vendorId`, `null` to unlink) and the one the page showed (`from`). A line that somebody has linked to a third vendor meanwhile is left alone: 409 `line_has_another_vendor`. A line linked to nobody, or already to the vendor asked for, takes the link, so a repeat succeeds.

**Only a booking links by a match.** It takes the one free line in the vendor's service, except in Other ([[cire-vendors#Booking a vendor]]). A cost couples often miss is never a free line. The migration links no line, and in the Budget panel and an enquiry the portal picks no line and no vendor by name or category: it lists those of the same category first and waits for a choice. When the wedding has an unlinked line in the vendor's category, Add to budget asks whether that line is theirs before it makes another. It does not ask about a cost couples often miss, though the couple can still link one from the line's own details.

**When the two quotes differ**, both views say both figures. With one line, an owner or editor also gets a button that writes the vendor's quote on to the line. With several, the vendor's quote stands against the lines' total, said once, and there is no button. No quote changes without a press, on that button or on Book.

**Deleting the vendor** sets `vendor_id` to NULL. The line, its figures and its payments stay.

**Tiers.** The couple's vendor list belongs to Crimson, so both link writes sit behind `weddingTier(db, "crimson")`. On Gold the line and its figures are all there; the Budget view reads no vendor list, names no vendor and shows no link control. The link stays in the database and shows again on Crimson.

**Deploy order.** The portal can deploy before the API, so it shows link controls only when the snapshot carries `vendorLinks: true`.

How it looks is in [`DESIGN.md`](../../cire/host/DESIGN.md) §7, A vendor's budget. The code: [`vendor-budget.ts`](../../cire/host/src/lib/vendor-budget.ts) picks and compares lines, [`budget-writes.ts`](../../cire/host/src/lib/budget-writes.ts) sends one line's writes one at a time and folds in only the fields each one sent, [`VendorBudget.tsx`](../../cire/host/src/components/VendorBudget.tsx) and [`BudgetVendor.tsx`](../../cire/host/src/components/BudgetVendor.tsx) draw it.

## Costs couples often miss

The Budget offers a list of costs that quotes often leave out, such as corkage and supplier meals, by service. An owner or editor adds each at one press, as an ordinary line, or dismisses it. The list is [`budget-extras.ts`](../../cire/api/src/lib/budget-extras.ts): each cost has a `key` that is never renamed, a service, a name, and one question to ask the vendor. It names no price, and neither does the page, because cire has no reviewed source for one (englishstreetventures/osn#477).

A cost is `new`, `added` or `dismissed`, worked out as the budget is read: a line with its key makes it `added`, whatever the dismissals say.

- **Adding** makes the lines and clears their dismissals in one batch. A line that is there already stays as it is, and `items` holds the line of every key asked for, whoever added it, so two people adding one cost at once both get the one line. An unknown key answers 400 and adds none of them.
- **Dismissing** can be repeated. A key off the list answers 404 `extra_not_found`, and a cost that is on the budget 409 `extra_on_budget`.
- **Deleting the line** dismisses its cost in the same batch, so the list does not offer again what the couple took out.
- **No route takes a dismissal back.** Undo works because the page sends nothing until the toast has gone, as for a deleted line. Later, the couple adds the cost from the dismissed ones at the list's foot.

**An extra is a cost on top of a vendor's price.** So a booking never puts a vendor's quote on one, and in My vendors it is neither a service still to book nor an estimate to hold a quote against ([[cire-vendors#Booking a vendor]]).

**The questions.** The details of a line with a quote list the questions of its service's costs, less any the couple dismissed. A line that is itself one of these costs lists none. A viewer sees the questions, and no way in to the list.

**In the portal** ([`BudgetExtras.tsx`](../../cire/host/src/components/BudgetExtras.tsx)) the list opens from the Add item form, or from the empty budget. `shownExtras` in `budget-store.ts` works out each state from the lines on the page, so a delete or a dismissal still waiting on its toast shows at once. Adding a cost back while its line's delete still waits sends that delete first; otherwise the add would find the old line, and the delete would then remove it. A snapshot with no `extras`, from an API older than the portal, offers no list and no questions.

Adds and dismissals count in `cire.budget.extras.changed` by action, never by cost.

## Client-Store Fetch-Lift

**`cire/host/src/lib/budget-store.ts`** — the `weddingId`-keyed cache of one wedding's budget snapshot (`GET /api/organiser/weddings/:weddingId/budget`), shared by the Budget view, My vendors, the enquiry inbox and the Overview's budget widget, so they make one request between them. A failed read throws and caches nothing: an empty budget in its place would say of a vendor that they have no line.

- **Writes** — a new line is folded into the cached snapshot whole, and an edit folds in only the fields it sent. The estimate and the per-head price count as one field, since the server works out one from the other. A write that lands while a read is out reads the budget again (`landBudget`), since that read left before it. A failed write reads it again too, to undo the optimistic change.
- **A read overtaken by a write** answers `false` and touches nothing, whether it landed or failed, since a newer read owns the entry. A 401 still throws, so the sign-in prompt shows.
- **Deleting a line** — Delete item, in its details, hides the line and its payments at once and sends `DELETE .../budget/items/:itemId` only once its undo toast has gone without Undo, about five seconds later or longer while the toast is hovered or focused, or as the page is left (`keepalive`). Until then the line is still on the server, so co-hosts still see it. The store holds the ids of the lines being deleted and leaves them out as the snapshot is read (`hideLine`), so a read that crosses the DELETE brings nothing back, and Undo puts back the same line and payments with no request, with the vendor it has by then. Adding the line's vendor to the budget meanwhile also sends the `DELETE` at once and takes the toast down (`settleDelete`), when the add is answered with that same line, so it can make a new one. See [[toast]] and `cire/host/src/lib/undo-delete.ts`.
- **Lifetime** — the same contract as its siblings (`guests-store.ts`, `events-store.ts`, `tasks-store.ts` and the rest): stale-while-revalidate after a write, and every row dropped when the wedding's dashboard closes. See [[cire-host-portal-layout#Organiser client caches: stale-while-revalidate]]. A reread asked for by My vendors or the inbox after a write (`rereadBudget`) keeps the rows on any failure but a 401, 403 or 404, which still blank them.
- **Per-head refetch** — a per-head line's figures change as RSVPs arrive, with nobody touching the budget. So the Budget view loads through `revalidateBudget`: when the cached snapshot holds a per-head line it is marked stale and refetched each time the view opens, with the old rows on screen meanwhile; a refused refetch blanks them as any other does. An open while a load is already in flight joins that load rather than discarding it. A budget with no per-head line loads once. The Overview card, My vendors and the inbox do not refetch; they show whatever was last loaded. This exception is the budget module's alone, not part of the shared cache contract.

## Money

Every amount is an integer in minor units of `weddings.currency`, and a minor unit is not always a hundredth: JPY has none, and KWD, BHD and JOD have three. The organiser portal converts with the currency's own exponent everywhere but the vendor directory, whose listing prices are still read as hundredths (`DirectoryBrowseView.tsx`, englishstreetventures/osn#1178).

- **Inputs** — the add form's estimate, an item's Estimate, Quote and Final price, a payment's amount, the budget total and the per-head panel's price parse with `parseMinor` and open at their stored figure, all through `cire/host/src/lib/money.ts`. All but the per-head price read the field with `readMoney`, which tells a half-typed number ("1e") from an empty field: the browser gives an empty string for both, and one taken for the other would clear a stored amount. A field opens with no needless decimals (`moneyField`): 5000, not 5000.00. A cleared field saves as no amount, except a payment's, which is required. `parseMinor` rounds a half-way amount up by decimal rules (1.005 AUD is 101 cents) and refuses a positive amount that rounds to zero minor units, so ¥0.4 shows "Amounts between 0 and ¥1 are not allowed." A typed 0 still saves as 0. Anything else `parseMinor` refuses, such as a negative number, shows an error and sends nothing.
- **`step="any"`** on every money input, as on the gift list's price inputs ([[cire-registry]]): a hundredths step makes a valid three-decimal amount invalid, and the browser then refuses to submit the add-item and payment forms. A JPY amount typed with decimals is rounded to whole yen.
- **Display** — the Budget page, the Overview's budget card and the agenda's payment rows format through `formatMinor`. The Budget page leaves out the decimals of a whole amount.
- **Vendor quotes** — the forms that add and edit a vendor in My vendors parse a quote the same way, through `quote-entry.ts`, and the vendor list, the enquiry list and the enquiry's quote card print quotes in full. Their currency comes from the wedding's settings (`settings-store.ts`), never from the budget snapshot. The quote field's label names the currency. Until the settings are read the field is disabled and no figure is drawn, and a failed read says so above the list. A vendor saved with a new quote reads the settings again first when the copy is over a minute old, and is not sent if the read fails or the currency is not the one the quote was typed in. An edit that leaves the quote alone skips the check and does not send it.
- **The vendor portal** has its own `parseMinor` and `formatMinor` in `cire/vendor/src/lib/money.ts`, which reads the exponent from `Intl` too. How a quote names its currency is in [[cire#Vendor enquiries (S4)]].
- **Where the currency comes from.** A new wedding holds AUD until setup's country page gives it the couple's own ([[cire-organiser#Setup]]). An owner changes it on setup's size page or in Settings › Profile, from the list in `@cire/places`; cire-api refuses a currency off that list (`unknown_currency`) unless the wedding already holds it.
- **Changing currency rescales nothing.** A settings change writes the new code and leaves every stored amount as it was, so the same integers are read in the new unit.
- **Changing currency waits for money gifts.** While money gifts are on and the couple's Stripe account pays out in anything but the new currency, the change answers 409 `currency_locked_by_cash_gifts`: every gift is charged in the wedding's currency. See [[cire-registry#One currency, held three ways]].

## The page

[`BudgetView.tsx`](../../cire/host/src/components/BudgetView.tsx) draws three parts, and [`DESIGN.md`](../../cire/host/DESIGN.md) §7, The Budget, says how they look:

- **The figures** ([`BudgetFigures.tsx`](../../cire/host/src/components/BudgetFigures.tsx)): the total, what is left of it or how far over it the costs run, a bar in three solid parts, and the three figures the bar draws.
- **Payments due** ([`BudgetDue.tsx`](../../cire/host/src/components/BudgetDue.tsx)): the unpaid payments of every item, overdue first, then the next 30 days, then later. **Mark paid** writes `paidAt` and offers Undo, which writes it back to nothing.
- **The items**, by service in `SERVICE_CATEGORIES` order, then in the order they were added. The couple cannot rearrange them. A new item opens a gap where it lands and is uncovered there ([`RowEnter.tsx`](../../cire/host/src/components/RowEnter.tsx)); the first of a service opens the whole service, and the first of all appears at once.

An item opens to its details ([`BudgetLine.tsx`](../../cire/host/src/components/BudgetLine.tsx)): beside the list, in place of Payments due, where the panel is 48rem or wider, and under its row where it is not. One item is open at a time. See [[cire-host-portal-layout#A list with a side column]].

An amount or a note saves as its field is left. The vendor has its own Save, because on some systems the arrow keys step through a closed `<select>` and would link one vendor after another. A refused amount goes back to the stored one. A refused note, payment or new item keeps what was typed. Each says why beside its field, or in a toast once the item has been closed.

## The total

The owner sets the wedding's one budget total on the Budget page, or on setup's size page before that ([[cire-organiser#Setup]]), not in Settings. `PUT .../budget/total` sits behind `weddingOwner()`; an editor sees the total and no control for it.

## End to end

`cire-registry-money` drives the Budget module on two seeded weddings
([`cire-registry-money.flow.ts`](../../tools/e2e/tests/flows/cire-registry-money.flow.ts),
[[testing-patterns#The end-to-end suite]]). On Money Wedding the owner adds an
item with an estimate, records its final price, sets a total the item runs
over, schedules a deposit, its day picked in the calendar, and marks it paid from
Payments due. They type a note, narrow the window to a phone's width and widen it
again, and the note is still there and saves once. They add a second item, which
the flow stops and pictures while its gap is part open, and the bar with all
three parts. They delete that one. Then they delete the first item and let its Undo toast run out;
the flow reads the three figures, `budget_items` and `payments` as it goes.
From the empty budget
[`cire-budget-extras.ts`](../../tools/e2e/tests/support/cire-budget-extras.ts)
adds two costs couples often miss and dismisses a third, finds the list as it
left it after a reload, and deletes the two, which leaves all three dismissed.
On a Crimson wedding it adds a vendor's quote from an enquiry with Add to
budget, and finds the line in the module at the quoted figure. There
[`cire-vendor-budget.ts`](../../tools/e2e/tests/support/cire-vendor-budget.ts)
sends the same add again and counts one line, reads the line's payment in My
vendors, changes the vendor's quote, books the vendor at it and takes the
booking back, takes the new quote by hand, books them again, and finds the quote
moved from estimated to agreed. It adds a venue and books it, which makes a line
and ticks a checklist task, and one Undo takes back both. Then it deletes the
first vendor and finds the line and its payment still there with no vendor. On a wedding in yen the
vendor portal sends a quote of 50,000, the host portal prints it, and a vendor
added by hand takes one of 30,000 with the Budget never opened; the flow reads
`vendor_enquiries` and `vendors` for both.

## Deferred Items

The following are **intentionally NOT implemented** in v1; tracked in `[[decisions/deferred-decisions]]`:

- **Pricing seeding** — Phase 3 engine will prefill estimates via heuristic baseline (v1 is all manual entry)
- **Multi-currency** — v1 accepts `wedding.currency` only; Phase 3 optional v2 adds display-only `original_currency` + `original_amount_minor` for reference (weddings span countries, but the couple budgets in one currency they think in)
- **Recurring payments** — v1 supports due/paid snapshots; automated recurring series deferred (Phase 4 candidate)
- **Payment reminders** — no outbound email/SMS alerts on due dates (Phase 4: comms automation)
- **Moving an item to another service** — the API takes a new `category`, and the portal has no control for it
