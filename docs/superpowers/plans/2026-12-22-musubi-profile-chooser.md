# Phase 3: the sign-in chooser and Musubi's apps list

**Goal** — A person picks the profile an app will know, and sees in Musubi which apps each profile has.

**Spec** — `docs/superpowers/specs/2026-12-22-apps-per-profile-design.md` §Signing in through `/authorize`; #2778 §The sign-in chooser and §Musubi's apps list.

**Issues** — part of #2778. Branch `feat/musubi-profile-chooser`, worktree `musubi-profile-chooser`, base `origin/main` c4d5686ed. Complexity 8: full check tier. Builder: `designer`, one agent, whole task.

**Place in the order** — third, after phase 2 (#3166), which answers the rules this phase draws.

## Global Constraints

- Continuing with a profile turns the app on for that profile only.
- The words are "Main profile" and "Show other profiles".
- A new E2E section joins an existing sign-in: organiser sign-ins are capped at seven (`tools/e2e/tests/flows.test.ts`).
- No step reads a production database; each migration settles the rows itself (`AGENTS.md` §Standing rules, Production data). This phase has no migration.
- Public text never names or describes a tracker finding.
- `landmines-style/no-comments` runs at `error`. Never run `bun fmt` over a package, the repository or an existing wiki page; `bun fmt --no-script <new files>` only. A mock of a client returns every field of its type.
- No assertion in a locked test changes: `osn/api/tests/services/auth/oidc-profile-apps.test.ts` pins what `/authorize` answers, its `reason` values included.

## Decided

- The chooser starts on the main profile for a first-party app with none on, and with none ticked for a third-party one; it lists only the profiles already on when there are two or more, with "Show other profiles" showing the rest; it also answers `prompt=consent` — the approved outline and #2778.
- Cire draws one profile and no chooser; `prompt=select_account` still shows which account is signed in and offers another — the owner, 2026-12-23: "cire should be a main profile only thing".
- The chooser's button says "Show other profiles", since "Add another profile" is the title of the Settings card that makes one; and Settings' heading over the apps of an account whose list of profiles failed to load says "Your profiles" — the owner, 2026-12-26.
- Turning an app off in Settings stays a plain revoke, and keeps the word "Revoke", until phase 4 — the outline.
- osn-api tells the page what it needs, in the context, rather than the page working it out from `reason` — this plan. `reason` cannot carry it: `consent` means "asked by the app", "nothing on" or "wider scopes", and each wants a different screen, while the locked test fixes its values.
- Continue is the answer when osn-api needs no consent screen for the chosen profile; otherwise it leads to consent, whose Allow is the answer — this plan. The spec gives first-party apps no consent screen, so a Continue followed by an Allow would ask twice.
- osn-api checks that itself and does not take the page's word — this plan. The page's context can be old: an app revoked in another tab would otherwise be turned on again with no consent shown.
- Change on the consent screen opens the chooser, and Continue then goes back to consent — this plan. It edits the consent screen's choice, so it returns there.
- With one profile on, it starts ticked; with two or more on, none is — this plan. A tick is what osn-api would choose by itself, and with two on it would choose neither.
- An account with several profiles lists each of them in Settings, and one with no apps says so; an account with one profile sees no profile head — this plan. A missing profile would read as a fault, and one head over one list says nothing.
- A sign-in made on this page still ends on the consent screen whenever there is nothing to choose, as today: an account with one profile, an account with several and exactly one on, and every Cire account. This is the common way in, since a browser with no Musubi session is always sent here to sign in. Phase 3 leaves it alone and puts it to the owner as a question, with dropping that screen for our own apps as the recommended answer. No code in this phase depends on the answer.
- An approval that names a profile the account does not hold still spends the request, with or without a consent screen — this plan, as Allow does today.
- The apps list waits for the account's profiles before it draws rows, so Revoke does too — this plan. Rows drawn first would move under the pointer when their heads arrive. The wait ends when the profiles land or fail, and Settings' shell has normally loaded them already.

## Premises, checked on `origin/main` 7e67f0c82; none of the files they name changed up to the base c4d5686ed

- `PendingAuthorizeRequest` is written in one place, `parkRequest` (`osn/api/src/services/auth/oidc.ts:1293`), and stored as JSON in the ceremony store with a 10 minute life; no test builds one by hand (`git grep -n bindingHash`).
- `completeAuthorization` claims the request before it reads the client, then calls `enableApp` for every approval (`oidc.ts:1517-1590`).
- `findAuthorizingAccount(accountId, client)` gives each listed profile with its row, main first, and the main one alone for an app in `MAIN_PROFILE_APPS`; `scopeCovers(held, asked)` compares scopes (`oidc.ts:282`).
- `GET /authorize/context` already reads both `listAccountProfiles`, which returns `mainProfileId`, and `findAuthorizingAccount` (`osn/api/src/routes/auth/oidc.ts:362-372`), so the new fields cost no query.
- `consent_required` is already an `OidcErrorCode` (`osn/api/src/services/auth/errors.ts:95`); `@osn/client`'s `KNOWN_CODES` lacks it, so the page would see `unknown`.
- Only `cire-helper-scope.flow.ts:912` and `musubi-passkey.flow.ts:1331` and `:1945` press Allow for a first-party app after a chooser or account screen. `musubi-account-deletion.flow.ts:507` presses it after a keep, with one profile and no `select_account`, and does not change.
- `musubi-passkey.flow.ts:1389` looks for "Apps you have signed in to"; the page says "Apps your profiles have signed in to" (`SettingsPage.tsx:225`), so its count of placeholders is 0 whatever the page draws. This branch changes that file, so it mends the check.
- `isRepeated`, `appRowKinds` and the `handle` and `handle-link` kinds are used only by the Connected apps list, its placeholder and `page-data.ts` (`git grep`).
- No app of ours sends `prompt=consent`. cire-api and pulse-api send `create` and `select_account`.

## What osn-api says

```ts
export interface PendingAuthorizeRequest {
  /** The app sent `prompt=select_account`. Absent on a request an older Worker parked: read as true. */
  asksAccount?: boolean;
  /** The app sent `prompt=consent`. Absent on a request an older Worker parked: read as true. */
  asksConsent?: boolean;
}

export interface AuthorizeNeeds {
  /** Whether the person must choose a profile before anything is answered. */
  chooseProfile: boolean;
  /** The listed profiles an approval may name with no consent screen shown. */
  readyProfileIds: readonly string[];
}
```

`authorizeNeeds(parked, client, account): AuthorizeNeeds` is one pure function in the oidc module. The context route sends its answer and `completeAuthorization` enforces `readyProfileIds` by the same function. `chooseProfile` is not enforced: which profile was on screen is the page's to say, as today.

| Account | `chooseProfile` | `readyProfileIds` |
|---|---|---|
| none, gone, or pending deletion | false | none |
| live, one listed profile | false | by the last three rows |
| live, two or more listed | true when `asksAccount`, or `asksConsent`, or the number with the app on is not one | by the last three rows |
| any live one, `asksConsent` | as above | none |
| any live one, first-party client | as above | every listed profile |
| any live one, third-party client | as above | those with the app on and a scope that covers the request |

`GET /authorize/context` gains `mainProfileId: string | null` (null when signed out, or when that profile is not listed), `chooseProfile` and `readyProfileIds`. `linkedProfileIds` stays.

`POST /authorize/decision` gains optional `consentShown: boolean`; absent means true, which is what a page loaded before the deploy means. With `approved: true` and `consentShown: false`:

1. The freshness and pending-deletion checks run first, as today.
2. Before the request is claimed, the client and account are read, and the account's state decides:

   | Account and profile | Answer | Request |
   |---|---|---|
   | pending deletion, begun since the profile was read | `400 access_denied` | alive |
   | live, listed, not ready | `400 consent_required`, "This app needs your consent first" | alive |
   | live, listed and ready | step 3 | claimed |
   | gone, or not listed | `400 invalid_request`, "Unknown profile" | claimed, as today |

3. Only from "listed and ready": a first-party client takes today's path through `enableApp`. A third-party client gets a code and no `enableApp`: its row is already on, `isNewLink` is false, and the exchange checks the row and its scope again (`oidc.ts:1104`). So no answer without a consent screen can ever turn a third-party app on or widen it. The code's insert keeps today's `isForeignKeyFailure` handling.

`approved: false` ignores the field. `DecisionInput.consentShown` is optional too, and absent means true there as well: the locked test calls `completeAuthorization` without it. The path with consent shown makes no more queries than today.

## What the page draws

`@osn/client` defaults a missing `chooseProfile` to true, `readyProfileIds` to `[]` and `mainProfileId` to null, so an older osn-api gives today's cautious screens. `AuthorizeDecisionInput` gains `consentShown?: boolean`, and `consent_required` joins `AuthorizeErrorCode` and `KNOWN_CODES`; it is neither terminal nor a need to sign in.

**Which screen**, once signed in, fresh and not pending deletion, in this order:

1. The chooser: opened by Change, or two or more listed, `chooseProfile`, and nothing chosen yet.
2. The account screen: one listed profile, `reason=select_account`, no sign-in made here, not yet confirmed.
3. Consent.

**The chooser** replaces today's picker and the account screen's radios.

- Heading "Choose a profile", tab "Choose a profile · Musubi". Continue, Use another account, Cancel, in that order. Use another account is new to the picker and works as it does on the account screen.
- Rows: every listed profile when none or one is on. With two or more on, those alone, main first, then "Show other profiles", a button that is absent when no profile is left to show. Pressing it puts the rest under the rows already there, chooses nothing, moves focus to the first added radio, and goes away.
- Ticked to start: a choice already made (after Change); else the one profile on; else, with none on, the main one for a first-party app and none for a third-party one; else none. Continue is disabled while none is ticked. A choice already made that is not on shows the rest from the start.
- The main profile's row says "Main profile". So does the chosen profile's row on consent when several are listed. The mark ends the radio's name for a screen reader ("Ada @ada Main profile"). The passkey flow's `radioOf` ends its pattern at the handle (`musubi-passkey.flow.ts:1937`), so it changes in the same commit to allow the mark after it.
- The words over and under the list say what is true for the number on: `PickSays` and the caption are kept, and "Picking one it doesn't know adds another." shows only while a profile that is not on is listed.
- Starting afresh is one function, called when a sign-in lands as another account, when the deletion screen's session ends, and by Back from the sign-in panel. It clears the choice, the tick, the reveal, "opened by Change", "account confirmed" and the consent forced by a refusal. Today `pickerOpen` outlives an account switch, which was harmless only while the picker had no Use another account.

**Continue**, on the chooser and the account screen:

- Opened by Change, or the chosen profile is not in `readyProfileIds`: the profile is fixed and consent follows.
- Otherwise it posts the decision with `consentShown: false` and stays on its screen, busy, reading "Continuing…", every other control disabled.

Consent's Allow posts `consentShown: true`.

**When the decision is refused:**

| Answer | The page |
|---|---|
| `consent_required` | reads the context again. While the chosen profile is still listed, consent follows for it, whatever else the new context says, so it cannot loop; the notice slot says "This app needs your OK first." (`info`). When it is not listed, another account signed in elsewhere: start afresh, with today's "different account" notice. When the read fails, the error screen shows, and Try again leads to the same two outcomes |
| `login_required`, `unauthorized` | as today; the held answer keeps its profile, its `consentShown` and the screen it came from. It is replayed once after the sign-in on that screen, and a failure then leaves the person there, not on consent |
| the sign-in lands as another account | the held answer is dropped, as today |
| `access_denied`, terminal codes, 429, no answer | as today; the busy button comes back |

## Settings → Connected apps

- One group per profile, in the account's order, which puts the main one first. Each is a `section` named by its heading: the profile's name and handle, and "Main profile" on the main one.
- An account with one profile gets its rows with no head, as today. With no app on for any profile, today's empty note stands alone.
- With several profiles, one with no apps says "No apps yet." under its head.
- A connection whose profile is not in the list goes in a last group, "Another of your profiles". When the list of profiles failed to load, the connections of several profiles go in one group, "Your profiles". When the list failed and every connection is one profile's, there is no head.
- Heads are drawn when there is more than one group, or when one group holds connections of more than one profile. So one profile's rows never gain a head, whether or not the list of profiles loaded.
- Rows are drawn once both the list and the profiles have landed or failed; until then the placeholder stands. Musubi itself never appears: osn-api does not list it.
- A row loses its handle line. Revoke's accessible name keeps naming the profile when heads are drawn: "Revoke Pulse for @mira". The error line names the same two.
- After a revoke the row goes, and focus moves, since the button that held it is gone: to the group's heading while its group stands; to the empty note when that was the last app of all; otherwise, with no heading to take it (one profile, or the last row of "Another of your profiles"), to the list's own container. Each target has `tabindex="-1"`. Focus moves only if the pressed button still held it.
- `AppRowKind` becomes `plain` and `link`, and `isRepeated` goes. `page-cache.ts` does not change.
- The placeholder reads the profiles from `useAuth`, in the section and in `SettingsPage`'s fallback alike:

  | Profiles | Placeholder | Can the page move when it lands? |
  |---|---|---|
  | one | as today: a block per row last landed, by kind, one plain block when nothing is known | no, when the rows are known; else by the rows' number |
  | several | each profile's head and one plain block under it | yes, by the number of apps under each |
  | not landed | as today | yes, when several land |
  | failed | as today | yes, as above |

  A page seen before draws its rows at once and no placeholder, so this is the first visit alone.
- The lead paragraph stays the page's, and stays true.

The designer settles spacing, type and where the mark sits from `musubi/social/DESIGN.md`, and writes the result into it. The mark's two looks today are the account menu's plain text and `ProfilesSection`'s outlined `Chip`; use one of them, not a third.

## Files

| File | Responsible for |
|---|---|
| `osn/api/src/services/auth/stores.ts` | the two parked fields |
| `osn/api/src/services/auth/oidc.ts` | parking them, `authorizeNeeds`, the decision's check |
| `osn/api/src/services/auth/index.ts` | the exported name |
| `osn/api/src/routes/auth/oidc.ts` | context fields, `consentShown` |
| `shared/openapi/osn.json` | regenerated (`bun run --cwd osn/api openapi:generate`) |
| `osn/client/src/authorize.ts` | the fields, their defaults, the code |
| `musubi/social/src/pages/AuthorizePage.tsx` | the screens |
| `musubi/social/src/components/ProfileChoice.tsx` | the mark, and the rows added later |
| `musubi/social/src/components/ConnectedAppsSection.tsx`, `AppRowsLoading.tsx`, `src/lib/connected-apps.ts`, `src/lib/page-data.ts` | the grouped list and its placeholder |
| `musubi/social/tests/` | the files named under §Tests that change |
| `musubi/social/DESIGN.md` | §Layout (`/authorize`'s screens), the placeholder heights, §Links (Connected apps), §Choices |
| `tools/e2e/tests/flows/musubi-passkey.flow.ts`, `cire-helper-scope.flow.ts`, `tests/support/musubi-surfaces.ts` | the flows |

**Wiki pages this makes stale:** `wiki/musubi/authorize-ui.md` (the context and decision, states 4, 5 and 6, "First-party clients reach this page…", the build notes), `wiki/musubi/social.md` (Connected apps, and its test list), `wiki/osn/oidc-provider.md` (§Endpoints, §`prompt` handling), `wiki/conventions/browser-tests.md` (the rows for the tests changed), `wiki/shared/frontend-patterns.md` where it names these rows. Check `wiki/shared/component-library.md` and `wiki/musubi/social-mobile-ux.md` for the picker. Load `write-wiki` first.

**Changeset:** `@osn/api`, `@osn/client`, `@musubi/social`, `@tools/e2e`.

**Observability:** no new route, service or log line. `authorizeNeeds` is pure. A `consent_required` refusal returns as `login_required` does, with no counter: decision refusals have none today. `metricOidcConsentGranted` still counts a first turn-on, and the third-party path with no consent screen never counts, since it turns nothing on. No new secret field.

## Every way it can fail

Isolated tests, one per row, written and seen to fail before the code. New files are locked once they fail for the right reason: commit, then `Locked tests: <sha>` in `NEW-FEAT.md`. Edits to existing tests go in before that commit.

**`osn/api/tests/routes/oidc-authorize-needs.test.ts`** (new, locked)

| Trigger | Expected |
|---|---|
| two profiles, none on; then one on; then two on; each for a first-party and a third-party client | `chooseProfile` true, false, true; `readyProfileIds` all, all, all for first-party; none, the one on, both for third-party |
| one profile, for both kinds, none on | `chooseProfile` false; ready: the one, none |
| one on, with `prompt=select_account`; then with `prompt=consent` | `chooseProfile` true for both; ready none under `consent` |
| `prompt=login select_account`, one on, a sign-in made after | `chooseProfile` true |
| third-party, one on, request asks a wider scope | `chooseProfile` false, ready none |
| Cire's client, two profiles, `select_account` | one listed, `chooseProfile` false, ready the main one |
| signed out; account pending deletion | false, none; `mainProfileId` null when signed out |
| a parked record with neither field | reads as both asked |
| `consentShown: false`, third-party, none on | 400 `consent_required`; no row, no code; the same request then approved with consent shown gives a code |
| `consentShown: false`, third-party, on and covered | a code; the row's `enabled_at` and scope unchanged |
| `consentShown: false`, third-party, on with a narrower scope | 400 `consent_required`, scope unchanged |
| `consentShown: false`, third-party, revoked after the context was read | 400 `consent_required`, still off |
| `consentShown: false`, first-party, second profile chosen | a code; on for the second alone |
| `consentShown: false`, first-party, `prompt=consent` | 400 `consent_required`, no row |
| `consentShown: false`, another account's profile; for Cire, the second profile | 400 `invalid_request`, no row, no code |
| `consentShown: false`, stale session | 400 `login_required`, request alive |
| `consentShown: false`, the account's deletion begins between the profile's read and the account's (`holdQueries`, `osn/api/tests/helpers/held-query.ts`) | 400 `access_denied`, no code, request alive |
| `consentShown: false`, third-party and ready, the profile deleted before the code's insert | 400 `invalid_request`, no code |
| `consentShown` absent | as today: on, and a code |

In `osn/api/tests/routes/oidc.test.ts`, after the reviews:

| Trigger | Expected |
|---|---|
| `approved: false, consentShown: false`, third-party, off | the `access_denied` redirect; the request spent |
| `approved: true, consentShown: false`, the client disabled since the context was read | 401 `invalid_client` |
| `consentShown: false`, third-party, on and covered | the consent count does not move |

**`osn/client/tests/authorize.test.ts`**: the three defaults when an older server omits the fields; `consent_required` maps to its code, not terminal, no sign-in.

| Trigger | Expected |
|---|---|
| a server that sends the three fields with values other than their defaults | `getContext` hands back those values |

**`musubi/social/tests/pages/AuthorizeChooser.dom.test.tsx`** (new, locked)

| Trigger | Expected |
|---|---|
| one profile; two and none on; two and one on; two and two on; each for both kinds of client | no chooser; chooser; consent; chooser |
| ticked at the start in each | first-party none on: main. Third-party none on: none, Continue disabled. Two on: none |
| three profiles, two on | two rows and "Show other profiles"; pressed: three rows, nothing ticked, focus on the added radio, the button gone |
| two profiles, both on | no "Show other profiles" |
| Continue, ready profile | one decision, `consentShown: false`, that profile; "Continuing…"; the rest disabled; a second press sends nothing |
| Continue, profile not ready | consent; Allow posts `consentShown: true` |
| Change, another profile, Continue | back to consent with it, no decision sent |
| `consent_required` | consent for the chosen profile, even when the new context calls it ready |
| `consent_required`, the new context lists another account's profiles | the chooser afresh, the notice, nothing offered for a profile nobody chose |
| `consent_required`, the read after it fails, Try again | consent for the chosen profile |
| Change, Use another account, an account with one profile; then one with several | consent for the one, no chooser; the chooser afresh, nothing carried over |
| three profiles, two on; the third chosen after the reveal; Change | all three listed, the third ticked, no "Show other profiles" |
| three profiles, two on: the caption before and after the reveal; three on | no "adds another" sentence; the sentence; never the sentence |
| `login_required` on the account screen's Continue, the replay fails on the network | the account screen, its notice, Continue live |
| `login_required` on Continue, same account signs in | the same profile and `consentShown: false` replayed once |
| the same, another account signs in | nothing replayed, nothing ticked from before, the rest hidden again |
| `login_required` on Continue, a sign-in, the read after it fails, Try again | the chooser afresh, no "different account" notice, nothing sent again |
| a network failure on Continue | the notice, the choice kept, Continue live |
| Use another account from the chooser, then Back | sign-in panel, then the chooser on fresh context |
| Cire, `select_account` | "Signed in as", one row, no radio; Continue posts the decision |

**`musubi/social/tests/components/AuthorizePage.dom.test.tsx`** (existing file), after the reviews. "Another account" is a context none of whose profiles the last one listed: a profile belongs to one account, so one in common means the account is the same, with a profile added or deleted since.

| Trigger | Expected |
|---|---|
| account screen, a profile that is not ready, Continue | consent, nothing sent; Allow then posts `consentShown: true` |
| account screen, Continue, Allow answered `access_denied`, the read after it fails, another account signs in elsewhere, Try again | "Signed in as" for the second account, with the "different account" notice |
| the same with several profiles, the rest revealed before | the second account's other profiles hidden behind "Show other profiles" |
| Try again finds the same account with one profile more | the choice kept, no notice |
| Use another account, Back, then that sign-in lands as another account | its chooser afresh, with the notice; nothing sent |
| the same, landing while Continue's answer is out | no second read; the answer goes on |
| Use another account, signed in as another account | no notice: the person chose it |
| `consent_required`, then Change | the chooser with no alert |
| a failed Allow, then Change | the chooser with no alert |
| a held answer, then a sign-in whose context reads signed out | the sign-in panel with no alert |
| a held answer whose profile is gone from the same account after the sign-in | nothing sent, the chooser afresh, no notice |
| `consent_required`, the new context signed out | the sign-in panel with no alert |
| `consent_required`, another account's context, Use another account, Back | that account's chooser with no alert; and, signed in to the first account again, Use another account and Back: its chooser, not consent for the profile refused before |
| `login_required` on Continue, the replay answered `consent_required` | consent for the same profile; Allow posts `consentShown: true` |
| `login_required` on Continue, the sign-in lands as an account of two profiles, the app on for one | consent, no chooser |
| the app on for the first and third of three profiles, the second revealed | listed first, third, second |
| all three listed and the third ticked, the app turned on for a second one meanwhile, then another row ticked | all three stay listed |
| one profile, consent | no "Main profile" |
| a failed Cancel on the chooser, then Continue with a profile that is not ready | consent with no alert |
| three profiles, two on, an answer out | "Show other profiles" disabled |

**`musubi/social/tests/components/ConnectedAppsSection.dom.test.tsx`** (existing file)

| Trigger | Expected |
|---|---|
| two profiles, Pulse on for the second | Pulse in the second's group; the main's says "No apps yet." |
| one profile | rows, no head |
| no apps, several profiles | the empty note alone |
| a connection for an unlisted profile; profiles failed to load | last group "Another of your profiles", and "Your profiles" when the list failed; rows still drawn and revocable |
| profiles still loading | placeholder, no rows |
| the same app on two profiles, revoke one | one DELETE with that profile; the other row stays; focus on the group's heading |
| revoke one of two apps of an account with one profile | focus on the list's container |
| the person moves focus while the revoke is out | focus stays where they put it |
| revoke the only app of all; the only app of an account with one profile; the last row of "Another of your profiles" | focus on the empty note; the empty note; the list's container |

**`musubi/social/tests/components/ConnectedAppsRevoke.dom.test.tsx`** (new, locked), after the reviews

| Trigger | Expected |
|---|---|
| two revokes out, the first row pressed again | two calls, both rows "Revoking…" |
| the first of the two lands | the second row still "Revoking…", and a press on it sends nothing |
| a revoke takes the headings away while focus is on another row's Revoke | focus on that row's new Revoke |
| after that, that row revoked with focus moved elsewhere | focus stays where the person put it |

**Tests that change.** Edits go in before the lock commit. Every mock of the context gains the three new fields: the page tests mock `authorizeClient` itself, so `@osn/client`'s defaults never reach them.

| File and case | What becomes of it |
|---|---|
| `AuthorizePage.dom.test.tsx`: the exact `submitDecision` arguments (l.243, 474, 492, 628) | kept, with `consentShown: true` |
| same, "Continue leads to consent" for a first-party app (l.563) | replaced: the chooser file's "Continue, ready profile" and "Cire, `select_account`" |
| same, "lists every profile and carries the one picked" (l.589) | replaced: the chooser file's "Continue, profile not ready" |
| same, the picker's words by number linked (l.509) | kept; the "two" and "three" captions lose "Picking one it doesn't know adds another." |
| same, the account screen's words by number linked (l.533) | deleted: that screen now has one profile and no such line; l.509 holds the words |
| `AuthorizeScreens.browser.test.tsx`: account screen with two rows (l.149, 290, 358) | one row; the chooser takes the two-row measures |
| `ProfileChoice.browser.test.tsx`: "on the account screen" (l.123) | replaced by the chooser under `select_account` |
| `AuthorizeDeletion.browser`, `AuthorizeLoading.browser`, `AuthorizePage.deletion-load-failure.dom` | the mocks alone |
| `ConnectedAppsSection.dom.test.tsx`: whose row it is (l.193, 217) | replaced by the group cases above |
| same, the handle line empty while profiles load (l.228) | deleted on purpose (§Decided); "profiles still loading" holds the new rule |
| same, Revoke's names (l.114, 244, 283, 308) | kept, in groups; Pulse, on one profile of several, is now named with its profile |
| `ConnectedAppsRows.browser.test.tsx`: "an app three profiles have on" (l.188-320) | replaced by the groups: a whole handle in each head at 320, 390 and 1440px, at twice the text size, and while Revoke is busy; l.264 deleted with its rule; the placeholder case wrapped in an `AuthContext` |
| `LoadingShapes.browser.test.tsx` (l.274), `PlaceholderRows.browser.test.tsx` (l.238) | the mocks gain one profile and its `profileId`, so both measure an account with one |

**Browser tests**, for layout alone: `AuthorizeScreens.browser.test.tsx` gains the chooser with three profiles, two on, before and after the reveal, at 390 and 1440px in both schemes, and keeps its measures of the slot, actions and rows; `ProfileChoice.browser.test.tsx` holds the marked row's height and a 30 character handle at 320px; `ConnectedAppsRows.browser.test.tsx` holds the groups at 320, 390 and 1440px and that placeholder and landed heights match for one profile, and for two profiles with one plain app each.

After the reviews:

| Trigger | Expected |
|---|---|
| Continue, then a second mouse press or a second tap at the same point, with Allow under it | nothing sent; consent stays |
| Continue, then Enter on Allow at once | the answer is sent |
| Continue, then a press on Allow once consent has been on screen for a moment | the answer is sent |
| consent as the first screen of the page | Allow takes a press at once |
| a chooser row under the pointer | the row's wash is the siblings' half step, and the avatar's circle differs from it |
| a heading with a 64-character name, no space, over a 30-character handle and the mark, at 320 and 390px | the name ends in an ellipsis inside the heading, the handle whole, the mark inside, the rows 12px under it, nothing scrolls sideways |
| the two-profile placeholder | "Main profile" on the main one's heading alone |

## End to end

No new sign-in and no new flow. Artifacts: `results.json`, the trace, `screenshots/musubi-surfaces/authorize-*`, and a new `screenshots/musubi-connected-apps/pulse-under-second.png` from step 2. The browser tests write their own `e2e-artifacts/musubi-connected-apps/`.

`musubi-passkey.flow.ts`:

1. The section at l.1300 ("open Pulse's sign-in with two profiles and Pulse off for both") now reaches the chooser with the main profile ticked. Pick the **second** profile and Continue; the code comes back with no Allow. Check the database: Pulse on for the second alone.
2. Settings → Connected apps: Pulse is in the second profile's group and not in the main one's. Shoot the list. The revoke that follows names the second profile and ends on the empty note, which holds focus. Mend the placeholder check at l.1389 so that it finds the list it counts in.
3. The Pulse web section at l.1935: the chooser starts "true false" with Continue live. The arrow-key checks stay. Choose the second, hold the decision, check "Continuing…" and a disabled Cancel, release, and land on Pulse. Check the database again.
4. The third-party section: none ticked, Continue disabled; pick the main profile, consent, Change, the second profile, back to consent, Allow with "Allowing…" held; the callback is fulfilled by a route, as at l.1300. Check the database: the third party is on for the second alone. `authorizeThirdPartySurfaces` runs there; `authorizeVerifiedSurfaces` moves to the chooser, which shows the same mark and name.

This proves the issue's Done when: a second profile chosen for Pulse, on for it alone, and listed under it. Step 2 reuses the Settings visit the flow already makes, so profiles are listed no more often: the flow's limit of eight stands.

`cire-helper-scope.flow.ts`: after "Signed in as", Continue lands on Cire with no Allow, and the account screen's shots and title check move here from the passkey flow.

Read the time of both flows before and after, from the trace or the runner's own line; each must stay inside the two minute limit (`tools/e2e/playwright.config.ts:21`). The passkey flow gains steps in its third-party section, and the helper flow gains the account screen's six shots. If either comes within 15 seconds of the limit, move the shots, not the checks.

## Tasks, in order

1. **osn-api.** Tests from the first table; lock; then the parked fields, `authorizeNeeds`, the context, the decision, the regenerated snapshot. Check: `bun run --cwd osn/api test:run`, `git diff` of `shared/openapi/osn.json` shows the four fields and nothing else.
2. **The client.** Defaults and the code. Check: `bun run --cwd osn/client test:run`.
3. **The chooser.** Tests from the page's table; lock; then `ProfileChoice` and `AuthorizePage`. Look at every state rendered at 390 and 1440px, light and dark. Check: `bun run --cwd musubi/social test:run`, then its browser tests.
4. **The apps list.** Tests; then the grouped list and its placeholder. Same look and checks.
5. **The flows.** Edit all of them first. Then two runs of `bun run test:e2e`, in the background, through the heavy queue: one with the apps list's placeholder forced on, which must fail at the mended check and nowhere earlier; one on the final tree, which must pass. Never commit the forced fault. Check `lsof -nP -iTCP:4000 -sTCP:LISTEN` first, outside the sandbox.
6. **`DESIGN.md`, wiki, changeset.** Then `typecheck`, `lint`, `fmt:check` and the changed packages' tests on the final commit.

Tasks 1 and 2 land before 3, which reads their fields. One branch, one pull request, one commit or more per task.

## Rolling out

Musubi's page and osn-api ship in one stack, not at one instant. A page from before the deploy sends no `consentShown` and works as today. A new page against the old osn-api reads no ready profile, so it always shows consent. A request parked by the old Worker reads as "both asked" for its ten minutes: one more screen, never one fewer. A rollback of either side meets the same two cases.

## Attacked

`stress-plan`, 2026-12-25, one pass: 16 findings, none critical or high, 8 medium, 8 low. All 16 are fixed above. One of them, the reach of the consent screen after a sign-in here, also goes to the owner as a question about later work.
