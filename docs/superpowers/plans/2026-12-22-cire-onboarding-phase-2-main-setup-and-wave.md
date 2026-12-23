# Cire onboarding, phase 2: the main setup and the wave

**Goal:** a couple who starts a wedding answers six full-window pages while their own invitation is made in front of them, and the last button sends a wave across the window that leaves their dashboard.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md`, Part 1 and §Data and API. **Issue:** #1306; its two comments of 2026-12-22 and 2026-12-23 hold the owner's decisions and win over its body. **Branch:** `feat/cire-main-setup`, base `origin/main` 058f8b223.

**Design to build from:** `/Users/ac/.work/osn.git/scratch-cire-setup-prototype/scratch/setup-prototype` (called `PROTO` below). The owner approved how it looks and moves: "love this new version and the additions at each step", "This looks SICK." Copy the look exactly. Its state (`src/store.ts`), its sample API (`src/api.ts`), `src/ProtoBar.tsx`, `src/Dash.tsx`, the `version() === "first"` branches, the second month picker (`MonthMenus.tsx`), `StripeStandIn` and `sound.ts` are props and are not copied.

## Global Constraints

- Page order: names, `partner`, `country`, `month`, `size`, `plan`. Names creates the wedding.
- Plans last; Ivory first and chosen by default. Prices come only from the catalogue (`GET …/upgrade/catalogue`), never from a file.
- The plan page does not show where the catalogue lists nothing or cannot be read. The `size` page's button then finishes setup.
- Save first, then the wave. A failed save shows an error, keeps what was typed, and runs no wave.
- The wave is `GildedWave` going from revealed to not, from the button pressed, over the real dashboard. Reduced motion gets its fade. If its code fails to load, setup closes at once.
- Focus moves to the `<h1>` on each page, and to the dashboard's heading after the wave.
- `#/weddings/new` is matched before `#/weddings/<id>`, and `#/w/<id>/setup/<page>` before a module.
- Setup never blocks a module link. Only owners see setup. A wedding with no `onboarding_step` never sees it.
- One country on the wedding, or none. It sets the currency, and the page says so. It is guessed from the browser's time zone, then its language, never from the IP address.
- A month that has passed cannot be newly chosen, in setup or in Settings. A saved month that has since passed stays and is shown. "Not decided" is an answer.
- Month tiles in setup, menus in Settings. Slower motion in setup only. The dark opening plays on the names page of a new wedding and nowhere else.
- Season names come from the table of country by month. A country whose names nobody has checked gets colours and no season name.
- Measure the wave's frame times on a full desktop window before it ships.
- No new organiser sign-in in the E2E suite: it is at its limit of seven.
- No production database is read.

## Decided

By the owner (issue #1306, comments of 2026-12-22 and 2026-12-23):

- The page order, the wave, landing on Overview, and "for wedding we'll just do month instead of exact date".
- "is it worth having two countries? we can stick to one for now." One nullable column.
- "something like "where are you based?" is what i was thinking of asking and we could explain that we want the reference currency."
- "currently you can choose a month thats already passed which shouldnt be possible."
- Seasons from a table of country by month.

By this plan; each can be undone:

1. **The partner copy says "add", not "invite … once they accept".** `POST …/hosts` seats an owner at once, with no accept step (`cire/api/src/routes/organiser-hosts.ts`, the comment on `createOrganiserHostsWriteRoutes`), so the prototype's words are untrue. The spec already says "added as an owner".
2. **The country column holds a code and no more**, with a CHECK on its shape. The API checks it against the list.
3. **One list of countries and currencies, in a new package `@cire/places`**, read by the API and the portal, as `@cire/dietary` is. Two lists would let the portal offer what the API refuses.
4. **The currency and the month are checked against the wedding's saved value.** A value that differs from the saved one must be on the list, or not past. An unchanged one always passes, so a wedding already holding an odd code or an old month can still save its other settings, and nobody needs to read production rows to ship this.
5. **The server's clock for "past" is the last place on earth to leave the month** (UTC−12). The portal uses the device's own clock, which is never behind that.
6. **What counts as a currency "picked by hand"** is read from what is saved: the country page changes the currency only while no budget is saved and the currency is still the one setup gave it (rule in Task 3). No column records it.
7. **In Settings the country changes nothing else.** The currency has its own field beside it.
8. **Skipping the country saves the guessed currency and no country.**
9. **A way out:** a quiet button in setup's bar. On the names page it is "Not now" and goes to the wedding list; after that "Finish later" goes to the wedding's Overview, which carries a "Finish setting up" link.
10. **The step count shows its total only once the catalogue has answered**: "Step 1", then "Step 2 of 6" or "Step 2 of 5". A count that changes under the couple is worse than one that comes late.
11. **After an accepted code** the plan page shows the same screen as a paid plan: "Your wedding is on Gold", what it holds, and "Open your dashboard".
12. **More guests than any plan holds** is allowed. Each card says its own limit, as the spec has it, and one line under the cards says the largest plan holds 1,000 and gives the support address (`LEGAL_ENTITY.supportEmail`).
13. **An Ivory couple who gave a budget** reads, on the plan page, "We'll keep your budget of $40,000. The Budget page comes with Gold." They cannot see it on Ivory.
14. **The invite link** is made from the names at page 1 and never changes (a rename would free a printed link). Page 1 says so before the press, and shows the link when the couple comes back to it.
15. **The first name is filled with the whole profile name.** Cutting it at a space gives a family name for some couples.
16. **No sound.** The prototype had it behind a prototype-only switch, off.
17. **A retry after a lost answer to the create call** first reads the list and takes up a wedding with the same name that was not there before, so one press never leaves two weddings.
18. **Pictures and their source.** The baked pictures ship as files; the code that draws them moves to `tools/setup-scene`. The rainfall downloads are not committed: the script names their address.

## Files

New:

- `cire/places/` (`@cire/places`, `"version": "0.0.0"`): `src/index.ts`, `tests/`. Countries, currencies, which country uses which.
- `cire/db/migrations/<timestamp>_wedding_country.sql`, named by `db:generate`.
- `cire/ui/src/combobox.tsx` (`@cire/ui/combobox`): one choice from a list that narrows as you type.
- `cire/ui/src/plans.ts` (`@cire/ui/plans`), moved from `cire/landing/src/lib/plans.ts`.
- `cire/host/src/lib/gilded-loader.ts`: the one cached import of `@cire/waves/gilded`, taken out of `cire/host/src/components/invite/NarrowPreview.tsx:26-35`.
- `cire/host/src/lib/purchase-outcome.ts`: the poll in `OrganiserApp.tsx` (the second `onSettled` with `readUpgradeReturn`) as one function both callers use.
- `cire/host/src/lib/place-words.ts`: country names, "the United Kingdom", currency names, the search match, the guess.
- `cire/host/src/lib/wedding-summary.ts`: the types `CreateWeddingForm.tsx` exports today and `MAX_DISPLAY_NAME`.
- `cire/host/src/components/HandleSearch.tsx`: the handle field and its suggestions, taken out of `HostsPanel.tsx`.
- `cire/host/src/components/CountryField.tsx`, `CurrencySelect.tsx`: used by setup and Settings.
- `cire/host/src/components/setup/`: `Setup.tsx` (the full window), `SetupBar.tsx`, `FinishSetupLink.tsx`, `setup-flow.ts` (pure rules), `setup-saves.ts` (the writes), `NamesPage.tsx`, `PartnerPage.tsx`, `CountryPage.tsx`, `MonthPage.tsx`, `SizePage.tsx`, `PlanPage.tsx`, `setup.css`, and `scene/` (from `PROTO/src/unbox/`), with `scene/pictures/*.webp`.
- `tools/setup-scene/` (`@tools/setup-scene`, `"version": "0.0.0"`): `bake.ts`, the drawing code in `bake/`, `climate-rows.ts`.

Changed: `cire/db/src/schema.ts`; `cire/api/src/db/setup.ts`; `cire/api/src/schemas/settings.ts`, `services/wedding-settings.ts`, `services/settings-export.ts`, `services/weddings.ts`, `routes/organiser-settings.ts`, `routes/upgrade.ts`; `cire/host/src/components/OrganiserApp.tsx`, `WeddingList.tsx`, `SettingsPanel.tsx`, `MonthField.tsx`, `HostsPanel.tsx`, `invite/NarrowPreview.tsx`; `cire/host/src/lib/dashboard-route.ts`, `name-prefill.ts`, `upgrade-return.ts`, `upgrade-api.ts`, `settings-store.ts`; `cire/landing` (its two readers of the plans, and `src/pages/privacy/hosts.astro`); `cire/host/DESIGN.md`; `scripts/bundle-size-budgets.txt`; `tools/e2e/tests/flows/cire-checklist-starter.flow.ts`.

Deleted: `cire/host/src/components/CreateWeddingForm.tsx`.

**Shared with open pull requests.** #3047 changes `DESIGN.md` (its own sections), `api.ts`, the bundle budget and the same E2E flow; #3042 changes `OrganiserApp.tsx` and the bundle budget; `fix/cire-overview-whats-next-overflow` changes `DESIGN.md` and `Overview.tsx`. Keep `OrganiserApp.tsx`'s diff small by putting setup's logic in `setup/`, and put this phase's `DESIGN.md` text in sections of its own.

**Wiki and records this makes stale:** `wiki/cire/cire-organiser.md` (§The wedding list, §Setup state, §Arriving from the marketing site), `wiki/cire/cire-upgrades.md` (the return address), `wiki/cire/cire-entitlements.md` (§The portal), `wiki/cire/cire-budget.md`, `wiki/cire/cire-platform-plan.md` (the profile columns), `wiki/cire/cire-landing.md` (§The claim field, the plans file), `wiki/shared/monorepo-structure.md` (two packages), `wiki/shared/component-library.md` (the combobox), `wiki/shared/production-deploy.md` (the migration), `wiki/compliance/data-map.md` (the profile row and the setup row, which says "Nothing starts setup yet"), `wiki/compliance/retention.md` (the profile columns), `cire/landing/src/pages/privacy/hosts.astro` (the country among what a host gives us; follow what the other privacy pages do about their date).

## Not covered by the spec

| What can happen | What happens | Task |
|---|---|---|
| The browser's currency list lacks a country's money (ZWG, XCG, SLE) | The budget starts in US dollars and the page says why | 3, 6 |
| Two owners on different pages | The further page wins on the server; each browser stays where it is until its next press | 5 |
| The other owner finished first | This owner's next press answers `setup: null`: the wave runs and the dashboard shows | 5, 8 |
| The address names a page past the one reached | The page reached shows | 5 |
| The address names a finished wedding's setup | The dashboard shows, by replacing the address | 5 |
| Back after the wave | The dashboard, not a dead setup page | 5, 8 |
| A name holding " & " | The title has several, so page 1 shows one field on return | 6 |
| No weddings, but one deleted that can still be restored | The list shows, not setup, so it can be restored | 5 |
| No weddings, and "Not now" pressed | The list, with its button. It does not send them back to setup until the page is loaded again | 5 |
| A picture of the desk fails to load | The cloth's plain colour. Nothing waits for a picture | 7 |
| The country page is left empty | Continue saves no country and the guessed currency, as Skip does | 6 |
| Handles: unknown, already seated, at the people limit, too many tries, service down | Each has its own sentence, the same as the Hosts panel | 6 |
| Signed out mid-page | The sign-in page, and back to the same address | 5 |

## Invariants

| Trigger | State before | State after, and where focus goes | Proved by |
|---|---|---|---|
| Continue on names, new wedding | no wedding | created with step `partner`; address replaced by `#/w/<id>/setup/names`, then `partner` pushed; focus on the `<h1>` | E2E; `Setup.browser` |
| Continue on names, coming back | wedding | title saved, step unchanged; `partner`; `<h1>` | `Setup.browser` |
| Continue on a middle page | step n | answers saved, then step n+1; next page; `<h1>` | E2E; `Setup.browser` |
| Continue, first write lands and second fails | step n | error in place, fields kept, focus stays on the button; a second press repeats both | `Setup.browser` |
| Skip | step n | no answer written (the country page writes the currency), step n+1 | `Setup.browser` |
| Back, by the button or the browser | page n | page n−1 with what is saved; step unchanged; `<h1>` | E2E; `Setup.browser` |
| Finish, save lands | on the last page | completed; Overview, mounted beforehand, is what the wave leaves; focus on its heading when the frame hides, not when the gold has faded | E2E; `Setup.browser` |
| Finish, save refused | on the last page | envelope opens again, error said aloud, no wave, focus stays on the button | `Setup.browser` |
| Finish, wave's code fails to load | completed | frame removed at once; heading focused | `Setup.browser` |
| Finish, reduced motion or no View Transitions | completed | the wave's own fade; heading focused | `Setup.browser` |
| Finish later | any page but names | the wedding's Overview with "Finish setting up"; its heading focused; step unchanged | `Setup.browser` |
| Paid plan chosen | on `plan` | step stays `plan`; Stripe's page opens in this tab | `PlanPage.dom` |
| Return: paid | `?w&m=setup&upgrade` | the parameters leave the address; "Confirming your payment", then "Your wedding is on Gold"; `<h1>` each time | `PlanPage.dom` |
| Return: cancelled (no `upgrade`), failed or expired | on `plan` | cards, with "nothing was charged" | `PlanPage.dom` |
| Return: still pending after the last poll | on `plan` | "still being confirmed" and "Open your dashboard" | `PlanPage.dom` |
| Return: being refunded | on `plan` | cards, with the refund sentence `OrganiserApp` uses today | `PlanPage.dom` |
| Escape | list open in the country or handle field | the list closes; setup stays | `combobox.browser` |

## Tests

**End to end.** `cire-checklist-starter.flow.ts` signs in at `/?name=Amara%20%26%20Sam`. Replace its steps about the create form ("find the names in the create form", "cancel the create form" and the three checks beside them): names filled from the link and gone from the address; create; skip the partner; country guessed from the browser's zone, currency on the page; a month; reload, and setup opens on `size` with nothing lost; guests and a budget; the plan page with three cards and prices equal to the billing Worker's; Back and forward; Ivory; the wave; Overview's heading focused. It checks the wedding's row in cire's database (country, month, currency, budget, guests, step, completed time) and leaves a picture of each page and of the dashboard in the flow's own screenshot folder (`SCREENSHOT_DIR/cire-checklist-starter`). Then the flow goes on with its seeded wedding as today. The flow must stay inside its two-minute limit: read its present time first, and if the new steps do not fit, move them to the flow with the most room among those that sign an organiser in, and say so in the pull request.

**In isolation.** One test for each line, written before the code.

- Migration and DDL: a country that is not two capital letters is refused; `country` is a known step on insert and update and an unknown one is still refused; a wedding at `month` keeps its step through the file; `ddl-lockstep.test.ts` agrees.
- API: a new wedding answers and stores step `partner`; only an owner writes the country (an editor gets the 403 the other owner-only fields get); a code not on the list is refused; an unchanged off-list currency saves; a changed one is refused; a new past month is refused and an unchanged past one saves; at 11:59 UTC on the 1st the month before is still allowed, and at 12:00 UTC it is not; the export carries the country; `setup` is an accepted return address and `m=setup` comes back in both links; a step never moves back past `country`.
- `@cire/places`: each country has one currency, each currency is ISO 4217, no code appears twice.
- `setup-flow.ts`: which page an address may show, for every step, with and without plans; the title split and joined; the currency rule in each of its cases.
- Season table: every country in `@cire/places` has one row; no two neighbouring months look alike; every country named by hand has twelve names (this is `PROTO/r3-calendar.ts`, without its comparison with the old years).
- `readUpgradeReturn`: a cancel link reads as one; an id of `..` is refused.
- Combobox, in a browser: type, arrow, Enter; Escape closes only the list; clearing the text clears the choice; the choice is said aloud.
- Setup, in a browser: the Invariants table; tab order; nothing beneath is reachable; page scroll locked; no horizontal scroll at 320 px; with a short `visualViewport` the field typed in stays in view; the dark opening on a new wedding and not on a resumed one; the first paint is dark.
- Colour contrast, in a browser: the words and tile labels in both themes over one country of each kind of year (GB, AU, IN, ID, AE, MX) and none, at 390 and 1280 px, 4.5 or better. The gold foil initials on the card are large and decorative and are left out by name.

**Deleted with `CreateWeddingForm.tsx`.** Each case and where it goes:

| Test today | After |
|---|---|
| Form: posts the name and calls back | E2E, and `NamesPage.dom` posting `{displayName}` |
| Form: sends the "simple" style | Gone: setup does not ask. Settings' own test of changing it stays |
| Form: blank name does not call the API | `NamesPage.dom`: each field empty |
| Form: to sign-in on 401, and on `AuthExpiredError` | `setup-saves` tests, both cases |
| Form: shows the server's message | `NamesPage.dom`: the failed create |
| Form: Cancel only when asked | `Setup.browser`: "Not now" |
| List: empty state and form | `WeddingList.dom`: empty state and its button |
| List: form behind a toggle; created wedding passed up | `WeddingList.dom`: the button opens `#/weddings/new` |
| Prefill: opens the form with the names, for someone who has weddings | `OrganiserApp.setup.dom`: opens names, with weddings and without |
| Prefill: the rest (drops the name from the address; cuts, strips, collapses, keeps joiners; opens nothing for an empty name; markup as text; never submits by itself) | The same cases, moved to `NamesPage.prefill.dom.test.tsx`, plus one with two names and one with none or several " & " |
| Landing: `plans.test.ts` | Moves with the file to `cire/ui/tests/` |

`WeddingList.browser.test.tsx`'s two cases about the "Create a wedding" tile keep their assertions with the new label.

## Tasks

Tasks 1 to 5 change no screen's look and go to one `implementer`. Tasks 6 to 9 go to one `designer`, after them, in the same worktree.

### Task 1: the country, the lists and the two checks

**Files:** `cire/places/`, `cire/db/src/schema.ts`, the migration, `cire/api/src/db/setup.ts`, `schemas/settings.ts`, `services/wedding-settings.ts`, `services/settings-export.ts`, `services/weddings.ts`, `routes/organiser-settings.ts`, `cire/host/src/lib/settings-store.ts`.

**Produces:**

- `@cire/places`: `COUNTRY_CODES: readonly string[]`, `isCountryCode(value: string): boolean`, `currencyOf(country: string): string | null`, `CURRENCY_CODES: readonly string[]`, `isCurrencyCode(value: string): boolean`. Data from `PROTO/src/unbox/places.ts` (`MONEY`), checked against ISO 4217. `CURRENCY_CODES` is every current ISO 4217 code for money people spend, not only those in the table; no funds, metals or test codes. Register the package wherever `@cire/dietary` is registered (`git grep -l "@cire/dietary" -- '*.json' wiki tools`).
- `weddings.country`: `text("country")`, nullable, CHECK `country IS NULL OR country GLOB '[A-Z][A-Z]'`.
- `ONBOARDING_STEPS` = `partner`, `country`, `month`, `size`, `plan`. The order matters: `services/onboarding.ts` ranks by it.
- `PUT …/settings` takes `country: string | null`; the profile answers `country`. It is owner-only by the rule already in `ownerOnlySettingsIn`.
- 400 `unknown_currency`, `unknown_country` and `wedding_month_in_past`, beside `rsvp_deadline_in_past` in `routes/organiser-settings.ts:117`.
- `createForOwner` writes `onboardingStep: "partner"` and answers `setup: { step: "partner" }`.

**Steps**

- [ ] Migration: add the column, then drop and make again the two triggers `weddings_onboarding_step_known` and `weddings_onboarding_step_known_update` with `country` in their lists. No table is rebuilt, and a Worker from before this file goes on working. `cire/api/src/db/setup.ts` says the same (its triggers are at 1149 and 1154).
- [ ] The country is checked in the schema; the currency's list and the month's past in the service, against `current`, which `save` has already read. `Currency` in `schemas/settings.ts` stays as it is: `routes/vendor-enquiries.ts:28` reads it too.
- [ ] The past-month check applies to `monthIn(patch)`, so an old portal's `weddingDate` meets it too.
- [ ] Export row "Where you are based", with the country's name.

**Check:** `bun run --cwd cire/api test:run`, `bun run --cwd cire/api test:d1`, `bun run --cwd cire/places test:run`, `bun run --cwd cire/db test:run`, and `test:mutation --changed` in `cire/api`.

### Task 2: the return from Stripe, and one poll

**Files:** `cire/api/src/routes/upgrade.ts` (`RETURN_MODULES`), `cire/host/src/lib/upgrade-return.ts`, `upgrade-api.ts`, `purchase-outcome.ts`, `OrganiserApp.tsx`.

**Produces:** `startUpgrade(authFetch, weddingId, tier, from?: Module | "setup")`; `readUpgradeReturn(search)` answers `{ weddingId, purchaseId: string | null, module: Module | "setup" | null }`, a null purchase meaning cancelled; `watchPurchase(authFetch, weddingId, purchaseId, signal): Promise<{ outcome: "paid"; tier: PaidTier | null } | { outcome: "failed" | "refunding" | "refunded" | "pending" }>`, with today's attempts and delays.

- [ ] `OrganiserApp` keeps every toast it shows today, now from `watchPurchase`, for a return to a module. A cancelled return to a module shows nothing, as today. A return to setup shows no toast: the plan page says it.
- [ ] A return to setup goes to `#/w/<id>/setup/plan` and clears the parameters, for a cancel too.

**Check:** the existing upgrade tests in `cire/api` and `cire/host` pass with no assertion changed.

### Task 3: words for places, and the rules of the flow

**Files:** `cire/host/src/lib/place-words.ts`, `cire/host/src/components/setup/setup-flow.ts`.

**Produces:**

- `placeName(code)`, `placeInSentence(code)`, `searchPlaces(typed)`, `currencyWords(code)`, `guessPlace(): { country: string; from: "time zone" | "language" } | null`, `startCurrency(country: string | null): string`. From `PROTO/src/unbox/places.ts` and `zones.ts`. No country gives AUD; a currency `Intl` cannot print gives USD.
- `SETUP_PAGES`, `type SetupPage = "names" | OnboardingStep`; `pagesFor(sells: boolean)`; `pageToShow({ asked, reached, sells, tier, returned })`; `splitTitle(title): [string, string] | null`; `joinTitle(first, second)`.
- `currencyAfterCountry({ saved, country, guess })`: the new currency, or null to leave it alone. It leaves it alone when a budget is saved. Otherwise the currency counts as untouched when it equals `startCurrency(saved.country)`, or, with no country saved, AUD or `startCurrency(guess)`.

`pageToShow` rules: never past `reached`; `names` is always allowed; `plan` shows when plans are sold, or the tier is not Ivory, or on a return from Stripe, and is `size` otherwise.

**Check:** the isolated tests above. `setup-flow.ts` imports no component and no signal.

### Task 4: the parts two places use

**Files:** `HandleSearch.tsx` and `HostsPanel.tsx`; `gilded-loader.ts` and `NarrowPreview.tsx`; `wedding-summary.ts` and its readers; `cire/ui/src/plans.ts` and the landing.

- [ ] Each is a move: the Hosts panel, the preview and the landing look and work as they do. `HostsPanel.handle.browser.test.tsx` and the preview's tests pass unchanged.
- [ ] `HandleSearch` takes `value`, `onValue`, `errors`, `label`, `disabled`, and does its own search. The panel's sentences for a refused add (`HostsPanel.tsx:102-117`) become `addHostError(status, body)`, exported.
- [ ] `WeddingSummary` gains `setup?: { step: OnboardingStep }`, which the API already sends.

**Check:** `bun run --cwd cire/host test:run && bun run --cwd cire/host test:browser`; `bun run --cwd cire/landing test:run && bun run --cwd cire/landing build`.

### Task 5: the route, the saves and the way in and out

**Files:** `dashboard-route.ts`, `setup-saves.ts`, `OrganiserApp.tsx`, `WeddingList.tsx`, `name-prefill.ts`, `FinishSetupLink.tsx`, and a plain `Setup.tsx` that Tasks 6 and 7 dress: the six pages with kit fields, no scene. `CreateWeddingForm.tsx` and its test go.

**Produces:**

- `DashboardRoute` gains `{ view: "setup"; weddingId: string | null; page: SetupPage; module; sub }`. `#/weddings/new` is names with no wedding; `#/w/<id>/setup/<page>` the rest; an unknown page reads as the one reached.
- `setup-saves.ts`: `createWedding(names)`, `saveAnswers(weddingId, patch)`, `reach(weddingId, step)`, `complete(weddingId)`. Each answers `{ ok: true, setup } | { ok: false, message }` and sends a signed-out person to sign in. A save puts the answered profile into the settings store with `setFreshSettings`, so Overview does not show an old number.

- [ ] Landing: a first load at the list address with no weddings, live or restorable, goes to `#/weddings/new`, once per page load. A `?name=` link goes there whoever arrives.
- [ ] `selectWedding` opens a wedding in setup at its page. It serves the list, the switcher and the palette alike.
- [ ] `FinishSetupLink` stands above the module, beside `GuestDataBoundBanner`, for an owner of a wedding in setup, on every module.
- [ ] While setup shows, everything beneath it is `inert`, ⌘K does nothing, and the page beneath does not scroll. Setup is a lazy chunk; the fallback for `#/weddings/new` is the dark ground, painted with the first frame of the island.
- [ ] From the last page on, the wedding's Overview is mounted beneath. The same mounted dashboard is what remains: it does not mount again when the address changes.
- [ ] Finishing replaces the address with `#/w/<id>` and drops `setup` from the held summary.
- [ ] `WeddingList`'s tile and empty state say "Plan another wedding" and "Plan your wedding" and open `#/weddings/new`.

**Check:** the setup route's tests, `OrganiserApp`'s existing tests, and a full walk by hand on the dev stack.

### Task 6: the pages

**Files:** `cire/ui/src/combobox.tsx`, `CountryField.tsx`, `CurrencySelect.tsx`, the six pages, `MonthField.tsx`, `SettingsPanel.tsx`.

- [ ] `@cire/ui/combobox` wraps `@ui-sdk/solid/combobox`, as `PROTO/src/unbox/CountryField.tsx` does, in the kit's field and menu classes. `@cire/ui` already depends on `@ui-sdk/solid`. `CountryField` is it with the places.
- [ ] The pages, from `PROTO/src/pages.tsx`, with the words changed as Decided 1 and 9 to 15 say. A page's fields keep what was typed when a save fails.
- [ ] Plan cards: name, limit and what it holds from `@cire/ui/plans`; price from the catalogue with `formatMinor`; Ivory "Free". A paid tier the catalogue does not list has no card. The chosen radio is gold, not the browser's blue.
- [ ] Settings › Profile: the country beside the currency, the currency a list, both read-only for those who cannot change them. A saved currency that is not on the list stays on offer in its place.
- [ ] `MonthField`: a month that has passed is not offered for the year chosen, except the saved one; choosing a year that puts the month in the past moves to the next month on offer. Its hint and its other rules stay.

**Check:** component tests; both themes at 390 and 1280 px, looked at.

### Task 7: the scene and the full window

**Files:** `Setup.tsx`, `SetupBar.tsx`, `setup.css`, `scene/`, `scene/pictures/`, `tools/setup-scene/`.

- [ ] Carry over `Scene.tsx`, `scene.css`, `Stamp.tsx`, `LightPicker.tsx`, `seasons.ts`, `calendar.ts`, `light.ts`, `catalogue.ts`, `art.ts`, `beat.ts`, `texture.ts`, `months.ts`, `month-choice.ts`, reading setup's own state in place of `store.ts`.
- [ ] `bake.ts` writes one `.webp` for each picture and a small table of widths, in place of `baked.json`. The app takes their addresses through Vite with `?url&no-inline`, so nothing is in the script and the policy in `cire/host/public/_headers` (`img-src 'self' data: blob:`) already allows them. They land in `dist/_astro/`, public, with the year-long cache.
- [ ] Load the weave and the folds with the names page, and one month's light and things when that month is lit. Once a country is known, load that year's lights when the month page opens and a month's things when it is pointed at or chosen. Never another country's year.
- [ ] Timers and window listeners start when setup opens and stop when it closes; `light.ts` in the prototype starts them on import.
- [ ] Follow the keyboard as `followKeyboard` in `PROTO/src/Setup.tsx` does.

**Check:** the browser tests above; page and month changes at 1440 × 900, light: no more than 1 frame in 200 over 20 ms on an idle machine; the same at a six-times slower processor, reported.

### Task 8: the seal and the wave

**Files:** `Setup.tsx`, `scene/beat.ts`, `gilded-loader.ts`.

- [ ] Load the wave's code when the last page opens. Tell the wave its source as a press begins, not after the save, so it can lean to the side pressed (`cire/waves/src/gilded/gilded.ts:126`).
- [ ] In order: the envelope closes while the save is out; the save lands; the seal goes down; Overview is ready, or 1.5 s have passed; the wave. A double press does nothing.
- [ ] `onHandover(false)` changes the address and moves focus to Overview's heading in the same turn. The prototype was about 0.9 s late.
- [ ] Measure the wave at 1440 × 900 and 2560 × 1440, headed, with a real GPU, and at 2560 × 1440 with two device pixels to one. Write median, 95th percentile and longest frame in the pull request.

**Check:** the Invariants table's finish rows.

### Task 9: the look written down, the records, the flow

**Files:** `cire/host/DESIGN.md`, the wiki pages and the privacy page listed above, `scripts/bundle-size-budgets.txt`, the E2E flow, the changesets.

- [ ] `DESIGN.md` §4: setup's slower motion, with its values, and that it goes nowhere else. §7, A month: tiles in setup, menus in Settings, and past months. New sections: the full window (layers, the dark opening, less motion, the keyboard), the scene (cloth, light, things, the season table, what the pictures cost), the plan cards, the country field.
- [ ] Raise the bundle budget by what the build measures, with a line that says what it buys. The first load of a returning host must not grow by more than the route and the link: measure it before and after.
- [ ] Changesets for each workspace touched, `@cire/places` and `@tools/setup-scene` included.

**Check:** `bun run test:e2e`, after `lsof -nP -iTCP:4000 -sTCP:LISTEN` shows the port free; `bun run typecheck`, `lint`, `fmt:check`; `test:browser` with classic scrollbars (`wiki/conventions/browser-tests.md`).

## Observability

No new route or service. `cire.onboarding.save`, `cire.wedding_settings.update` and `cire.wedding.createForOwner` keep their spans, and `cire.onboarding.state_saved` counts finished setups (`kind: completed`) from the day this ships. A refused month, country or currency is a 400 like `rsvp_deadline_in_past`: not logged and not counted as an error. The country is written to no log, span or metric. Counters for each page seen and skipped are phase 6.

## Left to the owner

A real phone, Safari on a phone with its keyboard up, and a screen reader. No session can run them.
