---
title: Social
description: Musubi app — identity and social-graph management UI
tags: [app, identity, social-graph]
status: active
packages:
  - "@musubi/social"
related:
  - "[[osn-core]]"
  - "[[authorize-ui]]"
  - "[[social-mobile-ux]]"
  - "[[oidc-provider]]"
  - "[[production-deploy]]"
  - "[[musubi-identity-migration]]"
  - "[[social-graph]]"
  - "[[identity-model]]"
  - "[[passkey-primary]]"
  - "[[rate-limiting]]"
  - "[[account-deletion]]"
last-reviewed: 2026-12-29
---

# Social

`@musubi/social` is a SolidJS web app for managing your Musubi identity and social graph. It is the first app dedicated to the cross-app identity layer — separate from Pulse (events) and Zap (messaging), which keep their own domain UI.

## Architecture

```
@musubi/social (SolidJS + Vite, port 1422)
  ├── SolidJS frontend (src/)
  ├── Consumes @osn/client, @shared/ui and @osn/auth-ui
  └── Talks to @osn/api (port 4000) directly over REST
```

The app ships as a web build only.

`src/lib/theme.ts` picks the theme: dark unless the person or the OS asks for light. `index.html` holds a copy of `resolveTheme` that runs before first paint and sets `.dark`, so the page does not flash; change the two together. The CSP hashes that script ([[#Response headers]]).

## Pages

| Route | Component | Purpose |
|---|---|---|
| `/` + `/connections` | `ConnectionsPage` | All connections, pending requests, close friends, blocks (tabbed) |
| `/search` | `SearchPage` | People + organisations search (`GET /recommendations/search`), grouped under section headings, with real action buttons. The mobile shell's Search tab; reachable at any width |
| `/discover` | `DiscoverPage` | Contact suggestions (`GET /recommendations/connections`) — mutual connections and shared organisations, each card saying which. See [[social-graph]] |
| `/organisations` | `OrganisationsPage` | Orgs the user owns or belongs to; create new |
| `/organisations/:handle` | `OrgDetailPage` | Org detail + member management, addressed by handle like every organisation route. Any signed-in profile sees the organisation; only members see its roster (the API answers anyone else `403`, and the page says so). The organisation's read carries the reader's own standing (`caller`: `{ role, owner }`, or `null` for someone not in it), and the page offers only what the routes would allow: Edit to an admin, Delete to the owner, Remove on a member's row to an admin and on an admin's row too to the owner, never on the reader's own row (`musubi/social/DESIGN.md` §Layout). Delete and Remove each ask first in a confirmation sheet, never the browser's `confirm()`. Edit, Delete and Remove each take their organisation as they open and close when the page moves to another organisation, so none acts on the next. A handle with no organisation shows "Organisation not found." With `?decline=1` — where the "you now own" email links — it asks the API whether this person may decline it (`orgClient.declineOwnershipStatus`), and only on a yes shows "This organisation passed to you", the last day to decline, and **Decline** (`orgClient.declineOwnership`): it passes to its next admin or member, or is deleted, and the person leaves it. A link opened by anyone else claims nothing: 403 `not_owner` and 409 `not_declinable`, from either call, say it cannot be declined there ([[identity-model]]) |
| `/settings/delete-account` | `DeleteAccountPage` | Deleting the account: [[#Deleting the account]]. A page at every width, lazy-loaded |
| `/confirm/:requestId` | `ConfirmRequestPage` | An app's step-up request ([[step-up#App step-up requests]]): cire's portal sends a host here to confirm removing their Cire data. It names what the app asks and the host it sends them back to, runs the step-up for the request's purpose, a passkey alone (`appStepUpClient`, `src/lib/authClients.ts`), and on confirm sends the same tab to the address osn-api answered, the only cire address it uses (`src/lib/return-to.ts`). Signed out, Musubi's own sign-in; a request gone, used, another account's or of an account whose deletion is pending, "start again from Cire". The card always says confirming needs a passkey added at least 3 days ago or made at sign-up, and links Settings for a person with none; a passkey inside that hold gets a line naming when it ends ([[account-deletion#Leaving one app takes a passkey]]) |
| `/settings` | `SettingsPage` | **Profile** (the profile in use and its handle, with "Edit name", which changes its display name where it is shown, `ProfileHead`; then every profile of the account, `ProfilesSection`: the account's main one marked "Main profile" and the one in use "Active", with no Delete on any row; and "Add a profile", which opens the same create sheet as the account menu's row, or at the account's cap a line saying it has reached its limit) / **Account** (email, with "Change it in Security." under it, and profile id; "Your data" — "Download my data" and "Send me a link"; Danger zone — "Delete account…", a link to `/settings/delete-account`) / **Security** (passkeys — add, rename, delete — then the authenticator app, then recovery codes, then the account's sessions, then "Change email": a link to the new address, then an `email_change` step-up; each change step-up gated; new recovery codes left unsaved make every in-app move ask first, through the router's `useBeforeLeave` in `SettingsPage`) / Connected apps tabs. Which tab opens comes from the URL fragment (`/settings#security`), read off the router's location — so a deep link from another origin, Back/Forward, a tab click and an in-app link to a tab all behave the same. The Security tab is lazy-loaded (`SecuritySection` chunk). The WebAuthn wrappers each view uses are in [[#Where the WebAuthn runtime ships]]. |
| `/authorize` | `AuthorizePage` | The OIDC consent screen — another app asking to sign the user in with their Musubi account. Lazy-loaded, and the one route on a **bare layout**: no sidebar, nothing to click but the decision, or, for an account whose deletion is pending, the deletion screen. Full contract in [[authorize-ui]]. |

`BARE_ROUTES` in `src/App.tsx` is the allow-list that strips the sidebar. Add
a route there only when leaving the flow would be a security problem.
The check drops a trailing slash from the path before it looks it up. Without that, `/authorize/` would draw inside the full shell, with the sidebar beside the consent and an `AuthProvider` mount that rotates the refresh session.

`SettingsPage` reads its tab from the router's location, not from `window.location` and `hashchange`: neither `pushState` nor `replaceState` fires `hashchange`. It moves between tabs by the full path (`/settings#security`), since the router resolves a bare fragment against its base, not the current route. Cire's organiser portal links to `/settings#security`, because passkeys are bound to this origin's RP ID.

The app has two shells split at the `md` (768 px) breakpoint: the 240 px
left rail on desktop, and a bottom-tab-bar + top-bar shell on mobile
(`MobileNav` / `MobileTopBar`, nav items shared via `nav.tsx`; dialogs render
as bottom sheets through `ResponsiveDialogContent`). Each shell is a lazy
chunk; until it lands, `Layout` draws a frame of the same box
(`ShellFrame.tsx`), so the page does not move. The sign-in and create-account
dialogs are mounted once above the shell switch
(`ShellDialogs.tsx`, which loads both as one lazy chunk,
`ShellDialogSet.tsx`). A shell waits for its own chunk alone: the dialogs'
chunk is fetched once the session has settled with none, so a signed-in
reader never downloads it. The create-account form is a second chunk
(`SignUp.tsx`, loaded through `src/lib/sign-up.ts`), fetched when Create
account is pointed at, focused or pressed, since it alone of the two needs the
Temporal polyfill ([[dates-and-times]]). Every Sign in and Create account that
opens one — the rail's, the top bar's and a signed-out page's (`SignedOutNote`) —
reads `useShellDialogs().ready()` and stays `invisible` until the dialogs
have mounted, so it holds its place and offers no dialog that cannot open.
If the chunk fails, `ShellNotices` says to reload above the page; a later
load that succeeds (the other shell's, after a crossing) mounts them. Every app dialog gives focus back to the control that opened it
(`@shared/ui`'s `Dialog`; `ShellDialogs` names the current shell's control
when that one has gone). Each page in the shell (every route but
`/authorize`) names the browser tab after its `h1` through `usePageTitle`
(`src/lib/page-title.ts`).
The mobile UX audit and the design rules the responsive work follows live in
[[social-mobile-ux]] and `DESIGN.md` §Responsive layout.

## Deleting the account

The person's side of [[account-deletion]], which describes the whole flow; the legal side is [[dsar]]. `@osn/client`'s `createAccountClient` is `accountClient` in `src/lib/authClients.ts`.

- **Your data** (`AccountDataActions`, on the Account tab and the flow's first step): "Download my data" asks for an `account_export` step-up (`createStepUp`, `src/lib/step-up.tsx`, which loads `StepUpSheet` — `@osn/auth-ui`'s `StepUpDialog` — on the first ask, and whose `resume` opens it again on an emailed link the tab was waiting on when it reloaded, under the same profile), then `exportAccount` and saves the file (`src/lib/save-file.ts`; one a day). "Send me a link" calls `sendDataLink`: an email with a link to `/settings#account`, never the data (three a day).
- **The flow** (`DeleteAccountPage`, "Step n of 3"): what happens, and Your data again; what needs an answer, from `getAccountDeletionPreview`, grouped by app (`osn` shows as Musubi), each action an `OpenActionCard` with its choices named by the server's own descriptions, its erase date, its "Open in <app>" link (see below), and for an organisation's `successor` a "New owner" select over `candidates`; a "Delete everything" switch, which keeps the answers on screen but sends none; then the handle typed and an `account_delete` step-up. While that step-up is open the answers, not the handle, are kept in the tab (`src/lib/delete-account-draft.ts`), so a reload during an emailed link's wait comes back to it: the page reads a fresh preview, stops on step 2 if an answer is missing, and otherwise opens the sheet, where Continue sends the deletion. Only answered actions go in `choices`. An app that could not be checked blocks Continue and is named, with Try again. Each refusal lands where the person can act (`src/lib/account-deletion.ts` merges a fresh preview into the answers): 409 `open_actions` and 400 `invalid_choice` mark the action on step 2, 409 `stale_choices` loads the fresh preview with a notice and keeps the answers whose action still exists, 409 `could_not_check` blocks, 400 `handle_mismatch` is a field error, 403 `step_up_required` steps up again, 409 `session_stale` signs out and opens sign-in, 429 and no answer each say so. On the 202 (or `already_pending`) the page calls `useAuth().renewSession({ pending: true })` at once; a renewal that fails leaves the page pending, and the window screen's own requests renew it.
- **The window screen** (`DeletionWindow`, lazy): while `useAuth().pendingDeletion()` is true, `AppShell` draws it **in place of** the shell, `ShellNotices`, `AccountBanners` and the page, so nothing sends a request the pending session cannot make and the page cache is never bound. It reads `getAccountDeletionStatus` for the day the window ends on ("We delete it on or shortly after <day>", `localDay`, in the reader's zone and with no clock time, then "Before that day, you can keep it"), and offers "Keep my account" (an `account_restore` step-up, `cancelAccountDeletion`, `renewSession()`, a "Your account is back" toast), "Download my data" and "Sign out". `cancelled: false` reads the status again: still pending, it says it is too late, with Sign out; not pending (another device kept it first), the app comes back. A 401 from the status read signs out. Bare routes keep their own layout.
- **The window screen on `/authorize`**, for a sign-in an app started ([[account-deletion#Signing in to an app during the window]]): when `/authorize/context` says `pendingDeletion`, `AuthorizePage` draws the app's `ClientCard` and under it `DeletionWindow` with `app` (the lazy `AuthorizeDeletionWindow` island, which mounts its own `AuthProvider` on `osnAuth` with `listProfiles={false}`, so it lists no profiles). The card's heading is an `h2` there, under the app's `h1`; it adds "You're not signed in to <app>. Keep your account to carry on signing in." and "Back to <app>", which declines the request (`authorizeClient.decline`, busy as "Taking you back…") and also ends the too-late state. A keep, or a status read that finds nothing pending, renews the session and hands back to the page, saying whether the person pressed Keep, and the page reads the request again and goes on: into one of our own apps at once when Keep was pressed and there is no profile to choose, else to the screen the request needs ([[authorize-ui#One of our own apps with nothing to choose]]); an expired request ends with "This request has already been used or has expired." and "Your account is back.", and a request that still reads as pending ends with "Your account is back, but this sign-in can't carry on." rather than hand back again. If the island's code fails to load, the card says so and still offers Back to <app>. The session ending (Sign out, a refused status read, the runtime) hands back too, and the page offers sign-in. A decision answered `access_denied` reads the request again, which shows the screen.
- **Connected apps** has a row for each profile and app that is on, under the profile it is on for (`groupApps`, `src/lib/connected-apps.ts`; `ProfileApps`): a heading per profile, the main one first and marked "Main profile", and "No apps yet." under one with none. An account with one profile gets its rows alone, and one with no app at all the empty note alone. A row whose profile the account's list of profiles lacks comes last under "Another of your profiles". When that list failed to load, the apps of several profiles stand under one heading, "Your profiles". Rows wait for the list of profiles as well as for their own; meanwhile the placeholder draws the headings it knows. Revoke turns the app off for that row's profile alone, and only that row reads "Revoking…"; several can be out at once, each busy until its own is answered. Each Revoke is named by its app and, where there are headings, its profile ("Revoke Kite for @mira_studio"). Once the row goes, focus moves from the button that went with it to the profile's heading, to the empty note, or to the list; focus the person has put on another row stays there, also when the headings go and every row is drawn again. The access line (`Access: identity, profile`, in the words of `src/lib/scopes.ts`, which `/authorize` reads too) shortens on a narrow screen.
- **Connected apps** draws an app's "Remove my data from <app>" link, on a line of its own under the row's name and Revoke, when `GET /oidc/connections` sends the app's `manageDataUrl` ([[oidc-provider#Manage-your-data link]]), the app has a name, and `followableLink` follows the address (`removalLink`, `src/lib/connected-apps.ts`). It opens a new tab with `rel="noopener noreferrer"`. Today only cire's row has one: its portal's "Remove my Cire data", which sends the person to `/confirm/:requestId` and back. A guest sees it too; the screen is for hosts.
- **An app's link** in an open action is followed when it is `https:`, or `http:` to this machine, which osn-api forwards from a local run only (`followableLink`, `src/lib/account-deletion.ts`). cire's action for a wedding the person alone owns links its download page, which also offers to add another owner; its action for a wedding whose payout account they hold beside another owner links that wedding's Money gifts, and, being one choice that is its default, asks for no answer, and its words stay at full strength under "Delete everything".

Tests: `tests/pages/DeleteAccountPage.dom.test.tsx` (each refusal's landing, the request each answer sends), `tests/App.pending-deletion.dom.test.tsx` (nothing of the shell mounts while pending), `tests/components/DeletionWindow.dom.test.tsx`, `tests/components/DeletionWindowHandBack.dom.test.tsx` (what the page is told after a keep), `tests/components/AuthorizePage.dom.test.tsx` (the deletion screen's endings), `tests/components/AuthorizePage.deletion-load-failure.dom.test.tsx`, `tests/components/AccountDataActions.dom.test.tsx`, `tests/pages/OrgDetailPage.dom.test.tsx`, and the layout in `tests/pages/DeleteAccountPage.browser.test.tsx`, `tests/components/DeletionWindow.browser.test.tsx`, `tests/components/AuthorizeDeletion.browser.test.tsx`, `tests/pages/SettingsPage.account.browser.test.tsx`, `tests/pages/OrgDetailPage.decline.browser.test.tsx`; end to end, `tools/e2e/tests/flows/musubi-account-deletion.flow.ts`.

## Account-health banners

Two banners sit above the page on every non-bare route once a session exists,
mounted from `AccountBanners` in `src/App.tsx` rather than from any one page.

| Banner | Shows when | Source |
|---|---|---|
| Security events | The account has an unacknowledged `security_events` row | `@osn/auth-ui/SecurityEventsBanner`, wired by `src/components/SecurityEventsBannerMount.tsx` |
| Recovery-code prompt | `GET /recovery/status` returns `generatedAt: null` — the account has never generated a set | `src/components/RecoveryCodesPrompt.tsx`, app-local |

**Only one shows at a time, and security events win.** An unacknowledged event
describes something that already happened to the account and costs a step-up
ceremony to clear, so it stays until the user deals with it; a recovery-code
offer is housekeeping. The prompt waits for a *settled* count from the events
banner rather than an empty one, so it never appears for an instant and then
gives way to an event that was still in flight. Coexistence would be ordinary
rather than rare: most of the kinds in `SecurityEventKind`
(`shared/observability/src/metrics/attrs.ts`) — adding a passkey, enrolling an
authenticator, signing in from a second device — sit happily on an account with
no recovery codes.

> [!warning] The banners are behind a session check **and** a `lazy()`, in that order
> They reach `@simplewebauthn/browser` through the step-up ceremony. `lazy()`
> calls its import thunk on first render and `Show` reads its children only when
> the condition holds, so a signed-out visitor fetches none of it and
> `/authorize` — which renders the bare layout and never reaches this code —
> pays nothing. Putting the stack in an eagerly-evaluated prop, a `fallback`
> among them, would fetch it for everyone and show nothing for it.
> `musubi/social/tests/webauthn-chunks.node.test.ts` pins the gate's static imports
> to an allowlist for that reason.

The prompt's dismissal is a `localStorage` key per profile id,
`musubi:recovery-codes-prompt-dismissed:<profileId>`. Per profile rather than
per account because no account id ever reaches the client — the access token
carries `sub`, `email`, `handle` and `displayName` and nothing else. The account
email is the only account-wide identifier available, and a key built from it
would leave one person's address in storage for the next person on a shared
device. A dismissed prompt makes no request at all.

The prompt caches nothing: it reads "this account has codes" afresh on each
sign-in and profile change. It keeps quiet on Settings, whose Security tab is
where it points and where the panel says the same — on every tab, so a tab
switch never moves the tabs — and for the rest of the page once a set is saved
there (Done, `markRecoveryCodesSaved` in
`src/lib/recovery-codes-prompt.ts`). A set made and left unsaved leaves it up:
the person holds no code. Another device can use a code or replace the set
at any time, and `active` drops to `0` once the last code is used, so one read
goes stale. Settings' Security tab keeps its count in the page cache for the
session and reads it again on every visit ([[#Page data]]). See
[[recovery-codes]].

`AccountBanners` wraps the pair in an `Errored` that renders nothing, with
their lazy chunk inside a `<Loading>` of its own. Both banners read endpoints
limited to 30 requests a minute **per IP**, and shell code has no page-sized
blast radius: one 429 on a shared address, or a chunk that fails to load,
would otherwise blank every route. Each banner also keeps a failed read as a
value and draws nothing for it, rather than throwing.

Each route renders inside `PageErrorBoundary` (`src/components/PageErrorBoundary.tsx`),
below the banners, so a page that throws while it renders shows "This page
didn't load." with Try again in the content column, and the rail, the tab bar
and the banners stay drawn. Try again mounts the page afresh, so its reads go
out again ([[frontend-patterns#`<Errored>`'s reset reruns only what threw]]).
It resets on its own when the path changes, never shows the error's text, and imports nothing from `@osn/client`: it is in the
entry chunk `/authorize` downloads too.

Above the banners, `ShellNotices` (`src/components/ShellNotices.tsx`, loaded
with the shell, never on `/authorize`) says four things about the session
itself: "You've been signed out." with Sign in when the session ends (see
[[#Auth]]); "Your profiles didn't load." with Try again when the account's
profile list fails; the reload line when the sign-in dialogs' chunk failed
to load, signed out; and, first in its stack, the shell's line about an
account-menu action that failed — a profile switch, Sign out, or the
create-profile sheet's load — which `src/lib/shell-error.ts` holds, one for
the page, since the menu that ran it has closed. `AuthProvider` keeps the last list it had when a list
fails, so the shell drawn from it stays drawn, and exposes the failure as
`profilesError` and the retry as `refetchProfiles` (`osn/client/README.md`).
It exposes the id of the account's main profile as `mainProfileId`, which
Settings' profiles and the account menu mark "Main profile"
([[identity-model]]).
It exposes the cap that list came with as `maxProfiles`; at the cap, the
account menu and Settings' profiles offer no "Add a profile" and say the
account has reached its limit (`src/lib/profile-cap.ts`). A list read before
the account reached its cap, in another tab or on another device, still offers
one; the create osn-api then refuses at the cap lists the profiles again, so
Settings' profiles give way to the limit's line while the sheet is still open,
and the account menu does when it next opens.
How each looks: `musubi/social/DESIGN.md` §Empty states and failed loads and
§Auth surfaces.

## Search surfaces — two ARIA patterns, deliberately

The rail (`GlobalSearch`) and the page (`SearchPage`) render the same results under different accessibility contracts, because the two patterns are mutually exclusive:

- **Rail = combobox + listbox.** Activation runs through virtual focus (`aria-activedescendant` + Enter), and an ARIA listbox option may not contain operable descendants — assistive tech flattens an option to its accessible name, so a nested button or link is announced as text and cannot be triggered. So the option **is** the target (click or Enter), the Connect/Accept text is a non-interactive label, and each option carries an `aria-label` naming what activating it does ("Alice A, @alice, accept connection request"). An option cannot take focus, so the results panel cancels `mousedown`: a press keeps focus in the field, the field's `focusout` does not close the panel, and the click lands on the option. A press outside the panel still blurs the field and closes it.
- **Page = plain list.** No virtual focus, no listbox constraint, so it keeps real `<Button>`s and a real `<a>` per row.

A refused Connect or Accept is one line from `useSearchActions` (`SearchFailure`): first in the rail's panel, outside the listbox, where closing the panel takes it away and a refusal that answers after it closed says nothing; on the page under the field, above the results. A long handle in it breaks anywhere, so it stays inside the rail's 215px panel.

`PersonAction`'s `interactive` prop is what switches between them. Changing one surface to match the other is almost always wrong — check which pattern you're in first.

## Client surface

Pages talk to `@osn/api` via three Promise clients from `@osn/client`, built in `src/lib/api.ts` with the page runtime's `authFetch` (`src/lib/auth.ts`, `osnAuth`):

- `createGraphClient` — connections, pending requests, close friends, blocks (`osn/client/src/graph.ts`)
- `createOrgClient` — org CRUD and membership (`osn/client/src/organisations.ts`). Every method returns its route's success body as sent, and addresses an organisation and a member by handle. `osn/client/tests/organisations-contract.test.ts` holds the client to `shared/openapi/osn.json`: each call reaches a route the spec has, with query keys and a body it accepts, and `OrgSummary` and `OrgMember` name the fields the routes answer with. It runs as the package's `test:repo` project, which turbo reruns when the spec changes
- `createRecommendationClient` — contact suggestions + search (`osn/client/src/recommendations.ts`). `search` returns people and organisations together and takes an `AbortSignal` because it backs typeahead: the caller aborts the in-flight request when the query changes, so a slow early keystroke can't land after a fast later one.

All three share the same hardening: `authGet/authPost/authPatch/authDelete` with `safeJson` wrapping (no `SyntaxError` leakage), capped error strings, and per-module typed error classes. The helpers live once in `osn/client/src/auth-fetch.ts`, which every REST client in the package builds its errors with except `authorize.ts` (the consent screen, with its own timeout and error codes); `service.ts` reads bodies through `response-body.ts`, below. Each of these three modules calls `createAuthFetchers(ErrorCtor, authFetch)` and gets back the set bound to its own error class. Every REST client's error class extends `OsnApiError` and carries the response's HTTP `status` (`0` when no response arrived) and the server's `error` `code`, and a success whose body is not JSON throws rather than resolving `null`. A rejection of `authFetch` about the session (`AuthExpiredError`, `TokenRefreshError`, `ActiveProfileResetError`, `StorageError`), or the caller's own abort, reaches the caller unchanged; any other rejection becomes the client's error at status `0`. `StepUpClient` also ends each call still waiting after `STEP_UP_DEADLINE_MS` (15 s in the foreground) as a `StepUpError` at status `0`, through `withDeadline` in `auth-fetch.ts` ([[step-up#Request deadline]]). `ProfileManagementError`, which `OsnAuthService`'s profile calls fail with, is an Effect tagged error, not an `OsnApiError`: it carries `status` and `code` as optional fields, and neither when the call failed before any request or when a success body failed to decode. `OrgDetailPage` reads `OrgClientError`'s `status` to tell a missing organisation (`404`) and a roster a non-member may not read (`403`) from any other failure. `auth-fetch.ts` and `response-body.ts` are internal: `index.ts` exports neither. Their requests say `credentials: "same-origin"`: `authFetch` defaults to `"include"`, and these routes read no cookie, so the session cookie stays off them.

Each client calls `createAuthFetchers` **inside** its `create*Client` factory, not at module scope. This is load-bearing for bundle size, not style. A top-level call is a statement a bundler cannot drop, so it pinned all three modules into the entry chunk of every app importing the barrel — `musubi/social` paid about 0.9 KB gzipped on first paint. A `/* @__PURE__ */` annotation does **not** rescue it: neither esbuild nor rolldown will remove a declarator whose binding is a destructuring pattern. Keep the call inside the factory.

Two more module boundaries in `@osn/client` exist for the same reason, since rolldown splits chunks by module. `OsnApiError`, the base every REST client's error extends, lives in `api-error.ts`, which imports nothing: in `errors.ts`, beside the Effect tagged errors, it would pull Effect into every client module and split a new shared chunk onto first paint (about 1.5 KB gzipped). `safeJson` and `errorCode` live in `response-body.ts`, so `service.ts`, which every app loads at start, reads a response body without pulling the rest of `auth-fetch.ts` into the entry chunk.

*Measured 2026-11-07 — `bunx --bun vite build` in `musubi/social`, gzip of the entry chunk plus every chunk it imports statically: 49,903 bytes with no `OsnApiError`; 51,952 with it in `errors.ts` and `safeJson` in `auth-fetch.ts`; 50,441 with `api-error.ts` alone; 50,059 with both modules.*

*Re-measured 2026-11-07 — the same build, with `main` at `98a302733`; the entry chunk imports no other chunk, and Node's `zlib.gzipSync` at its default level gives 50,405 bytes with `osn/client` and `osn/auth-ui` checked out from `98a302733` (no `OsnApiError`) and 50,589 with both modules.*

The two delete shapes are deliberately different and must not be merged. `graph.ts` uses `authDelete`, which parses and returns the JSON body; `organisations.ts` uses `authDeleteVoid`, which reads the body only on the error path. Both sets of routes answer `200` with `{ ok: true }` — the difference is that `OrgClient` declares `deleteOrg` and `removeMember` as `Promise<void>`, so that client discards the body rather than there being no body to read.

## Page data

The data pages' rows go through one cache, `src/lib/page-cache.ts` (search, the shell's prompts and the bare routes read on their own); how it is keyed, cleared and read is in [[frontend-patterns#Page data: one cache, keyed by the session]]. A page seen before draws its last rows at once and reads them again behind them; a first load draws as many placeholders as that page last landed, one when nothing is known, and Connected apps draws each one at its row's height, since a row with a removal link is taller, or, for an account with several profiles, each profile's heading over one block (`DESIGN.md` §Empty states and failed loads). The queries are in `src/lib/page-data.ts`:

| Query | Page | Read |
|---|---|---|
| `connectionsList`, `pendingRequests`, `sentRequests`, `blockedProfiles` | Connections, one per tab, read only while its tab is shown | `GET /graph/connections`, `/graph/connections/pending`, `/graph/connections/sent`, `/graph/blocks` |
| `suggestions` | Discover | `GET /recommendations/connections?limit=20` |
| `myOrganisations` | Organisations, and the invites and ownership offers waiting for the profile | `GET /organisations` |
| `organisationDetail`, `organisationMembers` | An organisation, by handle, with the reader's standing in it (`caller`) and, for its owner alone, the standing ownership offer (`offer`); its roster | `GET /organisations/:handle`, `/organisations/:handle/members` |
| `connectedApps` | Settings' Connected apps | `GET /oidc/connections` |
| `passkeyList`, `authenticatorStatus`, `recoveryCodesStatus`, `sessionList` (`src/lib/security-data.ts`) | Settings' Security, all four on the one tab | `GET /passkeys`, `/totp/status`, `/recovery/status`, `/sessions` |

The data routes' `preload`s (`App.tsx`) call a function each page module exports (`preloadConnections`, `preloadDiscover`, `preloadOrganisations`, `preloadOrganisation`), through the same `import()` as the page, so the entry chunk gains no import site. The shell names a query without loading it: search marks pages stale with `invalidatePages` and the names in `src/lib/page-names.ts`, and `PageCacheScope` mounts inside the lazy `ShellNotices`.

*Measured 2026-11-14 — `bunx --bun vite build` in `musubi/social`, gzip -9 of the entry chunk and every chunk it imports statically: 56,294 bytes in one file on `main` at `90cfe9315`, 56,499 in one file with the page cache. With `page-data` imported from `App.tsx` and `PageCacheScope` mounted from it, the entry split into four files, 58,879.*

What each mutation writes, with the scope mark taken before its request:

| Where | Mutation | Cache |
|---|---|---|
| Connections | remove, accept, decline, cancel, unblock | the row taken off its tab's list, the list read again (not after unblock, whose answer leaves nothing to learn); accept also marks All stale; every one marks Discover's suggestions stale |
| Settings' profile head | rename (the display name) | nothing of its own: `updateProfile` writes osn-api's answer into the provider's profile list, so the head, the account menu and Settings' profiles show the new name at once. An organisation's roster cached with the person's row shows the old name until it reads again, as it does whenever it is shown |
| Discover | connect | the card taken off (osn-api suggests nobody with a request in flight), the suggestions read again, Sent marked stale |
| Search (rail and `/search`) | connect, accept | Sent, or Pending and All, and the suggestions marked stale |
| Organisations | create | the answer appended, the list read again, suggestions stale |
| An organisation | rename | its entry and its row in the list rewritten; the list reads itself again when next shown |
| An organisation | delete | its entry and roster forgotten, so a stale link is a first load that answers "not found"; its row taken off the list |
| Organisations | join, accept an ownership offer | the card taken off, the list read again; the organisation's entry and roster and the suggestions marked stale |
| Organisations | decline | the card taken off |
| Organisations | join, accept or decline an invite already gone (404) | the card taken off, the list read again |
| An organisation | remove member | the row taken off, and any standing offer to them; suggestions stale |
| An organisation | leave | its entry and roster forgotten, its row taken off the list and the list read again, suggestions stale |
| An organisation | hand over | the offer osn-api answers with written into the entry before the sheet closes, so the offer card and the hidden Hand over arrive with the toast; a 404 marks the roster stale, a 403 or 409 the entry |
| An organisation | withdraw an offer | the offer taken off the entry; a 404 marks the entry and roster stale, since the recipient may have answered |
| Connected apps | revoke | the list read again, Revoke busy until it lands |
| Security | rename or remove a passkey | its outcome written at once (the name sent, the row gone), then the three factor reads read again, and the sessions too, since adding or removing a passkey signs every other device out (`alsoChanges`) |
| Security | add a passkey, add or remove the authenticator, generate recovery codes | that read forgotten at once (its placeholder, never the rows before), then the three factor reads read again, and after a passkey's write the sessions; an authenticator's confirm, which runs no step-up of its own, reads only the authenticator |
| Security | a write the server refused (400–499), an enrolment started, a passkey add that ends before its last call | the rows kept on the screen that wrote, the three factor reads read again: the step-up before each moved a factor's "Last used" (and after a passkey's write, the sessions). osn-api answers 400 for an error it does not recognise, which can follow a write that landed, so the tab gone when the write ends, or left while that read is out, forgets the rows |
| Security | sign out one device | the row taken off at once when the list on screen still holds its id, else the list forgotten; then the sessions read again, and nothing else (no step-up ran) |
| Security | sign out every other device | only the rows marked as this device kept, or the list forgotten when none is marked; then the sessions read again |
| Security | change the account's email | the sessions and the passkeys read again behind the rows on screen: the change signs every other device out, and a passkey step-up moves its "Last used". The new address goes to `SettingsPage`, which shows it on the Account tab for the session it was made under; that session's token names the old one |

Row actions wait for a read of their list that is out, and act only on a row still there (`src/lib/row-actions.ts`).

The Security tab's four list views are `@osn/auth-ui`'s, so they take their reads as a `SettingsRead` (`osn/auth-ui/src/settings-read.ts`), which `useSettingsRead` builds from a query in `SecuritySection`. Each write tells its read how it ended (`WriteEnd`): an exact outcome, `"unchanged"`, or `"unknown"`, whose rows are forgotten; a write that settles after the session changed (a profile switch keeps the tab mounted) is always `"unknown"` and never writes its outcome into the new session's rows. Anything the views act on while a read is out — Remove, Save, the authenticator's Add and Remove, Generate — is busy from the press ("Checking…"), waits for the read, and acts only on what it answers; a session's Sign out does not wait, since a session's id changes each time its device renews and osn-api finds the device by the handle pressed ([[sessions#UI]]). `ChangeEmailForm`, the fifth view, reads nothing through the cache. None of the four reads takes a step-up token, so nothing cached outlives or needs one, and the authenticator's setup key and new recovery codes are write answers that never reach the cache. `tests/components/SecurityCache.dom.test.tsx` holds each way the tab can show a row a write may have changed; `tests/components/SecurityCacheScope.browser.test.tsx` holds, through the real `AuthProvider` with the tab mounted throughout, that no session sees the Security rows of the one before it, and that a write which settles after its account has gone writes nothing into the next. `musubi-passkey` comes back to the tab with its reads held and finds the rows, this device's among them, in the first frame that draws it, renames the passkey and comes back with the read again held to find only the new name, and finds a first load after signing in again; there it signs the other device out from its row, then every other device through the confirm sheet. `tests/lib/page-cache.dom.test.tsx` holds each way the cache can fail; `tests/components/PageCacheScope.dom.test.tsx` holds, through the real `AuthProvider` (with a fake runtime, hence `effect` among the dev dependencies), that a profile switch, a sign-out then another account, and a session end then another account each show none of the rows before; `tests/components/PlaceholderRows.browser.test.tsx` holds the placeholder count. `musubi-org-detail` hovers Discover and finds its suggestions read before the click, comes back to the organisations list with its read held and finds the renamed row drawn and no placeholder, and finds a deleted organisation's stale link drawing one.

## Dev

```bash
bun run dev:social             # starts @musubi/social + @osn/api together
bun run --cwd musubi/social dev   # social only (:1422)
```

Environment variables (all prefixed `VITE_`):

- `VITE_OSN_ISSUER_URL` — defaults to `http://localhost:4000`
- `VITE_OSN_CLIENT_ID` — defaults to `social`

## Deployment

Served at the apex **`https://musubi.social`**. The `sites` job in
`.github/workflows/production-release.yml` builds it, and the musubi stack deploys that
build to the **`osn-social`** Worker, which is `worker` in
`shared/infra/src/production-sites.ts` and serves the apex since release 42817386650
(2026-11-10); the `osn-social` Pages project it moved from is deleted
([[production-deploy]] §5.7). `record-osn-social` records each production
deploy whose smoke check passed. On dev the musubi stack serves it as the
`osn-social-dev` Worker, with static assets, on `musubi.<DEV_DOMAIN>`: `deploy.yml`'s
musubi stack job builds and deploys it on every merge to `main` that touches it,
and `deploy-osn-social-dev` records the deploy once its smoke check passes. The
Worker serves deep links through its single-page not-found handling, not the
`_redirects` file Pages reads ([[infrastructure-as-code#Sites]]). See
[[production-deploy]] and [[dev-environment]].

The Worker signs people in only on the apex: the session cookie is host-only on
`id.musubi.social`, and osn-api's CORS and WebAuthn accept only `https://musubi.social`,
an origin, not the server behind it ([[infrastructure-as-code#Production sites]]). Its
smoke check asks static paths alone:
`/`, a deep link, and `/.well-known/apple-app-site-association`, which must come back
as `application/json`. That file sits in a dot-directory, so the release's build
artifact keeps hidden files; without it iOS stops offering the app's passkeys on the
site's host.

The host is not cosmetic, on two counts.

**Cookies.** `@musubi/social` serves `/authorize`, the OIDC consent screen, and
that page only works under the **same registrable domain as osn-api**: the
`__Host-osn_session` cookie and the per-request binding cookie
`__Host-osn_oar_<12hex>` are host-bound to `id.musubi.social` and `SameSite=Lax`,
so they ride along on credentialed fetches from `musubi.social` but not from a
`*.pages.dev` host. The apex is therefore in both osn-api allowlists —
`OSN_ORIGIN` (it runs passkey ceremonies) and `OSN_CORS_ORIGIN` (every call it
makes is cross-origin). See [[authorize-ui]] and [[oidc-provider]].

**The RP ID.** `OSN_RP_ID` is the registrable apex `musubi.social`, so this app is
the one surface that can run a WebAuthn ceremony — a ceremony is only legal on
an origin same-site with the RP ID. Putting the app on `id.musubi.social` instead
would have barred the apex from ever running one. The apex also covers every
future `*.musubi.social` surface with a single credential.

- `VITE_OSN_ISSUER_URL` is baked in **at build time** (`https://id.musubi.social`
  in the release's `sites` job). Unset, the bundle dials `http://localhost:4000` and the
  deployed app calls the visitor's own machine.
- `public/_redirects` rewrites every path to `index.html` (200) so client-side
  routes deep-link on Pages (the Worker serves them through its single-page fallback); `public/_headers` ships the framing denial, and the build
  adds the script and connection rules to it ([[#Response headers]]).
- The musubi stack attached the apex to the Worker on deploy, once the owner had taken
  it off the Pages project — see [[production-deploy]] §5.4.
- **No feature-branch preview.** `deploy-osn-social-preview.yml` (project
  `osn-social-preview`) was removed on 2026-07-27. A `*.pages.dev` preview could
  never sign anyone in — the RP ID is `musubi.social` and the `__Host-` session
  and OIDC binding cookies are host-bound to `id.musubi.social` — so it could
  only be looked at, while still spending a prod-scoped Cloudflare token on every
  branch push (the open S-M `preview-ci-prod-token` finding). Review social
  changes locally with `bun run dev:osn`. If one is ever reinstated it must
  target its own project, never `osn-social`, whose production deployment serves
  a live hostname.

The move from `id.cireweddings.com` happened 2026-07-27 — see
[[musubi-identity-migration]].

## Auth

Uses `AuthProvider` from `@osn/client/solid` with the standard OSN passkey-primary login model — see [[passkey-primary]]. `src/lib/auth.ts` builds the page's one auth runtime, `osnAuth`; every provider (the shell's, and the consent screen's sign-in and deletion-screen islands) takes it, and every authenticated client in `src/lib/authClients.ts` and `src/lib/api.ts` is built with its `authFetch`, so no component holds or sends a token. Access tokens live only in the page's memory, and storage holds no token at all ([[identity-model#Client Storage Model]]); the refresh token lives in an HttpOnly cookie, and a reload gets its token from it. `authFetch` renews the token before it expires and on a 401, and a refused renewal signs the page out — see [[sessions#Renewal in the browser]]. The page says so: the runtime tells `onSessionChange` listeners the session `ended`, and `ShellNotices` shows "You've been signed out." with a Sign in button that opens the sign-in dialog — once, however many requests failed, and cleared by the next session. Another tab's sign-out, or a sign-in to another account there, ends this tab's session the same way, so every other open tab says it too. A log out from this tab, and a cold load with no session, show nothing. The notice opens the sign-in dialog through `useShellDialogs()` (`src/components/ShellDialogs.tsx`), the one the shell's own buttons open. Resources key on the `session()` object, which a renewal does not replace, so a renewal refetches nothing. A "Lost your passkey?" link routes to the recovery-code login form.

### Where the WebAuthn runtime ships

`@osn/auth-ui`'s `SignIn` and `Register` import `startAuthentication` and
`startRegistration` from `@simplewebauthn/browser` themselves, and
`RecoveryLoginForm` imports `browserSupportsWebAuthn`. The views that run a
ceremony for a signed-in account (`StepUpDialog` and the views that open it),
and `RecoveryLoginForm`'s passkey enrolment, take a runner from the host
instead. This app passes three:

| Module | Ceremony | Reached from |
|---|---|---|
| `src/lib/webauthn-ceremony.ts` | assertion (step-up) | `SecurityEventsBannerMount`, `SecuritySection` |
| `src/lib/webauthn-registration.ts` | attestation (passkey enrolment) | `SecuritySection`, and the deferred wrapper below when its ceremony runs |
| `src/lib/webauthn-registration-deferred.ts` | attestation, importing `webauthn-registration.ts` only when the ceremony runs | `AuthDialogs`, `AuthorizeSignIn` (passed to `SignIn` for recovery enrolment) |

They are two modules, not one, because `SecurityEventsBannerMount` mounts on
every route a signed-in user opens (see [[#Account-health banners]]) while
`SecuritySection` loads only on the Security tab. A single module would drag
the enrolment code into the banner's chunk, and it would now do so for every
signed-in visitor rather than only the ones who opened Settings.

The source split alone does not hold through the bundler. `@simplewebauthn/browser`
exports both methods through one barrel (`esm/index.js`) and ships no
`"sideEffects": false`, so Rollup keeps that barrel — and therefore both methods
— alive in any chunk naming either one. `musubi/social/vite.config.ts` fixes both
halves: a build-only plugin marks the barrel `moduleSideEffects: false` (its body
is nothing but `export *` lines), and `manualChunks` puts each method file in its
own named chunk. A production build then emits `webauthn-authentication` and
`webauthn-registration` separately, and neither is in the entry bundle's eager
set. The barrel plugin sits in Vite's `plugins`, not in
`build.rollupOptions.plugins`: it must answer `resolveId` before Vite's own
`vite:resolve`, and a plugin in the Rollup options runs too late.

## Response headers

`musubi/social/public/_headers` is served on every path, by Pages and by the
musubi stack's Worker alike: `frame-ancestors 'none'` plus
`X-Frame-Options: DENY` (a consent screen must never be framed),
`X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`.
Two `Origin-Trial` lines enrol the sign-up form in Chrome's Email Verification
Protocol trial, one token for `musubi.social` and one for the dev host `musubi.<DEV_DOMAIN>`; each tier
sends both, and Chrome ignores the one for the other origin
([[email-verification-api#Our origin trial]]).

The build appends two directives to the Content-Security-Policy in `dist/_headers`
(`contentSecurityPolicy` in `musubi/social/vite.config.ts`), because both depend on
the build:

| Directive | Sources |
|---|---|
| `script-src` | `'self'`; a `sha256-` hash of each inline script in the built `index.html` (the theme script); `https://challenges.cloudflare.com` when the build carries `VITE_TURNSTILE_SITEKEY` |
| `connect-src` | `'self'` and the issuer origin from `VITE_OSN_ISSUER_URL` (`http://localhost:4000` when unset, as `src/lib/auth.ts` reads it) |

No `'unsafe-inline'`, no `'unsafe-eval'` and no `default-src`, so styles, images,
frames and navigation are as before: the policy limits where script comes from
and where `fetch`, XHR, WebSocket and `sendBeacon` go, and an injected script
can still send data off the page through an image, a frame or a navigation. An edit to either inline script changes its hash with
it. The build fails on an issuer URL that is not http(s), whose host is not a
plain DNS name, or that is plain http off this machine; on a bundle with no
script that calls the issuer the policy names; and on a committed `_headers`
that already sets `script-src` or `connect-src`. `tests/csp.test.ts` builds the
committed files for production and checks the whole policy; the E2E stack
serves the build with its headers, and every Musubi flow checks that no page
logged a refusal ([[testing-patterns#What one run does]]).

## Rate limits

Per-user limiters on the two recommendations endpoints, both fail-closed — 20 req/min for the suggestion fan-out, 60 req/min for search (typeahead fires once per debounced keystroke). A deployed osn-api runs them on its native `RL_USER_*` bindings; the budgets are `OSN_RATE_LIMITS` in `osn/api/src/routes/auth/limiters.ts`. See [[rate-limiting]].

## Testing

`musubi/social/tests/` covers the sidebar mount path under `AuthContext` and an in-memory router (`renderAt`) using `@tools/solid-testing` + `happy-dom` ([[testing-patterns#Solid component tests]]). The account menu's open-and-click paths run in the browser tier, in `tests/App.profiles.browser.test.tsx`, `tests/App.signed-in.browser.test.tsx` (choosing and switching a profile) and `tests/components/AccountMenu.browser.test.tsx`.

`tests/lib/search.dom.test.ts` drives `createSearchController` directly, covering three properties no component test can reach: it searches only while enabled (signed in) and never handles a token, the previous page stays on screen while the next loads, and disposal aborts the in-flight request.

`tests/components/GlobalSearch.dom.test.tsx` drives the rail combobox on fake timers: the debounce collapses a burst of keystrokes into one request, arrow keys move `aria-activedescendant` across both sections without moving focus, Enter activates the row, a failed search renders an error instead of spinning, and a failed connect does not flip the row to "Requested", says the refusal in the panel outside the listbox in the copy map's words, and drops it when the panel closes, a refusal that answers after it closed included. `tests/lib/search.dom.test.ts` checks, on the shared search controller, that a query that normalises to nothing never leaves the browser. One test asserts the ARIA invariant directly — **no option contains an operable control**. A pointer click is tested in Chromium instead (`tests/components/GlobalSearch.browser.test.tsx`), because happy-dom's synthetic click skips the press and the focus change that decide whether it lands: clicking an organisation opens it, clicking a person connects once and leaves focus in the field, and a click outside still closes the results.

`tests/App.browser.test.tsx` renders `Layout` signed out in Chromium: the page column and the wordmark stay put while the rail's chunk and the top bar's chunk land, an open sign-in dialog survives the 768px switch with what was typed in it, the sheet is as wide as a phone and the card 384px on desktop, and focus goes back to the shell's own Sign in button when the dialog closes, on either side of a switch; at 320px the signed-out top bar fits its three 40px controls. `tests/App.signed-in.browser.test.tsx` reads the account menu's profile rows at 1440 and 390 and switches through them, the rows held in both shells' menus while a switch runs. `tests/App.profiles.browser.test.tsx` adds a third profile from the account menu's "Add a profile" and presses its toast's "Switch to @handle" (in both shells' menus, focus back on the trigger when the sheet closes, the sheet gone when the session ends), reads the marks on Settings' rows ("Main profile" on the main one alone, whichever is in use, and on none while the list names none; "Active" on the one in use; no Delete on any row; both tags inside the card beside the longest name at 320, 390 and 1440 px), signs out from the account menu (the toast, and the shell's line when osn-api cannot be reached or the page cannot forget the session), holds an account at its profile cap (no "Add a profile" in either shell's menu or in Settings, the limit's line in their place, at caps other than five so the cap must be osn-api's; no add-a-profile card at a cap of one; Settings following a list that reaches the cap while it is open), holds Settings' display-name edit at 320, 390 and 1440 px (the longest name and handle inside the card, the field's 40px buttons below `md`, a refusal's line 8px under the field), and shoots Settings' profiles, the account menu and the create sheet at 320, 390 and 768 px, and the name's field and the saved name at 390 and 1440 px, into `e2e-artifacts/musubi-profiles/`, and the main profile's mark in Settings and in the menu at 320, 390 and 1440 px into `e2e-artifacts/main-profile-mark/`; `tests/components/ProfileHead.dom.test.tsx` holds the name's refusals (a server error, `429`, `400`: the line under the field, the server's text never shown, no toast), a name over 100 characters and an unchanged one, which send nothing, the field's focus and selection, the busy Save with Cancel held, Cancel and Escape, the hold while a switch runs, and no "Edit name" while the list does not hold the profile in use; `tests/App.profile-sheet-load-failure.browser.test.tsx` fails the sheet's chunk and reads the shell's line. `musubi-passkey` sets its account's cap to one, the profile it holds, under a list that still offers "Add a profile", and finds the create from the account menu's row refused in its sheet with "You've reached this account's limit of profiles.", the handle not marked wrong, and behind the open sheet, once the refusal has listed the profiles again, Settings' profiles reading "You've reached this account's limit of 1 profile." with no "Add a profile", shot into `screenshots/musubi-profile-cap/`; then sets the cap to two, adds the second profile from the same sheet, finds the menu at the cap (no add row, the limit's row in its place), and switches to the new profile and back from the rail's menu; on Settings' Profile tab it changes the display name and finds the new name in the card and the rail's menu with one `PATCH` and no list read again, shot into `screenshots/musubi-profile-name/`; on `/authorize` it goes from the chooser straight to Pulse as the second profile, and checks that the decision names that profile and that Pulse is on for it alone; then it takes a third-party app from the chooser to consent, back through Change to pick the other profile, and allows it. `tests/App.load-failure.browser.test.tsx`, `App.dialogs-load-failure.browser.test.tsx` and `App.phone-load-failure.browser.test.tsx` each fail one chunk at the network — the rail's, the shell dialogs', the phone shell's — and check that the page still renders. A shell's own chunk failing leaves its frame with the reload line; the dialogs' failing leaves the rail drawn with its Sign in and Create account held back in their place, the reload line above the page, and a page's signed-out note holding its Sign in back too, until a later load mounts the dialogs and both show, the note's once, outside its live region. `tests/pages/SettingsPage.recovery-codes.browser.test.tsx` walks the recovery codes on that tab with the shell's prompt beside it — the question before leaving them unsaved, the codes' lines, Copy, the warnings and the prompt; what it holds is its row in [[browser-tests]]. `tests/components/SecurityStepUp.browser.test.tsx` opens Settings' Security tab: the step-up sheet from "Add a passkey", the passkey rows against a nested `Card`, the recovery codes' well and the "Generate a new set?" sheet; what each case holds is its row in [[browser-tests]]. It shoots light and dark into `e2e-artifacts/musubi-settings/`. `tests/components/SearchPage.dom.test.tsx` covers the grouped page, and `tests/components/DiscoverPage.dom.test.tsx` the suggestion cards' reason line.

`tests/components/AuthorizePage.dom.test.tsx` drives the consent screen the same way, with the authorize client mocked and `location.assign` stubbed: a malformed request id never reaches the API, a 404 is terminal, the decision carries the chosen profile, `login_required` keeps the request alive, and `invalid_client` ends the flow naming the app. `tests/pages/AuthorizeChooser.dom.test.tsx` holds the chooser and the account screen: which screen shows and what is ticked for each kind of app, "Show other profiles", an answer sent with no consent screen, `consent_required`, and what another account starts afresh. `tests/pages/AuthorizeOwnApps.dom.test.tsx` holds what our own apps get after a sign-in or a keep with nothing to choose: the answer sent with no button drawn, every case where nothing is sent by itself, and where a failed or slow answer leaves the person. `tests/components/ConnectedAppsSection.dom.test.tsx` holds Settings' groups, each Revoke's name and request, and where focus goes when a row leaves; `tests/components/ConnectedAppsRevoke.dom.test.tsx` holds two revokes out at once, and focus that stays on another row.

The shell's notices and page boundary have no component test: the end-to-end
flow `tools/e2e/tests/flows/musubi-passkey.flow.ts` reaches each branch in
Chromium. It fails the profile list and reloads (the shell stays, "Your
profiles didn't load.", Try again lists once more), fails the connections list
(the boundary's line inside the shell, the nav leaves it, Try again recovers),
and checks the signed-out notice appears once after a refused renewal, opens
sign-in, and stays away on a cold load with no session. Each notice's ink is
read against its contract token at 390 and 1440 px in both schemes and shot
into `e2e-artifacts/screenshots/musubi-surfaces/` (`musubiNotice` in
`tests/support/musubi-surfaces.ts`).

The same flow reads the shared parts the forms draw, on steps it already takes
and with no sign-in of its own: the create-account dialog's plain `Field`
labels and the date of birth's hint, the sign-in dialog's label and its
standalone "Lost your passkey?" link, Continue busy while
`/login/passkey/begin` is held (focus kept, the orb drawn, shot under reduced
motion), `/authorize`'s "Create one" inside its sentence, Discover's "Search
for someone" inside its empty note, the authenticator setup's span labels, and
the contact address on `/privacy` and `/terms`, an inline link in the legal
prose. It holds Register's three calls, the step-up's begin (left
unanswered until the client's deadline, [[step-up#Request deadline]]), the
authenticator's confirm and a revoke of Pulse on Connected apps (turned on
for the second profile from `/authorize`'s chooser first, and found under that
profile's heading), reading
each button busy with Cancel disabled beside it, and Revoke 40px tall at
390px. `musubi-org-detail` reads the create-organisation dialog's plain labels
and the handle's hint, and holds the create's `POST`, the rename's `PATCH` and
a connection request from Discover and from `/search` long enough to read
Create ("Creating…"), Save ("Saving…") and each Connect ("Sending…") busy, not
disabled, with focus kept (`busyButtonHeld`), each Connect 40px tall at 390px.
`/search`'s Accept is read only in `SearchPage.dom.test.tsx`: no flow receives a
request. The rules they hold are in
[DESIGN.md](../../musubi/social/DESIGN.md) §Links, §Busy buttons and §Form
fields.

On Settings → Security it reads `@osn/auth-ui`'s panels against probes
(`securityPanelSurfaces` in `tests/support/musubi-surfaces.ts`): each panel
heading at the title step and weight; a passkey row as a nested `Card` (the
8px corner, 16px inside, the card's fill) with its meta line at the meta step
in the secondary ink; Rename and Remove 40px tall at 390 px; and the "Signing
in somewhere new?" summary taking Button's 2px focus ring from the keyboard.
The authenticator's removal goes through the step-up sheet, titled with the
app's name and with no browser `confirm()`; `removalSheetSurfaces` reads it
as a bottom sheet as wide as a 390 px screen and shoots it as
`totp-remove-sheet`. On `/authorize`, `authorizeSignInSurfaces` reads the
app's name at `text-display` and 500 over the sign-in panel's heading at
14px and 500, with no frame round the panel, and the flow then presses
"Create one" and finds Register's Cancel named "Sign in instead", which
brings sign-in back; `authorizeThirdPartySurfaces` reads the name breaking
anywhere, with the "Third-party app" chip and the domain on screen at 320 px.

Both flows also read what Musubi's contract block maps onto the shared
overlays and titles (§Typography, §Borders and §Motion there).
`musubi-passkey` opens the account menu from the rail at 1440 px and from the
top bar at 390 px and reads its separator as a 1px `--ui-hairline` fill with
no border, in both schemes; it holds the first frame of that menu and of the
create-account dialog's email popover, and the half-way frame of each
closing, and finds no transform. It holds the create-profile sheet (from
Settings' add-a-profile card), a sheet at 390 px, the same way and finds it
sliding: its own height below the bottom edge as it opens and part-way down
half-way out, at full opacity and unscaled; then drags it closed by its title
row. It
reads the sheet's title and the add-a-profile card's `CardTitle` against a
`text-title font-medium` probe, and the authenticator setup's first code box
("Code from the app Digit 1") at the probe's size at the flow's own width and
at 768 px, and at 16px at 390 px. It finds the top bar's account trigger by
its name ("Account menu, @handle"), and at 390 px reads every button and link
in the shell and each Settings tab as at least 40px tall, `@osn/auth-ui`'s
controls among them.
`musubi-org-detail` holds the create-organisation dialog's first frame and
reads the create and edit dialogs' titles the same way. Shots go to
`e2e-artifacts/screenshots/musubi-surfaces/` as `account-menu`,
`profile-sheet` and `profile-onboarding`, in both schemes. Pulse's menus,
which keep the contract's scale, are held by `pulse-event-rsvp`
(`pulse/DESIGN.md` §Motion).
