# Cire onboarding, phase 2: the main setup and the wave

**Goal:** a couple who starts a wedding answers six full-window pages while their own invitation is made in front of them, and the last button sends a wave across the window that leaves their dashboard.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md`, Part 1 and §Data and API. **Issue:** #1306; its two comments of 2026-12-22 and 2026-12-23 hold the owner's decisions and win over its body. **Branch:** `feat/cire-main-setup`, base `origin/main` 058f8b223.

**Design to build from:** `scratch/setup-prototype` in the owner's worktree `scratch-cire-setup-prototype` (called `PROTO` below). The owner approved how it looks and moves: "love this new version and the additions at each step", "This looks SICK." Copy the look exactly. Its state (`src/store.ts`), its sample API (`src/api.ts`), `src/ProtoBar.tsx`, `src/Dash.tsx`, the `version() === "first"` branches, the second month picker (`MonthMenus.tsx`), `StripeStandIn` and `sound.ts` are props and are not copied.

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
- 2026-12-24: the wave leaves from behind the button, with a pulse round it, as one slow fold and no ring. What is built is in `cire/host/DESIGN.md` §4, Setup's motion, which wins over the wave this plan describes.

By this plan; each can be undone:

1. **The partner copy says "add", not "invite … once they accept".** `POST …/hosts` seats an owner at once, with no accept step (`cire/api/src/routes/organiser-hosts.ts`, the comment on `createOrganiserHostsWriteRoutes`), so the prototype's words are untrue. The spec already says "added as an owner".
2. **The country column holds a code and no more**, with a CHECK on its shape. The API checks it against the list.
3. **One list of countries and currencies, in a new package `@cire/places`**, read by the API and the portal, as `@cire/dietary` is. Two lists would let the portal offer what the API refuses.
4. **The currency and the month are checked against the wedding's saved value.** A value that differs from the saved one must be on the list, or not past. An unchanged one always passes, so a wedding already holding an odd code or an old month can still save its other settings, and nobody needs to read production rows to ship this.
5. **The server's clock for "past" is the last place on earth to leave the month** (UTC−12). The portal uses the device's own clock. A device whose clock is wrong can offer a month the server refuses, and the page then says that month has passed.
6. **The country page changes the currency only when the country itself changes**, no budget is saved, and the saved currency is still the one setup gave it (rule in Task 3). So a currency picked by hand stays, and no column has to record it.
7. **In Settings the country changes nothing else.** The currency has its own field beside it.
8. **Skipping the country the first time saves the guessed currency and no country.** On a later visit Skip changes nothing. To take a country away, clear the field and press Continue.
9. **A way out:** a quiet button in setup's bar. On the names page it is "Not now" and goes to the wedding list; after that "Finish later" goes to the wedding's Overview, which carries a "Finish setting up" link.
10. **The step count shows its total only once the catalogue has answered**: "Step 1", then "Step 2 of 6" or "Step 2 of 5". A count that changes under the couple is worse than one that comes late.
11. **After an accepted code** the plan page shows the same screen as a paid plan: "Your wedding is on Gold", what it holds, and "Open your dashboard".
12. **More guests than any plan holds** is allowed. Each card says its own limit, as the spec has it, and one line under the cards says the largest plan holds 1,000 and gives the support address (`LEGAL_ENTITY.supportEmail`).
13. **An Ivory couple who gave a budget** reads, on the plan page, "We'll keep your budget of $40,000. The Budget page comes with Gold." They cannot see it on Ivory.
14. **The invite link** is made from the names at page 1 and never changes (a rename would free a printed link). Page 1 says so before the press, and shows the link when the couple comes back to it.
15. **The first name is filled with the whole profile name.** Cutting it at a space gives a family name for some couples.
16. **No sound.** The prototype had it behind a prototype-only switch, off.
17. **A retry after a lost answer to the create call** first reads the list and takes up a wedding with the same name that was not there before, so a retry seldom leaves two. It takes up only one this person owns whose setup is at `partner`: anybody can be seated on somebody else's wedding, and a name proves nothing.
18. **Pictures and their source.** The baked pictures ship as files; the code that draws them moves to `cire/host/scripts/setup-scene/`, as `cire/invites/scripts/` holds that app's. A workspace of its own would need an entry in the root `package.json`, both `fmt` scripts and the lockfile, for one script. The rainfall downloads are not committed: the script names their address.
19. **Setup owns its frame.** Whether the full window shows is setup's own state, not something worked out from the address or the list of weddings at each moment. The list is read again on its own (every route change after 60 s, on focus, on a realtime message), and a frame that followed it could vanish mid-word or mid-wave.
20. **Adding the partner asks first**, with the same "Confirm adding an owner" dialog the Hosts panel opens. An owner can remove the person who made the wedding, so a mistyped handle must not be one press away. The page says Settings can change it later.
21. **The dashboard's history is clean after the wave.** Setup steps back over its own entries, so the next Back goes to the list and not through five pages that no longer exist. "Finish later" leaves the same way; its link is the way in again.
22. **A payment's outcome is always said once**: by the plan page when setup is open, by today's toasts when it is not.
23. **Toasts stay above setup's frame.** Those that can appear there are about signing in or a failed request, and the couple needs them. The Stripe Connect toast cannot meet the dark opening: its return address is a wedding's registry, never `#/weddings/new`.
24. **A wrong field says so at the field, and focus goes to the first one.** The issue asks for a summary that takes focus; the approved pages hold three fields at most, and a summary would say the same sentence twice.

## Files

New:

- `cire/places/` (`@cire/places`, `"version": "0.0.0"`): `src/index.ts`, `tests/`. Countries, currencies, which country uses which.
- `cire/db/migrations/<timestamp>_wedding_country.sql`, named by `db:generate`.
- `cire/ui/src/combobox.tsx` (`@cire/ui/combobox`): one choice from a list that narrows as you type.
- `cire/ui/src/plans.ts` (`@cire/ui/plans`): each plan's name, guest limit and what it holds, taken out of `cire/landing/src/lib/plans.ts`. The prices stay in the landing's file, which adds them to these.
- `cire/host/src/lib/gilded-loader.ts`: the one cached import of `@cire/waves/gilded`, taken out of `cire/host/src/components/invite/NarrowPreview.tsx:26-35`.
- `cire/host/src/lib/purchase-outcome.ts`: the poll in `OrganiserApp.tsx` (the second `onSettled` with `readUpgradeReturn`) as one function both callers use.
- `cire/host/src/lib/place-words.ts`: country names, "the United Kingdom", currency names, the search match, the guess.
- `cire/host/src/lib/wedding-summary.ts`: the types `CreateWeddingForm.tsx` exports today and `MAX_DISPLAY_NAME`.
- `cire/host/src/components/HandleSearch.tsx`: the handle field and its suggestions, taken out of `HostsPanel.tsx`.
- `cire/host/src/components/CountryField.tsx`, `CurrencySelect.tsx`: used by setup and Settings.
- `cire/host/src/components/setup/`: `Setup.tsx` (the full window), `SetupBar.tsx`, `FinishSetupLink.tsx`, `setup-flow.ts` (pure rules), `setup-saves.ts` (the writes), `NamesPage.tsx`, `PartnerPage.tsx`, `CountryPage.tsx`, `MonthPage.tsx`, `SizePage.tsx`, `PlanPage.tsx`, `setup.css`, and `scene/` (from `PROTO/src/unbox/`), with `scene/pictures/*.webp`.
- `cire/host/scripts/setup-scene/`: `bake.ts`, the drawing code in `bake/`, `climate-rows.ts`. Nothing the app builds imports it.

Changed: `cire/db/src/schema.ts`; `cire/api/src/db/setup.ts`; `cire/api/src/schemas/settings.ts`, `services/wedding-settings.ts`, `services/settings-export.ts`, `services/weddings.ts`, `routes/organiser-settings.ts`, `routes/upgrade.ts`; `cire/host/src/components/OrganiserApp.tsx`, `WeddingList.tsx`, `SettingsPanel.tsx`, `MonthField.tsx`, `HostsPanel.tsx`, `invite/NarrowPreview.tsx`; `cire/host/src/lib/dashboard-route.ts`, `name-prefill.ts`, `upgrade-return.ts`, `upgrade-api.ts`, `settings-store.ts`; `cire/waves/src/gilded/gilded.ts` (one more callback); `cire/landing` (`src/lib/plans.ts`, `src/pages/privacy/hosts.astro`, and the paths in `turbo.json` and `tests/lib/slug-preview.test.ts` that name `CreateWeddingForm.tsx`); the `package.json` of each workspace that gains `@cire/places`, and `bun.lock`; `cire/host/DESIGN.md`; `scripts/bundle-size-budgets.txt`; `tools/e2e/tests/flows/cire-checklist-starter.flow.ts`, `tools/e2e/tests/support/fixtures.ts`; `tools/lab/src/stories/cire-ui/button.story.tsx` (its label "Create a wedding").

Deleted: `cire/host/src/components/CreateWeddingForm.tsx`.

**Shared with open pull requests.** #3047 changes `DESIGN.md` (its own sections), `api.ts`, the bundle budget and the same E2E flow; #3042 changes `OrganiserApp.tsx` and the bundle budget; `fix/cire-overview-whats-next-overflow` changes `DESIGN.md` and `Overview.tsx`. Keep `OrganiserApp.tsx`'s diff small by putting setup's logic in `setup/` and by making setup a field of the `weddings` route (Task 5), and put this phase's `DESIGN.md` text in sections of its own.

**Wiki and records this makes stale:** `wiki/cire/cire-organiser.md` (§The wedding list, §Setup state, §Arriving from the marketing site), `wiki/cire/cire-upgrades.md` (the return address), `wiki/cire/cire-entitlements.md` (§The portal), `wiki/cire/cire-budget.md`, `wiki/cire/cire-platform-plan.md` (the profile columns), `wiki/cire/cire-landing.md` (§The claim field, the plans file), `wiki/shared/monorepo-structure.md` (`@cire/places`), `wiki/shared/component-library.md` (the combobox), `wiki/shared/production-deploy.md` (the migration), `wiki/compliance/data-map.md` (the profile row and the setup row, which says "Nothing starts setup yet"), `wiki/compliance/retention.md` (the profile columns), `cire/landing/src/pages/privacy/hosts.astro` (the country among what a host gives us; follow what the other privacy pages do about their date).

## Not covered by the spec

| What can happen | What happens | Task |
|---|---|---|
| The browser's currency list lacks a country's money (ZWG, XCG, SLE) | The budget starts in US dollars and the page says why | 3, 6 |
| Two owners on different pages | The further page wins on the server; each browser stays where it is until its next press | 5 |
| The other owner finished first | Nothing changes until this owner's next press. It answers `setup: null`, and setup finishes from whichever page they are on, by the same steps as the last page (Task 8) | 5, 8 |
| The wedding is deleted, or this person is taken off it, while setup is open | The list, by the rule the dashboard already has; the frame closes with no wave | 5 |
| This person stops being an owner while setup is open | The wedding's dashboard, and a toast: only owners can finish setting up | 5 |
| A finishing save never answers | After 15 s it is a failed save and the browser drops the request. One already on the server cannot be stopped, and may still land | 5 |
| The address names a wedding this person cannot see | The list, by the same rule | 5 |
| The address names a page past the one reached | The page reached shows | 5 |
| The address names a finished wedding's setup | The dashboard shows, by replacing the address | 5 |
| Back after the wave | The list, or wherever they came from | 5, 8 |
| Back between the last press and the wave | The address moves, the frame does not; when the wave has run, the address is the dashboard's | 5, 8 |
| A name holding " & " | The title has several, so page 1 shows one field on return | 6 |
| No weddings, but one deleted that can still be restored | The list shows, not setup, so it can be restored | 5 |
| No weddings, and "Not now" pressed | The list, with its button. It does not send them back to setup until the page is loaded again | 5 |
| A picture of the desk fails to load | The cloth's plain colour. Nothing waits for a picture | 7 |
| The country page is left empty | Continue saves no country; on the first visit the currency is the guessed one | 6 |
| A saved month has passed since | It shows, chosen, and Continue keeps it. The prototype drops it (`month-choice.ts`, and `go()` in `store.ts`): do not copy that | 6 |
| Money gifts are already on, so the currency is locked (409 `currency_locked_by_cash_gifts`) | The country page saves again without the currency and says the currency stays. The size page puts the saved currency back and says why | 6 |
| Two owners on the size page | A page sends only the answers changed on it, so neither puts back the other's old value | 6 |
| The catalogue has not answered when the size button is pressed | The press waits for it, up to 3 s, busy; a failed read is tried once more; then setup finishes with no plan page | 5, 6 |
| Checkout is refused | On the page: 409 `processing` "Your previous payment is still being confirmed", then the poll; 409 `already_held` the "Your wedding is on Gold" page; anything else "Could not start checkout. Please try again." Focus stays on the button | 6 |
| A code is refused while a checkout can still be paid (409 `purchase_in_flight`) | `UnlockCodeDialog` says it, as it says its other refusals | 6 |
| A checkout begun from the dashboard is taken up again in setup | Stripe's open page keeps the return address it was made with (`answerExisting` in `shared/billing/src/billing/purchases.ts`), so it comes back with that module in `m`. The tab remembers which wedding last went to Stripe from setup, and that counts as `m=setup`. In another browser, today's toasts say it | 5 |
| A cancelled return, and the catalogue cannot be read | "Nothing was charged", the Ivory card, and one line: the dashboard offers the other plans | 6 |
| The new portal meets the old API (one stack job uploads both, in no set order), or only the API is rolled back | A refused step (400) does not stop a page: the portal keeps its own count of how far they are. Nor does a 200 that names an earlier page, which a rolled-back API gives a wedding stored at `country`: a save's answer never moves the couple back. A create that answers no `setup` still opens the partner page. A saved profile with no `country` reads as none. A return with no `m` gets the toasts | 5 |
| Handles: unknown, already seated, at the people limit, too many tries, service down | Each has its own sentence, the same as the Hosts panel | 6 |
| Signed out mid-page | The sign-in page, and back to the same address | 5 |

## Invariants

| Trigger | State before | State after, and where focus goes | Proved by |
|---|---|---|---|
| Continue on names, new wedding | no wedding | created with step `partner`; address replaced by `#/w/<id>/setup/names`, then `partner` pushed; focus on the `<h1>` | E2E; `Setup.browser` |
| Continue on names, coming back | wedding | title saved, step unchanged; `partner`; `<h1>` | `Setup.browser` |
| Continue on a middle page | step n | answers saved, then step n+1; next page; `<h1>` | E2E; `Setup.browser` |
| Continue, first write lands and second fails | step n | error in place, fields kept, focus stays on the button; a second press repeats both | `Setup.browser` |
| Continue with a field wrong or empty | any page | nothing sent; the error stands at its field and is said aloud; focus on the first wrong field | page tests in `cire/host/tests/components/setup/` |
| Skip | step n | no answer written (the country page writes the currency), step n+1 | `Setup.browser` |
| Back, by the button or the browser | page n | page n−1 with what is saved; step unchanged; `<h1>` | E2E; `Setup.browser` |
| Finish, save lands | on the last page | completed; Overview, mounted beforehand, is what the wave leaves; `inert` and the scroll lock go, and focus is on its heading, in the turn the frame hides | E2E; `Setup.browser` |
| Finish, from a middle page (the other owner finished) | any page | the same, with Overview and the wave's code loaded then, inside the 1.5 s | `Setup.browser` |
| The list is read again while setup is open | any page, or between the save and the wave | nothing changes: same page, same typing, and the wave still runs | `Setup.browser` |
| The frame goes for any reason, a torn-down wave included | open | `inert`, the scroll lock and the document's title are put back, once | `Setup.browser` |
| Finish, save refused | on the last page | envelope opens again, error said aloud, no wave, focus stays on the button | `Setup.browser` |
| Finish, wave's code fails to load | completed | frame removed at once; heading focused | `Setup.browser` |
| Finish, reduced motion or no View Transitions | completed | the wave's own fade; heading focused | `Setup.browser` |
| Finish later | any page but names | the wedding's Overview with "Finish setting up"; its heading focused; step unchanged | `Setup.browser` |
| Paid plan chosen | on `plan` | step stays `plan`; Stripe's page opens in this tab | `PlanPage.dom` |
| Checkout refused | on `plan` | the sentence for that refusal on the page; choice kept; focus stays on the button | `PlanPage.dom` |
| Return: paid | `?w&m=setup&upgrade` | "Confirming your payment", then "Your wedding is on Gold"; `<h1>` each time; the parameters leave the address at once, and that one history entry holds the purchase until the outcome shows | `PlanPage.dom` |
| Reload while confirming | the same | polls again, because the history entry still holds the purchase | `PlanPage.dom` |
| Return to a wedding whose setup the other owner finished | not in setup | the dashboard, and today's toast for the outcome | `OrganiserApp.setup.dom` |
| Return: cancelled (no `upgrade`), failed or expired | on `plan` | cards, with "nothing was charged" | `PlanPage.dom` |
| Return: still pending after the last poll | on `plan` | "still being confirmed" and "Open your dashboard"; the entry holds the purchase until setup closes | `PlanPage.dom` |
| Return: being refunded | on `plan` | cards, with the refund sentence `OrganiserApp` uses today | `PlanPage.dom` |
| Escape | list open in the country or handle field | the list closes; setup stays | `combobox.browser` |

## Tests

**End to end.** `cire-checklist-starter.flow.ts` signs in at `/?name=Amara%20%26%20Sam`. Replace its steps about the create form ("find the names in the create form", "cancel the create form" and the three checks beside them): names filled from the link and gone from the address; create; skip the partner; country guessed from the browser's language (the suite runs in UTC, which names no country), currency on the page; a month; reload, and setup opens on `size` with nothing lost; guests and a budget; the plan page with three cards and prices equal to the billing Worker's; Back and forward; Ivory; the wave; Overview's heading focused. It checks the wedding's row in cire's database (country, month, currency, budget, guests, step, completed time) and leaves a picture of each page and of the dashboard in the flow's own screenshot folder (`SCREENSHOT_DIR/cire-checklist-starter`). Then the flow goes on with its seeded wedding as today. `signInToCireHost` (`tools/e2e/tests/support/fixtures.ts`) checks that every sign-in lands on `/#/weddings`; it takes the address to expect, which stays that for every other flow. The flow must stay inside its two-minute limit: read its present time first, and if the new steps do not fit, move them to the flow with the most room among those that sign an organiser in, and say so in the pull request.

**In isolation.** One test for each line, written before the code.

- Migration and DDL: a country that is not two capital letters is refused; `country` is a known step on insert and update and an unknown one is still refused; a wedding at `month` keeps its step through the file; `ddl-lockstep.test.ts` agrees.
- API: a new wedding answers and stores step `partner`; only an owner writes the country (an editor gets the 403 the other owner-only fields get); a code not on the list is refused; an unchanged off-list currency saves; a changed one is refused; a new past month is refused and an unchanged past one saves; at 11:59 UTC on the 1st the month before is still allowed, and at 12:00 UTC it is not; the export carries the country; `setup` is an accepted return address and `m=setup` comes back in both links; a step never moves back past `country`.
- `@cire/places`: each country has one currency, each currency is ISO 4217, no code appears twice.
- `setup-flow.ts`: which page an address may show, for every step, with and without plans; the title split and joined; the currency rule in each of its cases.
- Season table: every country in `@cire/places` has one row; no two neighbouring months look alike; every country named by hand has twelve names (this is `PROTO/r3-calendar.ts`, without its comparison with the old years).
- `guessPlace`: from a time zone; from a language when the zone names no country (UTC); from neither.
- A return that carries a module but was begun in setup, paid and cancelled; the same with storage that throws.
- `readUpgradeReturn`: a cancel link to setup reads as one; a link to a module with no purchase still reads as nothing; an id of `..` is refused.
- The portal's step list equals `cire/db/src/schema.ts`'s, in order, as `cire/host/tests/lib/tiers.contract.test.ts` does for the tiers.
- The month page: a saved month that has passed is shown and kept.
- The old API: a 400 on a step, a 200 that names an earlier step, a create with no `setup`, a profile with no `country`.
- Combobox, in a browser: type, arrow, Enter; Escape closes only the list; clearing the text clears the choice; the choice is said aloud.
- Setup, in a browser: the Invariants table; tab order; nothing beneath is reachable; page scroll locked; no horizontal scroll at 320 px; with a short `visualViewport` the field typed in stays in view; the dark opening on a new wedding and not on a resumed one; nothing light paints between setup's first frame and the dark ground.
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
| `chosen-blocks.browser.test.tsx`: a code-style card on a new wedding | Gone with the cards; the re-mint case beside it checks the same look |
| `eyebrows.browser.test.tsx`: on the new-wedding form | `Setup.browser`: no eyebrow over a page's `<h1>` |
| `OrganiserApp.dom.test.tsx`: opens a freshly created wedding's dashboard | `OrganiserApp.setup.dom`: an empty list opens names, and a created wedding opens `partner` |
| `slug-preview.test.ts` (landing): the name cap | Stays, reading `cire/host/src/lib/wedding-summary.ts`; `cire/landing/turbo.json` names that file |
| List: empty state and form | `WeddingList.dom`: empty state and its button |
| List: form behind a toggle; created wedding passed up | `WeddingList.dom`: the button opens `#/weddings/new` |
| Prefill: opens the form with the names, for someone who has weddings | `OrganiserApp.setup.dom`: opens names, with weddings and without |
| Prefill: the rest (drops the name from the address; cuts, strips, collapses, keeps joiners; opens nothing for an empty name; markup as text; never submits by itself) | The same cases, moved to `NamesPage.prefill.dom.test.tsx`, plus one with two names and one with none or several " & " |
| Landing: `plans.test.ts` | Stays where it is, with its assertions; `cire/ui/src/plans.ts` joins the inputs of `test:repo` in `cire/landing/turbo.json` |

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
- [ ] `cire/api/tests/routes/onboarding.test.ts` holds the four steps by hand and changes with them. API tests that write a month in 2027 start to fail when it passes: move them to 2099, or fix the clock where the test is about the past.
- [ ] A new workspace changes `bun.lock`. The diff must show `@cire/places` and nothing else.

**Check:** `bun run --cwd cire/api test`, `bun run --cwd cire/api test:d1`, `bun run --cwd cire/db test`, `@cire/places`' own test script, `bun run scripts/guard-d1-migration-cost.ts --all`, and `test:mutation --changed` in `cire/api`.

### Task 2: the return from Stripe, and one poll

**Files:** `cire/api/src/routes/upgrade.ts` (`RETURN_MODULES`), `cire/host/src/lib/upgrade-return.ts`, `upgrade-api.ts`, `purchase-outcome.ts`, `OrganiserApp.tsx`.

**Produces:** `startUpgrade(authFetch, weddingId, tier, from?: Module | "setup")`; `readUpgradeReturn(search)` answers `{ weddingId, purchaseId: string | null, module: Module | "setup" | null }`, a null purchase, possible only with `setup`, meaning cancelled; `watchPurchase(authFetch, weddingId, purchaseId, signal): Promise<{ outcome: "paid"; tier: PaidTier | null } | { outcome: "failed" | "refunding" | "refunded" | "pending" }>`, with today's attempts and delays.

- [ ] `OrganiserApp` keeps every toast it shows today, now from `watchPurchase`. `readUpgradeReturn` answers null, as today, for a link to a module with no purchase; only `m=setup` can be a cancel. The page that reads a return to setup arrives in Task 5; until then such a return gets the toasts.

**Check:** the existing upgrade tests in `cire/api` and `cire/host` pass with no assertion changed.

### Task 3: words for places, and the rules of the flow

**Files:** `cire/host/src/lib/place-words.ts`, `cire/host/src/components/setup/setup-flow.ts`.

**Produces:**

- `placeName(code)`, `placeInSentence(code)`, `searchPlaces(typed)`, `currencyWords(code)`, `guessPlace(zone?, languages?): { country: string; from: "time zone" | "language" } | null`, `startCurrency(country: string | null): string`. From `PROTO/src/unbox/places.ts` and `zones.ts`. No country gives AUD; a currency `Intl` cannot print gives USD.
- `ONBOARDING_STEPS` and `type OnboardingStep` for the portal, `SETUP_PAGES`, `type SetupPage = "names" | OnboardingStep`; `pagesFor(sells: boolean)`; `pageToShow({ asked, reached, sells, tier, returned })`; `splitTitle(title): [string, string] | null`; `joinTitle(first, second)`.
- `currencyAfterCountry({ saved, country, guess, firstVisit })`: the new currency, or null to leave it alone. Null when a budget is saved, and null when the country is the saved one, except on the first visit. Otherwise it changes only a currency setup gave: one equal to `startCurrency(saved.country)`; with no country saved, `startCurrency(guess)`; and on the first visit, AUD, which is what a new wedding holds.
- `guessPlace(zone, languages)` takes both as arguments, with the browser's as defaults, so a test can name them.

`pageToShow` rules: never past `reached`; `names` is always allowed; `plan` shows when plans are sold, or the tier is not Ivory, or on a return from Stripe, and is `size` otherwise.

**Check:** the isolated tests above. `setup-flow.ts` imports no component and no signal.

### Task 4: the parts two places use

**Files:** `HandleSearch.tsx` and `HostsPanel.tsx`; `gilded-loader.ts` and `NarrowPreview.tsx`; `wedding-summary.ts` and its readers; `cire/ui/src/plans.ts` and the landing; the owner confirmation in `HostsPanel.tsx`, as `ConfirmOwner.tsx`.

- [ ] Each is a move: the Hosts panel, the preview and the landing look and work as they do. `HostsPanel.handle.browser.test.tsx` and the preview's tests pass unchanged.
- [ ] `HandleSearch` takes `value`, `onValue`, `errors`, `label`, `disabled`, and does its own search. The panel's sentences for a refused add (`HostsPanel.tsx:102-117`) become `addHostError(status, body)`, exported.
- [ ] `WeddingSummary` gains `setup?: { step: OnboardingStep }`, which the API already sends.
- [ ] Every test that imports a type from `CreateWeddingForm.tsx` imports it from `lib/wedding-summary.ts` (`git grep -l CreateWeddingForm`).
- [ ] `GildedWave` gains `onSwap?(revealed: boolean)`, called in the same turn as the frame shows or hides, wave or fade, and never for the first placement. Its other callbacks keep their times: `onHandover` comes about 0.85 s into a wave.

**Check:** `bun run --cwd cire/host test:run && bun run --cwd cire/host test:browser`; `bun run --cwd cire/landing test:run && bun run --cwd cire/landing build`.

### Task 5: the route, the saves and the way in and out

**Files:** `dashboard-route.ts`, `setup-saves.ts`, `OrganiserApp.tsx`, `WeddingList.tsx`, `name-prefill.ts`, `FinishSetupLink.tsx`, and a plain `Setup.tsx` that Tasks 6 and 7 dress: the six pages with kit fields, no scene. `CreateWeddingForm.tsx` and its test go.

**Produces:**

- The two `weddings` routes of `DashboardRoute` gain `setup?: SetupPage`. `#/weddings/new` is the list route with `setup: "names"`; `#/w/<id>/setup/<page>` is that wedding's Overview with `setup: <page>`; an unknown page reads as the one reached. So `selected()`, the "wedding is gone" rule, the realtime topic and the dashboard beneath all go on working, and finishing changes no module and mounts nothing again.
- `Setup.tsx` holds the frame's own state: `closed`, `open`, `sealing`, `leaving`. An address with `setup` opens a closed frame when the wedding is in setup and this person owns it; otherwise the address is replaced by `#/w/<id>`. An open frame closes when the address loses `setup`, or the wedding is gone. A `sealing` or `leaving` frame closes only by the wave, or by its failure.
- Setup keeps its own record of the page reached, begun from the summary and moved forward by each save, never back. It also writes each save's answer into the held summary with `setWeddings`, which raises the list's version, so an older read of the list cannot put it back.
- `setup-saves.ts`: `createWedding(names)`, `saveAnswers(weddingId, patch)`, `reach(weddingId, step)`, `complete(weddingId)`. Each answers `{ ok: true, setup } | { ok: false, message }` and sends a signed-out person to sign in. A save puts the answered profile into the settings store with `setFreshSettings`, so Overview does not show an old number.

- [ ] Setup's pushes carry `{ setupDepth }` in `history.state`: how many of its own entries lie below. The page's Back button goes back when that is above zero and replaces the address when it is not. When the frame has gone, `history.go(-setupDepth)`, and the rule above turns the entry it reaches into `#/w/<id>`.
- [ ] Before setup sends the couple to Stripe it writes the wedding's id to `sessionStorage`; a checkout begun anywhere else clears it, and so does reading a return. A return is setup's when `m` is `setup` or `w` is that id, cancels included. Storage that throws is the same as none.
- [ ] The `switch` on `watchPurchase`'s outcome in `OrganiserApp.tsx` ends in the `never` check the file uses elsewhere; the TSDoc in `upgrade-return.ts` says what `m` does now; the fake named `stripe()` in `tests/lib/purchase-outcome.test.ts` is renamed for what it fakes, cire's API.
- [ ] A return from Stripe to setup: the address becomes `#/w/<id>/setup/plan` and loses its parameters at once; `history.state` of that one entry holds the purchase until its outcome has been said. Parameters kept in the address would be copied into every entry setup pushes, and browsers fire no `hashchange` between entries whose queries differ. If the frame does not open, today's toasts say the outcome.
- [ ] Setup sets `document.title` to the page's question and puts back what it found.
- [ ] Landing: a first load at the list address with no weddings, live or restorable, goes to `#/weddings/new`, once per page load. A `?name=` link goes there whoever arrives.
- [ ] `selectWedding` opens a wedding in setup at its page. It serves the list, the switcher and the palette alike.
- [ ] `FinishSetupLink` stands above the module, beside `GuestDataBoundBanner`, for an owner of a wedding in setup, on every module.
- [ ] While setup shows, everything beneath it is `inert`, ⌘K does nothing, and the page beneath does not scroll. Setup is a lazy chunk, fetched when the pointer or focus reaches a button that opens it. Signing in and reading the list look as they do today; dark begins with setup's own first painted frame.
- [ ] The wedding's Overview is mounted beneath only from the last page on, or once setup is finishing. The same mounted dashboard is what remains.
- [ ] Finishing drops `setup` from the held summary when the save lands. The address changes when the frame has gone.
- [ ] `WeddingList`'s tile and empty state say "Plan another wedding" and "Plan your wedding" and open `#/weddings/new`.

**Check:** the setup route's tests, `OrganiserApp`'s existing tests but the one in the table above, and a full walk by hand on the dev stack.

### Task 6: the pages

**Files:** `cire/ui/src/combobox.tsx`, `CountryField.tsx`, `CurrencySelect.tsx`, the six pages, `MonthField.tsx`, `SettingsPanel.tsx`.

- [ ] `@cire/ui/combobox` wraps `@ui-sdk/solid/combobox`, as `PROTO/src/unbox/CountryField.tsx` does, in the kit's field and menu classes. `@cire/ui` already depends on `@ui-sdk/solid`. `CountryField` is it with the places.
- [ ] The pages, from `PROTO/src/pages.tsx`, with the words changed as Decided 1, 9 to 15 and 20 say, and the rows of "Not covered by the spec" that name this task. A page's fields keep what was typed when a save fails.
- [ ] Plan cards: name, limit and what it holds from `@cire/ui/plans`; price from the catalogue with `formatMinor`, never the prototype's `A$${p.price}`; Ivory "Free". A paid tier the catalogue does not list has no card. The chosen radio is gold, not the browser's blue.
- [ ] An accepted code in setup shows the page of Decided 11 and no toast; `handleTierRaised` keeps its toast for the dashboard.
- [ ] Settings names what was refused: `wedding_month_in_past`, `unknown_currency`, `unknown_country` and `currency_locked_by_cash_gifts` each get a sentence in place of "Please check the fields and try again".
- [ ] Settings › Profile: the country beside the currency, the currency a list, both read-only for those who cannot change them. A saved currency that is not on the list stays on offer in its place.
- [ ] `MonthField`: a month that has passed is not offered for the year chosen, except the saved one; choosing a year that puts the month in the past moves to the next month on offer. Its hint and its other rules stay.

**Check:** component tests; both themes at 390 and 1280 px, looked at.

### Task 7: the scene and the full window

**Files:** `Setup.tsx`, `SetupBar.tsx`, `setup.css`, `scene/`, `scene/pictures/`, `cire/host/scripts/setup-scene/`.

- [ ] Carry over `Scene.tsx`, `scene.css`, `Stamp.tsx`, `LightPicker.tsx`, `seasons.ts`, `calendar.ts`, `light.ts`, `catalogue.ts`, `art.ts`, `beat.ts`, `texture.ts`, `months.ts`, `month-choice.ts`, reading setup's own state in place of `store.ts`. `month-choice.ts` keeps a saved month that has passed.
- [ ] CI refuses a literal duration or curve in `cire/*/src/**/*.css`. For each in `scene.css`, use the motion token when one has that value or its job; otherwise keep the literal with its reason, `/* motion-literal: <reason> */`. The approved motion does not change to fit a token.
- [ ] `bake.ts` writes one `.webp` for each picture and a small table of widths, in place of `baked.json`. The app takes their addresses through Vite with `?url&no-inline`, so nothing is in the script and the policy in `cire/host/public/_headers` (`img-src 'self' data: blob:`) already allows them. They land in `dist/_astro/`, public, with the year-long cache.
- [ ] Load the weave and the folds with the names page, and one month's light and things when that month is lit. Once a country is known, load that year's lights when the month page opens and a month's things when it is pointed at or chosen. Never another country's year.
- [ ] Timers and window listeners start when setup opens and stop when it closes; `light.ts` in the prototype starts them on import.
- [ ] Follow the keyboard as `followKeyboard` in `PROTO/src/Setup.tsx` does.

**Check:** the browser tests above; `bun run scripts/check-motion-literals.ts`; page and month changes at 1440 × 900, light: no more than 1 frame in 200 over 20 ms on an idle machine; the same at a six-times slower processor, reported.

### Task 8: the seal and the wave

**Files:** `Setup.tsx`, `scene/beat.ts`, `gilded-loader.ts`.

- [ ] Load the wave's code when the last page opens. Tell the wave its source as a press begins, not after the save, so it can lean to the side pressed (the `pointerdown` listener in `GildedWave`'s constructor).
- [ ] In order: the envelope closes while the save is out; the save lands; the seal goes down; Overview and the wave's code are both ready, or 1.5 s have passed; the wave. If the wave's code is still not there, the frame closes at once. A double press does nothing.
- [ ] `onSwap(false)` takes `inert` and the scroll lock off and moves focus to Overview's heading. The prototype did this in `onHandover`, about 0.85 s later. The address changes after `onHandover(false)`, so stepping back through history never meets a running wave.
- [ ] One `release()` undoes the frame's hold on the page, safe to call twice, called from `onSwap`, from the wave's failure and from clean-up: `GildedWave.destroy()` ends a run with no callback.
- [ ] Measure the wave at 1440 × 900 and 2560 × 1440, headed, with a real GPU, and at 2560 × 1440 with two device pixels to one. Write median, 95th percentile and longest frame in the pull request.

**Check:** the Invariants table's finish rows.

### Task 9: the look written down, the records, the flow

**Files:** `cire/host/DESIGN.md`, the wiki pages and the privacy page listed above, `scripts/bundle-size-budgets.txt`, the E2E flow, the changesets.

- [ ] `DESIGN.md` §4: setup's slower motion, with its values, and that it goes nowhere else. §7, A month: tiles in setup, menus in Settings, and past months. New sections: the full window (layers, the dark opening, less motion, the keyboard), the scene (cloth, light, things, the season table, what the pictures cost), the plan cards, the country field.
- [ ] Raise the bundle budget by what the build measures, with a line that says what it buys. The first load of a returning host must not grow by more than the route and the link: measure it before and after.
- [ ] Changesets for each workspace touched, `@cire/places` and `@cire/waves` included.

**Check:** `bun run test:e2e`, after `lsof -nP -iTCP:4000 -sTCP:LISTEN` shows the port free; `bun run typecheck`, `lint`, `fmt:check`, `scripts/check-motion-literals.ts`, `scripts/guard-first-load.ts --all`, `scripts/check-tests-outside-src.ts`; `test:browser` with classic scrollbars (`wiki/conventions/browser-tests.md`).

## Observability

No new route or service. `cire.onboarding.save`, `cire.wedding_settings.update` and `cire.wedding.createForOwner` keep their spans, and `cire.onboarding.state_saved` with `kind: completed` counts presses that finish, which is a little more than weddings finished: a second owner's press counts too. A refused month, country or currency is a 400 like `rsvp_deadline_in_past`: not logged and not counted as an error. The country is written to no log, span or metric. Counters for each page seen and skipped are phase 6.

## Left to the owner

A real phone, Safari on a phone with its keyboard up, and a screen reader. No session can run them.
