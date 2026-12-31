---
title: EU ePrivacy Directive (Cookie Law)
tags: [compliance, eprivacy, cookies, consent]
related:
  - "[[index]]"
  - "[[gdpr]]"
  - "[[scope-matrix]]"
  - "[[sessions]]"
  - "[[cire-auth]]"
  - "[[cire-consent]]"
  - "[[cire-envelope]]"
  - "[[email-links]]"
last-reviewed: 2027-01-01
---

# EU ePrivacy Directive (Cookie Law)

EU Directive 2002/58/EC ("Cookie Law"), as transposed by each member
state. Sits alongside GDPR — GDPR governs the processing of the personal
data once read; ePrivacy governs the **act of reading or writing on the
user's device** (cookies, localStorage, fingerprinting, SDKs).

## OSN posture

We are compliant **by absence**, with one exception the owner has chosen, the
[visit count on the Cire guest site](#counting-visits-without-asking-first):
ePrivacy Art. 5(3) exempts storage that
is **strictly necessary** for a service the user asked for, such as the
session cookie that keeps a user signed in, from the consent requirement.
[What we currently set](#what-we-currently-set) gives the basis for each
item we have assessed.

**Stay this way.** Each of the following moves us into "consent
required" and needs a consent banner before deploy:

- Analytics (GA, Plausible, Fathom, PostHog, Pirsch, etc. — even self-hosted, even server-side).
- Marketing pixels (Meta, X, LinkedIn, TikTok, Google Ads).
- A / B testing tools that persist a variant ID.
- Heatmap / session recording (Hotjar, FullStory, Clarity).
- Embed widgets that set their own cookies (YouTube, X embeds, Stripe Elements outside checkout).
- Any third-party SDK that fingerprints (CDN-hosted scripts that touch `navigator.userAgent` count).

## Counting visits without asking first

The Cire guest site runs Cloudflare Web Analytics from the first page view until
the guest switches it off. This page's own rule is to ask first. **The owner
chose otherwise on 2026-12-24: "on by default, can be opted out".** How it works
and what it sends: [[cire-consent#The visit count]].

**The risk accepted.** The tool sets no cookie and writes no storage, but its
script runs in the browser and reads timings, addresses and the browser and
system versions from it, and Art. 5(3) covers reading from a device as well as writing to it. It
is not strictly necessary, because it serves us and not the guest's request. Some
EU regulators dispute running any analytics without consent, and the exemption
others give for audience measurement has conditions nobody has checked this
against. A complaint from an EU or UK guest could therefore succeed. No lawyer
has reviewed it.

**What lowers the risk.** One switch, named in the first prompt and in the
notice, and "Reject all" turns it off. A refusal lasts up to 400 days. A stored
choice that refused, or that cannot be read, is never counted. The script is
not added where an address could hold a claim code. It is used for no advertising
and follows nobody to other sites.

**To go back to asking first,** set `defaultGranted: false` on `visits`
(`cire/ui/src/consent-categories.ts`), and change the notice, the prompt and the
switch's summary with it. To stop altogether, delete the token and take the
`visits` category, the prompt's sentence and the notices' words out in the same
release ([[production-deploy#3.3b Cloudflare Web Analytics on the guest site]]).

The other analytics in the list above still need a consent banner before deploy.

## What "strictly necessary" means

Per the EDPB Guidelines 2/2023:

- The cookie must be **necessary** for a service the user explicitly requested.
- "We need it to make the service work" is acceptable.
- "We need it to improve the service" is not acceptable — that requires consent.
- Some DPAs may grant "necessary" status to aggregated analytics that hold
  no PII (CNIL has published a list); never assume — get legal sign-off.

## What we currently set

| Storage | Attributes, lifetime, contents | Necessary? | Set, cleared and why |
|---|---|---|---|
| `osn_session` cookie | HttpOnly, Secure, SameSite=Lax, Path=/, refresh token | ✓ Strictly necessary for authenticated session | First-party only. |
| `cire_claimed` cookie (cire guest site) | First-party, not HttpOnly, Path=/, SameSite=Lax (Secure over HTTPS); Max-Age 30 days; value `1`, or `plus-one` when the claim showed the plus-one prompt | ✓ Strictly necessary: it serves the invite the guest opened | Written by the guest site on a successful claim, cleared on sign-out. Carries no authority. Without it a returning household's invite does not reopen: the page skips the session restore and asks for the code again, and the gift list shows them signed out. It also spares first-time visitors a request that could only answer 401, and says whether to load the plus-one prompt's code early ([[cire-auth]]). |
| `cire_session` cookie (cire guest site) | Host-only on the cire-api host (no `Domain`), HttpOnly, SameSite=Lax, Path=/ (Secure over HTTPS); Max-Age 30 days; opaque session token | ✓ Strictly necessary: the guest's signed-in invite session | Set by cire-api on a successful claim (`POST /api/claim`), replaced with a fresh token when the guest links an account, cleared on sign-out or when the session turns out dead ([[cire-auth]]). |
| `cire_org_session` cookie (cire host portal, vendor portal, and a guest who links an account) | Host-only on the cire-api host (no `Domain`), HttpOnly, SameSite=Lax, Path=/ (Secure over HTTPS); Max-Age 7 days; opaque session token | ✓ Strictly necessary: the signed-in organiser or vendor session | Set by cire-api's callback after an OSN sign-in (`/api/auth/oidc/callback`), cleared on sign-out ([[cire-auth]]). |
| `cire_oidc_tx` cookie (wherever a cire sign-in starts) | Host-only on the cire-api host (no `Domain`), HttpOnly, SameSite=Lax, Path=/ (Secure over HTTPS); Max-Age 10 minutes; signed sign-in state: `state`, nonce, PKCE verifier, return address, and the earliest musubi sign-in time it takes (12 hours before it began) | ✓ Strictly necessary: it completes the sign-in the user started | Set by cire-api when sign-in starts (`/api/auth/oidc/start`), cleared by the callback whether the sign-in succeeds or fails; an abandoned sign-in leaves it to expire. |
| `__Host-cire_consent` cookie (`cire_consent` over plain HTTP in local dev) (cire guest site) | First-party, not HttpOnly, Path=/, SameSite=Lax (Secure over HTTPS); Max-Age 182 days; record version, policy version, decision time and the guest's choice per category, no identifier | ✓ Strictly necessary: it records the guest's consent choice, a refusal included | Written and read by the guest site in the browser. A new policy version asks the guest again ([[cire-consent]]). |
| `__Host-cire_visits_off` cookie (`cire_visits_off` over plain HTTP in local dev) (cire guest site) | First-party, not HttpOnly, Path=/, SameSite=Lax (Secure over HTTPS); Max-Age 400 days; the value `1`, the same for everyone, no identifier | ✓ Strictly necessary: it records only that the guest does not want visits counted | Set by the guest site's `POST /cire/visits-off` when the guest switches the visit count off, because a cookie a response sets outlives one a page writes. Deleted by the page when the guest switches counting on ([[cire-consent#The visit count]]). |
| `localStorage:cire:envelope:<key>` (cire guest site) | No expiry; the key is the SHA-256 of the wedding's slug and its envelope id, never the slug itself; value `1` once the opening has played, `failed` once it could not play on that device | ✓ Strictly necessary: it records only whether this device has been shown the opening, and holds no identifier of the guest. Without it every visit replays a full-screen interaction the guest has already completed before they reach the invitation they came to see; `failed` stops a device that cannot play the opening from paying for a blank cover on every visit. Unlike `cire.import-help.seen.v1` (Borderline below), which remembers a guide the organiser can simply close, it decides whether the invitation sits behind a cover at all | Written by the guest site in the browser when the opening ends or fails, and read by its boot script before first paint. Choosing a different envelope changes the key, so each guest sees the new one once. The "Open the envelope again" button plays it without reading it, and writes it again at the end. Listed in the guest notice as "Your opened envelope" ([[cire-envelope]]). |
| `cire_removal` cookie (cire host portal, while a host removes their Cire data); `__Host-cire_removal` over HTTPS | Host-only on the cire-api host (no `Domain`), HttpOnly, SameSite=Lax, Path=/ (Secure over HTTPS, where the `__Host-` prefix stops any other cireweddings.com origin setting it); Max-Age 15 minutes; the id of the step-up request osn-api began and a random secret whose hash binds it to this browser | ✓ Strictly necessary: it ties the confirmation the person gives on Musubi to the browser that asked for it, so the removal they asked for is the one that runs | Set by `POST /api/organiser/account/removal/confirmation`, cleared when the host removal finishes and on sign-out; otherwise it expires ([[cire-auth#A host removes their Cire data]]). |
| `cf_clearance` cookie (cire marketing site, guest site, host portal and vendor portal) | Set by Cloudflare, not by our code: Domain `.cireweddings.com`, HttpOnly, Secure, SameSite=None, partitioned; one year; Cloudflare's opaque record of its bot check | ✓ Strictly necessary, by the owner's decision of 2026-12-24, and as [Cloudflare lists it](https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/) | Cloudflare adds a short script to the page, which checks that the visit comes from a person and not an automated program, and sets the cookie from the result. Our code neither reads nor clears it. The hosts', guests' and vendors' notices and the overview at `/privacy` name it in wording the owner approved, and the hosts' and vendors' notices say it runs on their portal too; `cire/landing/tests/legal-pages.test.ts` holds each to its own text ([[cire-landing#Privacy pages]]). |
| `sessionStorage:cire.removal.answers` and `sessionStorage:cire.removal.code` (cire host portal) | Tab-scoped, gone when the tab closes; the person's answers for the weddings they alone own, and the code Musubi sent them back with | ✓ Strictly necessary: they carry a removal the person started across the trip to Musubi and back in the same tab | Written by the "Remove my Cire data" screen before it sends the person to Musubi and when they come back; removed when the host removal finishes, they start again or they sign out, in this tab or another of the portal's; the code also once cire-api refuses it. A guest's removal of their links keeps both, since one confirmation covers it and the host removal after it. |
| `sessionStorage:cire.setup.checkout` (cire host portal) | Tab-scoped, gone when the tab closes; the id of the wedding whose checkout setup last began in this tab | ✓ Strictly necessary: it brings the person back to the page they paid from, and says there how the payment ended | Written by `startUpgrade()` in `cire/host/src/lib/upgrade-api.ts` before the trip to Stripe; removed when a return is read, or a checkout begins outside setup ([[cire-upgrades#The portal]]). |
| `sessionStorage:cire.upgrades.said` (cire host portal) | Tab-scoped, gone when the tab closes; the ids of the weddings and purchases whose payment outcome this tab has said | ✓ Strictly necessary: without it the portal says how the same payment ended again after a reload or a sign-in | Written by `rememberSaid()` in `cire/host/src/lib/upgrade-return.ts` once an outcome shows; not removed before the tab closes ([[cire-upgrades#The portal]]). |
| `sessionStorage:rp-auth.resumed-at` (cire host and vendor portals) | Tab-scoped, gone when the tab closes; a timestamp | ✓ Strictly necessary: it stops the sign-in page and the app sending each other back and forth | Written by `resumeSession()` in `@shared/rp-auth` when the sign-in page carries a signed-in visitor on to the app; blocks a second hand-off for 5 seconds; removed when the check finds no session. |
| `sessionStorage:cire.vendor.claim-token` (cire vendor portal) | Tab-scoped, gone when the tab closes; the token from the listing-claim link the vendor opened | ✓ Strictly necessary: it carries the claim the vendor asked to make across the sign-in redirect | Written by the claim page when it opens with a token. Removed when the claim succeeds, when the API says the link is dead (`claim_invalid` or `claim_not_found`) and when the person signs out, in this tab or another of the portal's. Kept through a sign-in and every other failure, a network error included, so the link can be tried again; it goes with the tab. |
| `sessionStorage:cire.vendor.claimed-listing` (cire vendor portal) | Tab-scoped, gone when the tab closes; the listing a claim has just answered with and the organisation's id | ✓ Strictly necessary: it shows the vendor the listing they have just claimed | Written by the claim page when a claim succeeds. Removed as the dashboard next loads. |
| `sessionStorage:cire.vendor.billing-trip` (cire vendor portal) | Tab-scoped, gone when the tab closes; the organisation's id and when the tab left for Stripe | ✓ Strictly necessary: it brings a vendor who paid, or managed their billing, back to their organisation | Written just before the portal leaves for Stripe. Removed on the return, whether or not it is used; one over a day old is not honoured. |
| `localStorage` on the cire host and vendor portals: `cire.host.theme`, `cire.host.haptics`, `cire.vendor.theme`, `cire.vendor.haptics`, and on the host portal `cire.host.rail`, `cire.import-help.seen.v1` and `cire:getting-started-dismissed:<weddingId>` | No expiry; the theme choice, haptics `on` or `off`, `collapsed` or `expanded` for a module rail the host set against what the window's width gives, `1` for a CSV format guide already shown, and `1` for a dismissed checklist, whose key carries the wedding id. None holds an identifier but the last, which holds the wedding id | Borderline — request-driven UX state, generally accepted as exempt under "user-friendly design" tests | Written only when the user picks a theme, turns haptics on or off, presses the module rail's toggle (a press that gives what the width gives anyway removes the key), first opens an import panel, or dismisses the getting-started checklist. Sign-out clears none of these keys. |
| `localStorage:@osn/client:account_session` | Whether a session is held, the active profile id, a random id for the sign-in, and a random epoch renewed on every sign-in | ✓ Strictly necessary | First-party only. Holds no token: access and ID tokens stay in the page's memory ([[identity-model#Client Storage Model]]). Neither random value is ever sent anywhere: the id only lets another tab tell that a sign-out or another account's sign-in happened, the epoch that the same account signed in again. |
| `sessionStorage:osn.signup.pending` (Musubi, wherever `@osn/auth-ui`'s `Register` runs) | Tab-scoped, gone when the tab closes; the sign-up this tab waits on: its request id, claim secret and retire secret, the address and handle typed, and when it expires. No birthdate and no pairing number | ✓ Strictly necessary: it keeps a sign-up the person started alive across a reload or a phone discarding the tab while they read their mail | Written by `Register` when a sign-up link is sent; removed when the account is made, the request expires or is ended, or the person cancels or changes the address ([[email-links]]). |
| `sessionStorage:osn.signup.previous` (same) | Tab-scoped, gone when the tab closes; the request id and retire secret of a sign-up this tab began and left, and the address it was for. The retire secret can only end that request | ✓ Strictly necessary: the next sign-up from this tab for the same address ends that request, so the address is not held by a request nobody waits on | Written by `Register` when it leaves a request: Cancel, "Start again", or "Send a new link" once one expired; removed once a begin that sent it is answered or refused (a rate limit aside), or the account is made; one of another shape is removed unsent ([[email-links#Sign-up]]). |
| `localStorage:osn.signup.live` (same) | First-party, shared by every tab of the browser profile, with no browser expiry: it outlives the tab and the browser closing. Holds the live sign-up's request id, its retire secret and its expiry (Unix seconds); nothing about the address, and never the claim secret, a token or the pairing number. The retire secret can only end that request, and only for a begin for the same address, which osn-api checks | ✓ Strictly necessary: a person who starts the sign-up again from another tab of the same browser, or after closing the waiting one, gets a link at once rather than waiting up to ten minutes for the earlier request to expire | Written by `Register` when a sign-up link is sent, and by a Resend into an empty slot; each begin from any tab writes its own request over it. Removed when its request ends (the account made, or a poll or Resend that finds it gone or its handle taken), by a timer at its expiry while the writing view is open, and otherwise on the next read after its expiry (`Register` opening, or any signed-out Musubi page through `hasPendingSignUp()`). On a browser profile nobody opens Musubi in again, an expired entry stays on disk, naming no one ([[email-links#Sign-up]]). |
| `sessionStorage:osn.signup.draft` (same) | Tab-scoped, gone when the tab closes; what the person typed on the sign-up form: the address, the handle, the display name, and the date of birth only once it is in range and clears the 13+ gate (a date the form would refuse is never written). Never a secret, a token or the pairing number, and never sent anywhere | ✓ Strictly necessary: closing the sign-up dialog or reloading the tab mid-form keeps what was typed, which the person asked to submit | Written by `Register` as each field changes, while the form or its wait is on screen; emptying every field removes it. Removed when the account is made (`Register`, when the status poll answers that it is); when a sign-in through `@osn/auth-ui`'s `SignIn` publishes its session, on any host, Musubi's dialogs and the `/authorize` page included; and on a Musubi page with its sign-in and create-account dialogs (`AuthDialogs`), whenever a session appears there, whatever its source ([[email-links#Sign-up]]). |
| `localStorage:osn.signup.enrolling` (same) | First-party, shared by every tab of the browser profile, as the session cookie it stands for is: a new account still to get its first passkey — its profile id, the handle it was made under, and when its 15-minute restricted session ends (milliseconds). No token: the session is the HttpOnly cookie | ✓ Strictly necessary: a person who closes the dialog, reloads or closes the tab before adding the passkey the account needs comes back to that step rather than to a form whose address now has an account | Written by `Register` when a sign-up makes the account; a later sign-up in the same browser writes its own account over it. `Register` removes it only while it names that view's own account: once the passkey is in, or once the renewal shows the account already has its ordinary session, and when the sign-up's session has ended (the cookie refuses a renewal or answers for another account, the renewed token is refused again, or osn-api answers that the session is gone). Also removed when malformed or past its expiry, on the next read; when a sign-in through `@osn/auth-ui`'s `SignIn` publishes its session, on any host, Musubi's dialogs and the `/authorize` page included; and on a Musubi page with `AuthDialogs`, whenever a session appears there, whatever its source ([[email-links#Sign-up]], [[sessions#A sign-up's session before its first passkey]]). |
| `sessionStorage:osn.recovery.pending` (wherever `@osn/auth-ui`'s `RecoveryLoginForm` runs: Musubi's dialogs and `/authorize`) | Tab-scoped, gone when the tab closes; the account recovery this tab waits on: its request id, claim secret, the email address typed and when it expires. Never the pairing number | ✓ Strictly necessary: it keeps a recovery the person started alive across a reload or a phone discarding the tab while they read their mail | Written when the recovery link is sent; removed when the link is confirmed or expires, when the person cancels or goes back, and when the form leaves the page ([[email-links]]). |
| `sessionStorage:osn.verify.link` (Musubi's `/verify` page) | Tab-scoped, gone when the tab closes; the request id and secret of the emailed link opened in this tab, and when it was opened. Refused and removed 15 minutes after that | ✓ Strictly necessary: the page takes the secret off the address bar, so without this a reload of the page the person opened could not confirm the link | Written as the page loads; removed when the link is confirmed, declined or found expired, when the person leaves the page, and when a Musubi session in the tab ends ([[email-links]]). |
| `sessionStorage:osn.step_up.pending` (wherever `@osn/auth-ui`'s `StepUpDialog` runs) | Tab-scoped, gone when the tab closes; the emailed "confirm it's you" link this tab waits on: what it is for, the active profile's id, its request id, claim secret and expiry. Never the pairing number, nor the token it yields | ✓ Strictly necessary: it brings the person back to the action they asked for when a phone discards the tab while they read their mail | Written when the link is sent; removed on Cancel or "Use another method", when the link is confirmed or expires, when the sheet leaves the page, and on a sign-in or the session's end ([[email-links#Step-up]]). |
| `sessionStorage:osn.email_change.pending` (Musubi, the Security settings) | Tab-scoped, gone when the tab closes; the change of email this tab waits on: **the new email address**, the active profile's id, its request id, claim secret, expiry and how far it has got. Never the pairing number | ✓ Strictly necessary: it keeps a change of address the person started alive across a reload or a discarded tab | Written when the link is sent; removed when the change is made, on "Start again", when the link expires, when the form leaves the page, and on a sign-in or the session's end ([[email-links#Email change]]). |
| `sessionStorage:musubi.delete_account.draft` (Musubi's account deletion page) | Tab-scoped, gone when the tab closes; the answers given for what the account holds, by the action's id, any new owner's profile id, whether "Delete everything" was chosen, and the active profile's id. Never the typed handle | ✓ Strictly necessary: with `osn.step_up.pending`, it brings the person back to the deletion they asked for | Written as the page opens its step-up; removed when the step-up ends, when the person leaves the page, and when the session ends. |
| `localStorage:rp-auth.select-account` (cire host and vendor portals, cire guest site, Pulse's web app) | No expiry; the value `1`, no identifier | ✓ Strictly necessary: it carries out the sign-out the person asked for, so the next sign-in on a shared device asks which account to use rather than signing the last one back in | Written on sign-out; removed when the tab that next signs in finds its live session ([[cire-auth]]). The guest site never removes it. |
| `localStorage:rp-auth.signed-out-at` (same) | No expiry; the time of the last sign-out, no identifier | ✓ Strictly necessary: it carries the sign-out the person asked for to the app's other tabs, which drop the session they show | Written once the server has confirmed a sign-out, over the one before; not removed ([[cire-auth]]). |
| `sessionStorage:rp-auth.selecting-account` (same) | Tab-scoped, gone when the tab closes; the value `1`, no identifier | ✓ Strictly necessary: it says that this tab is the one signing in after a sign-out, so `rp-auth.select-account` can be removed once it has | Written when the tab leaves to sign in while `rp-auth.select-account` is set; removed with it ([[cire-auth]]). |
| `localStorage:@pulse/web:*` (theme, last-tab, draft-event) | UX state | Borderline — request-driven UX state, generally accepted as exempt under "user-friendly design" tests | Document on the privacy notice anyway. |
| iOS Keychain (planned) | Refresh / session tokens on native | ✓ Strictly necessary | iOS Keychain / Android Keystore equivalent. |

*`cf_clearance` measured 2026-12-24 — one plain page load in a fresh Chromium for each of `cireweddings.com`, `host.`, `vendor.` and `invite.cireweddings.com`, then its cookies listed*

## Project changes required

Tracked with `C-` IDs:

1. **Cookie + storage inventory** in the privacy notice — the table above, in plain language. **Partly done:** the cire guest site publishes a `/privacy` notice built from its consent vendor registry ([[cire-consent]]). The musubi landing site's notice still has no inventory of the table's OSN rows.
2. **Lint rule against new third-party scripts** — pre-commit hook fails if any HTML / Astro template references a script tag with a non-OSN origin. Forces explicit decision.
3. **CSP `connect-src` audit** — moot: this tracked a transitional `https:` entry in Pulse's native-shell CSP config; that shell is removed, so the config no longer exists. Closed.
4. **Banner scaffold** in `@musubi/landing` — built but not mounted; mounting requires a code change + DPO sign-off. Forces a deliberate decision the day someone wants to add an analytics tag.
