# Cire onboarding, phase 7: your plan in Settings

**Goal.** Settings › Profile shows everyone who can open it the wedding's plan, its limits and what is used of them, and gives an owner a higher plan or a code. It also names the wedding's code style and leads an owner to the page that changes it.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Phases, item 7). **Issue:** #1310. **Order:** after phase 2; independent of 3 to 6. **Branch:** `feat/cire-settings-plan`, on `origin/main`.

## Global Constraints

- No cheaper plan is offered, no route lowers a tier, and Settings says nothing about refunds.
- Only owners change the plan. An editor and a viewer see it, with what is used, and no button. A helper has no Settings and is refused the read.
- Limits: guests 100, 500, 1,000; people 6, 15, 40. Every limit the section prints comes from the API's answer, for the wedding's plan and for the plans on offer.
- A wedding over a limit loses nobody. The page says so.
- Prices stay in `UpgradeDialog`, which reads them from the catalogue. No price is written in the page or in a test's expectation of the page.
- `SettingsPanel.tsx` changes as little as possible. `feat/cire-host-form-columns` rewrites it and moves the plan into a `PlanCard` beside the form, so the new parts must stand at any width from 18rem.
- No comments but `// WARNING:`, `// DEFER:` and TSDoc on exports. No formatter on `.md`, `.css` or `.astro`.

## Premises, checked on `origin/main` d8f640239b

| Claim | Where |
|---|---|
| Settings already edits the wedding name and the month | `cire/host/src/components/SettingsPanel.tsx`, `MonthField` |
| The Plan section is owner-only and shows a sentence and a code | `SettingsPanel.tsx`, the `plan-title` section |
| Settings › Profile reads `/settings` on every visit with a fetcher of its own; the rail, the Overview and the starter dialog use another | `read` and `load` in `SettingsPanel.tsx`; `settingsFetcher` in `cire/host/src/lib/settings-store.ts` |
| Nothing returns the count of guests as a number | `tierAndGuestCount` in `cire/api/src/services/tiers.ts` is private; the wedding list has `guestCap` only |
| The people count is only on `GET /hosts`, which also asks osn-api for every name | `cire/api/src/routes/organiser-hosts.ts` |
| A read can carry an extra part on request | `?include=faqs` on `GET /invite`, `cire/api/src/routes/invite.ts:409` |
| `GET /guests` has the same gate, reads every guest row and has no limiter | `cire/api/src/routes/organiser-weddings.ts`, the comment over `createOrganiserExportRoutes` |
| The code style is on no API read, and only `POST …/remint` (owner) changes it | `PROFILE_COLUMNS` in `cire/api/src/services/wedding-settings.ts`; `RemintPanel.tsx` |
| `UpgradeDialog` sells any tier above the wedding's, and `settings` is a place Stripe may return to | `HostsPanel.tsx` opens it with `module="settings"`; `cire/api/src/routes/upgrade.ts:53` |
| A raised tier drops the cached prices and updates `props.tier` | `raiseTier` in `cire/host/src/components/OrganiserApp.tsx` |
| `UpgradeDialog` never clears its `attempted` flag, so one left mounted does not read the price again after a failed read or a dropped catalogue | `cire/host/src/components/UpgradeDialog.tsx`; `LockedVendorList.tsx` leaves it mounted |
| `peopleCountSql`, which `wiki/cire/cire-entitlements.md` names, does not exist | `git grep -nw peopleCountSql` finds only the wiki |

## Decided

- **No cheaper plan.** The owner, 2026-12-29, on #1310: "there's no reason to downgrade anyone's plan where they can return to the upper plan if they've paid for crimson for example."
- **The month, not a date; and no "Where are you up to?".** The owner chose the month ("for wedding we'll just do month instead of exact date"), and the spec leaves the planning stage out. Both parts of the issue are therefore met or dropped already.
- **The code style is changed in one place, Invite › Codes.** A change replaces every code and ends guests' sessions, so it stays behind the warning and the second press `RemintPanel` has. Settings names the style and links there. (This plan.)
- **The counts come with the settings, `GET …/settings?include=plan`, not from a route of their own.** Settings › Profile already makes that request on each visit, so the counts add no request, no waiting state and no failure of their own. The other readers of `/settings` do not ask for them and pay nothing. (This plan, after the stress test.)
- **The answer carries every tier's limits,** so a raised tier needs no second read: the counts stay and the limits are looked up again. (This plan.)
- **No limiter.** `GET /guests` stands behind the same gate, reads the same rows and more, and has none, so a limiter here would close nothing. `/module-rows` and `/rsvps` do have one. (This plan.)
- **No prices on the page.** The dialog shows the price before anything is bought, and already handles a failed read and a site that sells nothing. The rail's Upgrade, `LockedVendorList` and the co-host panel work the same way. (This plan.)
- **No meters.** Two short lines of numbers read faster than two bars, and the co-host panel already says "4 of 6 people". (This plan.)
- **The `Gem` icon marks the plan**, as in the rail's footer. The issue's "seal" is art that does not exist. (This plan.)

## Files

| File | What it is for |
|---|---|
| `cire/api/src/services/tiers.ts` | exports `realGuestCountSql`; `PLAN_LIMITS`, both limits of every tier, built from `TIER_GUEST_CAP` and `TIER_PEOPLE_LIMIT` |
| `cire/api/src/services/hosts.ts` | exports `peopleCountSql`, built from `overSeats` and `peopleFrom` |
| `cire/api/src/services/wedding-settings.ts` | `codeStyle` in the profile; `getWithPlan` |
| `cire/api/src/routes/organiser-settings.ts` | `?include=plan` on `GET /settings` |
| `cire/api/src/db/setup.ts` | one editor seat on the end-to-end suite's settings wedding |
| `cire/host/src/lib/plan-use.ts` (new) | reads and checks the answer; the words for a count over its limit |
| `cire/host/src/lib/people-limit.ts` | exports `isCount`; `peopleCountLabel` takes `Pick<PeopleLimit, "used" \| "limit">` |
| `cire/host/src/lib/code-styles.ts` (new) | the two styles' names and hints, moved from `RemintPanel.tsx` |
| `cire/host/src/lib/settings-store.ts` | `codeStyle?: CodeStyle` on `WeddingSettings` |
| `cire/host/src/components/WeddingPlan.tsx` (new) | the Plan section; it makes no request for the counts |
| `cire/host/src/components/HouseholdCodes.tsx` (new) | the code style line |
| `cire/host/src/components/SettingsPanel.tsx` | asks for the plan, and draws the two in place of the old section |
| `cire/host/src/components/UpgradeDialog.tsx` | a reopened dialog starts clean |
| `cire/host/src/components/ModuleShell.tsx`, `OrganiserApp.tsx` | pass the link to Invite › Codes, and the word that the portal's tier is out of date |
| `cire/host/src/components/RemintPanel.tsx` | takes the styles from `lib/code-styles.ts` |
| Tests, docs, changesets, the bundle budget | named in the tasks |

## Not covered by the spec

Each has a test in the task that owns it.

1. The tier rises while the page is open: the new plan's limits stand beside the counts already read.
2. The API's tier is not the portal's, higher (another owner bought a plan) or lower (an operator lowered it after a refund). The page would name one plan and price from another.
3. The wedding holds more than its plan allows.
4. The portal is newer than the API: no `plan` in the answer, and no `codeStyle`. Or a part of the answer is malformed.
5. A second wedding's guests and seats leak into the count.
6. The upgrade dialog is opened again after a price read or a checkout that failed.

## Observability

- `Effect.withSpan("cire.wedding_settings.getWithPlan")` on the new service function, beside `cire.wedding_settings.get`.
- `Effect.logError("settings read failed", { weddingId })` in the route's `catchDefect`, which today answers 500 and logs nothing.
- No metric: this is a page's own read. No new secret field.

## Test cases this changes

`SettingsPanel.dom.test.tsx`, "the plan, and a code to raise it": three cases stay as they are. "is not offered to a co-host" asserts that a co-host never sees the plan's name, which this phase reverses; it becomes "shows a co-host the plan and no code". No case is deleted.

Tests that open Settings and match the address with `endsWith("/settings")` must match the pathname instead, since the address now ends in `?include=plan`. Find them with `git grep -n 'endsWith("/settings")' -- cire/host/tests` and change only those that draw the real `SettingsPanel`.

## The branch beside this one

`feat/cire-host-form-columns` (not pushed, stacked on #3203, which waits on the owner) rewrites `SettingsPanel.tsx` and draws the plan in a `PlanCard` in `SettingsAside.tsx`, for owners only. This branch is cut from `main` and is expected to merge first. Whichever merges second makes these changes, and the pull request's body lists them:

- `PlanCard` goes. `WeddingPlan` stands in its place, outside `<Show when={props.canManage}>`, and takes the card's shape; the downloads and the link to the whole wedding stay for an owner, after it and outside its region, so one region is named "Plan".
- `HouseholdCodes` goes in the side column, above the plan.
- Its test "shows a co-host the guests' view and the people alone" expects the plan as well, and the side column's label for a co-host names it.

---

## Task 1: the API

**Produces:**

```ts
// services/tiers.ts
export const PLAN_LIMITS: Record<Tier, { guests: number; people: number }>;
// services/hosts.ts
export function peopleCountSql(weddingId: string): SQL<number>;
// services/wedding-settings.ts
export interface PlanUse {
  tier: Tier;
  guests: number;
  people: number;
  limits: Record<Tier, { guests: number; people: number }>;
}
getWithPlan(weddingId: string): Effect.Effect<{ wedding: WeddingProfile; plan: PlanUse }, WeddingNotFound, DbService>;
```

`GET /api/organiser/weddings/:weddingId/settings?include=plan` answers `{ wedding, plan }`. Without the parameter, or with any other value, it answers `{ wedding }` and runs the statement it runs today. `GET` and `PUT …/settings` answer `codeStyle: "simple" | "secure"` in `wedding`.

- `getWithPlan` is one `select` from `weddings` by id: `PROFILE_COLUMNS`, `weddings.tier`, `realGuestCountSql(weddingId)` and `peopleCountSql(weddingId)`. Both subqueries are keyed by the bound id, as the `// WARNING:` in `hosts.ts` says, and end in `.mapWith(Number)`, since `total()` answers a real number and `overSeats` an untyped `SQL`.
- `plan.tier` goes through `normaliseTier`.
- `seatUsage` in `hosts.ts` keeps its own form: it counts over the rows it already reads.

Steps:

- [ ] In `cire/api/tests/routes/organiser-settings.test.ts`, a `describe` for `?include=plan`:
  - 401 with no token, 403 for a stranger, 403 for a helper, 404 for an unknown wedding.
  - The owner, an editor and a viewer get the same `plan`.
  - The counts: a wedding with a host-preview household (not counted), a plus-one (counted), three owners and two co-hosts answers `people: 3`; a second wedding holding its own guests and seats changes neither number.
  - `limits` is ivory 100 and 6, gold 500 and 15, crimson 1000 and 40, and `tier` follows `setTier`.
  - A wedding over both limits answers its true counts.
  - The request runs two statements, the gate's and the read's (`recordStatements`); without the parameter the read counts nothing and the body has no `plan`.
  - A failed read answers a plain 500 `{ error: "Internal error" }`.
- [ ] In the same file, expect `codeStyle: "secure"` in the default profile, `simple` once the column holds it, and the field in the `PUT` answer.
- [ ] In `cire/api/tests/db/d1-integration.test.ts`, beside the case that compares a save with `weddingSettingsService.get`, one that reads `getWithPlan` on D1 and gets whole numbers.
- [ ] Run them and see them fail for the missing answer and field. Commit the tests.
- [ ] Write the code. Commit.

**Check:** `bun run --cwd cire/api test tests/routes/organiser-settings.test.ts tests/services/hosts.test.ts tests/services/tiers.test.ts`, `bun run --cwd cire/api test:d1`, `bun run --cwd cire/api typecheck`, then `bun run --cwd cire/api test:mutation --changed`, with each surviving mutant killed or shown to be equivalent.

## Task 2: the Settings page

**Consumes:** Task 1's answer.

**Produces:**

```ts
// lib/plan-use.ts
export interface PlanUse { tier: Tier; guests: number; people: number; limits: Record<Tier, { guests: number; people: number }> }
export function readPlanUse(value: unknown): PlanUse | null; // null when any part is missing or malformed
export function overLimitMessage(kind: "guests" | "people", used: number, limit: number): string | null;
// components/WeddingPlan.tsx
props: { weddingId: string; tier: Tier; use: PlanUse | null; canManage: boolean; onTierRaised?: (tier: PaidTier) => void }
// components/HouseholdCodes.tsx
props: { style: CodeStyle | undefined; codesPage?: InAppLink }
// components/SettingsPanel.tsx, two new props
codesPage?: InAppLink;        // ModuleShell passes placeLink(INVITE_MESSAGE_ROUTES.codes) to an owner
onTierOutdated?: () => void;  // OrganiserApp passes () => void raiseTier(weddingId, null)
```

**What `WeddingPlan` shows**, in a `section` named "Plan" (the region's name and the sentence below are what the E2E flow reads, so neither changes):

1. The `Gem` icon and "This wedding is on Gold.", from `props.tier`, the tier the rest of the portal locks by.
2. With `use`, two lines: "62 of 500 guests" and "4 of 15 people", the limits being `use.limits[props.tier]`. Under them, in the hint style: "The first two owners don't count as people." Numbers are grouped, as in "1,000", in the face's ordinary figures: its tabular ones would set "1 , 000". Without `use`, none of this.
3. For each count over its limit, a line: "This wedding has 140 guests, more than its plan's limit of 100. Everyone keeps their place, but you can't add more."
4. For an owner, each plan above the wedding's, lowest first, from `PLANS` in `@cire/ui/plans`: its name as an `h4`, "Up to 500 guests and 15 people" (only with `use`), its `inclusions`, and a `quiet` `sm` button "Upgrade to Gold". An Ivory owner sees Gold and Crimson.
5. For an owner below Crimson, `UnlockCodeDialog`, as today.
6. For anyone else below Crimson: "An owner can upgrade this wedding."

The section shows once the settings have loaded, for every role, in the old section's place.

**How it behaves:**

- `SettingsPanel`'s own `read` asks for `/settings?include=plan` and keeps `readPlanUse(body.plan)` in a signal of the panel's; the shared cache holds the profile alone. A save's answer has no `plan`, and the held one stays.
- After a read whose `plan.tier` is not `props.tier`, in either direction, `SettingsPanel` calls `onTierOutdated` once. `raiseTier(weddingId, null)` drops the cached prices and reads the wedding list again, and `props.tier` follows, for the rail and the downloads as well.
- One `UpgradeDialog`, left mounted as in `LockedVendorList`, with `open`, the plan last chosen, `module="settings"`, `title` the plan's name and `blurb` its `description`. The browser gives the focus back to the button that opened it.
- `UpgradeDialog`: once closed it forgets that it tried the price and that a checkout failed. Reopened with no price held, it reads again. A failed read still does not loop while it is open.

**What `HouseholdCodes` shows**, between the form and the Plan section: a `section` named "Household codes", "Style for new codes: Secure. Longer codes that are harder to guess." in the words of `lib/code-styles.ts` without "Recommended.", and for an owner a link "Change the codes' style" to Invite › Codes through `followInApp`. The panel it leads to is headed "Change the codes' style" too. With `style` absent, or a value this build does not know, it draws nothing.

**Look.** The Settings page's own parts: `font-display text-ui-md` headings over a hairline, `hintClass` text, as `LockedModuleDownloads` has. Several plans stand one above another below 28rem of the section's own width and side by side above it (a container query, no viewport breakpoint). No new token, no gold but the ones the parts used already carry, no motion. `cire/host/DESIGN.md` §7 gets a subsection, "The plan in Settings", after "Vendors on a plan without the list".

**Every way it can fail in isolation**, one test each, written before the code. In `cire/host/tests/components/WeddingPlan.dom.test.tsx`, `HouseholdCodes.dom.test.tsx`, `SettingsPanel.dom.test.tsx` and `UpgradeDialog.dom.test.tsx`:

- [ ] What each tier offers an owner: Ivory both upgrades, each with its limits, and a code; Gold one upgrade and a code; Crimson neither.
- [ ] A co-host reads the plan and both counts, gets no button and no code, and is told an owner can upgrade; on Crimson that line is absent.
- [ ] `use` absent, and each part of it malformed in turn: no counts and no limits, and the plan, the upgrades and the code stay.
- [ ] The tier rises from Gold to Crimson: the same counts, Crimson's limits, no request, and no upgrade left.
- [ ] Over the limit: the guests' line, the people's line, both, and neither at exactly the limit.
- [ ] "Upgrade to Crimson" from Ivory posts `{ tier: "crimson", module: "settings" }`.
- [ ] `SettingsPanel` asks for `include=plan`; calls `onTierOutdated` once for a higher and once for a lower tier, and not for the same one; keeps the counts after a save; shows a co-host the plan.
- [ ] `HouseholdCodes`: each style's words; the owner's link goes through `onOpen`; no link without `codesPage`; nothing for an absent or unknown style.
- [ ] `UpgradeDialog`: closed after a failed price read and opened again, it reads again and shows the price; closed after a failed checkout and opened again, it shows no error.

Then:

- [ ] Run the new tests, see them fail, commit them, add `Locked tests:` to `NEW-FEAT.md`.
- [ ] Write the code, commit.
- [ ] A browser test, `WeddingPlan.browser.test.tsx`, since happy-dom moves no focus for a dialog: Cancel and Escape each return the focus to the button pressed, for Gold and for Crimson; at 18rem and 44rem of container width, in light and dark, nothing overflows; pictures of the owner's Ivory, the co-host's Gold and the over-limit states.

**Check:** `bun run --cwd cire/host test:run`, the changed browser tests with `bunx --bun vitest run --project browser <files>` in `cire/host`, `bun run --cwd cire/host typecheck`, `bash scripts/guard-lint-warnings.sh`, `bun run --cwd cire/host test:mutation --changed`, and `bun run --cwd cire/host build`, which runs the bundle guard. When the guard fails, raise `cire/host` in `scripts/bundle-size-budgets.txt` to the measured total with its comment line, and its row in `wiki/conventions/bundle-size-guards.md`.

## Task 3: the end-to-end flow

`cire-checklist-holders` already opens Settings on a Gold wedding, uses a code to reach Crimson, and re-mints the codes in the simple style (`settingsSteps` in `tools/e2e/tests/flows/cire-checklist-holders.flow.ts`). The new steps join it. No new sign-in: the suite is at its cap of seven. The flow took 16.2 seconds in CI run 52475979105, against a limit of 120.

| Branch of the code | Step |
|---|---|
| the read, on Gold | before the code: the section reads the wedding's true guest count, taken from cire's database, "of 500 guests", and "1 of 15 people" |
| an upgrade from Settings | press "Upgrade to Crimson"; the dialog "Upgrade: Crimson" shows a price "paid once" and an enabled "Continue to payment"; Cancel, and the focus is on the button again. No amount is asserted: #3171 changes the prices |
| the tier rises while open | after the code: the same counts "of 1,000 guests" and "of 40 people", and no Upgrade button |
| the code style, and its link | the section reads "Style for new codes: Secure"; press its link, which opens Invite › Codes. After the re-mint, the visit to Settings that opens the danger zone reads "Simple" |

- [ ] `seedE2eSettings` gives the wedding one editor seat, so a people count that is always 0 fails.
- [ ] The press on the link replaces the flow's own `page.goto` to the codes page, so the flow tests the link.
- [ ] Screenshots of the section on Gold and on Crimson, at 1280 by 720 and 390 by 844, light and dark.
- [ ] The steps in `cire-checklist-starter` that use the rail's footer stay as they are. Its log of what the portal asks for may hold the settings address: read it, and expect `?include=plan` where Settings is the view.

**Artifact:** the flow's trace, those screenshots and its `results.json`.

**Check:** `bun run test:e2e` for this flow and `cire-checklist-starter` passes twice with the same `results.json`.

## Task 4: docs and changesets

- [ ] `wiki/cire/cire-entitlements.md`: §The portal (what Settings shows and to whom, and `?include=plan`), and §People limit (`peopleCountSql` now exists; say which reads use it and that `seatUsage` counts over its own rows).
- [ ] `wiki/cire/cire-upgrades.md` §The portal: the Settings section opens `UpgradeDialog` too, for any plan above the wedding's; a reopened dialog reads the price again.
- [ ] `wiki/cire/cire-auth.md`: that `GET /settings` can carry the plan's counts for any member; `codeStyle` on it where the page says how the code tier is stored.
- [ ] `wiki/cire/cire-host-portal-layout.md`: the sentence on what stands above the downloads in Settings, and the settings row of the reads table.
- [ ] `wiki/cire/cire-invite-builder.md`: the Codes section, if what it says of this flow's re-mint changes.
- [ ] The spec's Phases item 7: it no longer says "moving to a cheaper one".
- [ ] `wiki/conventions/testing-patterns.md`, only if it lists what `cire-checklist-holders` covers.
- [ ] Changesets: `@cire/api` minor, `@cire/host` minor, `@tools/e2e` patch.

**Check:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` passes, and every `[[link]]` in the edited pages resolves.

## The stress test

One attacker, 2026-12-29: 13 findings, 5 medium and 8 low, all fixed here, none rejected, none for the owner. The largest change is that the counts now come with the settings, which also removed the waiting state and the late answer that two other findings were about.
