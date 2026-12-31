---
title: OIDC provider
tags: [systems, auth, security, identity]
related:
  - "[[identity-model]]"
  - "[[passkey-primary]]"
  - "[[sessions]]"
  - "[[step-up]]"
  - "[[rate-limiting]]"
  - "[[cire-auth]]"
  - "[[musubi-identity-migration]]"
last-reviewed: 2026-12-31
---

# OIDC provider

`@osn/api` is an OpenID Connect provider. Any app — ours or someone else's — can ask it who the visitor is, get an answer, and never handle a passkey itself.

## Why this exists

A passkey belongs to one domain. The browser stores `SHA-256(rpId)` beside the credential at the moment it is created, and there is no rename. So every product that wants its own sign-in page faces the same fork: share the identity domain, or make the user enrol a second passkey.

The way out is old and boring. Keep the ceremony on the identity domain. Everyone else arrives by redirect and leaves with a token.

That gives four layers, in order of what to reach for first:

| Layer | What it buys | Cost |
|---|---|---|
| **0. OIDC provider** (this page) | Any number of apps, first or third party. Every ceremony runs where the RP ID already matches the origin. | A redirect the user can see |
| **1. First-party session cookie + `prompt=none`** | Silent re-recognition on return visits, no click | Must be a **top-level** redirect. Hidden iframes are dead under Safari ITP and Chrome's third-party cookie work |
| **2. Related Origin Requests** | In-page passkey autofill on another domain, no bounce at all | **Five registrable labels, ever.** See the ceiling below |
| **3. Native `ASWebAuthenticationSession` / Custom Tabs** | Apps share the system browser's cookie jar, so layer 1 works inside a native app | Per-platform wiring |

Layer 0 is the one that scales. Layers 1–3 only remove clicks from it.

### The Related Origin Requests ceiling

WebAuthn L3 §5.11.1: the browser fetches `https://<rpId>/.well-known/webauthn` and reads `{"origins": [...]}`. It counts **registrable labels**, not entries — `a.example.com` and `b.example.com` are one label. Chrome stops at five and silently skips the rest. No error, no console warning; passkeys just stop working on the sixth domain.

So ROR is a small budget for a few marquee domains, not a growth plan. `cireweddings.com` takes one slot. Everything else goes through layer 0.

FedCM is not an option: `IdentityCredential` ships in Chrome only — Safari and Firefox are both `false`.

## The flow

```mermaid
sequenceDiagram
  participant App as Third-party app
  participant B as Browser
  participant IdP as osn-api
  App->>B: redirect to /authorize?client_id&redirect_uri&code_challenge
  B->>IdP: GET /authorize
  alt no session, or a screen is needed
    IdP-->>B: 302 to the consent screen (?request=oar_…&reason=…)
    B->>IdP: GET /authorize/context?request=oar_…
    IdP-->>B: client, scopes, the account's profiles
    B->>IdP: POST /authorize/decision {requestId, profileId, approved, consentShown}
    IdP-->>B: {redirectTo: …?code=cod_…&state=…}
  else already signed in and linked
    IdP-->>B: 302 straight back with ?code=cod_…&state=…
  end
  B->>App: arrives with the code
  App->>IdP: POST /oidc/token (code + code_verifier)
  IdP-->>App: {access_token, id_token, token_type: "Bearer"}
```

## Endpoints

| Endpoint | Who calls it | Notes |
|---|---|---|
| `GET /authorize` | The browser, top-level | Authorization code flow. No TypeBox query schema — a 422 would break the RFC error contract |
| `GET /authorize/context` | The consent screen | Describes the parked request: client, scopes, the signed-in account's profiles, `linkedProfileIds` (every profile the app is on for, the main one first; empty when signed out or while a deletion is pending), `mainProfileId` (null when signed out), `chooseProfile` and `readyProfileIds` ([[#Answering without a consent screen]]), and `pendingDeletion`, true while that account's deletion is pending ([[#An account whose deletion is pending]]). Requires the binding cookie — without it the id reads as unknown (404) |
| `POST /authorize/decision` | The consent screen's Allow; Continue on its chooser and account screen; the page itself, after a sign-in there for a first-party client with nothing to choose ([[authorize-ui#One of our own apps with nothing to choose]]) | Approve or refuse (`approved`), and say whether a consent screen was shown (`consentShown`; left out, it reads as shown). Returns `{redirectTo}` as JSON, not a 302, so `fetch` does not follow it. Requires the binding cookie; `400 login_required` means "re-authenticate, then retry the same request id"; `400 consent_required` refuses an answer sent with `consentShown: false` for a profile that needs a consent screen, and leaves the request alive; `400 access_denied` refuses an approval from an account whose deletion is pending and leaves the request alive |
| `POST /authorize/decline` | The consent screen's every Cancel, signed in or out; the deletion screen's Back | Refuse only. Body `{requestId}`; returns `{redirectTo}` carrying `error=access_denied` to the registered redirect URI. Requires the binding cookie and never reads the session cookie. Unknown, expired, answered and wrong-browser ids all get `400 invalid_request` |
| `POST /oidc/token` | The client's server | Code for tokens. Exempt from the origin guard — there is no browser here |
| `GET /oidc/connections` | The account owner (Bearer access token) | The apps that are on, one entry for each profile and app: client id/name/logo, the profile, scope (`""` when no `/authorize` turned the app on), granted-at, and the app's own remove-my-data screen (`manageDataUrl`) when it passes [[#Manage-your-data link]], null otherwise. An app that is off is not listed, so Revoke takes the link away with the row. A first-party app with no registered client (an enrolment in Zap or Pulse) is not listed either |
| `DELETE /oidc/connections/:clientId?profileId=` | The account owner (Bearer access token, live session; `409 session_stale` otherwise) | Turns the app off for that one profile (Art. 7(3)) and deletes any authorization code in flight for the pair — revocation is immediate, not "after the 60 s code window drains". The app stays on for the account's other profiles. `profileId` is required: without it the call is refused and changes nothing. 404 when the app is not on for the profile, or the profile is another account's. When the client is cire's (`CIRE_OIDC_CLIENT_ID`), a live revoke also ends the account's cire organiser sessions in the background, as sign out everywhere else does ([[sessions#Sign out everywhere else reaches cire]]); no other client's revoke reaches cire. With `CIRE_OIDC_CLIENT_ID` unset, any live revoke logs the back-channel as unconfigured instead. A second revoke finds nothing live, answers 404 and sends nothing; sign out everywhere else sends the calls again |
| `GET /.well-known/openid-configuration` | Anyone | Discovery |
| `GET /.well-known/jwks.json` | Anyone | The active signing public key (`ES256` or RFC 9964 `AKP` `ML-DSA-*`), shared with access tokens; `id_token_signing_alg_values_supported` advertises its `alg` |

Everything is `cache-control: no-store`. `GET /authorize` also sends `Referrer-Policy: no-referrer`, so a rendered error page or a bounce off the authorize URL cannot carry the query string — `client_id`, `redirect_uri`, the PKCE challenge — into a third party's referrer log.

## What the rules actually protect

**Errors render before the client is trusted, and only redirect after.** RFC 6749 §4.1.2.1. An unknown `client_id` or an unregistered `redirect_uri` gets a rendered HTML page — 401 and 400 — and no `location` header. The page (`renderAuthorizeErrorPage`, `osn/api/src/routes/auth/oidc.ts`) says in words what went wrong, keyed off the error code and never printing it or anything the request supplied; it wears Musubi's dead-end card, its colours copied from `musubi/social/src/App.css` (dark unless the system asks for light, as Musubi resolves no preference), and the E2E flow `musubi-authorize` holds the two equal. Its response carries `x-content-type-options: nosniff` and a policy that allows its inline style and nothing else: `default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`. The same page answers a rate-limited `/authorize` (429). Redirecting to a URI the request itself supplied would turn the identity provider into an open redirect, which is the first link in most account-takeover chains. Only once both are known good may an error travel back to the client as `?error=…&state=…`.

**PKCE, S256 only.** No `plain`, no implicit flow, no code without a challenge. A challenge shorter than 43 characters is refused.

**One code, one exchange.** The code table's primary key is `SHA-256(raw code)` and the row is consumed with `DELETE … RETURNING`, so the read and the delete cannot race. Codes live in D1, not the ceremony store, precisely because the store's `get`-then-`delete` can.

**One request id, one decision.** The parked authorization request is claimed in one atomic step, never read and then deleted, whichever way the user decided and through whichever route: of two answers sent at once on one id, exactly one is accepted. A replayed approval cannot mint a second code.

**A profile the account does not own is not a profile.** `completeAuthorization` re-checks ownership before it turns the app on.

**A person signs in to Cire as their main profile.** `MAIN_PROFILE_APPS` in [`services/auth/constants.ts`](../../osn/api/src/services/auth/constants.ts) holds the apps no other profile can have on. A client is held to it when its app key is there, or when its client id is `CIRE_OIDC_CLIENT_ID`, which covers a row seeded with no `app`. `isMainProfileOnly` answers it in four places: the account read behind `/authorize`, the decision (another profile is refused as unknown), the context (which lists the main profile alone, so Musubi's page has nothing to choose) and the exchange.

**Pairwise subjects.** `sub` is `pw_` + base64url of `HMAC-SHA256(salt, sectorIdentifier + "|" + profileId)`. Two clients holding tokens for the same person see two unrelated ids, so they cannot join their records on user id. Derived from the **profile**, not the account — switching profiles gives the client a different subject, which is the point.

**A first-party ID token also carries `osn_profile_id`.** Pairwise subjects are the right default and the wrong primitive for a relying party whose rows already key on OSN profile ids — cire's `wedding_hosts.profile_id`, its listings, its ownership checks. Told only `pw_…`, cire would have to build a second identity table and migrate every existing row. So `buildIdTokenClaims` adds the real profile id **for first-party clients only** (`osn/api/src/services/auth/oidc.ts:1021`); a third-party token never gets it, and the pairwise isolation those clients rely on is untouched. The relying-party side treats it as required: `@shared/osn-auth-client/verify-id-token` surfaces it, and cire refuses a token that lacks it (`token_invalid`) rather than falling back to `sub` — a silent fallback would key rows on an id that changes the moment the sector or salt does. See [[cire-auth]].

**Client authentication is exclusive.** Basic *and* body credentials together is `invalid_request`. A public client presenting any secret is `invalid_client`. A failed Basic attempt gets 401 plus `WWW-Authenticate: Basic realm="oidc"`.

**No refresh tokens, and never an `osn-access` audience.** The token endpoint returns an ID token and a scoped access token bound to the client. It cannot be used to mint a first-party session.

**A parked request belongs to one browser.** When `/authorize` parks a request for the consent UI, the response also sets a per-request HttpOnly cookie (`__Host-osn_oar_…`, 600 s — the request's own TTL) carrying a 256-bit secret whose SHA-256 rides in the parked entry. `/authorize/context` answers a missing or wrong binding exactly like an unknown id, and `/authorize/decision` and `/authorize/decline` refuse it **before** consuming the request — so a leaked, forwarded, or guessed `oar_` id can be neither read, approved nor declined anywhere else, and a forged attempt cannot burn the real user's pending flow.

**Declining needs no session, and grants nothing.** Every Cancel on the consent screen declines, signed in or out, and so does the deletion screen's way back, for an account with no profile to decide with: `POST /authorize/decline` takes the request id and nothing else, checks the binding cookie, claims the request and answers with the refusal redirect, built on the server from the redirect URI and `state` that `/authorize` validated and parked. Its service function cannot reach the database, so it cannot record consent or mint a code, and it makes no freshness demand, since refusing grants nothing. It is a POST only, because the binding cookie is `SameSite=Lax` and browsers send that on a cross-site top-level GET; it stays behind the origin guard like every cookie-bearing POST. Approval still needs a session: the binding cookie alone gets `401` from `/authorize/decision`. A refusal posted there (`approved: false`) must pass the request's freshness demand first, which is why the screen sends none.

**`auth_time` is the session's truth, and freshness demands are enforced.** Codes carry the session row's `authenticated_at` (its `created_at` where that is null) — the moment the user actually authenticated on that device, copied forward across every refresh rotation — never the code-mint time. `max_age` is parsed (digits only, ≤10-year ceiling) and an exceeded value behaves exactly like `prompt=login`: the request parks with `requireAuthAfter = now`, and the decision refuses (`400 login_required`, request left alive) any session authenticated before that instant. `max_age` is also re-checked outright at decision time, because a user can sit on the consent screen while their session ages past it. Every cire sign-in sends `max_age=43200` ([[cire-auth]]). `osn/api/tests/routes/oidc-sign-in-age.test.ts` runs the shared relying party against these routes with it.

**The exchange re-checks that the app is on.** `POST /oidc/token` reads the `profile_apps` row of the profile the code names after PKCE passes and refuses `invalid_grant` when it is absent, off, or does not cover the code's scope, even while another profile of the account has the app on. One read answers that and the claims. The revoke route already deletes in-flight codes, but a code inserted concurrently with the revoke can slip past that delete — the exchange-time re-read closes the race by construction, so withdrawal means *now* under every interleaving.

**A re-grant after revocation starts from zero.** Scope merging holds only for an app that is on (a narrower approval must not shrink an existing grant). Across a revocation boundary the old scope is a withdrawal record: re-approving grants exactly the scopes this request asks for (what the consent screen displays, where one shows), never the union with the withdrawn scopes. This holds against a revoke that lands mid-approval: the merge is written only while the row is as the approval read it (same scope, same `disabled_at`). A change in between makes the approval read the row once more and merge again; a second change in that window fails the approval with a 500 the client can retry, and writes nothing. A row that goes in between is inserted again as a new grant. Widening a scope with no screen turns no app back on: a first-party client that asks for more gets it only while the row is still on with the scope `/authorize` read. When it is not, `/authorize` reads the account once more and answers from that read, by the table in [[#`prompt` handling]]; a second change in that window is a 500, and writes nothing.

**A profile can go before its code is written.** `/authorize` reads the account's profiles and which of them have the app on, then writes a code that names one of them, after its `profile_apps` row where a first-party client turns the app on or asks for a wider scope. When an operator's replay deletes that profile in between ([[identity-model]]), a foreign key refuses the insert, or the wider scope finds no row to go in. `/authorize` then reads the account once more and answers from that read, by the table in [[#`prompt` handling]]: the one profile left with the app on gets the code. It reads once more and no further: a second failed write is a 500. `/authorize/decision` answers `400 invalid_request`, "Unknown profile", when the chosen profile goes before its row or code is written, as for a profile it cannot find. A code whose row has gone is refused at the exchange. Tests: `osn/api/tests/services/auth/oidc-linked-profile-gone.test.ts`, and on D1 `osn/api/tests/d1/authorize-linked-profile-gone.test.ts`.

**A restricted session is not a signed-in session** — a recovery's, or a sign-up's before the new account's first passkey. `/authorize` resolves the visitor from the HttpOnly **session cookie**, not from an access token — so the `osn-recovery` audience, which every access-token verifier rejects, does not reach this decision at all, and a restricted session sets that cookie because passkey enrolment needs it. `verifyRefreshToken` therefore refuses a restricted session unless the caller explicitly asks for one, and token refresh is the only caller that does. Without that default a user midway through account recovery — holding a session that may enrol a passkey and nothing else — could complete an authorization here and be signed into every relying party, which is full access at pulse, cire and zap from a session that has none at the issuer. A restricted cookie is treated exactly like no cookie: `reason=login`, or `login_required` under `prompt=none`, `prompt=create` included, so a relying party that sends a new person to sign up gets no code until the account has its passkey. See [[sessions#The restricted recovery session]]. **Nor is an ordinary session of an account with no passkey.** `verifyRefreshToken` refuses an unrestricted session whose account holds no passkey and has no deletion job, with no option to admit it, so `/authorize`, its context (`signedIn: false`) and its decision (401) read it as no cookie too, whichever osn-api wrote it ([[sessions#An ordinary session needs a passkey]]).

**Reserved client ids do not exist.** `RESERVED_OIDC_CLIENT_IDS` (`osn-access`, `osn-recovery`, `osn-pending-deletion`, `osn-step-up`, and the ARC S2S audiences) is enforced in `findClient` — a row seeded under such a name reads as absent everywhere at once. Self-serve registration cannot collide by construction (`client_id` is server-generated), so the lookup guard covers hand-seeded rows. OIDC access tokens carry a `typ: "at+jwt"` header (RFC 9068), so no verifier can mistake one for an ID token or a first-party token even before checking `aud`.

**Authorization responses name their issuer.** Every redirect back to a relying party, success or failure, carries an `iss` parameter (RFC 9207), advertised in discovery, so a client talking to several providers can tell which one answered.

### An account whose deletion is pending

It signs in to no relying party, first-party or not, and the relying party learns nothing it would not learn from a person who cancels. Its session cookie is a real one ([[sessions#The pending-deletion session]]), so the cookie alone would reach both code paths: an app that is on already, and a first-party app turned on with no screen.

- **`/authorize`.** Once the session resolves and no interaction is demanded (the `create`, `login`, stale `max_age` and `select_account` parks come first, as for anyone), `findAuthorizingAccount` reads the account, its profiles and which have the app on in one statement. While `deleted_at` is set, the request is parked for Musubi's page with `reason=consent`, before any path turns an app on or mints a code; the reason does not name the deletion, since the URL lands in the person's own history. Silent (`prompt=none`), the account is read before `max_age` is checked, since `max_age`'s answer ("older than the requested max_age") names a live session, and a pending account answers `login_required` with "No session", byte for byte what a browser with no session gets, whatever `max_age` says: no silent probe, or pair of probes, can tell the account from none. An account row that is gone answers `access_denied`.
- **The consent screen.** `/authorize/context` says `pendingDeletion: true`, with `linkedProfileIds` empty; it still lists the account's profiles (for Cire the main one alone), so a page from before the flag offers Cancel. Musubi's page shows the deletion screen instead of consent ([[authorize-ui]], [[account-deletion#Signing in to an app during the window]]).
- **The decision.** An approval reads the named profile once, with the tombstone ignored, before the request is claimed (the ownership check after the claim uses the same read); a profile of the deciding account whose deletion is pending gets `400 access_denied`, and the request stays alive. After a keep the account is live, and an approval of the same request id goes through as any other. The exchange reads the profile with `findProfileById`, which finds none of such an account, so a code written by a deletion that lands mid-approval never becomes a token.
- **The way back.** `/authorize/decline` sends the relying party `access_denied` with "The user refused the request", the redirect a Cancel sends. Nothing reaches the relying party while the person is on the screen, nor when they close it.

The parked request keeps its 10-minute life and its binding cookie its 600 s across a keep; neither is extended. Tests: `osn/api/tests/routes/oidc.test.ts` ("GET /authorize for an account whose deletion is pending": the park with and without a consent, the silent answer equal to a signed-out one, with and without `max_age=0`, the Cancel let through, the refused approval that spends nothing, the decline equal to a Cancel, and the client and redirect-URI refusals still first).

## `prompt` handling

| Value | Signed out | Signed in |
|---|---|---|
| absent | interaction, `reason=login` | by which profiles have the app on, below |
| `none` | `error=login_required` | a code where the table below gives one, else its error |
| `login` | interaction | interaction |
| `select_account` | interaction | interaction, `reason=select_account`, even for a first-party client |
| `consent` | interaction | interaction, `reason=consent` |
| `create` | interaction, `reason=create` | interaction, `reason=create` |

`none` combined with any other value is `invalid_request`, per the spec.

`create` is "Initiating User Registration via OpenID Connect 1.0": the relying party is saying this person has no account yet, so the consent screen leads with the sign-up half rather than the sign-in one. It is checked **before** every other branch — a signed-in visitor who clicked "create an account" meant it — and it parks the request with the same `requireAuthAfter = now` that `prompt=login` uses, so the decision only accepts a session created after the request arrived. Registration ends in an enrolled passkey and an adopted session, which satisfies that. `reason` reaches the browser as advisory copy only; the server re-derives every requirement at decision time.

`max_age` composes with the table above: a session older than `max_age` seconds is treated as "signed out" for freshness purposes — interaction with `reason=login` normally, `error=login_required` under `prompt=none`.

With a live session and no `prompt`, the answer goes by how many of the account's profiles have the app on. `prompt=none` gets the error in brackets where the others get a screen:

| Profiles with the app on | First-party client | Third-party client |
|---|---|---|
| none, of one | the app is turned on, code | `reason=consent` (`consent_required`) |
| none, of two or more | `reason=select_account` (`account_selection_required`) | `reason=consent` (`consent_required`) |
| one | code for that profile, main or not; a wider scope is added to its row with no screen | code when its row covers the scopes, else `reason=consent` (`consent_required`) |
| two or more | `reason=select_account` (`account_selection_required`) | the same |

For Cire the account is read as if the main profile were its only one, so a signed-in person gets a code with no screen. The table's rows are the cases of `osn/api/tests/services/auth/oidc-profile-apps.test.ts`.

### Answering without a consent screen

A parked request also keeps whether the app's `prompt` asked for an account
(`select_account`) and whether it asked for a consent (`consent`). A request
parked with neither recorded reads as both asked. From those, the client and
the account's profiles, `authorizeNeeds` (`osn/api/src/services/auth/oidc.ts`)
works out the two context fields the consent screen follows:

- **`chooseProfile`** — true for an account of several profiles when the app is
  on for none or for two or more, or when the app asked for an account or a
  consent.
- **`readyProfileIds`** — the profiles the decision takes with no consent
  screen: none when the app asked for a consent; else every listed profile for
  a first-party client; else, for a third-party one, those it is on for with
  the scopes asked already covered.

Both are empty or false when signed out and while a deletion is pending. The
decision does not trust them: sent `consentShown: false`, it reads the account
again and refuses with `consent_required` unless the profile is ready then. So
a third-party app turned off after the page loaded is not turned back on with
no consent shown, and on that path its row is left as it is. A first-party
app that asked for no consent needs none: Continue, or the page itself after a
sign-in there with nothing to choose, turns it on for the profile, also when it
was turned off meanwhile, as a sign-in with no screen does. Tests:
`osn/api/tests/routes/oidc-authorize-needs.test.ts` and, for a refusal, a
disabled client and the consent count, `oidc.test.ts` beside it.

## Data

Four tables in `@osn/db`:

- `oauth_clients` — the registry. `redirect_uris` is a JSON array; exact match, no wildcards. `sector_identifier` feeds the pairwise subject. `client_secret_hash` is null for public clients. `manage_data_url` is the app's own remove-my-data screen, null when it has none ([[#Manage-your-data link]]). Confidential clients register themselves through the routes below; first-party rows are seeded by hand, because `is_first_party` is not a registration input. `app` names the first-party app a client signs people in to, unique where set, and null for every other client; a check takes `pulse`, `zap` or `cire` alone, and only on a first-party row.
- `oauth_authorization_codes` — id is the hash of the code. 60-second TTL. A redeemed code is deleted on the spot; one still in flight goes when its account signs out everywhere else, revokes the connection, changes its email or disowns a recovery, or when the profile it names is deleted; an abandoned one is left behind, so `runExpiredAuthCodeSweep` (a `DELETE … WHERE expires_at <= now`, riding `oauth_codes_expires_idx`) runs from the Worker's `scheduled` handler alongside the session and deletion sweeps. Nothing reads an expired code — the sweep only keeps the table from growing without bound.
- `profile_apps` — which app is on for which profile: one row per (profile, app), and the only record `/authorize`, the exchange, the list and the revoke go by. `app` is the client's app key: its `app` where the client row has one, else its `client_id`. The app is on while `disabled_at` is null. Scope **merges** while it is on, and is replaced when an app that was off is turned on again; it is null on a row copied from an enrolment, which covers no scope. The write is insert-first (`INSERT … ON CONFLICT DO NOTHING`, then an update on conflict, written only while the row is as read, and the insert again when the row has gone), but for a wider scope with no screen, which is an update alone; `enabled_at` moves with each. Revoking stamps `disabled_at`, on the row under the client's app key and on one still under its client id, deletes the pair's in-flight codes, and keeps the row as the withdrawal record. The row goes with its profile (`ON DELETE CASCADE`), so with the account too.
- `oauth_consents` — the record before `profile_apps`: one row per (account, client). It decides nothing. osn-api writes no new row, reads it only for the data export ([[dsar]]), and deletes from it with the profile it names or the account. The migration that added `profile_apps` copied each live row to the main profile; a live third-party consent that named another profile was not copied, so that app asks again. It copied a revoked row as one that is off: a first-party one to the main profile, a third-party one to the profile it named.

`code_challenge_method` has no column. S256 is the only value the provider accepts, so storing it would only record a constant.

**Registered clients (production).** One so far — cire, seeded by hand on 2026-07-27 because first-party status cannot be self-served:

| Column | Value |
|---|---|
| `id` / `client_id` | `oc_cire` / `cid_cire` |
| `redirect_uris` | `https://api.cireweddings.com/api/auth/oidc/callback` (the seeded row still carries a second entry, `https://api-preview.cireweddings.com/api/auth/oidc/callback`, left dead by the 2026-07-27 preview teardown and pending removal) |
| `sector_identifier` | `cireweddings.com` |
| `allowed_scopes` | `openid profile email` |
| `is_first_party` | `1` |
| `app` | `cire`, set by the migration that added the column |
| `owner_account_id` | null — a platform client, owned by nobody, so account erasure cannot disable it |
| `manage_data_url` | `https://host.cireweddings.com/#/remove-data`, once the owner dispatches and approves the operator action in [[production-deploy]] §3.5; null until then |

The redirect URI points at **cire-api**, never at a browser origin: cire runs the exchange server-side and mints its own cookie, so no OSN token reaches the browser. The secret lives in two places that must move together — `CIRE_OIDC_CLIENT_SECRET` on the cire-api production Worker and `oauth_clients.client_secret_hash` here. Rotating one alone locks organisers out at the token endpoint. cire-api also derives the key for its RSVP digest stop links from this secret ([[cire-rsvp-changes]]), so a rotation voids the stop links in emails already sent. Local development needs its own row in the local D1, with a `http://localhost:8787/…` callback.

**Registered clients (dev).** Nobody seeds the dev row by hand. The musubi stack upserts the same row into `osn-db-dev` from a seed file it imports on the first dev deploy and again whenever the file changes ([[infrastructure-as-code#Seeds and the ARC registration]]): the redirect URI is the dev cire-api origin's `/api/auth/oidc/callback`, derived from `DEV_DOMAIN` exactly as cire-api builds it from `CIRE_API_ORIGIN`, and the hash is the SHA-256 hex of the `dev` Environment's `CIRE_OIDC_CLIENT_SECRET`, which the cire stack uploads to cire-api from the same secret. A step of the musubi stack job, `cire_seed`, computes the hash; the step that deploys holds only the hash, never the secret. So the two sides cannot drift: rotate the dev secret in the `dev` Environment and dispatch **Deploy**, which updates both. The seed also sets the row's `app` to `cire`, and its `manage_data_url` to the dev organiser portal's `/#/remove-data`, built from the same `cireHost` the stack gives osn-api as `CIRE_ORGANISER_ORIGIN`, and a re-import sets it again, as it does the redirect URI. A re-import never clears `disabled_at`, so a dev client someone disabled stays disabled. The SQL the stack generates carries the hash, never the secret.

## Manage-your-data link

An app may carry a link to its own screen for removing a person's data from it. Musubi's Settings › Connected apps shows it on the app's row as "Remove my data from <name>": Musubi's words and the app's registered name, never text the app supplies. It opens in a new tab with `rel="noopener noreferrer"`. cire's is its organiser portal's "Remove my Cire data" screen; Pulse has none (it has a leave route and no screen for it).

**Who writes it.** Operators only: the musubi stack's dev seed, the E2E seed, and in production the operator workflow's `set-cire-manage-data-link`, which the owner dispatches and approves, or the owner's one-row statement that clears it ([[production-deploy]] §3.5). `POST /oidc/clients` does not take it, and no route writes it.

**The rule, checked on every read** (`manageDataLink` in [`services/auth/client-links.ts`](../../osn/api/src/services/auth/client-links.ts)). `GET /oidc/connections` answers the stored value only when all of these hold, and null otherwise:

- the client is enabled and its row exists;
- it is at most 512 characters and parses as a URL;
- it is exactly its own serialisation (`href`): no upper-case scheme or host, backslash, whitespace, default port or Unicode host, so the string sent is the string checked;
- it carries no user name or password;
- its scheme is `https:`, or `http:` to `localhost` or `127.0.0.1` (the redirect-URI rule, `isClientUrlScheme`), checked before the origin, since a `blob:` URL reports the origin inside it;
- the client's `redirect_uris` is a JSON list of strings. The list reads that column unparsed, so a hand-written row holding anything else refuses its own link and never fails the whole list;
- its origin is the origin of one of the client's redirect URIs, or the app origin osn-api's deployment pins to that client id. Today that pin is one entry: `CIRE_ORGANISER_ORIGIN` for `CIRE_OIDC_CLIENT_ID` (`clientAppOrigins`), the same origin a confirmed cire step-up request returns to ([[step-up#App step-up requests]]). Ports, a trailing dot and subdomains all make another origin.

The rule bounds the origin, not the path: the operator who writes the link is trusted for the page on that origin. Following it signs no one in. No first-party flag is required: the origin is one the app's registration or osn-api's own config already vouches for. A refused value counts on `osn.oidc.manage_data_link.refused`, by the rule it failed (`reason`), and is never logged.

Every person with a cire connection sees cire's link, guests included: the guest site signs in through the same client, and the owner chose on 2026-11-20 to show it to everyone, since guests' data is collected through cire too. cire's screen is for hosts today: it says "Leave Cire as a host" and keeps a guest's link to their invitation (englishstreetventures/osn#2448 covers a guest's own removal).

## Rate limits

Nine per-IP limiters: `oidc_authorize` (20/min), `oidc_authorize_context` (60/min), `oidc_authorize_decision` (10/min, one budget for the decision and the signed-out decline), `oidc_token` (60/min), `oidc_connections_list` (30/min), `oidc_connections_revoke` (10/min), `oidc_client_create` (**5/hour** — mints a durable credential; like `email_change_begin` it runs on the coordination store, since no native binding has an hour window), `oidc_client_list` (30/min), `oidc_client_disable` (10/min). See [[rate-limiting]].

## Client registration (self-serve)

`oauth_clients` rows no longer go in only by hand. A signed-in account can register, list, and disable its own relying parties:

| Route | Auth | What it does |
|---|---|---|
| `POST /oidc/clients` | Bearer access token, live session (`409 session_stale` otherwise) | Registers a client. Returns the summary plus `client_secret` **exactly once** (null for public clients); only the SHA-256 is stored |
| `GET /oidc/clients` | Bearer access token | The caller's clients, never the secret in any form |
| `DELETE /oidc/clients/:clientId` | Bearer access token | Disables an owned client — it reads as absent everywhere at once, so new `/authorize` flows refuse and in-flight codes die at the exchange's client lookup. 404 covers "not yours" and "not found" alike |

Trust decisions, all server-owned (`registerClient` + `validateClientRegistration` in `services/auth/oidc.ts`):

- **`client_id` is server-generated** (`cid_` + random) — it can never collide with a reserved audience, and carries no user-chosen content. The `RESERVED_OIDC_CLIENT_IDS` lookup guard stays as defence in depth for hand-seeded rows.
- **Redirect URIs are the open-redirect boundary**: 1–8 of them, ≤512 chars, valid URLs, `https:` only (`http:` tolerated solely for `localhost`/`127.0.0.1` development), no fragments, exact strings.
- **`logo_url` must be https** — it flows into the first-party consent/connections UI as an image `src`.
- **`manage_data_url` is not a registration input** — an operator sets it ([[#Manage-your-data link]]).
- **`sector_identifier` is the client's own `client_id`**, never chosen and never derived from a redirect host — two colluding clients registering the same host could otherwise share a sector and defeat pairwise-subject isolation. A shared sector exists only on hand-seeded first-party rows, where an operator sets it deliberately.
- **Display names that impersonate are refused.** `validateClientRegistration` folds the name to a confusable skeleton (NFKC, lowercase, digit/symbol and Cyrillic/Greek homoglyph folding) and rejects one matching a reserved first-party name such as "Musubi". The consent screen also marks whether an app is verified or a third-party host.
- **`is_first_party` is not a registration input.** First-party status stays a hand-seeded trust decision.
- **Cap: 5 live clients per account** (`MAX_OIDC_CLIENTS_PER_ACCOUNT`); disabling frees the slot.
- **Ownership** (`owner_account_id`) gates list/disable; account erasure disables owned clients and severs the link (rows survive because other people's `profile_apps` rows name them, and they hold no personal data once unlinked). Owned clients appear in the DSAR export as `oidc_clients_owned`.

No step-up on create, deliberately: a freshly minted client is inert until a real user walks through `/authorize` in a browser and consents, so the credential grants nothing by itself — the cap plus the 5/hour limiter bound the abuse surface.

## Configuration

| Variable | Required | What happens without it |
|---|---|---|
| `OSN_PAIRWISE_SALT` | **Yes, outside local** | osn-api refuses to boot. The check is fail closed and wants 32 bytes or more |
| `OSN_AUTHORIZE_UI_URL` | No, but set it | Falls back to `/authorize` on the **first** `OSN_ORIGIN`, silently following list order. Set in prod: `https://musubi.social/authorize` |
| `OSN_ISSUER_URL` | Yes | Already required; it is the `iss` claim and the discovery issuer |

The salt must never change once tokens are live — every pairwise subject would change with it, and every client would see its users as strangers. Treat it as permanent.

The issuer string is an identifier, not branding. The provider moved to `id.musubi.social` on 2026-07-27; because `iss` and the RP ID both changed with it, every passkey was invalidated and recovery codes were the bridge — see [[musubi-identity-migration]]. Pairwise `sub` values survived, because they are keyed on the salt and the client sector, not the issuer host.

## Not built yet

- **`/userinfo`** — the ID token carries what clients need for now.
- **`offline_access`** — third parties get no refresh token, so a long-lived integration must send the user through `/authorize` again.
- **The apex well-knowns** — `/.well-known/webauthn`, `apple-app-site-association` and `assetlinks.json`. The identity domain now exists (`musubi.social`), so this is unblocked; it needs `@musubi/social` to serve those paths, or a Worker in front of the apex. That is layers 2 and 3; layer 0 works without it.

The consent screen is built (2026-07-26): `/authorize` in `@musubi/social` — see [[authorize-ui]]. `@musubi/social` is served from the apex `https://musubi.social`, the same registrable domain as the provider, so `OSN_AUTHORIZE_UI_URL = https://musubi.social/authorize`, served by the `osn-social` Worker ([[social#Deployment]]). The provider names the apex as an origin, so the move changes none of its settings. No other host of the app is in `OSN_ORIGIN` or `OSN_CORS_ORIGIN`, so no consent or ceremony runs anywhere else. The apex is also the WebAuthn RP ID, so it is the one surface that can run a ceremony — see [[musubi-identity-migration]].
