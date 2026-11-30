---
title: Passkey-Primary Login (M-PK)
tags: [auth, passkey, webauthn, security-key, login]
related:
  - "[[identity-model]]"
  - "[[email-links]]"
  - "[[sessions]]"
  - "[[recovery-codes]]"
  - "[[step-up]]"
  - "[[dev-environment]]"
  - "[[email-verification-api]]"
packages:
  - "@osn/api"
  - "@osn/client"
  - "@osn/auth-ui"
  - "@musubi/social"
last-reviewed: 2026-11-30
---

# Passkey-Primary Login

OSN accepts exactly one primary login factor: a WebAuthn credential — either a
platform passkey (Face ID / Touch ID / Windows Hello / Android screen lock)
or a roaming security key (FIDO2 Yubikey etc.). There is no OTP or
magic-link primary login. Sign-up proves the address with an emailed link
([[email-links]]) that confirms the address and signs nobody in; OTP survives
as the step-up and email-change verification factor.

## Account-level invariant

**Every live account has ≥1 WebAuthn credential, or holds no session that can
do anything but add one.** A sign-up makes the account before its first
passkey, so the second half covers that window and a sign-up abandoned inside
it. The one exception is an account whose deletion job predates the restore
record: that deletion took its passkeys and kept one session as its way to
cancel ([[identity-model]], `replaced_at`). Accounts made before the sign-up
session was restricted, and never given a passkey, are outside it. Migration
`20261126014432_end_passkeyless_sessions` ran once: it deleted the ordinary
sessions such accounts held when it ran, and spared restricted sessions and
every session of an account with a deletion job
([[sessions#A sign-up's session before its first passkey]]). The same rule now
holds at use: an ordinary session of an account with no passkey and no
deletion job neither renews at `/token`, nor signs in at `/authorize`, nor mints
through a profile switch or a cross-device approval
([[sessions#An ordinary session needs a passkey]]).
For an account a sign-up makes, the invariant holds from registration to
deletion:

- **Registration.** The completing sign-up status poll
  (`POST /register/:requestId/status`, from the tab holding the claim secret)
  makes the account and returns a **restricted** session
  (`issueSignUpSession`, [[sessions#The restricted recovery session]]): its
  access token carries `aud: "osn-recovery"`, which only the two
  `/passkey/register/*` routes accept, besides `POST /login/recovery/end`,
  which ends the session; its cookie is no signed-in session to
  `/authorize`, to `/token` for anything but its own rotation, or to any other
  route; it lives 15 minutes, absolute; and its row records `signup`, which
  takes nobody past the step-up gate and stamps the first passkey `webauthn`,
  the account's own root credential. Enrolling that passkey lifts the
  restriction, in the batch that inserts it. There is no "skip for now" button. **`Register.tsx` holds that
  session without adopting it** — enrolment authenticates with the returned
  access token, passed explicitly as a bearer token — and once the credential
  exists it renews the cookie and adopts the renewal only when it is this
  account's ordinary session. Adopting earlier announces a signed-in user
  whose account has zero passkeys, and consumers act on that announcement:
  `@musubi/social`'s `AuthDialogs` hides its auth dialogs the moment
  `session()` is truthy, which would unmount the flow and skip enrolment.
  `@osn/client`'s cold start publishes no `osn-recovery` token either. A
  person who closes the dialog, reloads or closes the tab on the passkey step
  comes back to it while the session lasts: `Register` keeps the account
  (`osn.signup.enrolling`, in `localStorage`, no token) and asks the cookie for
  a token when "Add a passkey" is pressed ([[email-links#Sign-up]]). Once the
  15 minutes pass, the account has no session and no passkey, and the way in
  is the emailed recovery link.
  Tests: `osn/api/tests/routes/sign-up-session.test.ts`, and the `/authorize`
  cases in `osn/api/tests/routes/oidc.test.ts`.
- **Default names.** Every enrolment, sign-up's first passkey and a
  recovery's included, completes through `completePasskeyRegistration`, which
  writes the passkey's `label` from fixed words: "Security key" or "Phone or
  tablet" for an authenticator off the device (`authenticatorAttachment:
  "cross-platform"`, by its transports), else the coarse User-Agent label of
  the enrolling request ("Safari on iOS"), else "Passkey", numbered when the
  account already holds the name ("Chrome on Windows #2")
  (`osn/api/src/services/auth/passkey-label.ts`). No caller text reaches it.
  Rows from before it keep a null `label` and their `aaguid`. The row's
  `transports` keeps only a list of strings, and `storedTransports` reads any
  other stored shape as none.
  Tests: `osn/api/tests/routes/passkey-default-name.test.ts`.
- **Deletion.** `deletePasskey` refuses unconditionally if the delete would
  drop the account below 1 passkey (`osn/api/src/services/auth/passkey-management.ts`). Recovery
  codes are NOT a substitute credential — they are the "my device is gone"
  escape hatch only.
- **Rotation.** Users who want to remove a compromised passkey enrol the
  replacement first via Settings → Security → "Add a passkey", then remove
  the old one. The add-passkey flow is step-up gated (passkey or OTP AMR)
  so a stolen access token can't silently bind a new authenticator — see
  "Step-up gating on register" below.

## Login surface

| Endpoint | Method | Purpose |
|---|---|---|
| `POST /login/passkey/begin` | — | Issue WebAuthn options. Identifier-bound or identifier-less (discoverable). |
| `POST /login/passkey/complete` | — | Verify the assertion and issue a session. |
| `POST /login/recovery/complete` | — | Exchange identifier + recovery code for a session. Escape hatch. |

**The signature counter only moves forward.** `@simplewebauthn/server` refuses an assertion whose counter is not above the stored one, unless both are 0 (an authenticator with no counter, as synced passkeys are). The write that stores the new counter holds the same rule (`services/auth/passkey-counter.ts`, used by sign-in and passkey step-up): of two assertions verified against one stored counter, the second to write is refused with `Passkey verification failed`, as it is when they arrive one after the other, and a passkey deleted between the read and the write is refused the same way. Both refusals come before a session or a step-up token is issued. Tests: `osn/api/tests/services/auth/passkey-counter.test.ts`.

Client SDK surface (`@osn/client`):

- `LoginClient.passkeyBegin` / `passkeyComplete` — the only primary methods.
- `RecoveryClient.loginWithRecoveryCode` — the escape hatch.

UI surface (`@osn/auth-ui`):

- `<SignIn>` — WebAuthn-only. Renders a "Lost your passkey?" link that routes
  to `<RecoveryLoginForm>`. Feature-detects `browserSupportsWebAuthn()`; when
  false, says the browser cannot use passkeys (`NoPasskeyHelp`) and still
  lets the user enter a recovery code.
- `<RecoveryLoginForm>` — the factor chooser behind that link: a recovery code,
  an emailed link, or an authenticator code. Only the first mints an ordinary
  session; see [[#What the recovery screen does with a restricted session]].
- `<Register>` — WebAuthn-gated. The flow stops at the start if the
  environment lacks WebAuthn support, and completion stays blocked until
  first-credential enrolment succeeds.
- `<PasskeysView>` (`@osn/auth-ui/PasskeysView`) — Settings → Security
  surface. Lists the account's credentials; supports rename (step-up
  gated), remove (last-passkey guarded: the server refuses it, and the last
  passkey's Remove is disabled, described by "You can't remove your last
  passkey." under the list; otherwise the step-up sheet asks first, titled
  "Remove {name}?"), and **Add a passkey** (step-up
  gated via the same `/passkey/register/*` endpoints the registration
  flow uses). `@musubi/social` mounts it behind a lazy-loaded
  `SecuritySection` so `@simplewebauthn/browser` only ships when the tab
  is opened. It also renders a collapsible **"Signing in somewhere new?"**
  help disclosure that points users at the three real ways onto a fresh
  device (backed-up/synced passkey, password-manager cross-device QR,
  recovery code) — see "New-device onboarding" below.
  - **`passkeyOnly` prop** — see [[#What `passkeyOnly` means]] below.

### Surfaces that mount `<PasskeysView>`

| App | Mount point | Notes |
|---|---|---|
| `@musubi/social` | lazy `SecuritySection` (Settings → Security) | All three step-up factors available. Also mounts `<TotpView>` and `<RecoveryCodesView>`, and hands each a `TotpClient`. |
| `@cire/host` | **none** | `SecurityPanel.tsx` used to render it. It no longer does: a WebAuthn credential only works on an origin same-site with its RP ID, and passkeys are bound to `musubi.social`, so `host.cireweddings.com` cannot run the ceremony — and under the OIDC flow the portal never holds an OSN access token to authenticate a passkey call with. The panel links out to `${OSN_ACCOUNT_URL}/settings#security` instead. |

> [!info] `passkeyOnly` has no callers
> With the cire mount gone, nothing in this repository sets it. It stays on the
> component because `@osn/auth-ui` is OSN-the-system rather than Musubi's own code
> ([[osn-and-musubi]]) and any instance running without deliverable mail needs
> it. That is also why the decision below settles its *meaning* rather than
> deleting it.

### What `passkeyOnly` means

**It means the host cannot deliver mail.** It suppresses the emailed-code
factor and nothing else: the passkey factor is unaffected, and the
authenticator-app factor stays on offer wherever the ceremony and the account
allow it. With it set the dialog also auto-starts the passkey ceremony on
mount, since there is no factor picker to show first — except when the host
gives a `warning` (a removal): then the sheet shows its factors and waits for
a press, because the warning is the only confirmation before the removal and
the browser's prompt would cover it.

The reason is the whole reason the prop exists. It is there so an OTP step-up
cannot dead-end on a code that never arrives — and a TOTP code has no delivery
step, so it cannot fail that way. Suppressing it too would remove a working
factor for no benefit, on exactly the hosts with fewest factors left.

> [!note] Why it was not renamed to something like `noEmailFactor`
> That name is more accurate and the rename was considered. Against it: the
> prop has no callers and the package has one consumer, so renaming it would
> gain nothing; and where no authenticator is enrolled, the dialog really is
> passkey-only, which is the state the name was written for. The ambiguity is closed by
> writing the meaning down here and in the prop's own TSDoc rather than by
> moving it. Do not re-litigate without a caller to point at.

### Which factors a ceremony offers

`<StepUpDialog>` derives this from its `purpose` rather than offering every
factor everywhere, because a factor the gated endpoint refuses is not a shorter
menu — it is a dead end. The ceremony succeeds, a token is minted, and the call
it was minted for fails.

| Ceremony | Passkey | Emailed link | Authenticator |
|---|---|---|---|
| `passkey_register`, `totp_enroll`, `totp_disable` | yes | yes | yes |
| `recovery_generate`, `security_event_ack`, `account_delete`, `account_export`, `account_restore` | yes | yes | yes |
| `passkey_delete` (gates rename too) | yes | **no** | **no** |
| `pulse_app_delete`, `zap_app_delete`, `cire_app_delete` (removing an app's data) | yes, once past its hold | **no** | **no** |
| `email_change` | yes | yes | **no** |

That table mirrors the **defaults** in `osn/api/src/services/auth/context.ts`;
three of the five allow-lists are `AuthConfig` fields, so a deployment that
narrows one reintroduces a dead end the UI cannot see. No deployment sets them.

Removing an app's data takes a passkey, and one added by an emailed link, an
authenticator code or recovery only once it is 72 hours old
([[step-up#Credential provenance]]). The sheet cannot tell a held passkey from
another, so the page that asks says it: Musubi's confirm page for an app's
step-up request always tells a person with no such passkey to add one in
Settings and start again from the app in 3 days, and after a held passkey's
refusal it names the day and time the hold ends.

The dialog offers "Email me a link" only where the purpose admits it, and
never for passkey rename and delete or for removing an app's data, whose gates
are `["webauthn"]`: there the link would arrive and the action would still fail. The emailed link needs a
`purpose`, which it fixes when it is sent ([[email-links#Step-up]]). The
authenticator factor additionally requires a confirmed credential — the dialog
asks `GET /totp/status` itself rather than taking a flag from its host, so the
two cannot be wired inconsistently.

## New-device onboarding

Getting onto a brand-new device that holds no passkey yet does **not** use a
custom OSN flow — it reuses what already exists, surfaced as UI copy in the
`<PasskeysView>` help disclosure and the WebAuthn-unsupported `<SignIn>`
screen:

1. **Backed-up / synced passkey** — platform passkeys saved to iCloud
   Keychain, Google Password Manager, or a third-party password manager are
   already present on the user's other signed-in devices. No transfer needed.
2. **Cross-device sign-in (CaBLE / hybrid)** — on the sign-in screen the user
   picks the QR / nearby-device option their password manager offers and
   approves it from their phone. The osn-api cross-device endpoints
   (`/login/cross-device/*`, see `[[sessions]]`) exist for a future
   first-party QR transfer, but the password-manager hybrid flow covers the
   common case today with no extra client code.
3. **Recovery code** — if every passkey is lost, the user signs in via the
   "Lost your passkey?" recovery-code path, then enrols a fresh passkey from
   the authenticated Security panel.

## Accepting security keys

`generateRegistrationOptions` uses `residentKey: "preferred"` +
`userVerification: "required"`:

- Modern platform passkeys register as discoverable credentials with UV
  (the Copenhagen Book path).
- FIDO2 security keys with PIN/biometric register as non-discoverable — they
  work for identified login but not for the identifier-less flow.
- Obsolete UP-only U2F tokens **cannot register** — intentional. They
  would fail at verification time anyway because `verifyAuthenticationResponse`
  sets `requireUserVerification: true`; admitting them at registration and
  rejecting at login would only produce broken accounts.

Both login options (identified and identifier-less) use `userVerification:
"required"` so options and verifier agree. The ceremony is phishing-resistant
with a second factor (UV = PIN, biometric, or device unlock).

## Step-up gating on register

`/passkey/register/begin` requires a fresh step-up token (`X-Step-Up-Token`
header or `step_up_token` body field; webauthn, otp or totp AMR), the
account's first passkey included, so a stolen access token alone cannot bind
an authenticator to the account. Three callers enrol with none:

| Caller | When | Stamped |
|---|---|---|
| A sign-up's restricted session (`restricted_amr = 'signup'`) | the account's first passkey | `webauthn`, the account's own root credential |
| A recovery's restricted session | the account's first passkey; past one, when its recorded factor `passkeyRegisterAllowedAmr` admits (below) | `recovery` |
| An ordinary session | the account's first passkey within 72 hours of a recovery (the session a recovery code signs in with) | `recovery` |

Every other ordinary caller steps up, on an account with no passkey as on one
with some, and the credential is stamped by that step-up. An ordinary session
on an account with no passkey and no recent recovery was not handed out by
sign-up or recovery, so its first passkey is never `webauthn` on its own say
([[sessions#An ordinary session needs a passkey]]). Tests:
`osn/api/tests/routes/passkeyless-session.test.ts`,
`osn/api/tests/services/passkey-management.test.ts`.

An ordinary caller of `/passkey/register/begin` must also hold a live session
of the account, named by its session cookie or its token's `osn_sid`, or the
answer is `409 session_stale` before the account's one parked registration
challenge is touched ([[sessions#Access-token session binding (`osn_sid`)]]).
A restricted session (a recovery's, or a sign-up's before its first passkey)
is checked by `classifyCallerSession` instead,
on both routes, since the live-session check refuses restricted sessions; on
begin, one that lookup does not resolve is refused `409 session_stale` before
its step-up token is read.

Since the credential-provenance work, `/passkey/register/begin` also decides
what the credential it is about to create will be **stamped** with — the
effective strength of the ceremony chain behind it — and parks that on the
registration challenge for `complete` to write. A credential registered under an
emailed link or an authenticator code cannot delete an older passkey, or change
the account email, for 72 hours; one registered by asserting a passkey the user
already held inherits that credential's standing and is refused nothing. This is
what closes the register-then-assert pivot that made `passkeyDeleteAllowedAmr`'s
narrowness reachable in two hops. See [[step-up#Credential provenance]].

The gate has a third outcome, and it is the only one that changes which cap
applies. A caller on a **restricted recovery session** whose recorded factor
`passkeyRegisterAllowedAmr` admits enrols past the step-up gate — losing a phone
does not delete its passkey row, so the gate would otherwise block the common
recovery case — and is not refused at `MAX_PASSKEYS_PER_ACCOUNT`, or at any
count: a refusal there is an account nobody can reach again. Above
`RECOVERY_ENROLMENT_PASSKEY_CEILING`, one credential over the cap, the enrolment
instead reclaims the slots **this same recovery episode lent**, and nothing that
predates the recovery. Where there is nothing of its own to take back, the
threshold gives way and the account ends a credential above it. Every other
caller is refused at the cap unchanged. See
[[account-recovery-factors#E. The passkey ceiling, and the slot it lends]].

`/passkey/register/complete` additionally:
- Inserts a `security_events{kind: "passkey_register"}` row in the same
  transaction as the passkey insert — the user sees the new-credential
  banner even if an attacker skips the email client.
- Fires a best-effort `notifyPasskeyRegisteredByAccountId` via `forkBackground`
  with a 10-second timeout. The body never includes identifying material.
- Derives the caller's session token from the HttpOnly cookie — H1
  invalidation of every other session cannot be silently skipped by a
  malicious caller omitting a body field.

## WebAuthn-unsupported environments

`browserSupportsWebAuthn()` is read in `SignIn.tsx` (on mount), and as the
form is built in `Register.tsx` and `RecoveryLoginForm.tsx`. When false:

- **Register** — shows an informational screen, blocks the flow.
  Registration on a WebAuthn-incapable device would produce an account with
  no credentials and is never allowed.
- **SignIn** — shows an informational screen with these escape paths:
  - Open the page in the device's own browser, when it opened inside another
    app.
  - Update the browser and reload.
  - Try again on another phone or computer.
  - Use a recovery code.

  Neither the cross-device (QR, hybrid) flow nor a plugged-in security key is
  offered: both run through the same WebAuthn API the browser lacks.
- **The recovery chooser** — hides the emailed link and the authenticator,
  which end in a passkey ceremony, and offers the recovery code with the same
  ways forward.

`SignIn`, `Register` and the recovery chooser say it in the same words
(`NoPasskeyHelp`, [osn/auth-ui/DESIGN.md](../../osn/auth-ui/DESIGN.md) §5).

## Recovery flow

Three paths, and only the first mints an ordinary session.

`POST /login/recovery/complete` is unchanged: a recovery code returns a session
directly, and the user can immediately add a new passkey from the authenticated
state. This is the one place the account-level invariant sees a "temporary"
relaxation. A user who deleted their old passkey on another device before
the recovery would technically hold an account backed by recovery codes
alone. Because `deletePasskey` refuses
to leave 0 passkeys, that state is unreachable in normal operation.

The email recovery status poll (`POST /login/recovery/email/:requestId/status`,
by the tab holding the claim secret, once the emailed link is confirmed) and
`POST /login/recovery/totp/complete` mint a **restricted** recovery session
instead.
See [[recovery-codes#The three ways back in]] and [[account-recovery-factors]] §B.

All three stamp `accounts.last_recovered_at`, which opens a 72-hour window in
which a credential the recovery produced may not remove one that predates it,
and an emailed OTP may not change the account email. A passkey the user already
held is refused nothing — the asymmetry is deliberate, because an attacker who
recovers always moves first and a symmetric lock would hand them the window.
The notice carries a single-use "this wasn't me" token that revokes what the
recovery enrolled. See [[recovery-codes#The cooldown, and the one path exempt from it]].

> [!warning] The lost-device case still favours whoever holds the device
> A user who loses an unlocked phone and recovers cannot delete that phone's
> credential for 72 hours, while whoever holds the phone can delete the newly
> enrolled one and change the email at once. A pre-recovery credential is the
> best evidence of ownership available and here it is in the wrong hands. User
> verification is required at assertion, so the standing assumption is that an
> unlocked device is its owner.

### What the recovery screen does with a restricted session

`<RecoveryLoginForm>` opens on a factor chooser. The recovery-code path is
unchanged — it mints an ordinary session, adopts it, and hands off. The two new
paths behave differently in four ways, each forced by the restriction:

- **They are hidden where `browserSupportsWebAuthn()` is false.** A restricted
  session's one permitted action is a WebAuthn ceremony, so on a browser that
  cannot run one it can do nothing at all; offering the path would mint a
  credential the user cannot use and strand them when it expires. The screen
  shows the same escape routes as the unsupported-browser sign-in screen
  instead. The same rule hides them when the host wired no registration client
  or ceremony runner: a path is offered only when everything needed to finish
  it is present.
- **They route straight into passkey enrolment**, with one action and copy that
  says what a recovery session is and what it can do. No menu, nothing else on
  offer.
- **They never adopt the session — before or after enrolment.** Adopting early
  unmounts the flow (`AuthDialogs` hides its dialogs the moment `session()` is
  truthy, the trap recorded above for registration). Adopting *late* is equally
  wrong, and this is where the `<Register>` analogy stops: `<Register>` holds an
  `osn-access` token, whereas these hold `osn-recovery`, and
  `POST /passkey/register/complete` returns no new token set — it clears
  `restrictedUntil` on the row but cannot rewrite a JWT already in the browser.
  Publishing it would announce a signed-in user whose token every ordinary route
  rejects, and renewing it through `authFetch` only re-mints the same
  `osn-recovery` audience, so nothing would repair it. So a successful recovery ends by sending the user back to sign in
  with the passkey they now hold — which also proves the new credential works
  while they can still recover again if it does not.
- **Expiry is its own screen**, not a 401 toast. Somebody who has just proved
  who they are and then meets a generic error concludes the product is broken.
- **Leaving asks first.** While one is held, Cancel asks "Leave without a
  passkey?", and a dialog host refuses Escape, a press outside and a drag,
  running the same Cancel on the first two (`onHoldChange`,
  [osn/auth-ui/DESIGN.md](../../osn/auth-ui/DESIGN.md) §6). Leave, "Start
  again" after a failed enrolment, the timed-out screen and the form unmounting
  stop its renewals and end it on the server by its own token
  (`POST /login/recovery/end`, [[sessions#Ending one by its own token]]); none
  posts `/logout`, which ends whatever session the browser's one cookie names —
  by then possibly another tab's sign-in. A reload never
  publishes a restricted session: the client's bootstrap drops a restricted
  token ([`osn/client/src/service.ts`](../../osn/client/src/service.ts),
  `loadSession`).

> [!note] The screen gets the whole fifteen minutes, and refreshes to hold them
> Two deadlines are in play. The session row lives `RECOVERY_SESSION_TTL_SEC`
> (900 s); the access token in the same response is signed with
> `accessTokenTtl` — 300 s by default. Holding the token outside
> `AuthProvider` means `authFetch`'s silent refresh never runs, so the screen
> redeems the refresh cookie itself through `refreshHeldSession`
> (`osn/client/src/service.ts`), a `/token` grant that returns a fresh token
> set **without adopting it**. It refreshes 30 s before each token expires.
>
> Two things bound it, and neither is a copy of the 900 on the client. The
> server caps a restricted session's token at the life its own row has left
> (`sessionBoundTtl`, `osn/api/src/services/auth/tokens.ts`), so the last token
> of the window expires exactly when the row does. And rotation carries
> `restricted_until` forward rather than extending it, so refreshing renews the
> token but can never buy the session more time than it was granted. Once a
> token arrives with less than the refresh lead on it, the screen stops
> granting and waits it out — the timed-out screen and the row's death coincide.

> [!important] An emailed link that leads to a session is not the OTP login this page removed
> The resemblance is real and worth stating plainly, because "we deleted OTP
> login" and "we added an emailed link that gets you back in" sound like a
> contradiction. What separates them is not the ceremony but what it buys. The
> link only verifies the mailbox — the device that opens it gets nothing — and
> the session it leads to goes to the tab that began, and is restricted.
>
> OTP **primary login** minted an `osn-access` session: every route in osn-api
> and every downstream service that verifies over JWKS. Its removal is why the
> phishing-resistance claim on this page holds. The recovery factors mint
> `aud: "osn-recovery"` — refused by all four verifiers in osn-api and by the
> three services outside this repo, accepted by exactly one resolver
> (`resolvePasskeyEnrollPrincipal`), absolutely expiring in fifteen minutes with
> no sliding extension, and refused by `verifyRefreshToken` unless the caller
> opts in, so it cannot complete an OIDC authorization either. It can enrol a
> passkey and nothing else, and enrolling one is what lifts the restriction.
>
> So the sign-in path's phishing resistance is unchanged: there is still no
> ceremony that turns an emailed link or code into an ordinary session. The bounded
> union `AuthMethod` in `@shared/observability` is pinned by a test that exists
> to keep it that way, and the pin now carries this argument rather than a bare
> list of members.
>
> Sign-up's emailed link is not a login either. Its confirm route marks an
> address as proved and never sets a cookie or returns a token; only the
> sign-up's status poll, from the tab that began and holds the claim secret,
> receives a session, and only for the account it has just created. A test in
> `osn/api/tests/routes/auth.test.ts` keeps `/login/otp*` and `/login/magic*`
> answering 404 and the confirm mintless, and the `AuthRateLimitedEndpoint`
> pin in `shared/observability/tests/attrs.test.ts` holds that no OTP or
> magic-link login endpoint comes back.

## The one bypass, and where it can exist

The dev sign-in (the form at `GET /dev/login`, which posts to `/dev/login/form`,
and the JSON `POST /dev/login`) mints a real session for a single fixed principal
without any ceremony, so a **seeded** account is reachable at all — a seed script cannot
enrol a WebAuthn credential, which otherwise leaves every seeded row permanently
locked out. It is not a general relaxation: one hard-coded profile id, no
identifier parameter, nothing to enumerate.

The principal holds one passkey that no authenticator holds (`pk_000000000001`,
a public key that verifies nothing), which every dev sign-in writes if it is
missing: an ordinary session counts only on an account with a passkey
([[sessions#An ordinary session needs a passkey]]), and that rule has no
exception for this account. Renaming or removing it takes a passkey step-up,
so a second, real passkey on the account, and one enrolled behind an emailed
step-up may act on it only after 72 hours. The next dev sign-in writes it
again.

It exists only where both gates pass, and both fail closed: the tier is `local`
or `dev`, and `DEV_LOGIN_SECRET` is set. Otherwise the routes are never mounted
and the path is a 404. `staging` and `production` can never mount it whatever
their secrets hold, and the production release's plan guard **refuses** to deploy
osn-api while `DEV_LOGIN_SECRET` is set on `osn-api-production`, so the secret cannot sit there
one edit away from a bypass. Both principal handles — `dev_bootstrap` and the
organisation's `dev_bootstrap_org` — are in `RESERVED_HANDLES`, which
organisation creation now consults as well, so no real registration can occupy
either row first. Full operator notes in [[dev-environment]] §5.

### The residual: the secret is a bearer credential

The whole point of the route is that one secret signs you in, which means the
secret **is** the credential. It travels only in a request body, never in a URL:
the form page holds no secret, and a `secret` query parameter on `GET /dev/login`
is refused with 422. Anyone who knows the secret can sign in as the principal on
the dev tier, and can build a page whose form signs a visitor in as it, since the
form POST is exempt from the origin guard by its exact path. Two things narrow
it and neither closes it: every dev sign-in response sends
`Referrer-Policy: no-referrer`, and `return_to` is restricted to
`DEV_LOGIN_RETURN_ORIGINS` (checked *before* the secret compare, so a wrong
secret redirects nowhere) so it cannot be turned into an open redirect.

So treat it like a password — never in an issue, a PR, or a chat, and rotate
`DEV_LOGIN_SECRET` if it appears in one. This is acceptable **because of where it
can exist**: the dev tier holds seeded weddings and no real guest data, and
production cannot mount the route at all.

## Enumeration safety

`/login/passkey/begin` returns a uniform `200 { options: { allowCredentials,
userVerification, … } }` in all three branches:

- Unknown identifier: synthetic `allowCredentials` of length 1 (random 32
  bytes, base64url). The challenge is parked at the caller's probe key, which
  no `complete` reads, so a subsequent `/login/passkey/complete` hits the
  "challenge not found" guard, indistinguishable from a legitimate timeout.
- Known account with 0 passkeys (unreachable in practice — the ≥1 invariant
  holds — legacy/corrupt data only): same synthetic shape, same probe-key park.
- Known account with ≥1 passkey: real `allowCredentials` from the DB, and the
  challenge parked at the normalised identifier (trimmed, leading `@`
  stripped, lower-cased), which `complete` normalises the same way, so a
  sign-in begun as `Alice@X.com` and finished as `alice@x.com` meets its
  challenge ([[identity-model#Accounts]]).

An anonymous caller cannot probe the handle/email namespace through this
endpoint. A DB SELECT runs on both branches (real query for known; a
never-matching accountId query for unknown), and every branch makes the same
one coordination-store write with the same TTL, so the latency distribution
is the same, and while the store is failing every branch answers the same 503
([[coordination-store#Refusals cost the same, and single use is atomic]]). An
identifier over 255 characters, longer than any account holds, is refused with
400 before any of it.

`/login/passkey/complete` with an identifier costs the same either way too. It
takes the challenge at the normalised identifier, then looks up the presented
credential: on a known identifier because the challenge is there, on an unknown
one because a miss runs the same lookup before it refuses. So `begin` then
`complete` with a credential the caller does not hold makes one store call and
one D1 statement whether or not the identifier names an account
(`osn/api/tests/services/begin-op-sequence.test.ts`).

## Access-token audience

Access tokens carry `aud: "osn-access"`; `verifyAccessToken` asserts it.
This prevents any future token type minted with the same ES256 key from
authenticating access-token routes by accident.

## Related

[[email-verification-api]] tracks the browser API that may one day verify an email address at sign-up.

## What was removed

- **Routes**: `POST /login/otp/{begin,complete}`, `POST /login/magic/{begin,verify}`.
- **Service methods**: `beginOtp`, `completeOtpDirect`, `beginMagic`,
  `verifyMagicDirect`, `issueEnrollmentToken`, `verifyEnrollmentToken`.
- **In-memory state**: `otpStore`, `magicStore`, `consumedEnrollmentTokens`.
- **Config fields**: `magicLinkBaseUrl`, `magicTtl`.
- **Client SDK methods**: `LoginClient.otpBegin/otpComplete/magicBegin/magicVerify`;
  `CompleteRegistrationResult.enrollmentToken`; `passkeyRegisterBegin/Complete`
  take `accessToken` instead of `enrollmentToken`.
- **UI components**: `@osn/auth-ui/MagicLinkHandler` (deleted).
- **Rate-limiter slots**: `otpBegin`, `otpComplete`, `magicBegin`.
- **Metrics**: `osn.auth.magic_link.sent`; `AuthMethod` union narrowed to
  `"passkey" | "recovery_code" | "refresh"`; `AuthRateLimitedEndpoint`
  dropped `otp_begin`, `otp_complete`, `magic_begin`.
- **Body input**: `POST /passkey/register/complete` no longer accepts
  `session_token` in the body; the server derives it from the HttpOnly
  cookie.
