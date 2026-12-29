---
title: Authorize UI (OIDC consent screen)
description: Spec for the interaction surface behind /authorize — sign-in handoff, profile chooser, consent, and the login_required retry loop
tags: [app, identity, oidc, spec]
status: active
packages:
  - "@musubi/social"
related:
  - "[[oidc-provider]]"
  - "[[social]]"
  - "[[identity-model]]"
  - "[[passkey-primary]]"
  - "[[sessions]]"
  - "[[musubi-identity-migration]]"
last-reviewed: 2026-12-29
---

# Authorize UI — the OIDC consent screen

`/authorize` parks the request and redirects here; this page reads it back,
walks the user through sign-in / profile choice / consent, posts the
decision, and navigates to wherever the provider says. Every rule below is
enforced server-side as well, with test coverage in
`osn/api/tests/routes/oidc.test.ts`.

**Built 2026-07-26.** The page lives at `musubi/social/src/pages/AuthorizePage.tsx`
and talks to the provider through `createAuthorizeClient` in
`osn/client/src/authorize.ts`. Tests: `musubi/social/tests/components/AuthorizePage.dom.test.tsx`,
`musubi/social/tests/pages/AuthorizeChooser.dom.test.tsx` (the chooser and the
account screen), `musubi/social/tests/pages/AuthorizeScreens.browser.test.tsx`
(real presses on consent) and `osn/client/tests/authorize.test.ts`.

**Deployed 2026-07-26**, on `me.cireweddings.com` at first. **Moved to the
`musubi.social` apex 2026-07-27** with the rest of identity — see
[[musubi-identity-migration]]. `@musubi/social` has a Pages job in `production-release.yml`;
`OSN_AUTHORIZE_UI_URL` points at it.

## Where it lives

- **Route:** `/authorize` in `@musubi/social` (the identity-domain web app),
  served at `https://musubi.social/authorize`.
  In production the app must be served under the same registrable domain as
  osn-api (`musubi.social`) — the session cookie and the per-request binding
  cookie are both host-bound to `id.musubi.social` and flow on same-site fetches
  with `credentials: "include"`. The apex is therefore in `OSN_CORS_ORIGIN`
  (every call it makes is cross-origin) and in `OSN_ORIGIN` (it runs the
  passkey ceremony). It is also the WebAuthn RP ID, which is what makes that
  ceremony legal at all.
- **Config:** `OSN_AUTHORIZE_UI_URL` on osn-api
  (`[env.production].vars`). Unset, the provider falls back to `/authorize`
  on the **first** `OSN_ORIGIN`. That happens to be the right host now, but
  the fallback silently follows list order, so this one is set explicitly.
- The page is a plain top-level document — never an iframe (the provider's
  cookies are `SameSite=Lax`, and framing a consent screen is clickjacking
  bait; ship `frame-ancestors 'none'` in the page's CSP).

## What arrives in the URL

`?request=oar_<12hex>&reason=login|select_account|consent|create`

That is all. The OAuth parameters (client, scopes, redirect URI, state)
are parked server-side; the page cannot see or alter them — a tampered
address bar cannot widen what the user approves. `reason` is a rendering
hint only; the server re-derives every requirement at decision time, so
the page may treat it as advisory.

The browser also already holds the **binding cookie** for this request id
(`__Host-osn_oar_<12hex>`, HttpOnly, 600 s) — set by the `/authorize`
redirect that brought the user here. The page never reads or writes it;
it just must make all API calls same-origin with credentials so it rides
along. If the user opens the link in a *different* browser, every call
404s — render the "start over at the app you came from" state.

## API contract

| Call | When | Notes |
|---|---|---|
| `GET /authorize/context?request=<id>` | On load, and again after any sign-in, keep or sign-out | Returns `{ client: { clientId, name, logoUrl, firstParty, redirectDomain }, scopes: string[], signedIn: boolean, pendingDeletion: boolean, profiles: PublicProfile[], linkedProfileIds: string[], mainProfileId: string \| null, chooseProfile: boolean, readyProfileIds: string[] }`. `pendingDeletion` is true while the signed-in account's deletion is pending: show the deletion screen (state 9) and ignore `profiles`. `linkedProfileIds` is every profile that has the app on, the main one first, and empty while none does or the account's deletion is pending. `mainProfileId` is the account's main profile. `chooseProfile` says the person must choose one: true for an account of several profiles when the app is on for none or for two or more, or when the app sent `select_account` or `consent`. `readyProfileIds` is the profiles osn-api will answer for with no consent screen ([[oidc-provider#Answering without a consent screen]]). The page follows both and works neither out: a server that sends neither reads as "choose" and "none ready", which is one screen more and never one fewer. For Cire, which a person signs in to as their main profile, `profiles` holds the main one alone, so there is nothing to choose. 404 ⇒ expired (10 min TTL), consumed, or wrong browser. |
| `POST /authorize/decision` `{ requestId, profileId, approved, consentShown }` | On Allow (`consentShown: true`), on Continue from the chooser or the account screen for a ready profile (`consentShown: false`), and by the page itself after a sign-in or a keep for one of our own apps with nothing to choose (`consentShown: false`, [[#One of our own apps with nothing to choose]]), always with `approved: true` | Success ⇒ `{ redirectTo }` — assign `window.location`. The request id is single-use on success. The route also takes `approved: false`, which the page does not send: a refusal there must first pass the request's freshness demand. |
| `POST /authorize/decline` `{ requestId }` | On every Cancel, signed in or out, and the deletion screen's Back to <app> | A refusal with no profile, no session read and no freshness demand: success ⇒ `{ redirectTo }` carrying `access_denied`. `400 invalid_request` ⇒ terminal, as for the decision. |
| Existing sign-in surface (`/passkey/login/*`, registration, recovery) | When `signedIn` is false or a fresh login is demanded | Reuse the `@osn/auth-ui` `<SignIn>`/`<Register>` components; no new auth UI. `AuthorizeSignIn` holds both and swaps between them — a "No account yet? Create one" link under sign-in, and Cancel back from registration. Without that second half, a relying party's "Create account" button would land on a screen demanding a passkey the visitor has not got. |

### Decision error handling — exhaustive

| Response | Meaning | UI behaviour |
|---|---|---|
| `400 { error: "login_required" }` | The flow demands a session **created after the request was parked** (`prompt=login`, or `max_age` exceeded — including ageing out while sitting on this screen). The parked request is **still alive**. | Show "Please sign in again to continue", run the sign-in ceremony, then POST the **same** requestId again. Do not restart the flow. |
| `400 { error: "invalid_request", error_description: "Unknown or expired request" }` | Expired (10 min), already consumed, or this browser doesn't hold the binding cookie. Deliberately indistinguishable. "Unknown profile" — the chosen profile deleted meanwhile — comes after the request is spent, so it is a used request too. | Terminal: "This request has already been used or has expired.", then "Go back to <app> and start again." and Go to Musubi. No retry button. |
| `401 { error: "unauthorized" }` | No session cookie at all. | Same as `login_required` but the sign-in is a first sign-in, not a re-auth. |
| `400 { error: "invalid_client" }` | Client disabled mid-flow. | Terminal error naming no client details beyond what context already showed. |
| `400 { error: "consent_required" }` | The page sent `consentShown: false` for a profile that needs a consent after all: the app was turned off for it since the context was read, say. The parked request is **still alive**. | Read the context again. While the chosen profile is still listed, show consent for it, whatever the new context calls ready, with "This app needs your OK first." in the notice slot, so the page cannot loop. When it is not listed, another account has signed in elsewhere: start afresh, with the "different account" notice. |
| `400 { error: "access_denied" }` | An approval from an account whose deletion is pending (asked for since the screen loaded). The parked request is **still alive**. | Read the context again, which shows the deletion screen. |
| `429` | Rate limited. | The copy map's sentence ("Too many attempts. Wait a while, then try again.") in the screen's notice slot; the button pressed is ready again. A Cancel's decline is answered the same way. |

## Screen states

Every screen that decides (3 to 6) is one layout (`musubi/social/DESIGN.md`
§Layout): the client card, its name the `h1`; the screen's own heading, an
`h2` through `@osn/auth-ui`'s `AuthHeader`; one notice slot directly above
the actions (`info` for "Please sign in again to continue.", "You signed
in as a different account…", "This app needs your OK first." and, on the way
to another account, "Sign in with the account you want to use.", `danger` for a failed decision or Cancel, the
copy map's sentence, which takes the slot over any guidance); and the actions
in one full-width column, Cancel last and `secondary`, one per screen.

**Every Cancel declines** (`POST /authorize/decline`): a refusal grants
nothing, so it needs no session and makes no freshness demand, and no screen
asks for a sign-in only to say no. While a call is out, the button that made it
is busy with its own words — Allow "Allowing…", Continue "Continuing…",
Cancel "Cancelling…" — and
every other action on the screen is disabled.

**Every screen names its tab** ("<title> · Musubi", `usePageTitle`): loading
"Checking this request" or, while it signs someone in to one of our own apps,
"Signing you in", load error "Could not load this request", signed out
"Sign in" or, on the sign-up half, "Create your account", account "Choose an
account", chooser "Choose a profile", consent "Review access", deletion "Your
account is set to be deleted", redirecting "Taking you back", ended "Request
ended". No title names the app: the client chose those words, and the `h1`
carries them.

**Under every screen**, 40px down, "Terms" and "Privacy" link the legal
pages, each opening a tab of its own (`noopener noreferrer`), so the request
keeps its place and its address stays off the request for the page.

1. **Loading** — "Checking this request…" while the context loads. Once the
   page knows the request is one of our own apps', the app's logo and name stand
   above the words, here and on Redirecting. After a sign-in or a pressed Keep
   on this page for one of them, the words are "Signing you in…", with the orb
   above the name ([[#One of our own apps with nothing to choose]]).
   404 ⇒ *Ended* state.
2. **Load error** — a context read that fails without ending the request (a
   429, a dropped connection): "Could not load this request", the copy map's
   sentence for the failure (`describeAuthError` — never the error's own
   text), and **Try again**, which reads the context again.
3. **Signed out** (`signedIn: false`, or arrived with `reason=login` or
   `reason=create`) —
   render the client card (name + logo + "wants to use your Musubi
   account"; the name at `text-display`) above the standard `<SignIn>`
   component, unframed (`host="page"`) and 24px under the card, with a
   register link. With `reason=create` the panel opens on `<Register>`
   instead, until a sign-in or registration has happened on this page
   (see below). `<Register>`'s Cancel reads "Sign in instead" here. On
   success, re-fetch context and continue; one of our own apps with nothing
   to choose is answered then
   ([[#One of our own apps with nothing to choose]]). A sign-in performed
   here creates a fresh session, which by construction satisfies
   `requireAuthAfter` — the retry loop needs no special casing.
   **Cancel**, 24px under the panel, declines and returns the person to the
   app with `access_denied`. It shows on the sign-in half only: on the
   sign-up half `<Register>`'s own "Sign in instead" leads back to it, and
   `<Register>` keeps its way out disabled while it sends or waits, which a
   page button could not follow. It is hidden while a recovery session is
   held, which leaving would lose, and on the way to another account, where
   Back is the way out. While the decline is out the panel is `inert`. A
   decline that leaves ends a recovery link's wait the tab holds, as the
   recovery view's own Back does, and ends it again as the page leaves
   (`pagehide`), since a recovery send still out writes its wait late.
   `<SignIn>` reports no busy state, so Cancel stays live while sign-in's own
   calls run (a passkey begin, a recovery send); pressed then, it leaves
   without waiting for that call, and the tab keeps no recovery wait.
4. **Account** (one listed profile, signed in, and either
   `reason=select_account` with no sign-in made on this page yet, or one of our
   own apps whose answer the page did not get through by itself) — the client
   card, then "Signed in as" with the profile (avatar, display name, handle) in a bordered row. Buttons:
   **Continue**, **Use another account**, **Cancel** (a decline). Shown for
   first-party clients too, Cire among them. Continue answers the app when the
   profile is in `readyProfileIds`, and leads to consent (state 6) when it is
   not. Use another account opens the sign-in panel with a **Back** button,
   and the notice slot above the panel says "Sign in with the account you want
   to use."; a sign-in there is itself the choice of account, so
   `select_account` does not bring the account screen back after it. Back reads
   the context again and starts afresh.
5. **Chooser** (two or more profiles, and `chooseProfile` with nothing chosen
   yet; or Change on consent; or, as in state 4, an answer the page did not get
   through by itself, the app's one profile ticked) — the client card, "Choose a
   profile", and a radio per profile (`ProfileChoice`: avatar, display name, handle, and "Main
   profile" on the main one), with state 4's three buttons. It comes before
   states 4 and 6.
   - **Listed:** every profile, when the app is on for none or one. With two or
     more on, those alone, the main one first, then **Show other profiles**,
     which puts the rest under them, chooses nothing and moves focus to the
     first one added. There is no such button when none is left, and the rest
     show from the start when the choice in force is one of them. A row once
     listed stays listed as the choice moves.
   - **Ticked to start:** the choice in force, when Change reopens the
     chooser; else the one profile the app is on for; else, with none on, the
     main one for a first-party app and none for a third-party one. With two
     or more on, none. Continue is disabled while none is ticked: another
     company's app learns a profile only by that choice.
   - **Continue** answers the app when the profile is in `readyProfileIds`
     (`consentShown: false`), and stays on the chooser, busy, until the app is
     reached. Otherwise, and always when Change opened the chooser, it fixes
     the profile and goes to consent. Choosing moves the radio only (an arrow
     key chooses as it moves).
   - **The words** say what the client will know (`PickSays` and the caption
     under the list, `AuthorizePage.tsx`). With none or one on, the line over
     the list reads "<app> will see the profile you pick, and only that one.";
     with two or more, "<app> will sign you in as the profile you pick.".
     Under the list, with one: "<app> already knows one of these profiles.
     Picking a different one looks like a different person to it.", since
     switching changes the pairwise `sub` the client sees; with two or more:
     "<app> already knows more than one of these profiles, and may be able to
     tell they are yours.", and, only while one it does not know is listed,
     "Picking one it doesn't know adds another."

   osn-api sends `select_account` for a first-party app that two profiles
   could use and none has on, and for any app two or more have on
   ([[oidc-provider#`prompt` handling]]). A choice made for one account never
   stands for another: a sign-in that lands as a different account starts the
   chooser afresh on that account's own profiles.
6. **Consent** — for a third-party app, and for one of our own that sent
   `prompt=consent`, that osn-api wants a consent for (`consent_required`), or
   that a session already there brings here with nothing to choose:
   - Client identity: `name`, `logoUrl` (render as `<img src>` ONLY —
     never interpolate into markup; treat the URL as untrusted even
     though registration now pins it to https).
   - Under the name, the line that tells a real client from a look-alike:
     a first-party client shows "Verified by Musubi" in success ink; a
     third-party one shows a "Third-party app" pill and "sends you to
     <`redirectDomain`>", the host the code will be delivered to.
   - Scope list, humanised: `openid` → "Confirm who you are",
     `profile` → "See your profile (name, handle, picture)", `email` →
     "See your email address" with the explicit warning that email is
     account-level and shared across apps (the one claim pairwise
     subjects cannot protect).
   - The chosen profile in a bordered row, with **Change** to the chooser
     when there are several, and "Main profile" on the main one then. Allow is offered
     only while that row is on screen, so the profile it posts is the one the
     person sees.
   - Buttons: **Allow** (primary) over **Cancel** (secondary), and under them
     "You can undo this later in your Musubi settings." Where Continue led
     here, the two take a mouse or a finger once consent has been on screen
     for a moment (`CONSENT_READ_MS`, 500 ms), so the second press of a double
     click on Continue answers nothing. Until then the actions are
     `pointer-events-none`: they look as they always do, a key and a screen
     reader's press work at once, and a test's own click waits for them by
     itself. As the page's first screen, after a sign-in or after a keep,
     consent takes a press at once. Allow reads
     "Allowing…" while its decision is out. Cancel declines — the relying
     party gets `access_denied`; it must NOT just close the tab, or the
     request lingers for its TTL.
7. **Redirecting** — "Taking you back…" after an approval or a Cancel, while the
   page assigns `redirectTo`. Show nothing clickable; the request cannot
   be answered again (single-use).
8. **Ended** — terminal: a card with one heading, then "Go back to <app> and
   start again." with the app's name if context was ever loaded, else "Go
   back to the app you came from and start again.", then **Go to Musubi**, a
   link to the app's home. No retry: nothing revives the request, and the
   app it came from is not the page's to link. The heading says which ending:
   - "This request has already been used or has expired." — expired,
     consumed, or opened in a different browser, whether the context read,
     Allow or a Cancel found it so. One sentence, defined once
     (`USED_OR_EXPIRED` in `AuthorizePage.tsx`). Read again after a keep on
     the deletion screen, the line under it opens "Your account is back."
   - "Your account is back, but this sign-in can't carry on." — read again
     after a keep, the request still says `pendingDeletion` (the deletion's
     status and the account disagree); the page stops rather than show the
     deletion screen again.
   - "This app is no longer able to sign you in." — `invalid_client`.
   - "This sign-in link is not valid." — the URL carries no well-formed
     `request`.
   - "This app keeps asking for a newer sign-in than we can provide." —
     Allow still answered `login_required` after two fresh sign-ins on this
     page, so the page stops rather than ask for a third.
9. **Deletion screen** (signed in, `pendingDeletion: true`, after any fresh
   sign-in the request demands) — the client card, then 24px under it the
   account-deletion window as a card (`DeletionWindow` with `app`, in the
   lazy `AuthorizeDeletionWindow` island, which mounts its own
   `AuthProvider` and lists no profiles with it): its heading an `h2` under the app's `h1`, the day the
   account is deleted, "Before that day, you can keep it…", then "You're not
   signed in to <app>. Keep your account to carry on signing in.", and
   **Keep my account**, **Download my data**, **Back to <app>** ("Taking you
   back…" while it leaves) and **Sign out**. Back declines; too late to
   keep, it offers Back and Sign out. A keep (or a status read that finds
   nothing pending) renews the session and reads the context again, for the
   same request. That leads to the chooser (state 5) where the context says to
   choose; to the app itself where it is one of our own with nothing to choose
   and the person pressed Keep, or to state 4 or 5 where the status read found
   it kept elsewhere; and to consent (state 6) otherwise. Expired by then,
   state 8 says the account is back. Sign out, or the session ending, reads the
   context again, which offers sign-in (state 3). If the island's code fails
   to load, the card shows its heading, the failed-load line and Back to
   <app>. Nothing of consent shows,
   and no code goes to the app, while the deletion is pending
   ([[account-deletion#Signing in to an app during the window]]).

First-party clients reach this page on `prompt=select_account`,
`prompt=login`, `prompt=create` or `prompt=consent`, when the account has
several profiles and the app is on for none or for two or more of them, or
when the account's deletion is pending; otherwise the provider answers them
without a screen. A browser with no session reaches it on any request. Continue
on the chooser or the account screen then answers a first-party client at once,
unless it sent `prompt=consent`. The provider parks `select_account` before both the
stored-consent and the first-party short-cuts, so the account screen or the
chooser shows to a signed-in person even when consent is on record (pinned in
`osn/api/tests/routes/oidc.test.ts`).

### One of our own apps with nothing to choose

osn-api signs a signed-in person in to a first-party app with no screen when the
account has one profile or the app is on for exactly one. The page does the same
for a person who signs in, signs up or presses Keep my account on it: it reads
the context again and answers at once (`consentShown: false`), with the 64px
orb and the app's name over "Signing you in…", then "Taking you back…", on
screen from the sign-in until the tab leaves (`answerOwnApp` and `Splash`,
`AuthorizePage.tsx`; `SplashOrb.tsx`).
The profile is the one the app is on for, else the only one listed, and only when
the context lists it in `readyProfileIds` with `chooseProfile` false
(`ownAppProfileId`). For Cire, whose context lists the main profile alone, that is
every sign-in but one with `prompt=consent`.

After such a sign-in or keep, consent never shows for the app: what the page
does not answer by itself lands on the account screen, or the chooser with the
app's one profile ticked, both with Continue. It shows consent only when
osn-api asks for one, or when the context contradicts itself (a profile added
between its two reads). The page does not answer by itself when:

- **the person refused the app**, by Cancel or by Back to <app> on the deletion
  screen, whether that decline is still out or failed. No held answer is
  replayed then either, for any app. Only Continue, Allow or Use another account
  takes the refusal back (`declinePressed`); a sign-in or Keep my account does
  not.
- **another profile is ticked** on the chooser a failed answer led to, or Change
  had opened the chooser.
- **`select_account` came with a session, and the person pressed Keep**: nobody
  has said which account yet. A sign-in on the page says it, so a signed-out
  person sent with `select_account` goes straight in.
- **nothing was pressed**: the deletion screen found the account kept elsewhere
  (`onKept(false)`).
- **another account is wanted**: a Keep that lands once Use another account, or
  "Please sign in again", has opened the sign-in panel leaves the panel as it is.
- **the read after the sign-in failed**, and Try again got it.

The orb and "Signing you in…" belong to that sign-in alone. They stay through the
read that follows an answer osn-api refuses, so the name keeps its place, and the
orb stays while the words turn to "Taking you back…". They do not show for
another company's app, once the person has refused the app, after Sign out on the
deletion screen, or on the way back after Cancel, Allow or Continue, unless a
fresh sign-in on the page repeats that Allow or Continue. Nor do they show where
the page knows before its read that a question comes next: after a Keep when the
app asked which account, or when a profile already chosen is waiting to be
allowed. Otherwise it cannot know before the read lands that the chooser, the
account screen or the deletion screen comes next, so they show for the length of
that read too. The orb is asked for while the sign-in form is on screen, by the
buttons there that take `busy`, Cancel among them
([[component-library#The orb chunk]]); its 64px box holds its room if it is late
or never comes (`tests/pages/AuthorizeSplash*.test.tsx`).

The splash has no button, since no choice can be made while an answer is out. It
holds for a slow answer too, which has no deadline of its own (below), and for one
repeated after a fresh sign-in, an Allow included. What follows an answer that
fails depends on why. One that could not be sent takes the splash away for the
screen it was given on, which says why: the account screen or the chooser with
Continue, or consent for a repeated Allow. One osn-api refuses leads to what the
refusal asks for: consent (`consent_required`), the sign-in panel
(`login_required`), the deletion screen (`access_denied`, a deletion pending) or
the ended card.

## When osn-api cannot hand the request over

A request osn-api cannot trust enough to park — an unknown `client_id`, an
unregistered `redirect_uri`, a rate limit — never reaches this page: osn-api
renders its own page on its own origin ([[oidc-provider#What the rules actually protect]]).
It copies this page's ended card in Musubi's colours and type, so a
person sent there by a broken app sees the same product: "Can't complete
sign-in", then the reason in words, never the error code, and the tab reads
"Can't complete sign-in · Musubi". It follows the system's light or dark,
dark when the system states neither; a theme chosen inside Musubi lives in
this origin's storage and cannot reach it. Unlike the ended card it has no
link: no "Go to Musubi" and no Terms and Privacy foot.

## Rules the page must not break

- **Never render OAuth parameters from its own URL** — it has none, keep
  it that way. Anything the page displays comes from `/authorize/context`.
- **Same-origin, credentialed fetches only** — the session and binding
  cookies are the security model.
- **`redirectTo` is opaque** — assign it verbatim. It was validated
  against the client's registered URIs server-side; the page must not
  "helpfully" parse or rewrite it.
- **No local persistence** of anything from context (no localStorage) —
  the request id in the URL plus server state is the entire session.
- **A denial is a decision** — every Cancel, and the deletion screen's Back
  to <app>, declines through `POST /authorize/decline`; none abandons.

## Build order (estimate: one focused PR)

1. ~~Route + loading/expired/signed-out states wired to `<SignIn>`~~ — done.
2. ~~Consent card + scope humanisation + decision POST + redirect~~ — done.
3. ~~Profile chooser~~ — done. It leads only when there is a real choice
   (state 5). Single-profile accounts never see it; on `select_account` they
   see the account screen instead.
4. ~~Set `OSN_AUTHORIZE_UI_URL` in prod vars~~ — done 2026-07-26, along
   with the `deploy-osn-social` Pages job; re-pointed at
   `https://musubi.social/authorize` on 2026-07-27. Smoke check still open: full
   authorize → consent → token round-trip against a self-registered client
   (`POST /oidc/clients` makes this testable without an operator). It needs
   the apex `musubi.social` serving `@musubi/social`, which the `osn-social`
   Worker does — see [[production-deploy]] §5.3 and [[musubi-identity-migration]].

### What the build settled

- The page is served on a bare layout — no sidebar, nothing to click but
  the decision itself — via a route allow-list in `musubi/social/src/App.tsx`.
- `invalid_client` arrives from the decision route as **401**, not 400
  (`set.status = oidc.code === "invalid_client" ? 401 : 400`). The client
  branches on the `error` code, never the status.
- `login_required` and `unauthorized` hold the user's answer, re-run
  `<SignIn>`, refetch context and replay the answer against the **same**
  request id. The held answer keeps its profile, its `consentShown` and the
  screen it came from, so a replay that fails leaves the person on that
  screen. Only `invalid_request` and `invalid_client` are terminal.
- **Every read of the context after the first is reconciled first**, in one
  place (`reread`). The browser's session can become another account's at any
  read: through a sign-in here, or one in another tab. So the page compares
  the context it had with the one that lands. A profile belongs to one
  account, so one in common means the same account, with a profile added or
  deleted since; none in common means another. The last context that landed is
  what it compares with, also after a read that failed. Another account
  starts the page afresh, so nothing one person chose or confirmed stands for
  the next, and the notice slot says "You signed in as a different account —
  check this before continuing." It says so only while someone is signed in
  with no deletion pending, and not after a sign-in with no answer held, where
  the person chose the account.
- Starting afresh is one function (`startAfresh`): it clears the choice, the
  tick, the profiles revealed, a chooser opened by Change, a confirmed account
  and a consent osn-api asked for. Another account, the end of a
  deletion-screen session and Back from the sign-in panel all call it.
- The held answer is replayed only for the same account, while it still lists
  the answer's profile. Otherwise one person's "Allow" could be spent by
  whoever signed in second. A context read that fails after a sign-in drops
  the answer too, without a word about accounts, since the page cannot tell. A
  Cancel that failed on "Please sign in again" drops it as well: the last thing
  the person said was no.
- **A sign-in can land after Back**: `<SignIn>` cannot recall a ceremony that
  is out. The session is the new account's by then, so the page reads the
  context again and reconciles it as above. While an answer is out it leaves
  that answer to finish.
- **The notice belongs to one screen.** Change clears it, as Continue, Use
  another account and Back do.
- **Signing in again is capped.** After `login_required` the page signs in
  again at most `MAX_REAUTH_ATTEMPTS` (2) times (`AuthorizePage.tsx`), then
  ends the flow. A relying party with a tiny `max_age` can make every replay
  fail the freshness check, and with no cap the person would repeat passkey
  ceremonies for ever.
- `reason=login` (the server's `prompt=login` / `max_age` path) puts the
  ceremony **before** the decision, even when the browser already has a
  session. The page tracks whether the ceremony happened *here*; a session
  the relying party has already rejected is not enough to show Allow.
- `reason=create` (the server's `prompt=create` path) behaves exactly the
  same way — a session created before the request was parked will not do —
  and additionally opens `AuthorizeSignIn` on its **registration** half
  instead of its sign-in one. That is the whole of the difference: one flow,
  a different first screen. The value is advisory copy; tampering with it
  widens nothing, because the server re-derives every requirement when the
  decision arrives.
- **`reason=create` leads with sign-up once, not every time.**
  The URL still says `create` after the account exists, so without a guard
  anything that returns the user to the sign-in screen — a `login_required`
  replay, a refused decision — would reopen "Create your Musubi account" at
  someone who had just made one, which reads as the flow having discarded the
  new account. `initialMode` is therefore gated on `signedInHere()`: once a
  ceremony has happened on this page, the way forward is signing in.
- **A registration that leaves no session is the same loop, one layer down.**
  The completing sign-up status poll (`POST /register/:requestId/status`)
  returns the refresh token *only* as a `Set-Cookie`, and the issuer is a
  different origin from this app — so `@osn/client`'s registration calls have
  to run `credentials: "include"` or the browser drops the cookie without a
  word. It did, until 2026-08-06:
  registration ended with an in-memory access token and no session, the
  context refetch reported `signedIn: false`, and a `prompt=create` journey
  landed back on the sign-up panel having apparently done nothing. Pinned by
  a test in `osn/client/tests/register.test.ts`.
- **"Use another account" signs in over the live session; it does not sign
  out first.** The new sign-in replaces the issuer's session cookie, so the
  context refetch and the decision both run as the new account; the request's
  binding cookie ties it to the browser, not to the account that parked it.
  The previous account's refresh session is left live server-side, and the
  whole browser, not only this request, is now signed in as the new account.
  Whether to call `POST /logout` before the switch is open:
  englishstreetventures/osn#1344.
- A failed context read that is not terminal — a 429, a dropped connection —
  gets its own screen with the copy map's sentence and a retry, not an
  endless spinner. A decision that fails without ending the request shows
  the same map's sentence on the screen it came from, as `@shared/ui`'s
  danger `Notice` (`size="inline"`, `alert`).
- The page runs **outside `AuthProvider`**. Mounting it calls `POST /token`,
  which *rotates* the refresh session, and then lists profiles the page never
  reads: `GET /authorize/context` already carries the session state and the
  profiles. `<SignIn>` needs the provider, so the provider moved into
  `AuthorizeSignIn`, a `lazy()` island that loads only when a ceremony is
  actually required, and mounts it with `listProfiles={false}`. The signed-in
  path — the common one — touches neither.
  Its registration half is a further chunk (`SignUp.tsx`), which the page
  fetches at once when it opens on registration.
- A logo URL from the client record is untrusted input: it is rendered as
  an `<img src>` through `safeAvatarUrl` with `referrerpolicy="no-referrer"`
  and nowhere else.
- `musubi/social/public/_headers` carries `frame-ancestors 'none'`,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: strict-origin-when-cross-origin`, and the build adds a
  `script-src` and a `connect-src` ([[social#Response headers]]): scripts
  run only from the app, its inline scripts by hash and Turnstile, and
  `fetch`, XHR, WebSocket and `sendBeacon` reach only the app and the
  issuer. Images, frames, styles and navigation stay open — the client logo
  loads from any https host — so the policy does not stop an injected
  script sending what it reads off the page; nothing secret may be put in
  this page's DOM on the strength of it.
- **The READ has a deadline; the WRITE deliberately does not** (2026-07-30). `getContext` runs under a default 10 s ceiling
  (`DEFAULT_AUTHORIZE_TIMEOUT_MS`, overridable via `timeoutMs`, `0` to opt
  out) and carries the page's abort signal, which fires on unmount. That is
  what makes the retry screen above reachable — a screen that only helps once
  the promise settles is no help at all if the promise never does. A timeout
  **or a transport failure** arrives as a retryable `AuthorizeError` with code
  `unknown`, which is what the error table has always claimed; before this a
  transport failure escaped as a raw `TypeError`. A caller's own abort is
  re-thrown untouched — an unmount is not an error state to render.

  **`submitDecision` gets neither by default, and this is load-bearing.**
  Aborting a fetch does not un-send it, and that call is the state-changing
  one: the server consumes the parked request, turns the app on for the profile
  and mints the code. A client deadline firing while the server commits would
  surface a *retryable* error over a grant that actually happened — Allow and
  Cancel become clickable again, the next click hits a consumed request and
  renders "This request has already been used or has expired.", and a live
  consent sits in Settings' Connected apps the user believes they cancelled. Reads are safe
  to abandon; writes are not. A caller may still pass its own `signal` and
  accept that trade.

  The deadline spans the **body read**, not just the handshake. `fetch`
  settles when response headers arrive, so clearing the timer there would let
  a server that flushes headers and then stalls mid-body hang for the
  browser's own multi-minute timeout — reintroducing the exact spinner this
  bounds. Composition is hand-rolled rather than `AbortSignal.any` +
  `AbortSignal.timeout`, so the timer can be cleared when a call settles and
  older mobile browsers still reach the screen.
- **The page announces its own transitions** (A-L1, 2026-07-30). `<Switch>`
  swaps the whole screen without moving focus, so a screen reader heard
  nothing when the page flipped to "Taking you back…" or to a terminal
  state. An `aria-live="polite"` region carries a short label per screen.
  Two details are load-bearing: the region is **always mounted** (a live
  region added to the DOM in the same tick as its text is not reliably
  announced), and the `error` screen is deliberately excluded, because its
  message already carries `role="alert"` and announcing both reads the
  failure twice. The element is an `<output>` — its implicit `role="status"`
  carries `aria-live="polite"` and is the semantic element for a value the
  page computes rather than one the user typed.
- **The issuer origin is preconnected**. `/authorize`
  is a cold cross-origin landing: the browser arrives from the relying party
  with no warm connection, so `GET /authorize/context` paid DNS + TCP + TLS
  before a byte moved. An `issuerPreconnect()` plugin in
  `musubi/social/vite.config.ts` emits `<link rel="preconnect" crossorigin>`
  built from the **resolved** config's `VITE_OSN_ISSUER_URL` — resolved, not
  `process.env`, so it sees exactly what the app's `import.meta.env` will,
  `.env` files included. `crossorigin` is required, since the context read is
  `credentials: "include"`. The value is **`use-credentials`**, not a bare
  `crossorigin` — an empty value means *anonymous* mode, and the
  connection-pool key includes the credentials flag, so an anonymous
  preconnect is not the socket the context read reuses: it opens a second
  idle TLS connection and the handshake is paid anyway, which is strictly
  worse than shipping no tag. A missing or malformed URL emits no tag rather
  than a dead one. Pinned by `musubi/social/tests/issuer-preconnect.test.ts`.

## Open questions (decide at build time, none block starting)

- Localisation — the scope descriptions are the only user-facing strings
  with security weight; keep them in one map. Translation files are
  checked with x18n ([[i18n]]).
- Whether `reason=consent` with an existing narrower grant should show a
  "you already allow X; this adds Y" diff — the server merges scopes on
  live grants, so the diff is computable from `linkedProfileIds` +
  context scopes later; first cut shows the full requested list.
