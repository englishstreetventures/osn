# Cire onboarding, phase 7: your plan in Settings

**Goal.** Settings › Profile shows everyone who can open it the wedding's plan, its limits and what is used of them, and gives an owner a higher plan or a code. It also names the wedding's code style and leads an owner to the page that changes it.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md` (Phases, item 7). **Issue:** #1310. **Order:** after phase 2; independent of 3 to 6. **Branch:** `feat/cire-settings-plan`, on `origin/main`.

## Global Constraints

- No cheaper plan is offered, no route lowers a tier, and Settings says nothing about refunds.
- Only owners change the plan. An editor and a viewer see it, with what is used, and no button. A helper has no Settings and is refused the read.
- Limits: guests 100, 500, 1,000; people 6, 15, 40. The page prints the limits the API answers; the client holds no copy of the people limits.
- A wedding over a limit loses nobody. The page says so.
- Prices stay in `UpgradeDialog`, which reads them from the catalogue. No price is written in the page or in a test's expectation of the page.
- `SettingsPanel.tsx` changes as little as possible. `feat/cire-host-form-columns` rewrites it and moves the plan into a `PlanCard` beside the form, so the new parts must stand at any width from 18rem.
- No comments but `// WARNING:`, `// DEFER:` and TSDoc on exports. No formatter on `.md`, `.css` or `.astro`.

## Premises, checked on `origin/main` d8f640239b

| Claim | Where |
|---|---|
| Settings already edits the wedding name and the month | `cire/host/src/components/SettingsPanel.tsx`, `MonthField` |
| The Plan section is owner-only and shows a sentence and a code | `SettingsPanel.tsx`, the `plan-title` section |
| Nothing returns the count of guests as a number | `tierAndGuestCount` in `cire/api/src/services/tiers.ts` is private; the wedding list has `guestCap` only |
| The people count is only on `GET /hosts`, which also asks osn-api for every name | `cire/api/src/routes/organiser-hosts.ts` |
| The code style is on no API read, and only `POST …/remint` (owner) changes it | `PROFILE_COLUMNS` in `cire/api/src/services/wedding-settings.ts`; `RemintPanel.tsx` |
| `UpgradeDialog` sells any tier above the wedding's, and `settings` is a place Stripe may return to | `HostsPanel.tsx` opens it with `module="settings"` |
| A raised tier drops the cached prices and updates `props.tier` | `raiseTier` in `cire/host/src/components/OrganiserApp.tsx` |
| `peopleCountSql`, which `wiki/cire/cire-entitlements.md` names, does not exist | `git grep -nw peopleCountSql` finds only the wiki |

## Decided

- **No cheaper plan.** The owner, 2026-12-29, on #1310: "there's no reason to downgrade anyone's plan where they can return to the upper plan if they've paid for crimson for example."
- **The month, not a date; and no "Where are you up to?".** The owner chose the month ("for wedding we'll just do month instead of exact date"), and the spec leaves the planning stage out. Both parts of the issue are therefore met or dropped already.
- **The code style is changed in one place, Invite › Codes.** A change replaces every code and ends guests' sessions, so it stays behind the warning and the second press `RemintPanel` has. Settings names the style and links there. (This plan.)
- **A new read, `GET …/plan`, not more fields on `/settings`.** The rail, the Overview and the starter dialog share the cached settings and need no counts, and each count reads every guest row. (This plan.)
- **No limiter of its own.** `GET /settings`, `GET /hosts` and `GET /module-rows` have none. The answer is five numbers from one statement. (This plan.)
- **No prices on the page.** The dialog shows the price before anything is bought, and already handles a failed read and a site that sells nothing. The rail's Upgrade, `LockedVendorList` and the co-host panel work the same way. (This plan.)
- **No meters.** Two short lines of numbers read faster than two bars, and the co-host panel already says "4 of 6 people". (This plan.)
- **The `Gem` icon marks the plan**, as in the rail's footer. The issue's "seal" is art that does not exist. (This plan.)

## Files

| File | What it is for |
|---|---|
| `cire/api/src/services/plan-use.ts` (new) | `planUseService.read`: the tier and both counts, in one statement |
| `cire/api/src/services/tiers.ts` | exports `realGuestCountSql` |
| `cire/api/src/services/hosts.ts` | exports `peopleCountSql`, built from `overSeats` and `peopleFrom` |
| `cire/api/src/services/wedding-settings.ts` | `codeStyle` in the profile |
| `cire/api/src/routes/organiser-settings.ts` | `GET /plan`, in the member group beside `GET /settings` |
| `cire/host/src/lib/plan-use.ts` (new) | reads and checks the answer; the words for a count over its limit |
| `cire/host/src/lib/people-limit.ts` | exports `isCount`; `peopleCountLabel` takes `Pick<PeopleLimit, "used" \| "limit">` |
| `cire/host/src/lib/code-styles.ts` (new) | the two styles' names and hints, moved from `RemintPanel.tsx` |
| `cire/host/src/lib/settings-store.ts` | `codeStyle?: CodeStyle` on `WeddingSettings` |
| `cire/host/src/components/WeddingPlan.tsx` (new) | the Plan section |
| `cire/host/src/components/HouseholdCodes.tsx` (new) | the code style line |
| `cire/host/src/components/SettingsPanel.tsx` | draws the two in place of the old section |
| `cire/host/src/components/ModuleShell.tsx` | passes the link to Invite › Codes |
| `cire/host/src/components/RemintPanel.tsx` | takes the styles from `lib/code-styles.ts` |
| Tests, docs, changesets, the bundle budget | named in the tasks |

## Not covered by the spec

Each has a test in the task that owns it.

1. The count's read fails, or answers something malformed.
2. The tier rises while the page is open: the old limits must not stand under the new plan's name, and a slow first answer must not replace the second.
3. Another owner bought a plan, so the answer's tier is above the one the portal holds.
4. The wedding holds more than its plan allows.
5. The portal is newer than the API: no `/plan` route, and no `codeStyle`.
6. A second wedding's guests and seats leak into the count.

## Observability

- `Effect.withSpan("cire.plan.use")` on the service function.
- `Effect.logError("plan use read failed", { weddingId })` when the read dies.
- No metric: this is a page's own read, like `/module-rows`. No new secret field.

## Test cases this deletes

| Case, in `SettingsPanel.dom.test.tsx` "the plan, and a code to raise it" | Where the behaviour is tested afterwards |
|---|---|
| names an owner's plan and offers a code below Crimson | `WeddingPlan.dom.test.tsx`, what each tier offers an owner |
| offers no code on Crimson, which a code cannot raise | the same table |
| is not offered to a co-host | `WeddingPlan.dom.test.tsx`, a co-host reads the plan and gets no button. The sentence naming the plan now shows to them, on purpose |
| reports a redeemed code's tier up | `WeddingPlan.dom.test.tsx`, the same case, moved |

`SettingsPanel.dom.test.tsx` and `SettingsPanel.lists-fail.dom.test.tsx` answer requests in order and read `mock.calls` by index, so a second request on opening would shift them. Both stub `WeddingPlan` with `vi.mock`.

---

## Task 1: the API

**Consumes:** `realGuestCountSql(weddingId): SQL<number>` and `capForTier`, `TIER_PEOPLE_LIMIT`, `normaliseTier` from `tiers.ts`; `overSeats`, `peopleFrom` in `hosts.ts`.

**Produces:**

```ts
// services/hosts.ts
export function peopleCountSql(weddingId: string): SQL<number>;
// services/plan-use.ts
export interface PlanUse {
  tier: Tier;
  guests: { used: number; limit: number };
  people: { used: number; limit: number };
}
export const planUseService: {
  read(weddingId: string): Effect.Effect<PlanUse, WeddingNotFound, DbService>;
};
```

`GET /api/organiser/weddings/:weddingId/plan` answers a `PlanUse` with `Cache-Control: no-store`. `GET` and `PUT …/settings` answer `codeStyle: "simple" | "secure"` in `wedding`.

- `read` is one `select` from `weddings` by id, with `weddings.tier`, `realGuestCountSql(weddingId)` and `peopleCountSql(weddingId)`. Both subqueries are keyed by the bound id, as the `// WARNING:` in `hosts.ts` says.
- `seatUsage` in `hosts.ts` keeps its own form: it counts over the rows it already reads.
- `WeddingNotFound` is the one exported from `wedding-settings.ts`; the route answers it 404 `wedding_not_found`, as `GET /settings` does.

Steps:

- [ ] Write `cire/api/tests/routes/organiser-plan-use.test.ts`:
  - 401 with no token, 403 for a stranger, 403 for a helper, 404 for an unknown wedding.
  - 200 for the owner, an editor and a viewer, with the same body.
  - The counts: a wedding with a host-preview household (not counted), a plus-one (counted), three owners and two co-hosts answers people `used: 3`; a second wedding holding its own guests and seats changes neither number.
  - The limits on each tier: 100 and 6, 500 and 15, 1000 and 40, with `setTier`.
  - A wedding over both limits answers the true counts, `used` above `limit`.
  - `Cache-Control` contains `no-store`; the whole request runs two statements, the gate's and the read's (`recordStatements`).
  - A failed read answers a plain 500 `{ error: "Internal error" }` (`failStatements`, or a dropped table as `/module-rows`' test does).
- [ ] In `organiser-settings.test.ts`, expect `codeStyle: "secure"` in the default profile, and `simple` after the column holds it; expect it in the `PUT` answer too.
- [ ] Run both and see them fail for the missing route and field. Commit the tests.
- [ ] Write the code. Commit.

**Check:** `bun run --cwd cire/api test tests/routes/organiser-plan-use.test.ts tests/routes/organiser-settings.test.ts tests/services/hosts.test.ts tests/services/tiers.test.ts` passes, then `bun run --cwd cire/api typecheck`.

## Task 2: the Settings page

**Consumes:** Task 1's two answers.

**Produces:**

```ts
// lib/plan-use.ts
export interface Used { used: number; limit: number }
export interface PlanUse { tier: Tier; guests: Used; people: Used }
export function readPlanUse(value: unknown): PlanUse | null; // null when any part is missing or malformed
export function fetchPlanUse(authFetch: AuthFetch, weddingId: string): Promise<PlanUse>; // rejects on null
export function overLimitMessage(kind: "guests" | "people", used: Used): string | null;
// components/WeddingPlan.tsx
props: { weddingId: string; tier: Tier; canManage: boolean; onTierRaised?: (tier: PaidTier) => void }
// components/HouseholdCodes.tsx
props: { style: CodeStyle | undefined; codesPage?: InAppLink }
// components/SettingsPanel.tsx, one new prop
codesPage?: InAppLink; // ModuleShell passes placeLink(INVITE_MESSAGE_ROUTES.codes) to an owner
```

**What `WeddingPlan` shows**, in a `section` named "Plan" (the region's name and the sentence below are what the E2E flow reads, so neither changes):

1. The `Gem` icon and "This wedding is on Gold."
2. Two lines: "62 of 500 guests" and "4 of 15 people". Under them, in the hint style: "The first two owners don't count as people." Numbers are grouped, as in "1,000", and `tabular-nums`.
3. For each count over its limit, a line: "This wedding has 140 guests, more than its plan's limit of 100. Everyone keeps their place, but you can't add more."
4. For an owner, each plan above the wedding's, lowest first, from `PLANS` in `@cire/ui/plans`: its name as an `h4`, "Up to 500 guests", its `inclusions`, and a `quiet` `sm` button "Upgrade to Gold". An Ivory owner sees Gold and Crimson.
5. For an owner below Crimson, `UnlockCodeDialog`, as today.
6. For anyone else below Crimson: "An owner can upgrade this wedding."

The section shows once the settings have loaded, for every role, in the old section's place.

**How it behaves:**

- It reads `/plan` when it mounts and again whenever `props.tier` changes. On a change, the held answer goes at once and the lines wait in `HollowWait` (`says="Counting guests and people…"`) with sample lines of the same shape, so nothing moves when the numbers land. An answer to an earlier read is dropped.
- The plan it names is the answer's tier once there is one, and `props.tier` before. The plans on offer are those above the plan it names.
- A failed or malformed read, a 404 from an older API included, shows "The number of guests and people did not load. Reload the page to see it." in place of the two lines. The plan, the upgrades and the code stay. A 401 goes to sign in (`needsSignIn`).
- One `UpgradeDialog`, mounted while a plan is chosen, with `module="settings"`, `title` the plan's name and `blurb` its `description`. Closing it returns the focus to the button that opened it.

**What `HouseholdCodes` shows**, between the form and the Plan section: a `section` named "Household codes", "Secure. Longer codes that are harder to guess." in the words of `lib/code-styles.ts` without "Recommended.", and for an owner a link "Change the codes' style" to Invite › Codes through `followInApp`. With `style` absent, or a value this build does not know, it draws nothing.

**Look.** The Settings page's own parts: `font-display text-ui-md` headings over a hairline, `hintClass` text, as `LockedModuleDownloads` has. Several plans stand one above another below 28rem of the section's own width and side by side above it (a container query, no viewport breakpoint). No new token, no gold but the ones the parts used already carry, no motion. `cire/host/DESIGN.md` §7 gets a subsection, "The plan in Settings", after "Vendors on a plan without the list".

**Every way it can fail in isolation**, one test each, written before the code, in `cire/host/tests/components/WeddingPlan.dom.test.tsx` and `HouseholdCodes.dom.test.tsx`:

- [ ] What each tier offers an owner: Ivory both upgrades and a code; Gold one upgrade and a code; Crimson neither.
- [ ] A co-host reads the plan and both counts, gets no button and no code, and is told an owner can upgrade; on Crimson that line is absent.
- [ ] A 500, a 404, a rejected request and a malformed body each show the did-not-load line and keep the upgrades. A 401 redirects and shows no such line.
- [ ] The tier rises from Gold to Crimson: the old counts leave at once, a second read goes out, its counts show, and a late answer to the first read changes nothing.
- [ ] The answer's tier is above the prop's: the section names the answer's plan and offers only what is above it.
- [ ] Over the limit: the guests' line, the people's line, both, and neither at exactly the limit.
- [ ] "Upgrade to Crimson" from Ivory posts `{ tier: "crimson", module: "settings" }`; Cancel returns the focus to that button.
- [ ] A redeemed code's tier is reported up.
- [ ] `HouseholdCodes`: each style's words; the owner's link goes through `onOpen`; no link without `codesPage`; nothing for an absent or unknown style.

Then:

- [ ] Stub `WeddingPlan` in the two `SettingsPanel` DOM tests, and delete the four cases in the table above. Keep one case there: the section is given to a co-host as well as an owner, with `canManage` as passed.
- [ ] Run the new tests, see them fail, commit them, add `Locked tests:` to `NEW-FEAT.md`.
- [ ] Write the code, commit.
- [ ] A browser test, `WeddingPlan.browser.test.tsx`: at 18rem and 44rem of container width, in light and dark, nothing overflows; the section's height is the same while waiting and once the counts land; pictures of the owner's Ivory, the co-host's Gold and the over-limit states.

**Check:** `bun run --cwd cire/host test:run`, `bun run --cwd cire/host test:browser` for the changed files, `bun run --cwd cire/host typecheck`, `bash scripts/guard-lint-warnings.sh`, and `bun run --cwd cire/host build`, which runs the bundle guard. When the guard fails, raise `cire/host` in `scripts/bundle-size-budgets.txt` to the measured total with its comment line, and its row in `wiki/conventions/bundle-size-guards.md`.

## Task 3: the end-to-end flow

`cire-checklist-holders` already opens Settings on a Gold wedding, uses a code to reach Crimson, and re-mints the codes in the simple style (`settingsSteps` in `tools/e2e/tests/flows/cire-checklist-holders.flow.ts`). The new steps join it. No new sign-in: the suite is at its cap of seven.

| Branch of the code | Step |
|---|---|
| the read, on Gold | before the code: the section reads the wedding's true guest count, taken from cire's database, "of 500 guests", and its people count "of 15 people" |
| an upgrade from Settings | press "Upgrade to Crimson"; the dialog "Upgrade: Crimson" shows a one-off price and an enabled "Continue to payment"; Cancel, and the focus is on the button again |
| the tier rises while open | after the code: the same counts "of 1,000 guests" and "of 40 people", and no Upgrade button |
| the code style, and its link | the section reads "Simple" or "Secure" as the database's `code_style` says; press its link, which opens Invite › Codes. After the re-mint, the visit to Settings that opens the danger zone reads "Simple" |

- [ ] Replace the flow's own `page.goto` to the codes page with the press on the link, so the step costs no extra load.
- [ ] Screenshots of the section on Gold and on Crimson, at 1280 by 720 and 390 by 844, light and dark.
- [ ] The steps in `cire-checklist-starter` that use the rail's footer stay as they are.

**Artifact:** the flow's trace, those screenshots and its `results.json`.

**Check:** `bun run test:e2e` for this flow passes twice with the same `results.json`, inside the flow's two-minute limit.

## Task 4: docs and changesets

- [ ] `wiki/cire/cire-entitlements.md`: §The portal (what Settings shows and to whom, and `GET …/plan`), and §People limit (`peopleCountSql` now exists; say which reads use it and that `seatUsage` counts over its own rows).
- [ ] `wiki/cire/cire-upgrades.md` §The portal: the Settings section opens `UpgradeDialog` too, for any plan above the wedding's.
- [ ] `wiki/cire/cire-auth.md`: `GET /plan` in the `weddingMember()` list and in the roles table's first row; `codeStyle` on `GET /settings` where §the code tier says how the style is stored.
- [ ] `wiki/cire/cire-host-portal-layout.md`: the sentence on what stands above the downloads in Settings, and the reads table if `/plan` belongs in it (it is not cached, so say so).
- [ ] `wiki/conventions/testing-patterns.md`, only if it lists what `cire-checklist-holders` covers.
- [ ] Changesets: `@cire/api` minor, `@cire/host` minor, `@tools/e2e` patch.

**Check:** `git diff --name-only origin/main...HEAD | bash scripts/changeset-required.sh` passes, and every `[[link]]` in the edited pages resolves.
