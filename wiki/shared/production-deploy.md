---
title: Production Deploy Runbook (osn + cire)
description: End-to-end runbook for the first production deploy of osn-api and the cire stack (api worker + guest SSR Worker + static portal and marketing sites). Enumerates every required secret/var by source line.
tags: [runbook, deploy, production, osn, cire, secrets, cloudflare]
severity: high
related:
  - "[[observability-setup]]"
  - "[[cire-auth]]"
  - "[[database-environments]]"
  - "[[coordination-store]]"
  - "[[email]]"
  - "[[cire-vendors]]"
  - "[[cire-vendor-billing]]"
  - "[[musubi-identity-migration]]"
  - "[[dev-environment]]"
  - "[[cire-entitlements]]"
  - "[[stripe-webhooks]]"
  - "[[infrastructure-as-code]]"
  - "[[zap]]"
  - "[[arc-token-debugging]]"
  - "[[support]]"
last-reviewed: 2026-12-31
---

# Production Deploy Runbook — osn + cire

> Scope: the first production cut-over of **osn-api** (identity/auth, **now a
> Cloudflare Worker** — `export default { fetch, scheduled }` in
> `osn/api/src/index.ts`, served through `osn/api/src/entry.ts`, which also
> exports the `CoordinationStore` Durable Object class) and the **cire** wedding-invite
> stack (**cire-api** Worker + **cire/invites** guest **SSR Worker** + **cire/host**
> organiser portal, a static site). _(cire/invites was a static Pages site; it is now an SSR Worker — see §3.3.)_
>
> **osn-api is a Worker now (was a long-running Bun process).** All its secrets
> are set with `wrangler secret put … --env <env>` and surfaced **only on the
> `env` binding** (never `process.env` on workerd); non-secret config lives in
> `osn/api/wrangler.toml` `[vars]` / `[env.<env>.vars]`. The Bun dev server
> (`osn/api/src/local.ts`) is unchanged and remains the local devloop only — it
> is **not** the production runtime. §3.1 and §5.1 now use the correct Worker
> framing. Some `osn/api/src/index.ts:NN` line refs below predate the Worker
> entry rewrite and are approximate.
>
> **CI pipeline:** `.github/workflows/production-release.yml` ships every surface to
> production in releases — once a day and by hand, behind two approvals (§5.5). Every
> production Worker, the API Workers included, deploys through its product's Alchemy
> stack (musubi, cire, zap); nothing deploys a production Worker by hand.
> `.github/workflows/deploy.yml` deploys the dev tier, in its own Cloudflare account
> and through the same stacks, on every push ([[dev-environment]]). Section 5 describes
> what the stack jobs run.
>
> Read alongside [[observability-setup]] (Workers traces and logs) and
> [[cire-auth]] (the two-auth model + the cire→osn ARC bridge).

⚠️ **Never put real secret values in this file or any committed file.** Set every
production secret below on the Worker itself, with `wrangler secret put` (osn-api,
cire-api and zap-api are all Workers). No stack uploads a production secret (§5.9).

> **🔀 Domain reshuffle (2026-07-16) — end-state supersedes older `app.`/apex
> framing below.** Apex `cireweddings.com` → marketing **landing** site;
> `invite.cireweddings.com` → **guest** site (`cire/invites`); `host.cireweddings.com`
> → **organiser** portal (moved off `app.cireweddings.com`); `api.` / `id.`
> unchanged. Passkeys survived *that* move (`OSN_RP_ID` stayed the registrable apex
> `cireweddings.com`) — see the next note, which is where they stopped surviving. The full
> cutover — code changes already merged + the manual Cloudflare dashboard steps + the
> osn-api manual redeploy — is in **[[cire-landing]] → "Apex cutover"**. Where a line below
> still says `app.cireweddings.com` as the organiser origin or apex-as-guest-site, read it
> as `host.cireweddings.com` / `invite.cireweddings.com` post-reshuffle.

> **🔑 Identity move (2026-07-27) — supersedes every `id.cireweddings.com` /
> `me.cireweddings.com` reference below.** OSN identity now lives on a zone of its own:
> `osn-api` on **`id.musubi.social`**, `@musubi/social` (identity app + OIDC consent screen) on
> the **`musubi.social` apex**, WebAuthn RP ID **`musubi.social`**. Two consequences worth
> reading before you deploy anything: **every passkey enrolled under `cireweddings.com` is
> dead** (recovery codes are the only way in), and **cire sign-in — organiser, vendor and
> guest linking — now runs through the OIDC redirect**, not a local passkey ceremony.
> Bearer-token verification is unaffected. Full reasoning + cutover order in
> **[[musubi-identity-migration]]**; the client registration and its secret are §3.5.

## How a production move cuts over

A production move — a domain, an API, a migrator — cuts straight over while
traffic is this low: no dual run, no resource-by-resource rollout, and no
rehearsal for its own sake. A first release that fails is fixed forward, and a
short outage is acceptable. The owner set this on 2026-11-12: "we got very
little traffic right now so don't worry too much about doing the safe
transition. We just gotta cut to the alchemy stacks, you did well with the
cautiousness we just don't need it right now". Raise it with the owner again
once traffic grows.

Two things never relax, because they are data, not traffic, and no fix forward
brings them back:

- No stack and no agent creates, replaces or deletes a production database or
  bucket: the owner creates one by hand (§2.4, §2.5), and a stack adopts each under
  its live name ([[infrastructure-as-code#Production API Workers and storage]]).
  Never delete a Durable Object class either, since that deletes the data its
  objects hold.
- Never delete or overwrite a live secret that has no other copy (§5.9).

The production approvals stay as they are (§5.5).

---

## 0. Values to fill before deploy (read this first)

Everything in this list must have a real value before you start. Anything still
marked **TBD** blocks the deploy.

| Value | Used by | Status |
|---|---|---|
| `OSN_JWT_PRIVATE_KEY` / `OSN_JWT_PUBLIC_KEY` (ES256 JWK, base64) | osn-api | **generate** (section 1) |
| `OSN_SESSION_IP_PEPPER` (≥32 bytes) | osn-api | **generate** (section 1) |
| `OSN_TOTP_ENCRYPTION_KEY` (exactly 32 bytes, base64) | osn-api | **DONE — set on dev and on production 2026-09-13** (`set-osn-api-secret` run 34760078500). Production ran without it from the 2026-07-27 cutover until then and answered 503 `Worker misconfigured` on **every** route, not just the TOTP ones — see §7 check 1 for why a deploy succeeds with the key missing. The release's plan guard refuses to deploy osn-api while its Worker lacks the key (§5.9), and the smoke check fails and rolls back a deploy that answers 503. To set it: `openssl rand -base64 32`, **keep your copy** (see below), add it as the `production` Environment secret, then run the `set-osn-api-secret` workflow, which reads it from there. Rotatable, in the fixed order in §10. See [[totp]]. |
| `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` (exactly 32 bytes, base64) | osn-api | **optional** — set only while a rotation drains (§10), and deleted afterwards. Present-but-malformed fails the boot exactly as the current key does. |
| `OSN_RP_ID` (WebAuthn RP ID — registrable domain) | osn-api WebAuthn | **DONE — `musubi.social`** (identity's own registrable apex, as of the 2026-07-27 move — §5.4, [[musubi-identity-migration]]). It covers the apex itself plus every future `*.musubi.social` surface. **This invalidated every passkey enrolled under `cireweddings.com`** — the private half is bound to the RP ID inside the authenticator, so nothing in D1 re-points it. |
| `OSN_ORIGIN` (prod https origins, comma-sep) | osn-api WebAuthn | **DONE — `https://musubi.social`** (the identity app — the one surface that can legally run a ceremony under the new RP ID). The cire origins were **removed** on 2026-07-27: a different registrable domain cannot run a ceremony for RP ID `musubi.social`, so listing them would only have hidden the failure. A change ships with the next release that ships osn-api, through the musubi stack job (§5.1). |
| `OSN_ISSUER_URL` (public https base of osn-api) | osn-api + cire | **DONE — `https://id.musubi.social`** (custom-domain route in `osn/api/wrangler.toml` `[env.production]`; moved off `id.cireweddings.com` 2026-07-27) |
| `OSN_CORS_ORIGIN` (prod app origins, comma-sep) | osn-api | **DONE — `https://musubi.social`** alone (`osn/api/wrangler.toml`, `[env.production.vars]`). No cire origin is on it: no cire page calls osn-api from the browser (the code exchange is server-side on cire-api, and the `/authorize` hop is a top-level navigation, not a CORS request), and the list also feeds the CSRF origin guard, so a cire entry would give any XSS on a cireweddings.com site credentialed access. Add an origin only when it fetches osn-api from a browser. |
| `OSN_EMAIL_FROM` (verified sender) | osn-api | **DONE — `Musubi <hello@musubi.social>`** (Resend sender domain `musubi.social` verified — §1.1). Resend fails closed on a domain it has not verified, which would take OTP step-up down, the path back in after a recovery-code login. See [[email]]. |
| `RESEND_API_KEY` (live email transport) | osn-api | **DONE** — set on the production Worker; delivering since 2026-06-18 (§1.1) |
| `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_EMAIL_API_TOKEN` | osn-api | optional / **legacy** (Cloudflare-email fallback transport; not used now Resend is the live path — §1.1) |
| **The production account's plan: Workers Paid** | osn-api's coordination store (and every Worker, Durable Object and D1 database on the account) | **The owner switches it in the Cloudflare dashboard before the first release that ships the coordination store** — the deploy token has no billing scope. §1.4 |
| `INTERNAL_SERVICE_SECRET` (bearer for the coordination and Musubi AI probes and register-service) | osn-api + its smoke-check step | **required** — the release refuses to deploy osn-api while its Worker lacks it (§5.9), and the post-deploy smoke check sends it to `GET /health/coordination`. It also guards `POST /graph/internal/register-service`, which registers cire's ARC key, and `PUT /graph/internal/service-scopes/:serviceId`, which renews its scopes (§6.2). The `production` Environment secret of that name holds the Worker's value, for the smoke-check step and for the production operator workflow's `register-cire-arc` (§6.2): it is the one Worker secret value that Environment keeps |
| `CIRE_INTERNAL_REVOKE_SECRET` (one value, ≥32 characters) | osn-api + cire-api | **optional; set on both production Workers on 2026-11-19, by the owner** — without it on both Workers, sign out everywhere else, revoking cire's connection, an email change, a disowned recovery, a profile's deletion and an account deletion's soft delete leave cire organiser sessions alone, to end within their 7 days, and the account's address on its guest links ([[sessions#Sign out everywhere else reaches cire]]). To set or replace it: `openssl rand -base64 32`, keep your copy, then `wrangler secret put CIRE_INTERNAL_REVOKE_SECRET --env production` in `osn/api` and again in `cire/api`; no Environment copy (§5.9). On dev: set the `dev` Environment secret, then deploy both the musubi and cire stacks (each Worker gets it only from its own stack's deploy). Rotate the same way, both Workers together: with one side changed every revoke is refused with 401. |
| `CIRE_OWNER_NOTICE_MARK_SECRET` (one value per tier, ≥32 characters) | cire-api | **required** — keys the HMAC each owner-notice mark in `cire-deletion-records` keeps per owner told, and the tags in the day's counts of vendor invites. The release refuses to deploy cire-api while its Worker lacks it, and the dev stack refuses without the `dev` Environment secret. Create it as §5.12 says: on dev before the pull request that requires it merges, on production before the release that ships it. |
| `CIRE_GUEST_LINK_SECRET` (one value per tier, ≥32 characters) | cire-api | optional — seals the unsubscribe and confirm links in every guest email, and tags a mailbox in the day's counts of guest email. Without it the two link routes answer 503 and no guest email is sent. Guest email goes out on production once it and cire-api's own `RESEND_API_KEY` are both set (§5.13). |
| `OSN_ARC_KID_SECRET` (one value per tier, ≥32 characters) | osn-api + zap-api + cire-api | **required** — keys the MAC on osn-api's outbound ARC key ids, held for that alone; each app refuses a key id whose MAC does not verify under its copy before it asks osn-api for the key. The release refuses to deploy any of the three while its Worker lacks it, and osn-api answers 503 while it is shorter than 32 characters or equals `INTERNAL_SERVICE_SECRET`. Set it as §5.11 says before a tier deploys without it: on dev before the next merge, on production before the next release. Rotate it as §5.11 says. |
| `TRUSTED_PROXY_COUNT` (proxy hops in front of osn-api) | osn-api rate limits | optional — CF sets `cf-connecting-ip`, usually unneeded on Workers |
| osn D1 `database_id` per env | osn-api wrangler.toml | **DONE** — dev `a1dfceb8-2e7a-48eb-a161-ad428f3ddff5`, staging `eb71428e-8540-4a30-815f-fb9cd4ae97ea`, prod `767a9ac1-129b-4efa-9fcf-f68ed7a48c38` |
| cire D1 `database_id` | cire-api wrangler.toml | **DONE** — `6e835474-e0a7-4db9-8883-3247c3c891cd` |
| cire R2 buckets | cire-api | **DONE** — `cire-sheets`, `cire-assets` (the `-preview` pair was deleted 2026-07-27) |
| cire `WEB_ORIGIN` allowlist (guest, organiser **and** vendor origins) | cire-api | **DONE — `https://invite.cireweddings.com,https://host.cireweddings.com,https://vendor.cireweddings.com`** (reshuffle 2026-07-16: guest→`invite.`, organiser→`host.`; transitional apex + `app.` pruned post-cutover 2026-07-16) |
| cire `OSN_JWKS_URL` / `OSN_ISSUER_URL` | cire-api | **DONE — `https://id.musubi.social/.well-known/jwks.json` / `https://id.musubi.social`** (must equal osn-api's own `OSN_ISSUER_URL`, so these flip in the **same** deploy as osn-api's) |
| `CIRE_API_ARC_PRIVATE_KEY` + `CIRE_API_ARC_KEY_ID` + `OSN_API_URL` | cire-api | needed only if guest account-linking is enabled (section 6.2) |
| cire/invites `PUBLIC_API_URL`, `PUBLIC_SITE_URL` (build-time) | cire/invites **SSR Worker** | **DONE — `https://api.cireweddings.com` / `https://invite.cireweddings.com`** (set in `production-release.yml`). No `PUBLIC_WEDDING_SLUG` — wedding resolved from the path. `invite.` is served by the `cire-invites` Worker (custom-domain route), not a Pages project — see §3.3. The apex serves the marketing landing site. |
| cire/host `PUBLIC_CIRE_API_URL`, `PUBLIC_OSN_ACCOUNT_URL`, `PUBLIC_CIRE_WEB_URL`, `PUBLIC_MARKETING_URL` (build-time) | cire/host static build (§5.3) | **DONE — `https://api.cireweddings.com` / `https://musubi.social` / `https://invite.cireweddings.com` / `https://cireweddings.com`** (set in `production-release.yml`). `PUBLIC_OSN_ISSUER_URL` is **gone** as of the 2026-07-27 OIDC swap — the frontends never call the issuer |
| `CIRE_OIDC_CLIENT_SECRET` + the `oauth_clients` row for cire | cire-api (secret) + osn D1 | **DONE 2026-07-27** — client `cid_cire` seeded in prod D1, secret set on the production cire-api Worker (§3.2, §6.3). The row's `redirect_uris` still lists the dead `api-preview` callback; pruning it is an open prod-D1 write |
| cire's `manage_data_url` (Musubi's "Remove my data from Cire" link) | osn D1 | **Owner step, not yet run** — dispatch and approve the production operator action `set-cire-manage-data-link`, after the release that ships the column (§3.5, "Set cire's manage-your-data link"). Until then Connected apps shows cire's row with no link |
| Display names stored before the display-name rule | osn D1 | **Dry run and applied run DONE 2026-12-07.** **One applied run still due**: dispatch and approve the production operator action `normalise-display-names` once production osn-api puts back a cancelled deletion's display names by the rule, and not before 2026-12-14T14:38:18Z, when the window of the last deletion begun before the applied run ends. Then again after any restore of `osn-db-prod` (§3.6) |
| musubi/social `VITE_OSN_ISSUER_URL` (build-time) | musubi/social static build (`osn-social`) | **DONE — `https://id.musubi.social`** (set in `production-release.yml`, job `sites`) |
| musubi/social `VITE_TURNSTILE_SITEKEY` (build-time) | musubi/social static build (`osn-social`) | **DONE — `${{ vars.PUBLIC_TURNSTILE_SITEKEY }}`** in the `sites` job. **Not optional**: osn-api holds `TURNSTILE_SECRET_KEY`, and musubi.social is now the only origin running the OSN ceremonies, so a blank sitekey means `400 turnstile_failed` on every sign-in and registration (this is exactly what broke on 2026-07-27). [[turnstile]] |
| `OSN_AUTHORIZE_UI_URL` (OIDC consent screen) | osn-api wrangler.toml | **DONE — `https://musubi.social/authorize`**. Needs the apex to serve `@musubi/social`, which the `osn-social` Worker does (§5.3) |
| **musubi.social zone: the apex on the `osn-social` Worker, `id.` on the osn-api Worker** | The musubi stack's deploy | **DONE — the apex moved from its Pages project to the Worker on 2026-11-10 (release 42817386650).** The musubi stack declares `id.musubi.social` as osn-api's custom domain (zone in-account), and the musubi stack job's smoke check asks `https://id.musubi.social/health`, its JWKS and `/health/coordination` after every release that deploys it (§7). §5.4. |
| **musubi.social on the Turnstile widget** | Cloudflare dashboard | **DONE 2026-07-27.** `id.musubi.social` is not needed — only form-rendering hostnames are. [[turnstile]] |

---

## 1. Pre-flight (lead-time items — start these early)

### 1.1 Resend email setup (sender-domain verification + API key) 📧

osn-api emails OTPs and security notices through **Resend's HTTP API**
(`https://api.resend.com/emails`; transport selection in
`osn/api/src/lib/email-layer.ts`). Resend is the **live transport** — it works on
workerd over plain HTTP and needs no paid Workers plan (the reason the Cloudflare Email
Service path was originally degraded). In a non-local env osn-api needs a real email
provider. Without one it fails closed at startup, which surfaces as a `503 Worker
misconfigured`. The one exception is the degraded-email opt-in `OSN_EMAIL_OPTIONAL` (see
the box below).

> **Production is on the live path and the degraded opt-in is gone.** ✅
> `RESEND_API_KEY` is set on the production Worker and mail has delivered since
> 2026-06-18, so `OSN_EMAIL_OPTIONAL` was removed from
> `osn/api/wrangler.toml` in #160 — production fails closed again. The steps below are
> the reference for a new environment, and the box that follows describes the escape
> valve you would use if a fresh env has to boot before its key lands.

> **The degraded opt-in, if you ever set it.** 🚦 `OSN_EMAIL_OPTIONAL = "true"` in an
> env's `[vars]` keeps the Worker booting in the window before `RESEND_API_KEY` is set. A
> real provider — Resend, or the legacy Cloudflare creds — **overrides the opt-in**.
> While the opt-in is active AND no provider is set, osn-api boots with a
> **no-op email transport** that **DISCARDS** every transactional email (loud redacted
> startup warning); **OTP step-up, email-change OTPs, and every security-notice email
> (the template table in [[email]]) are NOT delivered**.
> **Passkey login is primary and unaffected.** **Do NOT remove `OSN_EMAIL_OPTIONAL` in the
> same change that adds Resend** — set the secret, confirm delivery, *then* drop the opt-in
> (step 7) so there is never a window where the Worker fails closed before the secret lands.

⚠️ In a **new** env, until the domain is verified and the key is set, OTP email does not
arrive. In the **fail-closed default** (opt-in unset, no provider) the Worker 503s. In
**degraded mode** (opt-in set, no provider) the Worker boots but discards mail, per the
box above. The in-memory `LogEmailLive` recorder is local/test only and never runs in
production.

Setup steps (live path — Resend). Production has finished all seven for `cireweddings.com`; the send from `musubi.social` is confirmed after the release that carries the sender change (englishstreetventures/osn#1548):

1. `OSN_EMAIL_FROM` is `Musubi <hello@musubi.social>` (set in `musubiProductionApis`,
   `musubi/infra/src/declaration.ts`, and its mirror in `osn/api/wrangler.toml`
   `[env.production.vars]`, which `PA1` holds equal). The sender domain is `musubi.social`.
2. **Verify the sender domain in Resend** (Resend dashboard → Domains →
   Add Domain). Done for production.
3. Add the **SPF / DKIM / return-path** DNS records Resend provides into the Cloudflare
   DNS zone for the sender domain. The zone is already in-account, so this is quick.
4. Wait for verification to go green.
5. Create a Resend API key (Sending access). Set it on osn-api:
   `bunx wrangler secret put RESEND_API_KEY --env production` (repeat per env as needed).
6. Confirm a real send arrives. Watch `osn.email.send.attempts{outcome="sent"}`.
7. **Then remove `OSN_EMAIL_OPTIONAL`** from that env's `[vars]`, so a future Resend
   outage fails closed again instead of degrading quietly. The PR that added Resend left
   the opt-in in place; you remove it by hand once delivery is confirmed. Done for
   production in #160 — the only trace left in `osn/api/wrangler.toml` is a comment
   recording the removal.

The **Cloudflare Email Service** path stays available as a legacy fallback: onboard the
sender domain in Cloudflare Email Sending, mint an API token with the `Email Sending Write`
permission, store it as `CLOUDFLARE_EMAIL_API_TOKEN`, and note `CLOUDFLARE_ACCOUNT_ID`. It needs the
Workers Paid plan to mail any address the account has not verified
([Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/))
and is **not** the live transport — prefer Resend.

### 1.2 Generate the ES256 JWT key pair

osn-api signs access tokens, OIDC ID tokens, relying-party access tokens, step-up tokens
and recovery-audience tokens with one **ES256 (ECDSA P-256)** key pair. Refresh tokens are
opaque session tokens and are not signed. In any non-local env both halves are **required**;
missing either throws at startup (`osn/api/src/build-deps.ts:129-167`). Without `OSN_ENV`
set, the app silently generates an **ephemeral** pair (tokens die on every restart) — see
section 7's log check.

Generate once (command in `osn/api/src/build-deps.ts:131`):

```bash
node -e "const {subtle}=globalThis.crypto; subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']).then(async k=>{const {exportJWK}=await import('jose');console.log('private:',btoa(JSON.stringify(await exportJWK(k.privateKey))));console.log('public:',btoa(JSON.stringify(await exportJWK(k.publicKey))))})"
```

Store the `private:` value as `OSN_JWT_PRIVATE_KEY` and `public:` as `OSN_JWT_PUBLIC_KEY`
(both base64-encoded JWK JSON). Treat the private key like any other secret.
A public JWK pasted into the private slot imports without error but can only verify, so
`buildAppDeps` (`osn/api/src/build-deps.ts`) fails the boot when the private key lacks
the `sign` usage, rather than letting every token mint fail at request time.

#### Rotate the signing key (dev only)

**Read first.** A rotation replaces the one key; the two keys never overlap.

- A token signed with the old key fails at osn-api at once.
- Downstream services that verify over JWKS keep accepting old-key tokens for up to 5 minutes
  after the swap. That is their JWKS cache (`shared/osn-auth-client/src/jwks-cache.ts:30`). An
  HTTP cache that honours the JWKS header (`osn/api/src/routes/auth/well-known.ts:114`) can hold
  the old key for about 300 seconds, plus up to 60 more while it revalidates. There is no cache
  eviction. Clearing a cache sooner means redeploying that downstream Worker.
- A first-party client refreshes on its first 401; refresh tokens are unaffected. If the retry
  also returns 401, the client signs the user out. One way this happens is a downstream cache
  that holds the new key as unknown for 30 seconds.
- Relying parties get no refresh token. A sign-in in flight fails at the ID-token check, and
  step-up is repeated.
- Do not roll osn-api back to a version from before the rotation. That restores the old key.
- Boot does not check that the two halves match, and the smoke check accepts any ES256 key. A
  mismatched pair is recovered by setting a correct pair, not by rolling back.

Production has no rotation procedure here yet. A production rotation needs a route that sets
both halves in one run, and this section gets that procedure when the route exists.

Dev steps:

1. Generate the pair as above into a file outside the repository. Store each half, then delete the file:

   ```bash
   f=$(mktemp)
   node -e "<the command from §1.2>" > "$f"
   grep '^private:' "$f" | cut -d' ' -f2 | tr -d '\n' | gh secret set OSN_JWT_PRIVATE_KEY --env dev
   grep '^public:'  "$f" | cut -d' ' -f2 | tr -d '\n' | gh secret set OSN_JWT_PUBLIC_KEY  --env dev
   rm "$f"
   ```

2. Dispatch the Deploy workflow (`gh workflow run deploy.yml`). It deploys every dev stack.

3. Check, with the cache bypassed:
   - `curl -s -H 'Cache-Control: no-cache' https://<osn-api dev host>/.well-known/jwks.json` lists one key. Its `kid` equals the RFC 7638 thumbprint of the new public key, computed with `calculateJwkThumbprint` from `jose`.
   - Sign in on dev. The new access token is accepted by an authenticated osn-api route (200).
   - A token minted before the swap gets 401 from that route.
   - One downstream service that verifies over JWKS (cire-api or zap-api on dev) accepts the new token (200).

### 1.3 Generate the session IP pepper

`OSN_SESSION_IP_PEPPER` is the HMAC key that hashes a request's IP into
`security_events.ip_hash`, and it also keys the digests in
`osn/api/src/services/auth/server-mac.ts`, the handle-hold digest
([[account-deletion#Handle holds]]), and the domain-separated HMAC of stored
`recovery_codes.code_hash` rows ([[recovery-codes]]). No session stores an IP
hash. In a non-local env it must be set and **≥32 bytes**, or the app throws
(`osn/api/src/build-deps.ts`).

```bash
openssl rand -base64 48   # ≥32 bytes after decode; store as OSN_SESSION_IP_PEPPER
```

**Rotating it ends every handle hold.** A hold is a keyed hash of the handle, so
under a new pepper no hold matches its handle and every held handle comes free at
once (`osn/api/src/lib/handle-hold.ts:41-43`). Musubi's privacy notice promises
that no one can take a deleted account's handles for 30 days. So:

- Do not rotate production's pepper while an account's deletion is pending, or
  within 30 days of an account's hard delete. Rotate inside that time only when
  keeping the pepper is worse, such as when it has leaked, and accept that every
  hold ends then.
- Nothing outside the database tells an operator whether a hold is live. The
  hard delete logs nothing when it succeeds, osn-api's metrics reach no exporter
  ([[shared/observability/metrics]]), and Workers Logs keep 7 days on Workers
  Paid ([[logging]]). Since no one may read production rows, the rule cannot be
  checked before a rotation: treat every rotation as ending holds that may be
  live. A count of live holds through the `production-operator` workflow would
  answer the question; that action does not exist.

A rotation also voids the passkey challenges, emailed sign-in links and Email
Verification API nonces in flight, which live ten minutes at most
(`server-mac.ts`), so a person part-way through signing in starts again; a
security event recorded after it carries an IP hash no earlier event's can match;
and **every peppered recovery code stops verifying unless the retiring secret is
staged in `OSN_SESSION_IP_PEPPER_PREVIOUS`** (≥32 bytes) alongside the new
`OSN_SESSION_IP_PEPPER`. Keep `OSN_SESSION_IP_PEPPER_PREVIOUS` set across a
planned rotation so existing users' recovery codes keep working.

### 1.4 Workers Paid on the production account

osn-api keeps its limiters longer than a minute, its ceremonies, its single-use
step-up claims and its lockout counters in a Durable Object, the coordination
store ([[coordination-store]]), and every consumer fails closed. On Workers
Free the account's Durable Objects share **100,000 requests a day**; once spent,
every further call fails until 00:00 UTC, so sign-in stops, and anyone can spend
it from the public hosts. On **Workers Paid** ($5 a month) there is no daily
cap: the month includes 1 million requests and the rest is billed
([[free-tier-limits#Cloudflare Durable Objects]]). Paid covers the account's
Workers and D1 too.

The production account must be on Workers Paid before the first release that
ships the coordination store, and stay on it. The deploy token has no billing
scope, so the owner switches the plan in the Cloudflare dashboard. The dev
account stays on Free: a spent allowance there stops only dev sign-in. Why:
[[coordination-store-on-durable-objects]].

### 1.5 Observability

Nothing to provision. The Workers use Cloudflare's own Workers traces and Workers
Logs, set by each Worker's `[observability]` block, and export nothing. If an
`OTEL_*` secret is set on osn-api or cire-api from an earlier plan, nothing
reads it: `loadConfig` parses `OTEL_EXPORTER_OTLP_HEADERS` only alongside an
endpoint. `bunx wrangler secret delete <name> --env production` removes it. No metric has an export path yet
(englishstreetventures/osn#501). See [[observability-setup]] and [[tracing]].

---

## 2. One-time resource creation (D1 + R2)

### 2.1 cire D1 database — ALREADY CREATED ✅

| Field | Value |
|---|---|
| name | `cire-db` |
| database_id | `6e835474-e0a7-4db9-8883-3247c3c891cd` |
| region | `oc` (Oceania / Sydney) |

> **Region note:** all four D1 databases (this `cire-db` + the three osn-db
> dev/staging/prod below) are in **`oc` (Sydney)** — co-located for low AU
> latency (the project is AU-centric). The WEUR databases were deleted and recreated in `oc`; the ids above
> and in §2.3 are the new Oceania ones.

The id is in `cire/api/wrangler.toml`'s `[env.production]` block alone, with no
`migrations_dir`: the cire stack migrates the database (§4). The top-level block, the
local devloop's, names a local-only id, `local:cire-db`, so a command that forgets
`--env production` reaches no deployed database:

```toml
[[env.production.d1_databases]]
binding = "DB"
database_name = "cire-db"
database_id = "6e835474-e0a7-4db9-8883-3247c3c891cd"
```

### 2.2 cire R2 buckets — ALREADY CREATED ✅

Both exist (bindings in `cire/api/wrangler.toml`):

| Binding | Bucket |
|---|---|
| `SHEETS` (spreadsheet import staging) | `cire-sheets` |
| `ASSETS` (invite-builder images) | `cire-assets` |

If you ever need to recreate them:

```bash
bunx wrangler r2 bucket create cire-sheets
bunx wrangler r2 bucket create cire-assets
```

The matching `cire-sheets-preview` / `cire-assets-preview` buckets and the
`preview_bucket_name` fields that named them went with the preview tier on
2026-07-27. Use the local dev server, which fakes R2 on disk.

### 2.3 osn-api D1 databases — ALREADY CREATED ✅

osn-api **is** a Cloudflare Worker now (`main = "src/entry.ts"`, which exports the
`export default { fetch, scheduled }` handler from `src/index.ts` and the
`CoordinationStore` Durable Object class). The databases `osn/api/wrangler.toml` names already exist in
the production account:

| Env | `database_name` | `database_id` |
|---|---|---|
| top-level (no tier uses it) | `osn-db` | `a1dfceb8-2e7a-48eb-a161-ad428f3ddff5` |
| staging (declared, unused) | `osn-db-staging` | `eb71428e-8540-4a30-815f-fb9cd4ae97ea` |
| production | `osn-db-prod` | `767a9ac1-129b-4efa-9fcf-f68ed7a48c38` |

The dev tier's `osn-db-dev` is in the dev account, created and migrated by the
musubi stack ([[dev-environment]]). Wrangler's own build cannot serve osn-api,
which needs the stack's AOT build ([[backend-patterns#Elysia AOT build on Workers]]).

All are in **`oc` (Sydney)** (co-located with cire-db).
The musubi stack migrates `osn-db-prod` (§4.1); staging is migrated by hand (§4.3).
All `0000`→latest migrations apply ✅ to a fresh local D1.

osn-api secrets are set with `wrangler secret put … --env <env>` (§3.1), surfaced
**only on `env`** on workerd — never `process.env`, which is why `src/index.ts` threads
`env` through `buildAppDeps`.

### 2.4 Deletion-record buckets — OWNER STEP before the first release that declares them 🔑

Each product's API Worker records every erasure request it accepts in a private R2
bucket of its own ([[backup-dr#Deletion records outside the databases]]). The stacks
declare and bind them, but production adopts its storage and never creates it: the
plan guard refuses a bucket `create` on production, and the live read refuses an
adopted bucket that does not exist ([[infrastructure-as-code#Production API Workers and storage]]).
So each must exist, with exactly the declared settings, before the release that
first ships them, or that release stops at its guard. Dev needs nothing: the dev
stacks create `osn-deletion-records-dev`, `cire-deletion-records-dev` and
`zap-deletion-records-dev`.

| Bucket | Stack | Worker binding |
|---|---|---|
| `osn-deletion-records` | musubi | osn-api `DELETION_RECORDS` |
| `cire-deletion-records` | cire | cire-api `DELETION_RECORDS` |
| `zap-deletion-records` | zap | zap-api `DELETION_RECORDS` |

From any checkout, with your own Cloudflare login on the production account, for
each of the three:

```bash
bunx wrangler r2 bucket create osn-deletion-records --location enam
bunx wrangler r2 bucket lifecycle add osn-deletion-records "Expire deletion records" "" --expire-days 31 --force
bunx wrangler r2 bucket lifecycle list osn-deletion-records
```

The list shows exactly two rules, both on every prefix: `Default Multipart Abort Rule`
(incomplete multipart uploads aborted after 7 days) and `Expire deletion records`
(objects deleted after 31 days). If the first is missing, add it with
`bunx wrangler r2 bucket lifecycle add <bucket> "Default Multipart Abort Rule" "" --abort-multipart-days 7 --force`.
`--location enam` puts it where cire's buckets and every dev bucket are
([[subprocessors]]). Turn on no public access, CORS or custom domain: the stacks declare none, and the
release's live read refuses a bucket whose lifecycle rules, CORS, `r2.dev` access or
custom domains differ from the declaration (`shared/infra/src/storage.ts`,
`deletionRecordsBucket`).

No secret and no token scope is needed: one `CLOUDFLARE_API_TOKEN` serves every
production stack job, and it already manages cire's buckets.

### 2.5 The billing Worker and its database — OWNER STEP before the first release that declares them 🔑

The cire stack declares `billing-api-cire-production` (`BillingApiCire`) and `billing-db-prod`
(`BillingDb`) and adopts both ([[cire-billing#Production]]). Production creates no API
Worker and no database: the plan guard allows the Worker's `create` only while a Worker of
that name exists live, and refuses a database `create`. The owner made both in the
production account. Before merging the pull request that first declares them, and before
the release that ships it, each must hold what the declaration says, or the release stops
at its guard:

| Resource | Must hold | Why |
|---|---|---|
| `billing-api-cire-production` | Both secret names set, `BILLING_STRIPE_SECRET_KEY` and `STRIPE_BILLING_WEBHOOK_SECRET` (§3.10), and no `STRIPE_SECRET_KEY` | The guard refuses a Worker missing a name its inventory row requires, or holding one it forbids |
| `billing-api-cire-production` | The Cron Trigger `*/15 * * * *` | The guard refuses an adopted Worker whose live schedule differs, since adopting it would replace it |
| `billing-api-cire-production` | The custom domain `billing.cireweddings.com` | A scheduled release adds no host: without it the daily run refuses the whole release until one is dispatched by hand (§5.4) |
| `billing-db-prod` | No table of its own, no jurisdiction, read replication off, its primary in Oceania | The guard passes a database with no migration ledger row only while the release builds it (adopts it, or adopts `BillingApiCire`, the Worker that binds it) and it holds no schema object of its own; a read replication that differs is refused. Alchemy adopts a database in a jurisdiction or another region without a word, and the stack sets no location hint on production, so check both in the dashboard. D1 cannot move a database: one made elsewhere is deleted and made again, empty, under its name, with location Oceania (`oc`), before the first release ([[backup-dr]] counts on every primary being there) |

`env CLOUDFLARE_ACCOUNT_ID=<production account id> bun run --cwd shared/infra
secrets:check-live -- --tier production` shows the Worker's secret names. The first release then plans `[BillingApiCire] create` and `[BillingDb] adopted`,
lists `billing-db-prod is empty: no migration ledger and no schema object of its own, so
the migrate step builds it from its …` under **Live, listed**, builds the
database in the stack job's migrate step, uploads the Worker over the placeholder, and
smoke-checks `POST /webhook`.

Once `record-cire-billing` is green, the owner moves any test-mode Stripe endpoint on
`billing.musubi.social` to `billing.cireweddings.com`, then deletes the musubi stack's
placeholder, `billing-api-production`, which no stack declares and no check reads; the
deletion cannot be undone ([[cire-billing#Retiring the old billing Workers]]).

---

## 3. Secret / variable checklist

> "How to set": **osn-api**, **cire-api** and **zap-api** are Workers — a production
> secret is set on the Worker with `wrangler secret put <NAME> --env production`, from
> the package dir, which names the Worker through `wrangler.toml`'s `[env.production]`
> (§5.9). A production var is declared in its product's stack
> (`musubiProductionApis()`, `cireProductionApis()`, `zapProductionApis()` in
> `<product>/infra/src/declaration.ts`), and the `[env.production.vars]` block in the
> Worker's `wrangler.toml` mirrors it: each stack's `tests/parity.test.ts` fails unless
> the two are equal, so a change goes in both. The site `PUBLIC_*` values are
> **build-time** env vars.

> [!important] The secret inventory says which secrets a production Worker must hold
> `SECRET_INVENTORY` (`shared/infra/src/secrets/inventory.ts`) lists every
> secret osn-api, cire-api, zap-api, cire-invites and billing-api-cire may hold. On production
> the stacks upload none: each value lives on the Worker, and every upload keeps
> the secrets it does not name. Before each deploy the release reads the
> Worker's live secret names and refuses while one the inventory requires is
> missing or one it forbids is present; a live name the inventory does not
> list is shown, not refused. So a secret this section adds goes into the
> inventory's production row in the pull request that first reads it, and onto
> the Worker before the release that ships that pull request. §5.9 has the
> steps; `bun run --cwd shared/infra secrets:check-live -- --tier production`
> shows any drift. See [[infrastructure-as-code#Secrets]].

### 3.1 osn-api (Cloudflare Worker)

osn-api is a Worker: non-secret config is `[vars]` / `[env.<env>.vars]` in
`osn/api/wrangler.toml`; secrets are `wrangler secret put … --env <env>` and surfaced
**only on the `env` binding** (never `process.env`). Run the `secret put` commands from
`osn/api/`. The inventory:

```bash
cd osn/api
# REQUIRED in non-local — Worker fails closed (503 / refuses boot) without these:
bunx wrangler secret put OSN_JWT_PRIVATE_KEY        --env <staging|production>
bunx wrangler secret put OSN_JWT_PUBLIC_KEY         --env <staging|production>
bunx wrangler secret put OSN_SESSION_IP_PEPPER      --env <staging|production>
bunx wrangler secret put OSN_PAIRWISE_SALT          --env <staging|production>
# OSN_TOTP_ENCRYPTION_KEY too — but set it through the `set-osn-api-secret` workflow,
# which checks the decoded length is exactly 32 bytes and refuses a blind overwrite:
bunx wrangler secret put OSN_TOTP_ENCRYPTION_KEY    --env <staging|production>
# Email — REQUIRED non-local UNLESS OSN_EMAIL_OPTIONAL is set (§1.1). RESEND_API_KEY
# is the live transport and is already set on production: verify the sender domain in
# Resend, set the key, confirm a send arrives, THEN remove any OSN_EMAIL_OPTIONAL:
bunx wrangler secret put RESEND_API_KEY             --env <staging|production>
# Cloudflare email creds — OPTIONAL / LEGACY fallback (needs a paid Workers plan;
# not used now Resend is live). Only set if falling back off Resend:
bunx wrangler secret put CLOUDFLARE_ACCOUNT_ID      --env <staging|production>
bunx wrangler secret put CLOUDFLARE_EMAIL_API_TOKEN --env <staging|production>
# REQUIRED on production — the coordination probe and the cire-to-osn ARC bridge (§6.2):
bunx wrangler secret put INTERNAL_SERVICE_SECRET    --env <staging|production>
# Turnstile bot protection (optional in code, §3.4; the production inventory
# requires it on osn-api):
bunx wrangler secret put TURNSTILE_SECRET_KEY        --env <staging|production>
```

| Name | How to set | Required? | Notes |
|---|---|---|---|
| `OSN_ENV` | `[env.<env>.vars]` (`dev`/`staging`/`production`) | **Yes (master switch)** | Per-env in `wrangler.toml`. The top-level `[vars]` and the Bun dev server are `"local"`: ephemeral JWT keys, no `Secure`/`__Host-` cookies, JWT/pepper/email throws skipped, OTPs go to the log recorder. Non-local flips all of that on. |
| `OSN_JWT_PRIVATE_KEY` | `wrangler secret put` | **Yes** | base64 ES256 JWK. Throws if missing in non-local. §1.2 |
| `OSN_JWT_PUBLIC_KEY` | `wrangler secret put` | **Yes** | base64 ES256 JWK; published at `/.well-known/jwks.json`. §1.2 |
| `OSN_SESSION_IP_PEPPER` | `wrangler secret put` | **Yes** | ≥32 bytes or throws. §1.3 |
| `OSN_PAIRWISE_SALT` | **Preferred: the `Set an osn-api Worker secret` GitHub workflow** (`.github/workflows/set-osn-api-secret.yml`, `workflow_dispatch`, `secret: OSN_PAIRWISE_SALT`, production environment) — idempotent, refuses to rotate, never prints the value. Manual `wrangler secret put` remains for non-prod envs. | **Yes** | ≥32 bytes or throws (`build-deps.ts`). HMAC key behind every OIDC pairwise `sub`. **Never rotate it** once clients hold tokens — every subject changes and every client sees its users as strangers. The workflow enforces this: it exits without touching an existing secret. [[oidc-provider]] |
| `OSN_TOTP_ENCRYPTION_KEY` | **Preferred: the `Set an osn-api Worker secret` GitHub workflow** (`.github/workflows/set-osn-api-secret.yml`, `secret: OSN_TOTP_ENCRYPTION_KEY`) — it validates the decoded length and will not overwrite an existing key unless `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` is already staged. Manual `wrangler secret put` checks nothing. | **Yes** | Exactly 32 base64-encoded random bytes (`openssl rand -base64 32`) or the boot throws (`build-deps.ts`). AES-256-GCM key for every stored TOTP secret. **Keep your copy** — Cloudflare never hands it back, and a key nobody escrowed cannot be rotated, only replaced, which makes every enrolled user re-enrol. Missing ⇒ 503 on **every** route, not just TOTP. Rotate in the fixed order in §10. [[totp]] |
| `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` | Same workflow, `secret: OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` | Only while a rotation drains | The outgoing key, held in the second slot of the key ring so old ciphertext still decrypts. Set in §10.1, deleted in §10.4. Present-but-malformed fails the boot exactly as the current key does. [[totp]] |
| `OSN_AUTHORIZE_UI_URL` | `[env.<env>.vars]` | Optional, but **set it** | Absolute URL of the OIDC consent screen. Prod = **`https://musubi.social/authorize`** (`@musubi/social` on the `osn-social` Worker, serving the musubi.social apex). Unset ⇒ `/authorize` on the **first** `OSN_ORIGIN` — which happens to be right under the current config, and would silently break the moment that list is reordered. Keep it explicit. [[oidc-provider]], [[authorize-ui]] |
| `OSN_RP_ID` | `[env.<env>.vars]` | **Yes** | WebAuthn RP ID — must be a **registrable domain**. Prod = **`musubi.social`** since 2026-07-27 (was `cireweddings.com`). The apex, not `id.musubi.social`, so a ceremony is legal on the apex identity app *and* on any future `*.musubi.social` surface. **The change invalidated every passkey enrolled under `cireweddings.com`** — a private key is bound to its RP ID inside the authenticator, so recovery-code login is the only way back in. [[musubi-identity-migration]] |
| `OSN_ORIGIN` | `[env.<env>.vars]` | **Yes** | Comma-sep accepted WebAuthn origins; prod **https** origins. Prod = **`https://musubi.social`** — the identity app, and the only origin same-site with the RP ID. The cire origins were **removed** on 2026-07-27; a ceremony from `host.`/`vendor.`/`invite.cireweddings.com` is now illegal no matter what this list says, so listing them would only mislead. |
| `OSN_ISSUER_URL` | `[env.<env>.vars]` | **Yes** | Public https base URL of osn-api → JWT `iss`; must match what cire verifies. Prod = **`https://id.musubi.social`** (custom-domain route in `wrangler.toml` `[env.production]`). |
| `OSN_CORS_ORIGIN` | `[env.<env>.vars]` | **Yes** | Comma-sep prod app origins. In a secure env an empty list **throws** at `assertCorsOriginsConfigured` (`lib/cors-config.ts`) — Origin/CSRF guard is mandatory. Prod = **`https://musubi.social`**: no cire page calls osn-api from the browser, and the list also feeds the CSRF origin guard. `OSN_ORIGIN`, a different list, governs WebAuthn ceremonies. |
| `RESEND_API_KEY` | `wrangler secret put` | **Yes\* (live transport)** | Resend API key (bearer). **Set on production.** When set in non-local → `ResendEmailLive` (POST `https://api.resend.com/emails`); **wins over the Cloudflare creds and the opt-in**. Fail-closed at startup if no provider is set in non-local — **unless `OSN_EMAIL_OPTIONAL` is set** (then degraded no-op). §1.1 |
| `CLOUDFLARE_ACCOUNT_ID` | `wrangler secret put` | Optional / **legacy** | Cloudflare-email fallback transport (paid Workers plan). Used only if `RESEND_API_KEY` is absent. §1.1 |
| `CLOUDFLARE_EMAIL_API_TOKEN` | `wrangler secret put` | Optional / **legacy** | Cloudflare-email fallback bearer token. Same role as `CLOUDFLARE_ACCOUNT_ID`. §1.1 |
| `OSN_EMAIL_OPTIONAL` | `[env.<env>.vars]` | No (default off) | **Explicit degraded-email opt-in.** Truthy (`true`/`1`/`yes`/`on`) → boot with a **no-op email transport** (transactional mail DISCARDED, loud startup warning) when **no real provider** (`RESEND_API_KEY` / `CLOUDFLARE_*`) is set in a non-local env, instead of failing closed. **Set in no env today** — removed from prod `[vars]` in #160 once Resend delivery was confirmed, so production fails closed again. A real provider wins — the opt-in is ignored when `RESEND_API_KEY` (or the Cloudflare creds) is present. §1.1 |
| `OSN_EMAIL_FROM` | `[env.<env>.vars]` (or secret) | **Yes (prod)** | Verified sender address. Prod = **`Musubi <hello@musubi.social>`** (set in `musubiProductionApis`, `musubi/infra/src/declaration.ts`, and its mirror in `osn/api/wrangler.toml`, which `PA1` holds equal). Resend-verified domain from §1.1. |
| `RESEND_API_URL` | **Never set** | **Must be absent** | Local emulation only ([[email#Local emulation]]). osn-api refuses to boot with it in any non-local tier (503 on every route), and the release refuses to deploy osn-api while its Worker holds it as a secret (§5.9). |
| `OSN_EMAIL_VERIFICATION_API` | `[env.production.vars]` and `musubiProductionApis` (`musubi/infra/src/declaration.ts`), which PA1 holds equal | No (default off) | Truthy (`true`/`1`/`yes`/`on`) lets sign-up accept a browser Email Verification API token, which proves the address with no emailed link. **`true` on production**, and on dev, set in `musubiDeclaration` ([[email-verification-api#Our code]]). Read once, in `build-deps.ts`. |
| `OSN_EMAIL_VERIFICATION_EMULATOR_URL` | **Never set** | **Must be absent** | Local E2E only: points the token verifier at a stand-in issuer. osn-api refuses to boot with it unless `OSN_ENV` is exactly `local`, and the release refuses to deploy osn-api while its Worker holds it as a secret (§5.9). |
| `INTERNAL_SERVICE_SECRET` | `wrangler secret put` | **Yes** | Bearer secret for `GET /health/coordination` (`routes/health-coordination.ts`), which the post-deploy smoke check asks, for `GET /health/ai` (`routes/health-ai.ts`) and `GET /health/support` (`routes/health-support.ts`), which dev's check alone asks, for `POST /graph/internal/register-service` (`routes/graph-internal.ts`), which registers cire-api's ARC public key, and for `PUT /graph/internal/service-scopes/:serviceId` beside it, which renews its scopes (§6.2). Each answers 501 when it is unset, and a 501 from the probe fails the smoke check, which rolls the deploy back. zap-api registers its ARC key with its own copy, so the two hold one value, generated (`openssl rand -base64 32`), never chosen. It keys no MAC, and osn-api answers 503 while `OSN_ARC_KID_SECRET` equals it (row below). The `production` GitHub Environment holds the same value for the smoke-check step and for the production operator workflow's `register-cire-arc` (§6.2). |
| `TURNSTILE_SECRET_KEY` | `wrangler secret put` | **Optional (key-optional)** | Cloudflare Turnstile secret. When set, `/register/begin` + `/login/passkey/begin` **require** a valid Turnstile token and **fail-closed** (reject on missing/invalid/duplicate; single-use enforced by Cloudflare). When unset, those gates are skipped and the flows behave as before — safe to leave unset until the widget exists. **Currently SET** on `osn-api-production` (#160), so the gates bite. Server half of the sitekey baked into the **musubi/social** build as `VITE_TURNSTILE_SITEKEY` (§3.3) — it was the organiser-portal build until the 2026-07-27 OIDC swap moved the ceremonies. Create the widget in §3.4. (`build-deps.ts` → `createTurnstileVerifier`). |
| `TRUSTED_PROXY_COUNT` | `[env.<env>.vars]` | Optional | On Workers, Cloudflare sets `cf-connecting-ip`, so this is usually unneeded. Set only if a proxy sits in front and XFF must be trusted N hops. |
| `OSN_RP_NAME` | `[env.<env>.vars]` | Optional | Display name in passkey prompts and the issuer label in authenticator apps (default: the instance name, `Musubi`). Display only: changing it leaves existing passkeys and authenticator codes working, since sign-in checks `OSN_RP_ID` and the TOTP secret, never the name. |
| `OSN_ACCESS_TOKEN_TTL` / `OSN_REFRESH_TOKEN_TTL` | `[env.<env>.vars]` | Optional | Defaults 300s / 2592000s. A set value that is not a whole number of seconds above 0 fails the boot with an error naming the variable: the access TTL is every access token's `exp` and the `expires_in` a grant answers, and the refresh TTL sets every session's expiry and how long a rotation record proves reuse (`build-deps.ts`). |
| `PULSE_API_URL` / `ZAP_API_URL` / `CIRE_API_URL` | `[env.production.vars]` (dev: the musubi stack) | `ZAP_API_URL` set: `https://zap.cireweddings.com`; `CIRE_API_URL` set: `https://api.cireweddings.com`; `PULSE_API_URL` unset | Where the account deletion's preview, fan-out and session end, and the account export, reach each app (`services/deletion-apps.ts`). No fallback: a deployed tier with neither an app's URL nor its name in `OSN_DELETION_ABSENT_APPS` holds every deletion (409 `could_not_check`), and a URL that is not `https:` fails the Worker's boot (503). [[account-deletion#The app contract]] |
| `OSN_DELETION_ABSENT_APPS` | `[env.production.vars]` (dev: the musubi stack) | Set: `pulse` | Apps this tier does not run, comma-separated: the deletion skips them. A name that is no app fails the boot (503), and so does an app both given a URL and listed. pulse-api has no Worker on any tier. `musubi/infra/tests/deletion-apps.test.ts` holds the stack's values to the tier's hosts. |
| `OSN_DELETION_FANOUT_MAX_JOBS` | `[env.production.vars]` | Set: `50` | Deletion jobs one fan-out pass reaches, and accounts one hard-delete pass erases, from 1 to 200 (`index.ts` `scheduled`). Unset, as on dev, it is 4, inside Workers Free's 50 D1 queries a cron run ([[free-tier-limits]]). |
| `OSN_BILLING_FORGET_MAX_PASSES` | `[env.production.vars]` | Set: `3` | Passes of the billing forget queue one cron run makes, from 1 to 3, each up to 8 `forget` calls to the billing Worker; another pass runs only while the last was full and the Worker answered `ok: true` for at least one (`index.ts` `scheduled`). Unset, as on dev, it is 1, inside Workers Free's 50 D1 queries a cron run ([[free-tier-limits]]). A value outside 1 to 3 is logged and one pass made. [[account-deletion#Organisation billing]] |
| `CIRE_OIDC_CLIENT_ID` | `[env.production.vars]` | Set: `cid_cire` | cire's OIDC client id, which every cire organiser-session revoke needs: it finds the accounts that signed in to cire by their `profile_apps` rows, keyed `cire` or by this client id. Ending them goes to `CIRE_API_URL` (row above), which with this must equal cire-api's own `CIRE_API_ORIGIN` / `CIRE_OIDC_CLIENT_ID`; `cire/infra/tests/cross-stack.test.ts` holds them equal. Nothing is sent while `CIRE_INTERNAL_REVOKE_SECRET` is unset or shorter than 32 characters: each sign out everywhere else, revoke of cire's connection, email change, disowned recovery, profile deletion and soft delete of an account logs `cire organiser sessions not revoked: back-channel unconfigured` instead. |
| `CIRE_INTERNAL_REVOKE_SECRET` | `wrangler secret put` | Optional; set on production 2026-11-19 | The bearer cire-api's organiser-session revoke checks, at least 32 characters (osn-api treats a shorter one as unset). Same value on cire-api; how to set it is in the pre-deploy table at the top of this page. |
| `OSN_ARC_KID_SECRET` | `wrangler secret put` (§5.11) | **Yes** | Keys the MAC on osn-api's outbound ARC key ids, held for that alone. osn-api answers 503 while it equals `INTERNAL_SERVICE_SECRET`, and on a deployed tier while it is unset or shorter than 32 characters. Same value on zap-api and cire-api; check it before the put, as §5.11 says. |

> [!important] zap-api and cire-api answer the account deletion before osn-api asks
> osn-api asks every app it reaches (`ZAP_API_URL`, `CIRE_API_URL`) before it schedules a deletion, and holds the deletion with 409 `could_not_check` while an app answers 404 or an error. A release that ships a new deletion route on zap-api or cire-api ships that stack before or with the musubi stack; while osn-api is ahead of an app, deletions wait, and nothing is lost.

### 3.1b Access-token issuer pinning (all downstream Workers)

Since 2026-08-30 every service that verifies an OSN access token pins the
`iss` claim, not just the signature and audience. A token minted by a
different OSN deployment verifies fine against its own JWKS; `iss` is the only
claim that says which deployment minted it.

That makes `OSN_ISSUER_URL` a **paired** value: the verifier's copy must equal
what osn-api mints, byte for byte, so **the two flip in the same deploy**. A
mismatch 401s every authenticated request, and the 401 is indistinguishable
from an expired token — there is nothing in the response to say the issuer is
wrong.

| Worker | Var | Required? | Prod value |
|---|---|---|---|
| osn-api | `OSN_ISSUER_URL` | **Yes** | `https://id.musubi.social` — the value every row below must match |
| cire-api | `OSN_ISSUER_URL` | **Yes — 503 without it** | `https://id.musubi.social` |
| pulse-api | `OSN_ISSUER_URL` | **Yes** | `https://id.musubi.social` (no deploy job yet) |
| zap-api | `OSN_ISSUER_URL` | **Yes** | `https://id.musubi.social` (declared by the zap stack, `zapProductionApis()`) |

A trailing slash on either side is tolerated — the comparison normalises both
— but nothing else is. An **empty** value is rejected outright rather than
read as "no issuer check": a half-configured tier fails closed instead of
quietly accepting tokens from anywhere.

### 3.2 cire-api (Cloudflare Worker)

| Name | How to set | Required? | Notes |
|---|---|---|---|
| D1 `database_id` | `wrangler.toml` `[env.production]` | **Yes** | §2.1 — `6e835474-e0a7-4db9-8883-3247c3c891cd`, already set. The top-level block names a local-only id. |
| `WEB_ORIGIN` | `wrangler.toml` `[env.production.vars]`, and the cire stack's production variables (`cire/infra/src/declaration.ts`) with the same value | **Yes** | Comma-sep allowlist; must include the guest, organiser **and** vendor origins. Each entry must be an exact origin (`new URL(o).origin === o`: no path, trailing slash or userinfo) over `https://`, or the Worker fails closed at the edge with a 503; `http://localhost` is accepted only when `OSN_ENV` is `local` (`cire/api/src/lib/web-origin.ts`). Prod = **`https://invite.cireweddings.com,https://host.cireweddings.com,https://vendor.cireweddings.com`**. |
| `MARKETING_ORIGIN` | `wrangler.toml` `[env.production.vars]`, and the cire stack's production variables (`cire/infra/src/declaration.ts`) with the same value | No | The marketing site's origin, whose `/privacy/hosts/` page an account erasure's kept item links. Unset or not `https:`, the item has no link and the Worker starts as usual (`cire/api/src/lib/hosts-notice-url.ts`). Prod = **`https://cireweddings.com`**. |
| `OSN_JWKS_URL` | `wrangler.toml` `[env.production.vars]` | **Yes** | Deployed osn-api JWKS URL (`<OSN_ISSUER_URL>/.well-known/jwks.json`). Prod = **`https://id.musubi.social/.well-known/jwks.json`**. |
| `OSN_ISSUER_URL` | `wrangler.toml` `[env.production.vars]` | **Yes — Worker answers 503 without it** | Deployed osn-api origin; must equal osn-api's own `OSN_ISSUER_URL`, since it is the `iss` claim cire checks. Since 2026-08-30 it is on the edge required-vars list (`cire/api/src/index.ts`), so an unset value takes the Worker down rather than falling back to the localhost default and 401ing every request with nothing to say why. Prod = **`https://id.musubi.social`**. |
| `OSN_AUDIENCE` | `wrangler.toml` `[env.production.vars]` | **Yes** | `osn-access` (the user access-token audience). |
| `CIRE_API_ARC_PRIVATE_KEY` | `wrangler secret put CIRE_API_ARC_PRIVATE_KEY` | **Conditional** | ES256 JWK (string). Only if guest account-linking is enabled (§6.2). Absent ⇒ linking `POST` answers 503 (`src/index.ts:78-85`, `services/osn-bridge.ts:99-113`). |
| `CIRE_API_ARC_KEY_ID` | `wrangler secret put CIRE_API_ARC_KEY_ID` | **Conditional** | `kid` matching the public key registered in osn-api `service_accounts` for serviceId `cire-api`. §6.2 |
| `OSN_API_URL` | `wrangler secret put OSN_API_URL` (or var) | **Conditional** | osn-api base URL the ARC bridge calls. §6.2 |
| `CIRE_API_ORIGIN` | `wrangler.toml` `[env.production.vars]` | **Yes** | This Worker's own public origin. It builds the OIDC redirect URI (`<origin>/api/auth/oidc/callback`), which must match one of the client's registered `redirect_uris` **byte for byte**. Prod = **`https://api.cireweddings.com`**. |
| `CIRE_OIDC_CLIENT_ID` | `wrangler.toml` `[env.production.vars]` | **Yes** | **`cid_cire`** — the registered client. Not a secret. |
| `CIRE_OIDC_CLIENT_SECRET` | `wrangler secret put CIRE_OIDC_CLIENT_SECRET --env production` | **Yes** | The client secret, presented as `client_secret_post` at the token endpoint. Must be the pre-image of `oauth_clients.client_secret_hash` in osn's D1 — **rotate both together or organiser sign-in dies at the exchange** (§3.5). Any of the five OIDC values (these three, `OSN_ISSUER_URL` and `OSN_JWKS_URL`) absent ⇒ `/api/auth/oidc/*` sends the browser to the organiser `/login` with `?auth_error=sign_in_unavailable`, and logs `OIDC client config incomplete` (`oidcConfigFromEnv` in `src/lib/oidc.ts`). This secret also derives the keys of the RSVP digest's stop links and of the `basis` on an organiser's read of one reply, so without it both routes answer 503 ([[cire-rsvp-changes]], [[cire-rsvp-questions#The read]]). |
| `CIRE_OPS_EMAIL` | `printf '%s' "$VALUE" \| bunx wrangler secret put CIRE_OPS_EMAIL --env production` from `cire/api` (§5.9). cire-api's production row in `shared/infra/src/secrets/inventory.ts` lists it as optional; no Environment copy | **Optional** | The operator address for the daily "vendor claims are waiting for review" email and the R2 orphan reconcilers' alerts ([[backup-dr]]), which need `RESEND_API_KEY` and `CIRE_OTHER_EMAIL_ENABLED` on this Worker too (`src/index.ts` `scheduled`, [[email#Configuration]]), and for the alert that guest email is failing, which goes through Cloudflare and needs its domain onboarded instead ([[email#The operator's alert through Cloudflare]]). A secret because the repo is public. Where an email cannot go, the log line is the only signal. [[cire-vendors]] |
| `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS` | `wrangler secret put CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS --env production` | **Optional** | Comma-separated wedding ids whose households get the household member step ("Who are you?", reply attribution, `member_required`, "Answered by") only while `cire.account-linking` is on for them (and the ARC bridge is configured); every other guest household always gets it. A secret because the repo is public and a wedding id is the couple's; never a `[vars]` entry, since a declared var's name cannot also be a secret. Unset or empty ⇒ no wedding excluded. The owner finds an id by hand, never an agent and never in a pull request, issue or changeset: `bunx wrangler d1 execute cire-db --env production --remote --command "SELECT id FROM weddings WHERE slug = '<slug>'"`. Set it **before** approving the release that first deploys the code reading it, or that wedding's households are asked "Who are you?" and their replies stamped until it lands; rows stamped by then keep their stamp. An isolate reads it once when it builds the app and logs `member step exclusion loaded` with the count (a warning when an entry is not a `wed_…` id), never the ids; a later change reaches a warm isolate only once cire-api deploys again, and a release deploys it only when its code or declaration changed (§5.9). [[cire-auth]] |
| `CIRE_INTERNAL_REVOKE_SECRET` | `wrangler secret put CIRE_INTERNAL_REVOKE_SECRET --env production` | **Optional; set on production 2026-11-19, by the owner** | What osn-api presents to `POST /internal/revoke-organiser-sessions`. Unset or shorter than 32 characters ⇒ the route answers 503, and osn-api's sign out everywhere else, cire connection revoke, email change, disowned recovery, profile deletion and account deletion's soft delete leave organiser sessions alone. The same value osn-api holds; how to set it is in the pre-deploy table at the top of this page. [[cire-auth]] |
| `CIRE_OWNER_NOTICE_MARK_SECRET` | `printf '%s' "$VALUE" \| bunx wrangler secret put CIRE_OWNER_NOTICE_MARK_SECRET --env production` from `cire/api` (§5.12) | **Yes** | Keys the HMAC-SHA-256 of `<wedding id>:<profile id>` that each owner-notice mark keeps per owner told (`src/lib/owner-notice-markers.ts`), and derives the keys behind the four tags in the day's counts of vendor invites (`src/lib/vendor-invite-tags.ts`). At least 32 characters; absent or shorter ⇒ the payout-holder email goes to every owner and no mark is read or written, and the two routes that send a vendor's claim invite answer 503. Held by cire-api alone. |
| `CIRE_GUEST_LINK_SECRET` | `printf '%s' "$VALUE" \| bunx wrangler secret put CIRE_GUEST_LINK_SECRET --env production` from `cire/api` (§5.13) | No | Derives (HKDF-SHA-256) the AES-GCM keys that seal the unsubscribe and confirm links in guest email, and the HMAC key that tags a mailbox in the day's counts of guest email (`src/lib/guest-comms-links.ts`). At least 32 characters; absent or shorter ⇒ `/api/guest-comms/*` answer 503 and no guest email goes. Held by cire-api alone. |
| `OSN_ARC_KID_SECRET` | `printf '%s' "$VALUE" \| bunx wrangler secret put OSN_ARC_KID_SECRET --env production` from `cire/api` (§5.11) | **Yes** | The value osn-api keys the MAC on its ARC key ids with, the same on all three Workers. osn-api's account deletion and export calls are refused before any key fetch unless their key id carries a MAC under it. Unset or shorter than 32 characters ⇒ no key id is checked, and a short one is logged once per app build; the release refuses to deploy cire-api while its Worker lacks it. |
| `CIRE_OPERATOR_ERASURE_SECRET` | Put for one run and deleted after, from the repository root: `bunx wrangler secret put CIRE_OPERATOR_ERASURE_SECRET --env production --config cire/api/wrangler.toml < ~/cire-erasure.secret`, then `bunx wrangler secret delete CIRE_OPERATOR_ERASURE_SECRET --env production --config cire/api/wrangler.toml` ([[dsar#Erasing a payout account's holder by email]]); no Environment copy | **Must be absent at a release; set only for a run** | The bearer an operator presents to `POST /internal/erase-cire-data`, a fresh `openssl rand -hex 32` each run. Unset or shorter than 32 characters ⇒ the route answers 503. cire-api's production row in `shared/infra/src/secrets/inventory.ts` lists it as forbidden, so a release that ships cire-api refuses while one is left behind, naming the `wrangler secret delete` to run; that holds back the whole release, and a release that leaves cire-api out does not look. |
| `CIRE_DELETION_REPLAY_SECRET` | Put for one run and deleted after, from the repository root, on the Worker and in the `production` Environment under the same name: `bunx wrangler secret put CIRE_DELETION_REPLAY_SECRET --env production --config cire/api/wrangler.toml < ~/cire-replay.secret` and `gh secret set CIRE_DELETION_REPLAY_SECRET --env production < ~/cire-replay.secret`, then `bunx wrangler secret delete …` and `gh secret delete CIRE_DELETION_REPLAY_SECRET --env production` ([[backup-dr#cire-api, after a restore of cire-db]]) | **Must be absent at a release; set only for a run** | The bearer `production-operator.yml`'s `replay-deletions` job presents to `POST /internal/deletion-records/replay` when `product` is `cire`, a fresh `openssl rand -hex 32` each run, a release of holds included. It can delete and restore weddings and erase seats. Unset or shorter than 32 characters ⇒ the route answers 501; a wrong bearer answers 401, and 429 past ten a minute from one address. cire-api's production row in `shared/infra/src/secrets/inventory.ts` lists it as forbidden, so a release that ships cire-api refuses while one is left behind, naming the `wrangler secret delete` to run; that holds back the whole release, and a release that leaves cire-api out does not look. |
| `CIRE_R2_RECONCILE_DISABLED` | `wrangler.toml` `[env.production.vars]` (and every other tier's vars block) | **Yes — `"false"` or `"true"`** | Tier-wide switch for the cron's two R2 orphan reconcilers. `"true"` (any value but `"false"`) leaves both out of `scheduled`, logs `r2 reconcile disabled by CIRE_R2_RECONCILE_DISABLED` and emails `CIRE_OPS_EMAIL` each run; every other cron job still runs. It changes only with a deploy; to stop the reconcilers at once, around a `cire-db` restore, put `reconcile/stop` in each bucket instead ([[backup-dr]]). A dashboard edit is written back by the next deploy. Never a secret: it is a declared var. `tests/services/r2-reconcile.test.ts` fails unless every tier holds `"false"` or `"true"`. |
| `RESEND_API_KEY` | `printf '%s' "$VALUE" \| bunx wrangler secret put RESEND_API_KEY --env production` from `cire/api` (§5.9) | No | The same value as osn-api's: both send through one Resend account. With `CIRE_GUEST_LINK_SECRET` it turns guest email on (§5.13). Every other cire-api email also needs the variable `CIRE_OTHER_EMAIL_ENABLED` at `true`, set on no tier ([[email#Configuration]]) |
| `ENQUIRY_HANDOFFS_PER_RUN`, `ENQUIRY_OWED_EMAILS_PER_RUN` | `wrangler.toml` `[env.production.vars]`, and the cire stack's production variables (`cire/infra/src/declaration.ts`) with the same values | **Optional** | How many waiting enquiries the daily run hands to their vendors, and how many owed emails it sends again. Prod = **`20`** and **`10`**; unset or blank ⇒ 10 and 5, which dev keeps. A whole number from 1 to 100, in digits; anything else logs a warning and keeps the default. Each is at most one email, so check the mail plan's daily allowance before raising either ([[free-tier-limits]]). |
| `RESEND_API_URL` | **Never set** | **Must be absent** | Local emulation only ([[email#Local emulation]]). In a deployed tier cire-api refuses it: no mail is sent, and `email disabled: Resend misconfigured` is logged. The release refuses to deploy cire-api while its Worker holds it as a secret (§5.9). |
| `TURNSTILE_SECRET_KEY` | `wrangler secret put TURNSTILE_SECRET_KEY` | **Optional (key-optional)** | Cloudflare Turnstile secret. When set, the guest **`/api/claim`** + **`/api/rsvp`** endpoints require a valid Turnstile token and **fail-closed** (403 on missing/invalid/duplicate). Unset ⇒ those gates are skipped (guest flow unchanged). Same widget/secret as osn-api — the widget's domains must cover every gated origin. **Currently unset** on `cire-api-production`: a mismatched secret rejected every guest claim on 2026-07-20 and was deleted, which reverts the gate to a no-op. Create the widget in §3.4. (`src/index.ts` → `createTurnstileVerifier`). |

> ⚠️ **cire `wrangler.toml` env nuance:** pass `--env production` to every
> `wrangler` command run against production (`secret put`, `secret list`,
> `d1 time-travel`). Without it Wrangler reads the **top-level** config — the local
> devloop's, whose database id is local-only — not production. The cire stack, not
> Wrangler, deploys the production Worker (§5.2) and migrates its database (§4).
>
> Named envs inherit **nothing**, so `[env.production]` declares its own
> `d1_databases`, `r2_buckets`, `images`, `routes` and `triggers`, and
> `cire/infra/tests/parity.test.ts` holds each equal to what `cireProductionApis()`
> declares.

### 3.3 cire/invites (Worker SSR) + cire/host, cire/vendor (static sites — build-time `PUBLIC_*`)

> [!important] cire/invites is now an **SSR Cloudflare Worker**, not Pages
> `cire/invites` builds with `output: "server"` (the `@astrojs/cloudflare` adapter)
> and is deployed as a **Cloudflare Worker with Static Assets**: the release's `sites`
> job builds it with the production values, and the cire stack uploads the staged
> `dist/server` modules as the `cire-invites` Worker, with `dist/client` as its assets,
> on **`invite.cireweddings.com`** (`cireProductionApis()` in
> `cire/infra/src/declaration.ts`; [[infrastructure-as-code#Bundling and the module registry]]).
> The committed `cire/invites/wrangler.jsonc` mirrors the Worker name, flags, route and
> observability, and `cire/infra/tests/parity.test.ts` holds the stack to it; no
> `wrangler deploy` reads it. **The apex belongs to the `cire-landing` Worker.** The invite route resolves the
> wedding **from the path** (`/<slug>`) at request time and the bare domain (`/`)
> 302-redirects **off-origin to the marketing site** (`PUBLIC_MARKETING_URL`,
> default + prod value `https://cireweddings.com`), so there is **no
> `PUBLIC_WEDDING_SLUG`**. (Until 2026-08-02 `/` instead redirected to whichever
> wedding was most-recently-created, via a since-deleted `GET /api/primary-wedding`
> — a single-tenant leftover that served one arbitrary couple's invite to every
> bare-domain visitor.) No KV/Images binding is required on this Worker (Astro
> sessions pinned to an in-memory driver; image transforms stay in cire-api).
> **One-time Cloudflare setup (DONE):** the `cire-invites` Worker holds
> `invite.cireweddings.com`, and the apex belongs to `cire-landing`. No KV namespace or
> Images binding to create.

`cire/host`, `cire/vendor` and `cire/landing` are **static** builds (`output: "static"`),
each served by its site Worker (§5.3); cire/invites's
`PUBLIC_*` are read both **server-side per request** and by the client islands but
still bake in **at build time**. The prod values are wired in
`.github/workflows/production-release.yml` (the `sites` job sets them on each site's build
step; the dev values are in `deploy.yml`); a localhost fallback stays in the source for local dev. If you
build outside CI, export these before `bun run --cwd <site> build`.

| Name | Site | Required? | Prod value | Notes |
|---|---|---|---|---|
| `PUBLIC_API_URL` | cire/invites | **Yes** | `https://api.cireweddings.com` | cire-api prod origin, read server-side (`[slug].astro` / `index.astro` via `src/lib/invite.ts`) **and** by the islands (dev default `http://localhost:8787`). |
| `PUBLIC_SITE_URL` | cire/invites | Recommended | `https://invite.cireweddings.com` | Guest site canonical URL. The apex serves the marketing landing site since the 2026-07-16 reshuffle. |
| `PUBLIC_BUILD_SHA` | cire/invites, cire/landing, cire/host, cire/vendor | Optional | `${{ github.sha }}` | The commit the build is made from; each site's footer, and each portal's account menu, prints its first seven characters as "Version …", or "Version local" when unset ([[cire-invite-builder#The footer's version]]). Set on all four build steps in `sites` (`production-release.yml`) and in `stack-cire-dev` (`deploy.yml`); nothing to configure. |
| `PUBLIC_GOOGLE_MAPS_EMBED_KEY` | cire/invites | Optional | _(unset)_ | Google Maps Platform key with the **Maps Embed API** enabled. When set, the venue row of the event details renders a real Maps Embed iframe once the guest allows Google Maps (queried by the free-text venue address — no coordinates, no geocoding); when unset/blank it falls back to the CSS-drawn map card, so it is a pure enhancement (`cire/invites/src/components/MapPreview.tsx`). **Human step:** create the key, **enable only the Maps Embed API**, and **restrict it by HTTP referrer** to the guest-site origin(s) — the key bakes into static HTML, and a referrer-restricted Embed-only key is safe to ship. |
| `PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN` | cire/invites | Optional | `${{ vars.PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN }}` | Cloudflare Web Analytics site token (public). When set, the guest site counts visits until a guest switches it off; when unset/blank it adds no script (`cire/invites/src/lib/consent/visit-count.ts`). A **repository Variable**, because the `sites` job has no Environment. `deploy.yml` must not name it, or dev visits land in production's count; `scripts/tests/deploy-workflows.test.ts` holds that. **Owner step:** §3.3b. |
| `PUBLIC_CIRE_API_URL` | cire/host | **Yes** | `https://api.cireweddings.com` | cire-api prod origin (`cire/host/src/lib/osn.ts`; `PUBLIC_API_URL` honoured as legacy fallback). |
| `PUBLIC_OSN_ACCOUNT_URL` | cire/host **and** cire/vendor | Recommended | `https://musubi.social` | Where "Manage your account" links point — passkeys, recovery codes and connected apps all live on musubi's own origin now. **Replaced `PUBLIC_OSN_ISSUER_URL` on 2026-07-27**: the frontends no longer talk to the issuer at all. Sign-in is a top-level redirect to cire-api (`/api/auth/oidc/start`), which runs the code exchange server-side. [[cire-auth]], [[oidc-provider]] |
| `PUBLIC_CIRE_WEB_URL` | cire/host | Recommended | `https://invite.cireweddings.com` | Guest site URL used in organiser preview links (`osn.ts`). |
| `PUBLIC_MARKETING_URL` | cire/host **and** cire/invites | Recommended | `https://cireweddings.com` | The marketing site's origin. The guest site sends its bare `/` there; the organiser portal's RSVP editor links its `/privacy` (`osn.ts`). |
| `VITE_OSN_ISSUER_URL` | musubi/social | **Yes** | `https://id.musubi.social` | osn-api prod origin for the identity app **and** the `/authorize` consent screen (`musubi/social/src/lib/auth.ts`, dev default `http://localhost:4000`). A Vite SPA, so this bakes into the bundle: unset, the deployed app dials the visitor's own localhost. Set in `production-release.yml` (its `sites` job). The musubi stack job in `deploy.yml` builds the same app for dev with the dev osn-api origin from its `dev-hosts` step, so dev never dials production identity. [[dev-environment]] |
| `PUBLIC_TURNSTILE_SITEKEY` | cire/invites | Optional (key-optional) | `${{ vars.PUBLIC_TURNSTILE_SITEKEY }}` | Cloudflare Turnstile **sitekey** (public — safe to embed in client HTML). When set, the guest claim form (cire/invites) renders the Turnstile challenge and gates submit on it; when unset/blank no widget renders and no token is sent. Wired in the `sites` job's guest-site build step (and the cire stack job's build of the guest site on dev), and the repo **Variable** is set (#160). Genuinely optional **here**, because the matching `TURNSTILE_SECRET_KEY` is **unset on cire-api** today (§3.2). The organiser and vendor builds do not read it: since the 2026-07-27 OIDC swap they render no OSN ceremony form. |
| `VITE_TURNSTILE_SITEKEY` | musubi/social | **Yes — see note** | `${{ vars.PUBLIC_TURNSTILE_SITEKEY }}` | Same widget, same repo Variable; the name differs only because Vite exposes `VITE_*` where Astro exposes `PUBLIC_*`. Feeds `turnstileSiteKey` into `SignIn` + `Register` (`@shared/ui`) at all three call sites — the sidebar dialogs and the `/authorize` sign-in island — via `musubi/social/src/lib/auth.ts`, which normalises blank to `undefined`. **Key-optional in code but required in production:** osn-api's `TURNSTILE_SECRET_KEY` is set, so a blank sitekey fails every gated call closed with `400 turnstile_failed`. Set in `production-release.yml` (its `sites` job), and again in `deploy.yml`'s musubi stack job — so the dev domain needs its own widget **Domains** entry alongside `musubi.social`, or the dev widget never renders and the gated forms never enable. [[turnstile]] [[dev-environment]] |

### 3.3b Cloudflare Web Analytics on the guest site — OWNER STEP 🔑

The guest site adds Cloudflare's script itself, so that a guest's choice governs
it ([[cire-consent#The visit count]]). Cloudflare's automatic setup adds the same
script at the edge, whatever the guest chose. So the two settings go together:

- **Automatic setup on:** the edge adds its own copy, and the guest's switch does
  nothing to it. With the token set as well, a visit may be counted twice, and the
  release's smoke check fails (§7).
- **Automatic setup off and no token:** nothing is counted, while the notice says
  visits are.

Steps, close together and just before a release that ships `cire_invites`:

1. Before changing the setting, ask for a page as the smoke check does:

   ```bash
   curl -s -A osn-smoke-check https://invite.cireweddings.com/privacy/ | grep -c cloudflareinsights
   ```

   Over 0 shows that automatic setup is on and that the check can see Cloudflare's
   copy. 0 from an address in the EEA, the UK or Switzerland proves nothing:
   automatic setup can leave those visitors out. 0 from anywhere else means that
   automatic setup is off, or that the check cannot see it: then rely on the browser
   check below.
2. Cloudflare dashboard > **Web Analytics** > the `cireweddings.com` site >
   **Manage site**. Choose the option that turns automatic setup off and leaves
   the snippet to us ("Enable with JS Snippet installation"), and save.
3. Run the command again. It must print 0 before you go on.
4. On the same dashboard screen, copy the site token: the `token` value in the
   snippet's `data-cf-beacon`. It is public, so a Variable holds it, not a secret.
5. GitHub > the repository > **Settings > Secrets and variables > Actions >
   Variables** > a **repository** variable (not an Environment one) named
   `PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN`.
6. Release, and approve it (§5.5). A release that carries only the new Variable
   changes no path: dispatch it with `force` and `surfaces: cire_invites`.

Then check in a fresh browser profile with no ad blocker, on a real invitation
opened without `?code=` in its address, with DevTools on the Network tab:

- `static.cloudflareinsights.com/beacon.min.js` loads **once**, and one post goes
  to `cloudflareinsights.com/cdn-cgi/rum`.
- **Nothing** goes to `/cdn-cgi/rum` on `invite.cireweddings.com` itself. A request
  there means automatic setup is on.
- Footer > **Privacy choices** > switch **Visit counts** off > **Save choices**.
  Reload, and open `/privacy/`: neither request appears, and DevTools >
  Application > Cookies shows `__Host-cire_visits_off`.
- `cireweddings.com`, `host.` and `vendor.cireweddings.com` load no such script.
- The visit shows in the Web Analytics dashboard some minutes later.

To stop counting, delete the variable, and in the same release take out what says
visits are counted: the `visits` category and its vendor (`@cire/ui`), the prompt's
sentence, and the words in the guest, host and overview notices. Deleting the
variable alone stops the script and leaves all of them untrue.

### 3.4 Create the Cloudflare Turnstile widget (one-time, gates Turnstile on) 🔑

Turnstile is **key-optional** — every flow ships and works with NO widget. Do this
step only when you want bot protection ON. The same widget (one sitekey + one secret)
covers **both** the guest site and the organiser portal.

The `wrangler` OAuth token in use (`owner@example.com`) lacks the `Account.Turnstile:Edit`
scope, so the widget **could not be created programmatically** during this work —
create it in the dashboard (or with a custom API token that has the scope).

> ⚠️ **Order matters (fail-closed).** Ship the **sitekey** in the Pages build first
> (step 3). Set the **secret on the Workers** second (step 4). If you ship the sitekey while
> the secret is absent, the widget renders and the server skips verify — harmless. If you
> set the secret while the sitekey is absent, the server requires a token the UI never
> sends, and legitimate requests 400/403. A coordinated deploy of both at once is also
> safe.

1. **Dashboard → Turnstile → Add widget** (account `fad09b83d3590eaeb803eca52d5bf1b7`).
   - **Name:** `cire-weddings`
   - **Domains:** `invite.cireweddings.com` (guest claim + RSVP),
     `host.cireweddings.com`, `vendor.cireweddings.com`, and — since the 2026-07-27
     identity move — **`musubi.social`** (the register/login forms, which is where the
     osn-api gates now fire) plus **`id.musubi.social`**. Add `localhost` if you want to
     exercise it locally. A hostname missing from this list fires `error-callback`
     (`110200`) and the gated form's submit never enables. [[turnstile]]
     A widget whose domains miss a gated origin rejects every request from it.
   - **Widget mode:** **Managed** (no pre-clearance — siteverify is the gate).
2. Copy the **Sitekey** (public, `0x…`) and the **Secret key** (private).
3. **Sitekey** → set as the repo **Variable** `PUBLIC_TURNSTILE_SITEKEY`. Two build
   steps of the `sites` job read it, and the dev stack jobs' builds of the same sites:
   the cire/invites build (as `PUBLIC_TURNSTILE_SITEKEY`) and the musubi/social build (as
   `VITE_TURNSTILE_SITEKEY`). Both
   bake the sitekey in at build time, so **rebuild and redeploy both** to activate a new
   widget. A Variable change matches no path, so dispatch a release with
   `surfaces: cire_invites osn_social` and `force` (§5.5) — leave `osn_social` out and
   musubi.social keeps the old sitekey, and every sign-in fails with `400 turnstile_failed`
   once step 4 sets the new secret on osn-api. (Done — the Variable is set; the guest site
   and musubi.social render a widget today.)
4. **Secret key** → set on **both** Workers (never commit it):
   ```bash
   # from osn/api (gates /register/begin + /login/passkey/begin)
   cd osn/api && echo "<secret>" | bunx wrangler secret put TURNSTILE_SECRET_KEY --env production
   # from cire/api (gates /api/claim + /api/rsvp)
   cd cire/api && echo "<secret>" | bunx wrangler secret put TURNSTILE_SECRET_KEY --env production
   ```
   Each Worker then holds the secret; a release deploys each again only when its code or
   declaration changed (§5.9).
   **Confirm the secret and the shipped sitekey are the two halves of the same widget**
   and run one real end-to-end claim — a mismatch rejects every guest claim (2026-07-20
   incident, see [[free-tier-limits]]). To back it out:
   `bunx wrangler secret delete TURNSTILE_SECRET_KEY --env production`, which returns the
   gate to a no-op within a couple of minutes and needs no redeploy.

### 3.5 Register cire as an OIDC client (one-time, done 2026-07-27) 🔑

Organiser, vendor and guest-linking sign-in all run through the OSN OIDC redirect
(see [[cire-auth]]). That needs a row in osn's `oauth_clients`. `is_first_party` is
not a self-serve registration input, so this row is **seeded by hand** — the
self-serve `POST /oidc/clients` route can only mint third-party clients.

Generate the secret, hash it, seed the row, then set the secret on cire-api:

```bash
# 1. Mint a secret and its SHA-256. Keep the raw value out of shell history and
#    out of any file inside the repo.
SECRET=$(openssl rand -base64 32)
HASH=$(printf '%s' "$SECRET" | openssl dgst -sha256 -binary | xxd -p -c 64)

# 2. OWNER STEP (an agent never runs it): seed the client row in osn's PRODUCTION D1 (write the SQL to a file outside
#    the repo; never inline the hash into a shared transcript).
cd osn/api && bunx wrangler d1 execute osn-db-prod --remote --env production \
  --file=/path/outside/repo/register-cire-client.sql

# 3. Set the secret on the cire-api production Worker.
cd cire/api
printf '%s' "$SECRET" | bunx wrangler secret put CIRE_OIDC_CLIENT_SECRET --env production
```

The row's shape — the columns that carry a trust decision are listed in
[[oidc-provider]] → "Registered clients":

| Column | Value |
|---|---|
| `id` / `client_id` | `oc_cire` / `cid_cire` (matches `CIRE_OIDC_CLIENT_ID`) |
| `redirect_uris` | JSON array: `https://api.cireweddings.com/api/auth/oidc/callback`. The seeded row also carries `https://api-preview.cireweddings.com/api/auth/oidc/callback`, which died with the preview tier on 2026-07-27 — a registered URI pointing at a hostname nobody serves. Prune it on the next authorised prod-D1 write |
| `sector_identifier` | `cireweddings.com` |
| `allowed_scopes` | `openid profile email` |
| `is_first_party` | `1` — this is what puts the `osn_profile_id` claim in the ID token, which cire **requires** |
| `owner_account_id` | `NULL` — a platform client, so no account erasure can disable it |
| `app` | `cire` — `profile_apps` holds Cire's rows under this key. A hand-seeded first-party client sets `app` in the statement that inserts it, never later: a sign-in reads the new key alone, so a profile whose row is keyed by the client id would count as not having the app on. The column takes `pulse`, `zap` or `cire`, on a first-party row |
| `manage_data_url` | `https://host.cireweddings.com/#/remove-data` — cire's "Remove my Cire data" screen, which Musubi's Connected apps links as "Remove my data from Cire". Set once by the operator action below |

#### Set cire's manage-your-data link (owner step, once) 🔑

Run it after the first production release that ships the `manage_data_url` column
(migration `20261119150713_oauth_clients_manage_data_url`). The release's musubi stack
job migrates `osn-db-prod` before it deploys osn-api, so the column and the Worker that
reads it arrive together. Dispatched before that release, D1 refuses the update, which
writes nothing, and the run fails naming the migration.

Dispatch the production operator workflow from `main` and approve its run of the
`production` Environment:

```bash
gh workflow run production-operator.yml --repo englishstreetventures/osn --ref main -f action=set-cire-manage-data-link
```

[`.github/workflows/production-operator.yml`](../../.github/workflows/production-operator.yml)
and [`scripts/production-operator.ts`](../../scripts/production-operator.ts):

- The `check` job, which holds no secret, prints the database (`osn-db-prod`), the
  client id (`cid_cire`) and the address in the run summary before anyone approves.
- The approved job holds the production Cloudflare account pair in one step. It finds
  `osn-db-prod` by name and sends one
  `UPDATE oauth_clients SET manage_data_url = ? WHERE client_id = ? RETURNING client_id`
  through D1's query API, the address and the client id bound as parameters. It prints
  `1 row changed` and nothing else from the database. With no `cid_cire` row it changes
  nothing and fails, pointing at the registration above. It sets one fixed value, so
  dispatching again is safe.

Every action in `scripts/production-operator.ts` keeps three rules, because run logs on this repository are public. No path prints a token, a bearer, an account id, a row or a response body. No request follows a redirect, so a bearer reaches only the host the action names. The script runs under `bun --no-install`, so a package import fails rather than being fetched beside a production secret.

The address is built in code, never typed at dispatch: the organiser portal's origin
(`PRODUCTION_HOSTS.cireHost` in
[`shared/infra/src/production-sites.ts`](../../shared/infra/src/production-sites.ts)) and
the removal screen's route, by the rule the dev seed uses (`cireManageDataUrl` in
[`musubi/infra/src/manage-data-links.ts`](../../musubi/infra/src/manage-data-links.ts)).
`scripts/tests/production-operator.test.ts` holds the action's address equal to that rule
on the production host, its origin equal to production osn-api's `CIRE_ORGANISER_ORIGIN`,
and its client id equal to `CIRE_OIDC_CLIENT_ID` (`osn/api/wrangler.toml`). osn-api
answers the link only while its origin is the one its production `CIRE_ORGANISER_ORIGIN`
names for `CIRE_OIDC_CLIENT_ID`, or a redirect URI's
([[oidc-provider#Manage-your-data link]]).

Check it in the product, not the database: sign in on `https://musubi.social` as an
account that has signed in to cire, open Settings › Connected apps, and follow "Remove my
data from Cire" on cire's row. It opens a new tab on cire's "Remove your Cire data"
screen (cire's sign-in first, when that tab holds no cire session). No link on the row
means osn-api refused the value: the counter `osn.oidc.manage_data_link.refused` says by
which rule. To take the link away, the owner runs one statement by hand:

```bash
# OWNER STEP (an agent never runs it): one row, by client id.
cd osn/api && bunx wrangler d1 execute osn-db-prod --remote --env production --command \
  "UPDATE oauth_clients SET manage_data_url = NULL WHERE client_id = 'cid_cire';"
```

> ⚠️ **The secret and the hash are one credential in two places.** Rotating
> `CIRE_OIDC_CLIENT_SECRET` without updating `oauth_clients.client_secret_hash` (or the
> reverse) makes every token exchange fail `invalid_client`, and organiser sign-in stops
> dead — existing sessions survive their 7 days, so the break shows up gradually. Rotate
> both, then read §5.9 on reaching cire-api's warm isolates. A rotation also voids the
> one-click stop links in RSVP digest emails already sent ([[cire-rsvp-changes]]);
> the Overview switch keeps working. A host with a guest's reply open when it happens
> is asked to check it and save again ([[cire-rsvp-questions#The read]]).

**Local development** needs its own row in the **local** OSN database whose redirect URI
is exactly `<CIRE_API_ORIGIN>/api/auth/oidc/callback` for the devloop in use
(the worktree's portless host under `bun run dev:cire`), and the secret in
`cire/api/.env`; [[cire-development]] has the details. Without them
`/api/auth/oidc/*` sends the browser back to `/login?auth_error=sign_in_unavailable` and
the portal shows "sign-in unavailable" — which is the correct inert state, not a bug.

### 3.6 Normalise stored display names (owner step) 🔑

osn-api applies one display-name rule to every name it is sent
(`displayNameRefusal` in [`osn/db/src/display-name.ts`](../../osn/db/src/display-name.ts),
[[identity-model]]). A name stored before a release tightened the rule stays as it was
until this action brings it to the rule: it trims spaces at either end, and stores none,
so apps show the handle, for a name of spaces or one the rule refuses. A name too long is
stored as none, never cut short.

Run it after the first production release that ships the display-name run
(`POST /internal/display-names/normalise`, migration
`20261204164445_display_name_sweeps`). Before that release the route does not exist, and the action stops on osn-api's 404 having changed
nothing. Its bearer is `OSN_CHANGE_NOTICE_SECRET`, the one the change notice uses; while
the Worker lacks it the route answers 501, and the change-notice runbook's step 3 sets it
once ([[change-notices]]).

Dispatch the production operator workflow from `main` and approve its run of the
`production` Environment, a dry run first:

```fish
gh workflow run production-operator.yml --repo englishstreetventures/osn --ref main -f action=normalise-display-names -f dry_run=true
```

Read the dry run's counts in the run summary, then dispatch again with `-f dry_run=false`.
Run the applied action again **after any restore of `osn-db-prod`**, which can bring back
names stored before the rule ([[backup-dr#Runbook: replay the deletion records after a restore]],
step 12).

A cancelled account deletion puts back each profile's display name by the rule in force
when it cancels (`cancelErasure` in
[`osn/api/src/services/account-erasure.ts`](../../osn/api/src/services/account-erasure.ts)),
so a name held in a pending deletion's restore record needs no run of its own.

[`.github/workflows/production-operator.yml`](../../.github/workflows/production-operator.yml)
and [`scripts/production-operator.ts`](../../scripts/production-operator.ts):

- The `check` job, which holds no secret, says in the run summary what approving does:
  it counts, or it changes names, and, for an applied run, the run after a restore.
- The approved job holds `OSN_CHANGE_NOTICE_SECRET` in one step. It calls the route until
  osn-api says the run is finished. osn-api reads at most 200 profiles a call and changes
  at most 25, keeps the run's place in its own `display_name_sweeps` table, and answers
  counts alone: profiles read, kept, trimmed, blanked, refused by reason, and written.
  The runner never sees a name or a profile id, and the log prints each call's counts
  and the totals.
- Every write is conditional on the value osn-api read, so a name its owner changed in
  the meantime is left alone. Each dispatch starts again from the first profile, under a
  new run, which ends any earlier one; a second run over names already brought to the
  rule writes nothing. A call whose answer is lost is tried again after 5, 10 and 20
  seconds; the totals say how many answers were lost, whose names stay changed. The job
  runs one at a time and never cancels a run in progress.

The action changes `users.display_name` alone, never a copy of a name held elsewhere.
Pulse's and cire's session caches read the name again from osn-api once they are 5
minutes old, and an access token's `displayName` claim lasts as long as the token.

---

### 3.8 Stripe — gift contributions via Connect (cire-api)

The registry's card contributions. Upgrades are not sold this way (§3.9). The step-by-step for creating the endpoint, running it locally and verifying a tier is in `wiki/cire/stripe-webhooks.md` ([[stripe-webhooks]]), which is the page to work from. What belongs on this checklist:

**One-time, in the Stripe dashboard:**

1. Enable **Connect** on the platform account and complete the platform profile, or Stripe will not mint the Express accounts `POST …/registry/stripe/session` asks for.
2. Add a webhook endpoint at `https://api.cireweddings.com/api/stripe/webhook`, at the API version cire-api pins ([[stripe-webhooks#API version]]), scoped to **connected accounts**, subscribed to the nine events [[stripe-webhooks]] lists (`account.updated`, `account.application.deauthorized`, and the seven gift events). An account-scoped endpoint here hears nothing a couple's account does.

**Then:**

```bash
cd cire/api
bunx wrangler secret put STRIPE_SECRET_KEY --env production
bunx wrangler secret put STRIPE_WEBHOOK_SECRET --env production  # THIS endpoint's
```

cire-api's production row in `shared/infra/src/secrets/inventory.ts` lists none of the
Stripe names yet: add each to it first, in a pull request, or the release lists it as a
secret the inventory does not know and `secrets:check-live` fails on it (§5.9).

`STRIPE_ACCOUNT_COUNTRY` is an ordinary var (default `AU` in code), in `wrangler.toml` under each tier's own `[env.<env>.vars]`. Stripe fixes an account's country at creation, so it is a per-deployment default rather than something a couple can change later.

**Optional — a Stripe account the couple already have (Connect OAuth).** In the dashboard, Settings › Connect › Onboarding options › OAuth: turn it on, copy the live `ca_…` client id, and register the redirect URI `https://api.cireweddings.com/api/organiser/stripe/oauth/callback` (built on `CIRE_API_ORIGIN`). Then add `STRIPE_CONNECT_CLIENT_ID` to cire-api's production row in `shared/infra/src/secrets/inventory.ts` and `bunx wrangler secret put STRIPE_CONNECT_CLIENT_ID --env production`. Unset ⇒ the portal offers no such choice; set but not a `ca_` id ⇒ the same, and the Worker logs `stripe connect oauth disabled: STRIPE_CONNECT_CLIENT_ID is not a ca_ id`. See [[stripe-webhooks#Turn on Connect OAuth]].

**Fail-closed.** `STRIPE_SECRET_KEY` unset ⇒ the Connect routes are not mounted, so a deployment with no Stripe account has no payment surface rather than one that 500s. `STRIPE_WEBHOOK_SECRET` unset ⇒ `/api/stripe/webhook` does not exist and guests are offered no money gift at all, because nothing would record one; the Worker logs `money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET` when it builds the app. Set both, then deploy. Production never takes `STRIPE_PLATFORM_WEBHOOK_SECRET` (§3.9).

---

### 3.9 Stripe — self-serve upgrades (cire-api)

Production sells no upgrade yet. Wedding upgrades are sold by Cire's billing
Worker ([[cire-billing]]), which production cire-api does not bind, so its
bundle holds no upgrade route ([[cire-upgrades#Buying through the billing Worker]]).
There is nothing to set for upgrades on production cire-api: no Price var, no
`WEDDING_UPGRADES_ENABLED`, and no upgrade webhook.

`STRIPE_PLATFORM_WEBHOOK_SECRET` is forbidden on production cire-api, which
never reads it: a release refuses cire-api while it is set (§5.9). To clear it,
`bunx wrangler secret delete STRIPE_PLATFORM_WEBHOOK_SECRET --name cire-api-production`.

Turning upgrades on in production is a later phase of englishstreetventures/osn#1180:
it binds the billing Worker, declares its queues and sets the flag, and this
section says how when it lands.

### 3.10 billing-api-cire (Cloudflare Worker)

`billing-api-cire-production` holds two secrets, set on the Worker by the owner and never
uploaded by the stack: `BILLING_STRIPE_SECRET_KEY`, billing's own Stripe key, never
cire-api's `STRIPE_SECRET_KEY`, which the inventory forbids here; and
`STRIPE_BILLING_WEBHOOK_SECRET`, the signing secret of billing's endpoint at
`https://billing.cireweddings.com/webhook`. The Worker has no Wrangler config, so a secret
goes on it by name, `--name billing-api-cire-production`.

Today both are test-mode values: a `sk_test_` key and a test-mode endpoint's secret.
No release check reads a value, so they pass every check, and checkout is off. The Worker
reads its key's prefix for one thing: on production it refuses checkout while the key is
not live-mode (`sk_live_` or `rk_live_`). The swap to live
values, with the live endpoint and its ten events, is in
[[cire-billing#Test-mode values until the owner swaps them]]; it is on the launch checklist
(englishstreetventures/osn#1177) and comes before checkout turns on.

---

### 3.10 Vendor billing (cire-api)

Cire Vendor Pro: the billing routes a vendor admin subscribes through, and the gate that sends an enquiry to a vendor without a subscription by email. cire-api holds no Stripe key for it; it asks Cire's billing Worker over the `BILLING` service binding ([[cire-billing]]). Production declares neither the binding nor the three flags, so production mounts no billing route and routes every enquiry as for a subscriber. The system, the order of the steps and what each waits on: [[cire-vendor-billing#Launch order]].

**Before anything here:** a cire production release has deployed the billing Worker ([[cire-billing#Production]]), and a musubi production release has bound osn-api's `BILLING` to its `BillingErasure` (englishstreetventures/osn#2773), so deleting an organisation erases its billing ([[account-deletion#Organisation billing]]). Production checkout stays off until both have.

**Then, each in its own release:**

1. **Bind, all off.** A pull request adds `BILLING` (`{ kind: "service", target: CIRE_BILLING_SERVICE }`, a binding inside the cire stack) and `VENDOR_BILLING_CHECKOUT_ENABLED`, `VENDOR_BILLING_ENFORCED` and `VENDOR_BILLING_INR_ENABLED`, each `"false"`, to `cireProductionApis` in [`cire/infra/src/declaration.ts`](../../cire/infra/src/declaration.ts), and drops their four exceptions from `cire/infra/tests/parity.test.ts`. The plan fails while the cire production stack has not deployed the Worker.
2. **Checkout.** Set `VENDOR_BILLING_CHECKOUT_ENABLED` to `"true"` once the Worker's own checkout is on and the vendor portal has its billing screen. INR stays off until the tax work in [#1177](https://github.com/englishstreetventures/osn/issues/1177) allows it.
3. **Enforcement, last.** Set `VENDOR_BILLING_ENFORCED` to `"true"` only when cire-api in production can send the email enquiry (an email transport, and osn-api giving the couple's address over ARC) and reach Zap, and only after the dev check in [[cire-vendor-billing#Launch order]]. Without the address lookup every email enquiry answers 503 `couple_email_unavailable`.

**Turning it off.** Set the flag back to `"false"` and release. Turning enforcement off reroutes no email enquiry already sent; opening one again makes it a thread.

**Smoke check after enforcement:** as an editor of any wedding, open the composer on a listing whose organisation holds no subscription and read "This vendor replies by email and will receive your email address."; on a listing whose organisation subscribes, no line. Do not send to a real vendor to test.

---

## 4. Database migrations

> [!important] A migration must work with the Worker version before it
> Alchemy is each production database's one migrator. A stack job applies its
> database's pending migrations in its `migrate` step, after the plan guard and
> **before** the deploy, on every release that ships the stack; a failed smoke check
> rolls the Worker back without undoing them (§7). So each migration has to work with
> the version it replaces as well as the one it ships with: add a column or table in
> one release and use it in a later one; stop reading a column in one release and drop
> or rename it in a later one. A migration that drops or renames something the
> previous version still reads takes the surface down the moment its deploy rolls
> back. A migration that moves data between stores makes a rollback lossy for writes
> made in that window: the old Worker writes the old store, and the new one does not
> read it when it returns.

> [!warning]
> **Rolling osn-api back past `profile_apps` brings back what people turned off.**
> Migration `20261223090032_profile_apps` copies `oauth_consents` into `profile_apps`,
> and osn-api goes by the new table alone from that release. A Worker built before it
> reads the consents as the migration found them. For as long as it runs:
>
> - an app turned off since the release is on again;
> - an app first used since the release is not in Connected apps and cannot be revoked
>   there, and a first-party one signs the person in as their main profile;
> - `select_account` lets a person into Cire as a profile that is not their main one, in
>   a session that can outlast the rollback by up to seven days, and what they make there
>   stays with that profile;
> - for an account that first used Cire since the release, a sign-out everywhere, an email
>   change, a disowned recovery and an account deletion do not end its Cire sessions or
>   clear its address there.
>
> So fix forward where that is quicker than a rollback. The release that goes forward
> again after one carries a migration that repeats the first and the last `INSERT` of
> `20261223090032_profile_apps.sql`, both `ON CONFLICT DO NOTHING`: they copy the consents
> the old Worker wrote, live and revoked, for which there is no row yet.

> [!warning]
> **A cire-api rolled back past `20261230085219_rsvp_digest_generation` refuses the stop links it has
> already mailed.** A Worker built before that migration reads `v1` stop links alone, so
> it answers a `v2` link in an RSVP digest with a 400, a mail client's one-click stop
> included. The switch on the wedding's Overview page still turns the digest off. So fix
> forward rather than roll back past it, though a failed smoke check rolls back by itself
> (§7). A switch-on under the older Worker does not raise the generation, so an earlier
> link works until the next off and on. The `v1` links it mails to someone above
> generation 0 stop nothing once the newer Worker is back; the next email's link and the
> Overview switch both work. See [[cire-rsvp-changes#The daily digest]].

### 4.1 How a production database is migrated

**CI applies every migration; nothing is run by hand.** Each stack job's `migrate` step
deploys its database alone with Alchemy (`bun run migrate:production` in
`<stack>/infra`: `alchemy deploy --stage production --yes --force --include <Db>`, with one
`--include` per database, so cire's passes `--include CireDb --include BillingDb`), so:

- the migrations land before any Worker or site of the stack uploads, and one that fails
  stops the job before the deploy, which then uploads nothing;
- `--force` makes Alchemy read the database's own ledger, `__alchemy_migrations`, on every
  release and apply exactly the files it lacks, in name order, each with its ledger row in
  one query that D1 rolls back if any statement fails;
- the deploy step that follows finds the database unchanged, and each API Worker binds its
  database, so even a deploy on its own would reconcile the database first
  ([[infrastructure-as-code#Migrations]]).

| Stack job | Database | Migrations | Logical id |
|---|---|---|---|
| `stack-musubi-production` | `osn-db-prod` | `osn/db/drizzle/` | `OsnDb` |
| `stack-cire-production` | `cire-db` | `cire/db/migrations-archive/long-lived/` as written, then `cire/db/migrations/` after its baseline, plus a refusing placeholder for each name in `cire/db/migrations-archive/` | `CireDb` |
| `stack-cire-production` | `billing-db-prod` | `shared/billing-worker/migrations/`, with no freeze: it never held Wrangler's ledger | `BillingDb` |
| `stack-zap-production` | `zap-db-prod` | `zap/db/drizzle/` | `ZapDb` |

**What the approver reads.** Before each approval the stack's live read counts the
database's ledger against those files and prints the counts in the plan guard's run
summary under **Live, listed**, never a row:
`cire-db migration ledger (__alchemy_migrations): R rows, M match a migration file, U
match none; P to apply, L of them older than the newest applied; Wrangler's ledger frozen`.
"To apply" is what the migrate step will run; "older than the newest applied" is a
migration merged after a newer one shipped, which CI refuses and the guard refuses too.
The guard refuses the release, before anything writes, on any count §4.2 lists.

cire's live chain begins with one baseline, `0001_initial.sql`, holding the whole schema,
then the timestamped files (`<YYYYMMDDHHMMSS>_<name>.sql`) merged since. Production never
runs that baseline. It applied the original chain, migrations `0001`–`0081` in
`cire/db/migrations-archive/`, file by file, then the chain in
`cire/db/migrations-archive/long-lived/`: the October 2026 baseline (skipped by name),
`0082`–`0091` and the timestamped files up to the last squash. Its ledger records both by
name and hash. The cire stack therefore hands Alchemy the long-lived chain as written, so a
squash changes nothing production is handed, and a placeholder under each name of the
original chain (80 of them): production's ledger already names each one, so none ever runs,
and a database whose ledger lacked one would fail on it rather than replay archived SQL
(`0015` deletes rows, `0076` drops a column).

> Production holds no `wed_bootstrap` demo wedding: archived migration
> `0015_drop_bootstrap_wedding.sql` deleted it and its children, and the
> baseline never creates it.

> [!warning] Never run Wrangler's migrator against a production database
> `d1_migrations`, Wrangler's ledger, stopped at the release that moved each database to
> Alchemy; every migration since is recorded only in `__alchemy_migrations`. A
> `wrangler d1 migrations apply` would apply each of them again. So nothing reaches one:
> the `[env.production]` D1 blocks name no `migrations_dir` (Wrangler stops at "No
> migrations present"), cire's top-level block names a local-only id, there is no
> `db:migrate:prod` script, `scripts/cire-db-migrate.ts` refuses `--remote`, the agent
> guard refuses the command, and a trigger on each production `d1_migrations`
> (`d1_migrations_frozen`) refuses Wrangler's ledger row, which rolls back the migration
> with it. Never approve a re-run of a `production-release.yml` run that started before
> the move in §4.4: its `migrate` step is the old Wrangler one.

> ✅ **No bootstrap-owner step.** cire-api needs **no** `BOOTSTRAP_OWNER_PROFILE_ID`
> and no seeded owner. **Every authenticated OSN user is a first-class
> organiser**: they sign in with their OSN passkey, see their own weddings (an
> empty list for a new account — never a 503), and create new ones via
> `POST /api/organiser/weddings`. Per-wedding access is scoped entirely by
> `weddingOwner()` / `weddingMember()` on the `/api/organiser/weddings/:weddingId/*`
> routes; there is no global boot gate. (Removed in `feat/cire-organiser-open-access`.)

### 4.2 Recovering a refused migration ledger 🔑

The plan guard refuses a release, before anything writes, when a production database's
ledger is one the migrate step would refuse or would replay a migration from
(`judgeLedger()` in `shared/infra/src/production-live.ts`). The refusal prints counts,
never names; a recovery that needs the names is an owner's read, under the owner's own
Cloudflare login, of migration names only (an agent never reads a production database).
Every write below is the owner's, on the database the refusal names. Write a
missing or extra name to `__alchemy_migrations`, never to `d1_migrations`, whose trigger
refuses an insert. A `d1_migrations` repair takes `DROP TRIGGER "d1_migrations_frozen"`
first and puts the trigger back after, with the freeze file's own statement
(`FREEZE_MIGRATION.sql` in `shared/infra/src/migrations.ts`, run with `wrangler d1 execute
<database> --env production --remote --command`): no release puts it back, since
Alchemy's ledger records the freeze as applied. Never drop an `__alchemy_migrations` that
names `1000_freeze_wrangler_ledger.sql`: every migration since the move is recorded only
there.

| Refusal | What it means | Recovery |
|---|---|---|
| The ledger was not read | The live read failed | Re-run the release once Cloudflare answers |
| No migration ledger, or an empty one | A wrong database, or one whose `__alchemy_migrations` lost its rows | Put every applied migration's name and its file's hash back by hand, the freeze file and each later one included; a restore is the last resort (below). Never drop the empty table to make Alchemy convert `d1_migrations` again: that ledger stops at the move, and Alchemy refuses the freeze after converting it |
| No migration ledger, or an empty `__alchemy_migrations`, on a database the release builds that holds schema objects of its own | Something wrote to a database made empty for its first release (`billing-db-prod`, §2.5): a migration run by hand, a first migrate step whose migration landed only in part, or the wrong database. The refusal names no object and gives no count; the stack's `read:live` line for the database ends `; <n> schema objects of its own` | Read the object names under your own login. A database made for its first release holds no data, so drop each object, or delete the database and make it again, empty, under its name; then dispatch the release again |
| An empty `__alchemy_migrations` and no `d1_migrations`, on `billing-db-prod` | Its first migrate step failed: Alchemy creates its ledger in a query of its own, then D1 rolled back the migration that failed. The failed step leaves `BillingDb` in Alchemy's state, so the next plan shows it as an update; the deploy never ran, so the plan still shows `[BillingApiCire] create`, and while it does the guard passes the database, listed as `billing-db-prod is empty: an empty __alchemy_migrations and no other schema object of its own …` | When the migration failed on its own SQL, fix it in a pull request; otherwise nothing. Dispatch the release again: its migrate step finishes the build. When the plan shows `BillingApiCire` as anything but `create`, a deploy has run against the database and the guard refuses it as one that lost what it held: find out why before anything rebuilds it |
| A row names no migration file | A migration ran there that this checkout lacks, or a file was renamed or deleted after it applied | Read the names; restore the file under its name, or, for a file the chain never needed, a pull request that names it as archived. For a file of `cire/db/migrations-archive/long-lived/`, the `Migration history` check refuses the restoring pull request, label or not, so an owner merges it past the check |
| Timestamped files that sort before one the ledger records | A migration merged after a newer one shipped, past CI's check that new files sort last | A pull request that renames each to the current UTC time, keeping the rest of its name, then a new release. Never a write on the database. The `Migration history` check refuses the rename of a merged `.sql` file of cire's `migrations/` or `long-lived/`, label or not, so for one an owner merges the pull request past the check |
| `1000_freeze_wrangler_ledger.sql` missing behind migrations applied after it | A ledger that lost the freeze's row. Alchemy from `2.0.0-beta.86` refuses to apply the file there | When `__alchemy_migrations` holds the other rows, record the freeze by hand (below). When the database has no `__alchemy_migrations`, rebuild that table first, as in the row for one that is gone. Never rename the freeze file |
| Files missing behind ones applied after them, or archived files missing | The chain was applied without them: Alchemy would run them (an archived one fails on its placeholder) | Read the names; a pull request that brings the database level forward, never the archived SQL applied by hand under the Worker serving |
| Wrangler names missing from `__alchemy_migrations` | A conversion that copied part of Wrangler's ledger | Insert the missing names with their files' hashes (`migrationHash()` in `shared/infra/src/migrations.ts`). Never drop the table: the pinned Alchemy cannot redo the move |
| `d1_migrations` frozen, `__alchemy_migrations` gone | Alchemy's ledger was dropped after the move: only the move created the trigger. Wrangler's ledger stops at the move, so a new conversion would lack every migration since | Rebuild `__alchemy_migrations` by hand with every applied migration's name and its file's hash, the freeze file and each later one included; a restore is the last resort (below) |
| The trigger is gone and Alchemy's ledger records the freeze | A `d1_migrations` repair dropped the trigger and did not put it back | Run the freeze file's statement (`FREEZE_MIGRATION.sql`), then dispatch the release again |
| A file changed after it applied | A rewrite, or a squash that changed a moved file, changed the bytes Alchemy recorded | Restore the applied bytes; ship the change as a new migration. A squash keeps every moved file's bytes in `cire/db/migrations-archive/long-lived/` (`cire/db/README.md` §Squashing the chain). For a file of `long-lived/`, the `Migration history` check refuses the restoring pull request, label or not, so an owner merges it past the check |
| Another migration ledger (drizzle-kit, Prisma) | Alchemy would read it before Wrangler's | Find what wrote it before anything else |
| Read replication differs | The migrate step would change it | Set it in the dashboard to the declared value, or change the declaration |

The owner records the freeze by hand with the two statements below. They create the trigger if it
is missing and write the row Alchemy would have (the hash is `migrationHash()` of
`FREEZE_MIGRATION.sql`; neither ever changes). Case C7 of the D1 tier proves a release goes
through after it:

```sql
CREATE TRIGGER IF NOT EXISTS "d1_migrations_frozen" BEFORE INSERT ON "d1_migrations"
BEGIN
  SELECT RAISE(ABORT, 'd1_migrations is frozen: the Alchemy stack migrates this database');
END;
INSERT INTO "__alchemy_migrations" (hash, created_at, name, applied_at)
VALUES ('65df42ac891fd9d6b4575af037e24b6c0841c786cdad8cc97b3ef0d3b84fc423', NULL, '1000_freeze_wrangler_ledger.sql', datetime('now'));
```

A restore from a D1 Time Travel bookmark also brings the ledger back, and the next release's
forced migrate step applies what it lacks. It rolls back the whole database to repair one
table: every write since the bookmark is lost, and data people asked to have deleted comes
back. So rebuild the table by hand whenever the names can be worked out, and restore only
with every step of §4.4 and
[[backup-dr#Runbook: replay the deletion records after a restore]].

### 4.3 The staging and local databases

`osn-db-staging` and `zap-db-staging` (`[env.staging]` in each API's `wrangler.toml`) and
the local devloop's databases stay on Wrangler's migrator, with each directory's files.
No CI job touches staging:

```bash
# from the repo root
bun run --cwd osn/db db:migrate:staging    # remote staging D1
bun run --cwd zap/db db:migrate:staging
bun run --cwd osn/db db:migrate:local      # miniflare
bun run --cwd cire/db db:migrate:local     # checks the ledger first (scripts/cire-db-migrate.ts)
```

The dev tier's databases are migrated by their stacks on every dev deploy
([[infrastructure-as-code#Migrations]]), and the local equivalent of osn's
(`bun run --cwd osn/db db:migrate:local`, miniflare) applies all `0000`→latest cleanly.

### 4.4 The move to Alchemy's migrator, and restoring a database 🔑

The three production databases moved to Alchemy's migrator on 2026-11-14
(englishstreetventures/osn#2237): Alchemy copied every row of `d1_migrations` into a new
`__alchemy_migrations` and froze Wrangler's ledger. Every release's counts since read
`(__alchemy_migrations)` and "Wrangler's ledger frozen"; anything else is a refusal of
§4.2. The pinned Alchemy cannot repeat the move.

**Before a release you may want to undo**, take a D1 Time Travel bookmark of each database
before approval 2, from a checkout of `main` with your own Cloudflare login (it reads the
database's metadata, no row):

```bash
cd cire/api && bunx wrangler d1 time-travel info cire-db --env production
cd ../../osn/api && bunx wrangler d1 time-travel info osn-db-prod --env production
cd ../../zap/api && bunx wrangler d1 time-travel info zap-db-prod --env production
```

Keep the three bookmarks with the release run's link. A restore
(`bunx wrangler d1 time-travel restore <db> --env production --bookmark=<bookmark>`)
loses every write since, deletions people asked for among them
([[backup-dr#Failure modes and mitigations]]), so it is the last resort; a failed
release is fixed forward (§4.2). A restore follows
[[backup-dr#Runbook: replay the deletion records after a restore]]: the sweep stop
first, then the restore, the replay's dry run and live run, the stop lifted, and the
holds settled. A restore of `cire-db` also stops the R2 reconcilers, and puts
`CIRE_DELETION_REPLAY_SECRET` on cire-api and in the `production` Environment for
each dispatch and deletes it after; migrate before putting it, since a release
refuses while cire-api holds it.

---

## 5. Deploy steps (CI reference)

> Production deploys from `.github/workflows/production-release.yml` and the dev tier
> from `.github/workflows/deploy.yml`, both through the Alchemy stacks
> ([[infrastructure-as-code]]). No production Worker is deployed by hand: a
> `wrangler deploy` would upload code the stack's state does not name, which no
> release then replaces until the Worker's code or declaration changes (§5.1).

> **How a change reaches production.** A merge to `main` deploys the **dev** tier
> unattended: `deploy.yml` runs one Alchemy job per stack the push changed, then one
> record job per surface that passed its check. Production waits
> for a **release** (§5.5): `production-release.yml`, once a day and by hand, works out
> which surfaces production is behind on and deploys their stacks after two approvals.
> §5.1–§5.3 describe what the stack jobs do for each surface; the dev tier, its hosts and
> its one-time setup live in [[dev-environment]].

### 5.0 Reading a release run (triage before you conclude anything is stale)

A **Production release** run starts with `plan`, whose summary on the run page lists
every surface: the commit production runs, whether this release ships it, and why. Read
it first. What production runs is the newest successful Deployment record of the
surface's record job, in `production-records` — the record the planner reads — not the
last green run. A record
counts only when the job it links succeeded on the record's commit, in a run of
`production-release.yml` on `main` in this
repository; anyone with write access can create a record, so the planner checks each one
against its run. The summary also lists each production stack: whether it ships, and
what holds it.

1. **A failed, cancelled or rejected production job strands nothing.** The planner
   compares each surface with what production runs, not with what the last run tried to
   ship, so the next release offers the surface again. To ship it now, dispatch a
   release, or — in the newest release only — re-run its failed job (see **Re-running**
   in §5.5).
2. **`unchanged` is not a failure.** Nothing the surface builds from differs from the
   commit production runs. Confirm with `bun scripts/version-bump.ts <production-sha> <sha>`,
   which lists the changed files the planner judges and the ones it sets aside, against
   the surface's paths in `scripts/deploy-surfaces.ts` — a cire surface also
   redeploys when a `@cire/*` package it bundles changes (`cire/host` on `cire/ui` or
   `cire/dietary`, for instance), and every surface redeploys on `shared/`, the lockfile
   or the root build config. The planner sets aside what a release's version bump
   writes: a workspace's `CHANGELOG.md`, and a `package.json` or the root `bun.lock`
   whose only change is `version` values (`scripts/version-bump.ts`). Any other change
   to either — a dependency, a script, an export, an integrity hash, a file that does
   not parse — counts. No surface reads a package's version or changelog today.
   `scripts/tests/version-bump.test.ts` fails when code a surface or stack builds from
   names a `package.json`, an `npm_package_` variable or a `CHANGELOG`, or globs
   Markdown; a path built from parts gets past it. A surface that reads either needs
   that rule changed first, since every later version bump would be set aside too.
3. **`held back` is the dev gate.** The surface changed, but no recent successful dev
   deploy of it was built from the release commit's content: dev's deploy of the change
   failed, its smoke check failed, or it has not finished. The gate compares content the
   way item 2 does, so the two `chore: version packages` commits the Release workflow
   pushes after a merge never hold a surface: dev's deploy of the merge counts for them,
   and a release dispatched while dev is still deploying them ships. A `held back` row
   whose reason names `bun.lock` or a `package.json` means that file changed in more than
   its versions. "Recent" means within the
   newest 300 Deployment records of the `dev` Environment, across every job that runs
   in it: each dev run leaves one per stack job and one per record job, and the
   free-tier alert's dev job, the latency probe and the state-store workflow leave
   theirs. A surface whose last dev record is older than that is held too. This does
   not heal by itself — dev only redeploys a stack on a push that touches it. Dispatch
   **Deploy** (which deploys every dev stack and leaves a fresh record for every
   surface that passes); the next release then ships it. A dev stack job's own record
   counts only when its deploy step ran: a stack job that refused a commit older than
   one its stack already passed on dev succeeds without deploying
   ([[dev-environment#Concurrency]]). And a dev record counts only at a commit on
   `origin/main`, since GitHub reports a run from a tag as on a branch of the tag's name.
   A `held back` row whose reason names `zap_api` is not the dev gate: the musubi and
   cire stacks wait whole until `zap_api` has a production record (§5.10). A held
   surface holds its whole stack, so its stack's other surfaces wait with it.
4. **`production is newer`** means production already runs a commit that contains the
   release commit: an older release was re-run in full. A release never ships an older
   commit; only a `force` dispatch does. The one automatic step back is a failed smoke
   check (item 7).
5. **A production job stuck on `Waiting` is the approval gate**, not a hang. See §5.5.
   Every release that ships anything ships a stack, so there are two: `alchemy-plan`
   first, then the stack jobs.
   - **A red `alchemy-plan`** holds every deploy job. Its failing step says why: the
     token or the state store (bootstrap it after an Alchemy bump that
     changes the store's version; an error from loading Alchemy itself is a broken
     install, which no bootstrap fixes), a live read (`Read the <stack> stack's adopted
     resources live`, which fails on a Cloudflare read and names no account), a plan
     step (the next step prints its log), or the guard (its summary names each refused
     resource and action, and each refusal of what the live read found:
     [[infrastructure-as-code#The plan guard]]). A refusal that a Worker lacks a secret,
     or holds a forbidden one, is fixed on the Worker (§5.9), then dispatch again.
   - **A red stack job's guard step** with "not the one approved" means the plan
     changed between the two approvals; nothing deployed. Dispatch a new release.
   - **A red stack job's `migrate` step** stops the job before its deploy: nothing
     in that stack deployed, and the migration that failed was rolled back. The step
     after it prints Alchemy's log (§4). Fix forward: a new migration, or a write
     that brings the data level.
   - **A guard refusal about a migration ledger** (§4.2) stops the release before
     anything writes.
   - **A red `Check every secret live before the deploy is live after it` step**
     means a secret the Worker held before the deploy is gone after it. The step
     names each; Cloudflare returns no value, so set each again from your copy
     (§5.9). The stack's record jobs do not run, so the next release offers its
     surfaces again.
6. **`Set up job` failing with `Failed to resolve action download info` is GitHub
   infrastructure**, not this repo — the runner could not download the actions at all,
   so nothing in the job ever ran. Re-run the failed jobs; there is nothing to fix
   here. (Seen 2026-08-06, taking out four jobs across two consecutive runs.)
7. **A red `Smoke check <surface>, rolling back on failure` step** means the Worker deployed but
   did not answer as a working one does for a minute (§7), or, for a site
   `PRODUCTION_HOST_HOLDS` holds off (§5.8), that its Worker still serves the held host
   or its custom domains could not be read. Its annotations name each
   probe and what it got, and their titles say which of four things happened:
   - **The Worker answered wrongly and was rolled back** (`Smoke check failed: … rolling
     the Worker back`, then no `Rollback refused` or `Rollback failed`). The step
     restored the version that served before this deploy, usually the last release's.
     It then asked once more: a notice says the restored version answers; `Still
     failing after rollback` says it does not, so the cause is not this release's code
     but a binding, D1 or an upstream, and production is still down. After a rollback:
     - **`wrangler secret put` refuses until the Worker is deployed again** — so does
       the `set-osn-api-secret` workflow (#1531). The newest uploaded version is the
       one rolled back from, and wrangler will not edit secrets while it is not the one
       serving. To add a missing secret, run
       `bunx wrangler versions secret put <NAME> --env production` from the Worker's
       directory (`osn/api`, `cire/api` or `zap/api`; cire-invites holds no secret).
       That adds the secret to a new version without deploying it; then re-run the
       failed job (newest release only) or dispatch a release with `force` for that
       surface. The stack job's snapshot sees the rollback and deploys with `--force`,
       which uploads the commit's code again.
     - **Only that surface went back.** The rest of the release stayed forward. If it
       is `cire_api` and `cire_host` shipped in the same release, read §5.6.
   - **The Worker answered wrongly and the rollback was refused** (`Rollback refused`).
     Either the Worker's secrets changed since the version it would restore — restoring
     it would put the old values back, a rotated key or a revoked secret, so Cloudflare
     refuses and the step does not force it — or the newest deployment is not the
     version this job deployed, because something else deployed the Worker before or
     during the check. Check what the Worker serves in its Deployments tab before
     acting, then decide by hand: fix forward, or roll back knowing which secret values
     come back. The annotation names the version that served before this deploy;
     `bunx wrangler rollback <that version>` with the Worker's selector
     (`--env production` from `osn/api`, `cire/api` or `zap/api`; none from
     `cire/invites`), run in a terminal, asks before crossing a secret change. Without a version, wrangler picks
     the deployment before the newest, which here may be the one that failed.
   - **The Worker answered wrongly and the rollback failed** (`Rollback failed`). A
     request that timed out may still have landed, so check what the Worker serves in
     its Deployments tab first. If it is still this release's version, roll it back by
     hand: `bunx wrangler rollback <version>` with the version the annotation names and
     the Worker's selector, from its directory, or the Deployments tab. A hand rollback
     leaves no Deployment record and no rollback message, so no release uploads that
     Worker again until its code or declaration changes (§5.1). A Worker's first deploy always lands here:
     there is no earlier version to go back to. So does a release that creates a
     Durable Object class, as osn-api's first release with the coordination store
     does: Cloudflare blocks a rollback across a class lifecycle change, by hand too,
     so fix forward ([[#The coordination store's first release]]).
   - **Nothing answered, or Cloudflare answered in the Worker's place** (`Smoke check
     failed: … not rolling back`): DNS, TLS, a timeout, Cloudflare Access, a bot
     challenge or a 429 — the account's daily request cap among them. No rollback. The
     Worker stays on this release's version, and `wrangler secret put` works as usual.

   Whichever it was, the job is red, GitHub marks its Deployment `failure` (on the
   commit, the pull request and the Environments page), and the planner treats the
   surface as not shipped: the next release offers it again. **The planner does not
   remember the failure.** Until the cause is fixed — the secret or binding set, or a
   fix on `main` that dev has deployed — every release offers the same content again,
   and approving it ships the version that failed. Until then, approve only a release
   dispatched with `surfaces` that name no surface of that stack: naming one surface of
   a stack asks for all of them. **The D1 migrations stay
   applied** whichever it was: a rollback restores the Worker version, not data (§4).

A red **Deploy** run concerns dev only ([[dev-environment]] §2). Nothing alerts on a
failed release. Every release retries every surface production is behind on, except one
the dev gate holds back (item 3): that one stays out of every release, with no alert,
until dev deploys it. Read the plan summary for `held back` rows.

Which job owns which surface:

| Surface key | Production record job (`production-release.yml`) | Dev job (`deploy.yml`) | Live at |
|---|---|---|---|
| `cire_invites` | `Record cire/invites — production`, after the cire stack job | `— dev` | `invite.cireweddings.com` |
| `cire_host` | `Record cire/host — production`, after the cire stack job | `— dev` | `host.cireweddings.com` |
| `cire_vendor` | `Record cire/vendor — production`, after the cire stack job | `— dev` | `vendor.cireweddings.com` |
| `cire_landing` | `Record cire/landing — production`, after the cire stack job | `— dev` | `cireweddings.com` |
| `cire_api` | `Record cire/api — production`, after the cire stack job | `— dev` | `api.cireweddings.com` |
| `cire_billing` | `Record cire/billing — production`, after the cire stack job | `— dev` | `billing.cireweddings.com` |
| `osn_api` | `Record osn/api — production`, after the musubi stack job | `— dev` | `id.musubi.social` |
| `osn_social` | `Record musubi/social — production`, after the musubi stack job | `— dev` | `musubi.social` |
| `zap_api` | `Record zap/api — production`, after the zap stack job | `— dev` | `zap.cireweddings.com` |
| `musubi_landing` | `Record musubi/landing — production`, after the musubi stack job | `— dev` | `www.musubi.social` |
| `pulse_landing` | **none** | `— dev` | dev only |
| `musubi_ai` | **none** | `— dev` | dev only, with no host ([[ai-worker]]) |
| `musubi_support` | **none** | `— dev` | dev only, on `support.musubi.<DEV_DOMAIN>` ([[support]]) |

The three stack jobs are `Alchemy musubi stack — production`, `Alchemy cire stack —
production` and `Alchemy zap stack — production`. The job names are how the planner ties
a Deployment record to a surface; rename a job only together with its entry in
`scripts/deploy-surfaces.ts`. Every production surface has a record job in
`production-records`, after its stack job, which runs only when the stack job
deployed, kept every secret and the surface's smoke check passed
([[infrastructure-as-code#Production sites]]). A dev job here is the
surface's record job, which runs only when its stack job deployed, its compare step
read every Worker, and its smoke check passed ([[infrastructure-as-code#The dev deploy]]). Every production surface has one,
so the dev gate applies to all ten, zap-api included. Pulse landing deploys to dev
only; the planner never offers it to production.

`scripts/release-plan.ts` treats a Deployment record as a claim, since anyone who can write Deployments can create one and point its status at any job. A record counts only when the job it links succeeded at the record's commit, in a run of a deploying workflow on `main` of this repository. It lists a run's jobs with `filter=all`: by default GitHub lists only the latest attempt's jobs, and a record can link a job from an earlier attempt. Any GitHub API error fails the plan. A planner that shipped everything when it could not read the records would hide the fault behind an approval.

### 5.1 osn-api (Worker)

> **CI (prod):** the musubi stack job (`stack-musubi-production` in
> `.github/workflows/production-release.yml`) deploys `osn-api-production` with its
> database `osn-db-prod`, musubi social and musubi landing, in every release that ships
> the musubi stack. In order, after the second approval: the token and state-store
> checks, a snapshot of each Worker's newest deployment, the Workers' custom domains, a
> live read of the adopted resources, a fresh plan, the plan guard against the plan
> approved at `alchemy-plan`, the `migrate` step
> (`bun run migrate:production` in `musubi/infra`: Alchemy applies `osn-db-prod`'s
> pending migrations by deploying the database alone, §4), the deploy
> (`bun run deploy:production` in `musubi/infra`), a compare that names the deployment
> each Worker got, the check that every secret live before the deploy is live after it,
> and one smoke check per surface. A last step fails the job when any check failed.

osn-api is declared by `musubiProductionApis()` in `musubi/infra/src/declaration.ts`,
under its live name and adopted in place: the stack bundles `osn/api/src/entry.ts`,
declares the vars, bindings, custom domain, crons and observability that
`[env.production]` in `osn/api/wrangler.toml` mirrors, and uploads no secret
([[infrastructure-as-code#Production API Workers and storage]]). A change to a var or
binding goes in both, or `musubi/infra/tests/parity.test.ts` fails. `bunx wrangler
types` from `osn/api` still regenerates the binding types from `wrangler.toml`.

**No hand deploy.** Nothing deploys osn-api to production outside a release. Alchemy
plans against its own state, not the live Worker, so a version uploaded or rolled
back by hand stays live until a release that changes osn-api's code or declaration,
or a release dispatched with `force` and `surfaces: osn_api`, which passes `--force`
to Alchemy and uploads the commit's osn-api again. A smoke check's own rollback
needs neither: the next stack job's snapshot sees it and deploys with `--force` (§7).

To re-ask the production probes by hand, from the repository root:
`SMOKE_ORIGIN=https://id.musubi.social SMOKE_DEPLOYMENT=unknown bun run scripts/smoke-check.ts osn_api production`,
with `INTERNAL_SERVICE_SECRET` set to the Worker's value. `unknown` makes it probe
and never roll back (§7).

**Prod URL (custom domain):** the production Worker is served at
**`https://id.musubi.social`**, the custom domain `musubiProductionApis()` declares and
`osn/api/wrangler.toml` `[env.production]` mirrors
(`routes = [{ pattern = "id.musubi.social", custom_domain = true }]`). The
`musubi.social` zone is in-account, so Cloudflare keeps the DNS record and edge cert
(§5.4). The zone carries a **proxied wildcard record**, which does
not get in the way: a wildcard only answers names with no record of their own, so the
explicit `id` record wins. Prod `OSN_ISSUER_URL` is set to that URL. (dev / staging stay on
their current `workers.dev` config; if/when they get hostnames, set their `OSN_ISSUER_URL`
to the served URL.)

> ⚠️ **The RP ID moved to `musubi.social` on 2026-07-27, and that killed every existing
> passkey.** A private key is bound to its RP ID inside the authenticator, so credentials
> enrolled under `cireweddings.com` can never be asserted again — the `passkeys` table only
> holds the public halves. The one passkey surface now is the identity app on the
> **`musubi.social` apex** (`OSN_ORIGIN`); the apex is the RP ID so it also covers any future
> `*.musubi.social` origin. The cireweddings.com portals **cannot run a ceremony at all**.
> Recovery-code login is the only way back into an account, and re-enrolment runs
> recovery → OTP step-up (`purpose: passkey_register`) → enroll → `POST /recovery/generate`.
> [[musubi-identity-migration]], [[recovery-codes]]

> ℹ️ **cire-api must point at the deployed osn-api URL.** cire-api's `OSN_JWKS_URL` =
> `https://id.musubi.social/.well-known/jwks.json` and `OSN_ISSUER_URL` =
> `https://id.musubi.social` (§3.2). Both must equal osn-api's own `OSN_ISSUER_URL`, or
> token verification fails **and** the OIDC code exchange dials the wrong host. The cire
> *frontends* no longer carry an issuer URL at all since the 2026-07-27 swap — sign-in is a
> redirect to cire-api, which holds the client credential (§3.5).

#### The coordination store's first release

This section covers one release. Once its last step below is done, delete the
section: it is the only live page that still names the old store's secrets
([[coordination-store-on-durable-objects#The owner's decisions]], decision 4).

The first production release that ships `@shared/coordination` creates the
`CoordinationStore` class (the `v1` migration in `osn/api/wrangler.toml`) and
moves osn-api's shared state onto it ([[coordination-store]]). Nothing carries
over: ceremonies in flight fail once, rate windows and lockouts start again, and
tokens rotated before the release have no rotation record
([[coordination-store-on-durable-objects#What the cutover drops]]).

Before approving it:

1. Confirm the production account is on **Workers Paid** (§1.4).
2. Check that the plan ships `osn_social` and `cire_landing` in the same release:
   their privacy pages list the service providers osn-api now uses.
3. Leave `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` on the
   production Worker for now. No code reads them, and the secret inventory no
   longer lists them, so until they are deleted
   `bun run --cwd shared/infra secrets:check-live -- --tier production` prints
   `DIFF … not in the inventory: UPSTASH_REDIS_REST_TOKEN, UPSTASH_REDIS_REST_URL`
   and exits 1. That drift is expected.
4. Confirm the `production` GitHub Environment holds `INTERNAL_SERVICE_SECRET`
   with the value the production Worker holds. The smoke check sends it to
   `/health/coordination`: without it the check refuses to start, and with a
   different value the probe answers 401; either fails the job, and neither rolls
   the Worker back. `bun run --cwd shared/infra secrets:check-github -- --tier production`
   checks the name, not the value.

If the smoke check fails, the step reports `Rollback failed`: Cloudflare blocks
a rollback to a version from before the class existed, and a hand rollback meets
the same block. Fix forward — merge the fix, let dev deploy it, then dispatch a
release with `force` for `osn_api` (§5.5). Later releases, which keep the class,
roll back as before.

Once the release is live and its smoke check has passed, `/health/coordination`
included:

1. From `osn/api`, delete the two secrets from the production Worker:
   `bunx wrangler secret delete UPSTASH_REDIS_REST_URL --env production`, then the
   same for `UPSTASH_REDIS_REST_TOKEN`. `secrets:check-live` then passes.
2. Delete both names from every GitHub Environment that holds them
   (`gh secret list --env dev`, `gh secret list --env production`;
   `gh secret delete <NAME> --env <env>`). No workflow reads them, and the dev
   Worker lost them at its first Alchemy deploy without them in the inventory.
3. Cancel the Upstash plan and delete both of its databases.

> [!warning]
> **Rolling osn-api back past `sessions.replaced_at` lifts the limit on a replaced
> cancel handle.** A sign-in on the browser holding the cancel handle of a deletion
> job that predates the restore record keeps that family live and marks it
> `replaced_at`; every other family a sign-in replaces ends. A marked family renews
> only for its own account's profiles and `/authorize` reads it as no session. A
> Worker built before the column ignores it, so a marked row renews as any session
> does again. The risk is accepted. Before
> a hand rollback past that release, the owner counts the marked rows (`bunx wrangler
> d1 execute osn-db-prod --env production --remote --command "SELECT count(*) FROM
> sessions WHERE replaced_at IS NOT NULL"`, counts only) and, when any is left,
> rolls forward instead unless the rollback cannot wait. See [[sessions#Endpoints]].

### 5.2 cire-api (Worker)

The cire stack job (`stack-cire-production`) deploys `cire-api-production` with its
database `cire-db`, its buckets `cire-assets` and `cire-sheets`, the guest site and the
three cire sites, in the order §5.1 gives for the musubi stack. Its `migrate` step runs
`bun run migrate:production` in `cire/infra`, which applies `cire-db`'s pending
migrations with Alchemy (§4.1).
`cireProductionApis()` in `cire/infra/src/declaration.ts` declares cire-api, the
database and the buckets under their live names, adopted in place, with the vars,
bindings, custom domain, cron and observability `[env.production]` in
`cire/api/wrangler.toml` mirrors (`cire/infra/tests/parity.test.ts` holds them equal);
it uploads no secret. Set a conditional secret on the Worker before the release that
needs it (§5.9, §6.2). As for osn-api, nothing deploys cire-api by hand (§5.1).

> [!warning]
> **Rolling cire-api back past soft delete un-deletes weddings.** Migration
> `0077` adds `weddings.deleted_at`; a Worker built before it keeps the column
> but ignores it, so every soft-deleted wedding becomes visible again to its
> guests, co-hosts and vendors, and nothing purges it. Before rolling back past
> that release, restore or purge every row with `deleted_at IS NOT NULL`
> (the owner runs `bunx wrangler d1 execute cire-db --env production --remote --command
> "SELECT id, deleted_at FROM weddings WHERE deleted_at IS NOT NULL"`, which lists
> them), or do not roll back. See [[cire-auth#Soft-deleted weddings]].

> [!warning]
> **Rolling cire-api back past automatic upgrade refunds can grant a refunded payment.**
> A Worker built before them refuses to grant only a `refunded` purchase, so a
> redelivered payment for a `refunding`, `auto_refunded` or `refund_failed` one
> would raise the tier after the money went back. Before rolling back past that
> release, the owner lists them (`bunx wrangler d1 execute cire-db --env production
> --remote --command "SELECT id, status FROM wedding_upgrade_purchases WHERE status
> IN ('refunding', 'auto_refunded', 'refund_failed')"`) and marks each `refunded`,
> or does not roll back. See [[cire-upgrades#Retention and compliance]].

> [!warning]
> **Rolling cire-api back past `rsvps.host_attested_version` drops what a host's
> record alone covers.** Migration `20261224010629_rsvp_host_attestation` keeps a
> host's confirmation beside the guest's own consent record. A Worker built before
> it reads only the guest's: it shows nobody an answer that only the host's
> confirmation covers, and a guest-list change or the removal of a plus-one deletes
> such an answer when it is a household's. It can also replace or clear the guest's
> record and leave the host's alone, which the daily run clears once the newer
> Worker is back. Roll forward instead unless the rollback cannot wait. See
> [[cire-rsvp-questions#Two records on one reply]].

> [!warning]
> **Rolling cire-api back past `removed_households` leaves its rows out of date.**
> A Worker built before migration `20261230145716_removed_households` neither reads
> nor writes the table. Before cire-api goes forward again, the owner empties it
> (`bunx wrangler d1 execute cire-db --env production --remote --command
> "DELETE FROM removed_households"`). A revert of an earlier delete then gives new
> codes. See [[cire-guest-event-editor]].

### 5.3 cire/invites (guest SSR Worker) + cire/host, cire/vendor, cire/landing (sites)

The `sites` job builds each of the four once, with the prod `PUBLIC_*` vars (§3.3)
baked in, and the cire stack deploys each build to its Worker
([[infrastructure-as-code#Production sites]]). The guest site is a **Worker** with code,
`cire-invites`, which the stack declares beside cire-api in `cireProductionApis()` and
uploads from the staged server output, adopted in place; it holds no secret:

- `cire/host`, `cire/vendor` and `cire/landing` are `worker` in
  `shared/infra/src/production-sites.ts`. The `cire-host`, `cire-vendor` and
  `cire-landing` Workers hold `host.cireweddings.com`, `vendor.cireweddings.com` and the
  apex `cireweddings.com`; the `osn-social` Worker holds the apex `musubi.social`.
- No production site has a Pages project: the owner deleted them after the soak that
  followed the last move (englishstreetventures/osn#1787).

To make the same builds by hand, for a look at what a release would upload (no hand
deploy: a release ships them, §5.5):

```bash
# guest site: the build the cire stack uploads to the cire-invites Worker
PUBLIC_API_URL=https://api.cireweddings.com \
PUBLIC_SITE_URL=https://invite.cireweddings.com \
PUBLIC_MARKETING_URL=https://cireweddings.com \
OSN_DEPLOY_TIER=production \
  bun run --cwd cire/invites build

# organiser portal: the build the cire stack deploys to the cire-host Worker
PUBLIC_CIRE_API_URL=https://api.cireweddings.com \
PUBLIC_OSN_ACCOUNT_URL=https://musubi.social \
PUBLIC_CIRE_WEB_URL=https://invite.cireweddings.com \
PUBLIC_MARKETING_URL=https://cireweddings.com \
OSN_DEPLOY_TIER=production \
  bun run --cwd cire/host build
```

`OSN_DEPLOY_TIER=production` marks each as a production deploy build, which fails
unless its cire-api URL is `https://api.cireweddings.com`
([[cire-development#Portal security headers]]).

The vendor portal's and the marketing site's build env lives in the `sites` job too.

Make sure the published guest, organiser and vendor origins are exactly the ones listed in
cire-api's `WEB_ORIGIN` allowlist (§3.2). osn-api's `OSN_CORS_ORIGIN` and `OSN_ORIGIN` each
hold `https://musubi.social` alone (§3.1): no cire page calls osn-api from the browser or
runs a passkey ceremony.

### 5.4 Attach custom domains (human / dashboard steps) 🌐

The production stacks declare every Worker's custom domain, the API Workers' and the
sites'. Both zones — `cireweddings.com` and, since 2026-07-27, `musubi.social` — are
in-account, so Cloudflare issues the DNS records and certs automatically once a domain
is attached.

1. **API Worker custom domains (Alchemy, verify only).** Each stack declares its API
   Workers' hosts, which each Wrangler config mirrors as a `custom_domain` route:
   - osn-api: **`id.musubi.social`** (`musubiProductionApis()`; `osn/api/wrangler.toml`).
   - cire-api: **`api.cireweddings.com`** (`cireProductionApis()`; `cire/api/wrangler.toml`).
   - cire/invites: **`invite.cireweddings.com`** (`cireProductionApis()`; `cire/invites/wrangler.jsonc`).
   - zap-api: **`zap.cireweddings.com`** (`zapProductionApis()`; `zap/api/wrangler.toml`).
   Confirm each shows as an active custom domain for its Worker (in the dashboard:
   Workers, the Worker, Settings, then Domains & Routes). The plan guard refuses a plan in which any
   of them would give up its host, and each stack job's smoke check asks these hosts
   straight after the deploy (§7), so a green job already shows the domain answers. No
   manual DNS entry is needed. The **proxied wildcard record on
   `musubi.social`** does not block this — a wildcard only answers names that have no record
   of their own, so the explicit `id` record takes precedence.
2. **Site Worker custom domains (Alchemy, verify only).** The production stacks attach
   each site Worker's domain on deploy: `www.musubi.social` for musubi landing,
   `vendor.cireweddings.com` for cire vendor, `host.cireweddings.com` for cire host, the
   apex `cireweddings.com` for cire landing and the apex `musubi.social` for musubi social,
   each unless `PRODUCTION_HOST_HOLDS` holds it off (§5.8). No dashboard step. Only a
   release dispatched by hand attaches a host: the plan guard refuses a scheduled
   release whose plan adds one (`--scheduled`). Before a release first attaches one, or
   attaches a held host again, confirm nothing holds it: `dig +short <host> A`, `AAAA`
   and `CNAME` answer nothing. Each is its zone's apex or one label below it, so the
   zone's own certificate covers it and the smoke check's minute is enough.
3. **Re-check the allowlists** once the domains resolve: the live guest, organiser and
   vendor origins must exactly match cire-api `WEB_ORIGIN`. osn-api's `OSN_CORS_ORIGIN`
   and `OSN_ORIGIN` each hold `https://musubi.social` alone: no cire page calls osn-api
   from the browser, and it is the one origin that may run a WebAuthn ceremony under the
   `musubi.social` RP ID (§3.1). A trailing-slash or scheme mismatch fails the Origin guard.
4. **Turnstile widget domains (dashboard).** `musubi.social` was added on 2026-07-27
   (§3.4). Only hostnames that render a form need listing, so `id.musubi.social` does not —
   osn-api serves JSON and siteverifies server-side. The wrangler API token has no
   `challenge-widgets.write` scope, so this cannot be scripted. Only bites once Turnstile
   is armed — it is inert today. [[turnstile]]

### 5.5 How a release reaches production (the approval gate) 🔑

Nothing reaches production unattended, and nothing reaches it per merge.
`.github/workflows/production-release.yml` ships **releases**:

- **When.** Every day at 20:17 UTC (07:17 in Sydney in summer time), and whenever
  someone runs it from **Actions → Production release → Run workflow** on `main`.
- **What.** The `plan` job runs `scripts/release-plan.ts`. For each surface it reads the
  commit production last deployed — the newest successful GitHub Deployment record in
  the `production-records` Environment made by that surface's record job — and diffs it
  against the release commit using the paths in `scripts/deploy-surfaces.ts`, after
  setting aside the files a release's version bump alone changed (§5.0 item 2). A surface
  ships when anything it builds from differs, its stack's `infra/` directory and
  `shared/infra/` included. A stack ships when one of its surfaces does, or when its own
  paths differ from the commit its stack job last deployed (its newest successful record
  in `production`) and a dev run of its stack job deployed the same paths; and only when
  none of its surfaces, nor that change, is held back or newer on production. A stack
  deploys every surface it declares at once, API Workers and sites alike, so only a
  stack one of whose surfaces the release asks for is considered: `surfaces` that leave
  a stack's surfaces out never ship it, and naming one of them names them all.
  The musubi and cire stacks, which deploy osn-api and cire-api, also wait whole until
  `zap_api` has a production record (§5.10).
  Because the baseline is what production runs, a release that was skipped, cancelled
  or rejected leaves nothing behind: the next one finds the same gap.
- **Dev first.** A changed surface ships only when a recent successful dev record of it
  was built from the same content — its own paths and the shared ones, version bumps set
  aside as above. A dev record exists only when the surface's stack deployed and its
  smoke check passed.
  Otherwise the plan holds it back and says why (§5.0). The check does not cover what no
  path rule sees: a `.bun-version`, `bunfig.toml` or deploy-script change can reach
  production in a build dev never ran.
- **A release never ships an older commit.** A surface whose production commit already
  contains the release commit is left alone, so re-running an old release in full
  cannot roll production back. A `force` dispatch can, and so can a failed smoke check
  (§5.0 item 7).
- **Two approvals.** `build` runs the install, build, tests and D1 tests on the
  release commit, and beside it `sites` builds each production site a shipping stack
  deploys, and the guest site's Worker. Each job that fetches those builds and holds a
  credential downloads them outside its checkout, and a step holding no secret
  (`scripts/production-sites-artifact.ts`) lets in only the site build directories,
  refusing the whole artifact for any other entry or a link. Then `alchemy-plan`
  reaches the `production` gate (approval 1). For each shipping stack it checks the
  token and the state store, reads its Workers' live custom domains and what its
  adopted API Workers, databases and buckets hold live (`bun run read:live`: names and
  settings, never a secret's value), plans the stack and runs the plan guard over the
  plan, the domains and the live read, writing names, kinds, actions, counts, each
  Worker's added and removed hosts and what the live read lists to its summary
  ([[infrastructure-as-code#The plan guard]]). Then every stack job reaches the gate at
  the same moment, and one review releases them all (approval 2). Every surface
  deploys through a stack, so every release that ships anything takes both approvals;
  a release with nothing to ship skips `build` and asks for nothing.
- **A failure before the gate stops everything.** Every stack job needs `alchemy-plan`
  to have passed. A guard refusal, a live read that fails, a failed site build, a state
  store left out of date by an Alchemy bump that changes its version (run the **Alchemy
  state store** workflow, tier `production`, bootstrap then check) holds every
  release, the daily one included, until fixed —
  or until a dispatch whose `surfaces` leave the failing stack out.
- **One at a time.** The workflow's concurrency group holds one release in progress —
  waiting for approval counts — and one queued behind it. A newer trigger replaces the
  queued one, never the one in progress.

To release:

1. Open the waiting run in **Actions → Production release**, or dispatch one. Read the
   `plan` job's summary: each surface, the commit production runs with a diff link, and
   whether this release ships it, with the reason.
2. **Check the dev tier** for the surfaces that ship. The plan has already confirmed
   dev deployed the same content and that each surface's automatic smoke check passed
   there (§7), the sites included. What no machine checks is behaviour: walk
   [[dev-environment]] §6 for a passkey ceremony, an organiser sign-in and an RSVP.
   Then confirm the production account is still on **Workers Paid** (§1.4):
   osn-api's coordination store fails closed, and on Free its daily allowance is
   a cap anyone can spend.
3. `alchemy-plan` waits first. Approve it, then read its summary: each stack's
   resources, their kinds and actions, each Worker's custom domains added and removed,
   and under **Live, listed** what the live read found without refusing (a live secret
   the inventory does not list, an observability change, a cron schedule the deploy
   replaces). The guard has already refused
   any production host leaving its Worker, a database or bucket to be created, an API
   Worker to be created that does not exist live, and an adoption of any other kind.
   After a release has adopted a resource, expect `update` or nothing for it; `create`
   and `adopted` belong to the first release on the stacks (§5.10).
4. Wait until every stack job the plan ships shows **Waiting**, then click **Review
   deployments**, tick `production` and approve. The review releases the jobs that were
   waiting when the dialog opened; a job that arrives later needs a review of its own. A
   stack job plans again before it deploys, and refuses a plan that differs from the one
   you approved in step 3; dispatch a new release when it does.
5. The approvals, the approver and the timestamps are recorded on the run — that record
   is the deploy audit trail (SOC 2 CC8, [[compliance/soc2]]). Each surface is recorded
   by its record job in `production-records`, which has no reviewer and allows `main`
   alone.

Rejecting a release leaves production where it was, and the next release offers the
same surfaces again with whatever merged since.

**Dispatch inputs:**

| Input | Effect |
|---|---|
| `surfaces` | Limit the release to these surface keys (the table in §5.0), comma or space separated. Empty means every surface. Naming one surface of a stack asks for every surface that stack deploys. The rest stay where they are until a later release. |
| `force` | Ship those surfaces' stacks even if production already runs this commit's content, and skip the dev check; the `zap_api`-first rule (§5.10) still holds. With `surfaces` empty it forces every surface, and rolls back any that runs a newer commit. For a change no path shows: a repo Variable baked into a build (`PUBLIC_TURNSTILE_SITEKEY`, `PUBLIC_GOOGLE_MAPS_EMBED_KEY`, `PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN`), or a `.bun-version` or `bunfig.toml` change. It also passes `--force` to Alchemy in `alchemy-plan` and in each shipping stack job, so the stack uploads every Worker it declares again: the way to redeploy an unchanged API Worker, or to undo a rollback made by hand or in the dashboard. |

Approve or reject the waiting release **before** you dispatch one with inputs. A
dispatch made while another release is in progress queues behind it, and the next
scheduled run replaces a queued dispatch, inputs and all.

**Re-running.** Re-run a failed job only in the newest release. "Re-run failed jobs"
reuses the run's original plan, so in an older release it would ship that run's commit
over a newer one. To retry an older release, dispatch a new one instead.

**The first release on this workflow.** `Deploy` runs started before production moved
out of `deploy.yml` — any run whose job list has a `— production` job — still carry
production jobs, under the same `deploy-production-<surface>` groups. Before the first
release, let every such run finish, cancelling any production job in it that is pending
or waiting. Otherwise one holds its group, the release's job for that surface queues
behind it and needs an approval of its own, and if approved it ships an older commit. Do
this before 20:17 UTC on the day of the merge: the schedule starts a release then whether
or not anyone has dispatched one. For 30 days after the merge that added
`production-release.yml` — the window in which GitHub re-runs a run;
`git log --diff-filter=A --format=%cs -- .github/workflows/production-release.yml`
prints its date — never re-run one of those runs in full or re-run its failed jobs: a
re-run uses the old workflow file, production jobs included; dispatch **Deploy** for dev
instead. After those 30 days this
paragraph describes nothing GitHub can still do. The first release ships every surface —
the new workflow file and the surface map are paths every surface deploys on — so
dispatch it by hand, or open the scheduled one, and read the plan before approving.

> [!warning] A green dev tier does not prove production has the secrets
> Secrets are per-Worker: dev and production share a commit, never a value. So a
> change that needs a new fail-closed secret can pass every dev smoke check and still
> take production down on the first request after approval — which is what
> `OSN_TOTP_ENCRYPTION_KEY` did between the 2026-07-27 cutover and 2026-09-13. The plan
> guard reads each API Worker's live secret names, at `alchemy-plan` and again in the
> stack job, and refuses while one lacks a name the inventory's production row
> requires — **so a new fail-closed secret is caught only if its pull request adds the
> name to that row** (§5.9). The guard reads names, never values: a wrong value still
> reaches the deploy, and the smoke check after it (§7) catches the 503 and rolls the
> Worker back, after up to a minute. `bun run --cwd shared/infra secrets:check-live --
> --tier production` compares every Worker's names with the inventory before you
> approve.

### 5.6 Approval order when a cire release changes what a plan tier opens

The cire stack job (`stack-cire-production`) deploys cire-api and the organiser portal
in one Alchemy run, in no set order, and naming either surface in `surfaces` asks for
the whole stack. So no release ships one without the other: every cire release deploys
whatever `main` holds for both. When a change alters the contract between them so that a
pairing breaks — the plan tiers ([[cire-entitlements]]) are the case that exists —
ship it in **two pull requests and two releases, host first**:

1. Run the pre-flight queries below, before approving anything.
2. Merge the portal side alone: the portal change that reads both shapes. Let dev
   deploy it.
3. Dispatch a release naming a cire surface, approve both gates, and wait for it to
   finish. The stack deploys every cire surface together, so any that dev holds back,
   or that production runs newer, holds the portal too: if the plan shows the cire
   stack waiting, the release ships no portal, so get dev to deploy what it names first
   (§5.0 item 3), then dispatch again.
4. Only then merge the API side. The next release that ships cire-api applies its D1
   migrations, then deploys the Worker.

The plan summary warns on every release in which `cire_api` and `cire_host` both
change. If such a release carries a contract change that breaks a pairing, reject it:
the portal side has to reach production in a release that does not carry the API side.

A contract change in which every pairing of old and new Worker, portal and database
works may ship in one release. The wedding month shipped that way
(`20261222215205_wedding_month_and_setup.sql`): for one release each side read either
shape and sent both, and two triggers keep `wedding_date` in step with `wedding_month`
until englishstreetventures/osn#2979 drops them. The country shipped that way too
(`20261226070549_wedding_country.sql`): the column is nullable, an older Worker neither
reads nor writes it, and setup goes on when an older API refuses the country's step.

The order matters because only one pairing breaks. The new portal reads either
wedding-list shape: `tier` when the API sends it, the legacy entitlement keys
otherwise (`tierOf` in `cire/host/src/lib/tiers.ts`). The old portal on the new
API does not: it has no lock on Checklist or Budget, so an Ivory wedding's
Overview requests `/tasks`, gets the new 402, and blanks the whole snapshot.
Host first means that pairing never serves.

**Pre-flight for the tier release (migration 0073).** Read-only; the owner runs
them against `cire-db`, never an agent:

```bash
cd cire/api
bunx wrangler d1 execute cire-db --env production --remote --command \
  "SELECT entitlement, status, count(*) FROM wedding_upgrade_purchases GROUP BY 1, 2"
bunx wrangler d1 execute cire-db --env production --remote --command \
  "SELECT entitlement, count(*) FROM wedding_entitlements GROUP BY 1"
```

| Query | Expect | Why it matters |
|---|---|---|
| Purchases by product and status | No `pending` rows | 0073 expires every pending per-module purchase. One paid in the meantime still settles — settle accepts an expired row and maps `vendors` to Crimson, `registry` to Gold — but a pending row means a checkout was live, which no deployment should have while its Prices are unset |
| Entitlements by key | The counts 0073 will lift | `vendors` or `capacity_1000` rows become Crimson weddings, then `registry` or `capacity_500` rows Gold ones |

**If the first query shows any `pending` row, close its Stripe session before
approving the release that ships cire-api.** 0073 marks the row `expired` in D1, which does
not close the session at Stripe: it stays payable for a day after it opened,
and a payment there settles into the tier that replaced its product. The new
Worker closes such a page at Stripe before it opens a tier checkout for that
wedding ([[cire-upgrades]]), so the organiser cannot pay both; closing it here
as well means no old per-module page is payable once the tiers are live. List
the sessions (owner step):

```bash
bunx wrangler d1 execute cire-db --env production --remote --command \
  "SELECT id, wedding_id, entitlement, checkout_session_id, created_at FROM wedding_upgrade_purchases WHERE status = 'pending' AND checkout_session_id IS NOT NULL"
```

Expire each one with the platform account's live secret key — the value set as
`cire-api`'s `STRIPE_SECRET_KEY` — through the same endpoint the Worker uses
(`expirePlatformCheckoutSession` in `cire/api/src/services/stripe.ts`):

```bash
curl -sS -X POST "https://api.stripe.com/v1/checkout/sessions/<checkout_session_id>/expire" \
  -u "$STRIPE_SECRET_KEY:"
```

The answer carries `"status": "expired"`. A session Stripe refuses to expire
has completed: its webhook settles it, and nothing more is needed. A pending
row with no `checkout_session_id` never handed out a payment page and needs
nothing.

After the cire stack job deploys cire-api, the owner confirms the lift:

```bash
bunx wrangler d1 execute cire-db --env production --remote --command \
  "SELECT tier, tier_source, count(*) FROM weddings GROUP BY 1, 2"
```

Then the smoke check: an Ivory wedding's Overview shows its guest and event
counts with no Checklist or Budget card, its Checklist, Run sheet, Budget,
Registry and Seating rows say "Included with Gold", and Vendors opens on Browse
with an "Included with Crimson" card under My vendors; a migrated Crimson
wedding opens every module.

The release that follows — englishstreetventures/osn#1315, which deletes the legacy
entitlement rows and drops the portal's fallback and the list's legacy keys —
ships only once this one is live on both surfaces.

Two accounts back the two tiers: the dev account's credentials on the `dev`
Environment, the existing `CLOUDFLARE_API_TOKEN` only on `production`. A
push-triggered job reaches a Cloudflare credential that can write to the
production account only through the `production` Environment, which admits
only `main` and waits for its reviewer, a wait a repository admin can bypass.
Repository scope holds the production account's read-only pair,
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN_READONLY`, which any job can
read ([[dev-environment#Two accounts, two Environments]]). `deploy.yml` reads the dev
account's credentials alone (W8 in `shared/infra/tests/workflow-secrets.test.ts`),
and `secrets:check-github -- --tier dev` fails when the `dev` Environment holds
`CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_API_TOKEN_DEV`, the two names that point
at the production account ([[dev-environment#The production account holds no dev tier]]).

*Measured 2026-10-23 — `gh api repos/englishstreetventures/osn/environments`
lists `dev` (branch policy `main`) and `production` (one required reviewer,
self-review allowed, admins may bypass, branch policy `main`); `gh secret list`
on the repository and on each Environment shows Cloudflare names only as
stated here.*

---

### 5.7 Rolling a site back 🔑

Every production site serves from its Worker: `vendor.cireweddings.com` since release
42329249886 (2026-11-07), `host.cireweddings.com` since release 42779388723
(2026-11-10), and the apexes `cireweddings.com` and `musubi.social` since release
42817386650 (2026-11-10). The Pages projects they moved from are deleted, so a site has
no Pages site to go back to (englishstreetventures/osn#1787).

A site Worker that answers wrongly after a deploy is rolled back by its stack job's smoke
check (§5.0 item 7). To roll one back by hand, open **Workers & Pages**, the Worker
(`cire-host`, `cire-vendor`, `cire-landing`, `osn-social` or `musubi-landing`),
**Deployments**, and roll back to the version before the fault; site Workers hold no
secret, so Cloudflare allows it. That version lacks every change since it was deployed:
before rolling back, list them (`git log --oneline <its commit>..origin/main -- <the
site's paths>`, the paths in `scripts/deploy-surfaces.ts`), and if a security fix is
among them, fix forward instead. A hand rollback leaves no Deployment record, so the
next release that ships the stack deploys `main` again: fix forward first, or leave that
stack's sites out of releases until the fix is on `main`.

**After a deploy or a rollback of `musubi.social`**, check what passes through it: a
passkey sign-in on `https://musubi.social`, staying signed in after a reload; a sign-in to
the organiser portal, whose OIDC consent screen is `https://musubi.social/authorize`; and
`curl -sSI https://musubi.social/.well-known/apple-app-site-association`, which answers
200 `application/json`. `curl -sSI https://musubi.social/authorize` must carry
`x-frame-options: DENY` and a `content-security-policy` holding `frame-ancestors 'none'`:
the consent screen must never be framed, and the smoke check reads neither header.

### 5.8 Holding a site's host off its Worker 🔑

A host taken off its site Worker in the dashboard stays off while
`PRODUCTION_HOST_HOLDS` in
[`shared/infra/src/production-sites.ts`](../../shared/infra/src/production-sites.ts)
holds it: the stack declares the site's Worker with no custom domain, the plan guard
refuses any plan in which a site Worker would serve the host, and the site's smoke
check passes once it has read that the host is off its Worker
([[infrastructure-as-code#Production sites]]). A site with no entry is a plain
`worker`, and a release dispatched by hand that ships its stack attaches its
production host. The Worker keeps getting each release's build.

A scheduled release never adds a host: the guard refuses any plan of the daily run, or
of a re-run of it, in which a site Worker would gain one, naming the host and saying to
dispatch by hand. A release dispatched by hand may add one. So the hold list governs
every release built from a commit that holds the entry, and before then, or for a
re-run of a release dispatched from an older commit, **only the approver** stops a
release dispatched by hand from putting a host back: never re-run such a release while
a host is held, and reject any whose `alchemy-plan` summary lists a held host under
**Domains added**. A hand-run `deploy:production` from an older commit declares the
host again and runs no guard.

An entry is the site, its production host and a reason:

```ts
export const PRODUCTION_HOST_HOLDS: readonly HostHold[] = [
  {
    site: "cire_vendor",
    host: "vendor.cireweddings.com",
    reason: "Serves nothing until the vendor export ships.",
  },
];
```

The reason is one line stating the constraint that keeps the host off. It is public:
the file, the guard's run summary and the smoke check's notice print it. Never write
the incident, a finding or an issue reference there (`AGENTS.md`, Issues); PS7 refuses
an issue or finding reference, but cannot judge the rest. The same holds for the pull
request's title and body and for its changeset, which stays in
`shared/infra/CHANGELOG.md`: name the site and the constraint, never what happened.

The guard and the smoke check read the Worker's custom domains, not zone routes. Never
send a held host to a Worker with a route (**Websites**, the zone, **Workers Routes**):
neither would see it.

**Taking a host off, the usual order.** The entry comes first, so no release can put
the host back in between.

1. Open a pull request that adds the entry, with a changeset for `@shared/infra`
   (`bun run changeset`, patch). Merge it.
2. At once, before approving any release, take the host off the Worker: **Workers &
   Pages**, the Worker, **Settings**, **Domains & Routes**, remove it.
3. Dispatch **Production release**. The entry changed `shared/infra/`, so every
   production stack ships. The held site's plan shows no domain change, its summary
   lists the host under **Held off their Workers**, and its smoke check passes with a
   notice.

A release that ships the stack while the host is still on its Worker is refused: the
guard reads that the Worker would give the host up, and no release takes a host off
(the refusal says the host is held). Every shipping stack is guarded in the one
`alchemy-plan` job, so that refusal stops the whole release, the daily one included.
Step 2 ends it. To ship another stack before then, dispatch with `surfaces` naming no
surface of the held site's stack.

**Taking a host off in a hurry.** When the host must go before a pull request can
merge, take it off in the dashboard first (step 2), then open the entry's pull request
at once. Until it is on `main`, the daily release refuses to put the host back, but a
release dispatched by hand does not: reject every such release whose `alchemy-plan`
summary lists the host under **Domains added**. Only the approver stops it.

**Bringing a host back.**

1. Detach whatever was put on the host meanwhile, such as a maintenance Worker or a
   DNS record, and check it holds nothing (`dig +short <host> A`, `AAAA`, `CNAME`, as
   §5.4 says). A host still on another Worker fails the deploy after its approval.
2. Open a pull request that removes the entry, with a changeset for `@shared/infra`.
   Merge it.
3. Dispatch **Production release** by hand; the daily release refuses to add the host.
   The plan lists the host under **Domains added** for its site; approve it, and the
   smoke check asks the host as for any site.

### 5.9 Setting a production secret 🔑

A production Worker's secrets live on the Worker alone. No stack uploads one: the
inventory's production rows take every value from the Worker (`source: "worker"` in
`shared/infra/src/secrets/inventory.ts`), and `apiWorkerProps()` refuses a secret
passed on production. Every Alchemy upload asks Cloudflare to keep the secrets it does
not name (`keep_bindings: ["secret_text", "secret_key"]`, as `wrangler deploy` sends;
a patch to the provider, [[infrastructure-as-code#Production API Workers and storage]]),
so a deploy leaves them as they are.

To add or change one:

1. In the pull request whose code first reads it, add the name to the Worker's
   production row in the inventory: `secrets` when the Worker cannot serve without it,
   `optional` otherwise. Never set a name the row lists as `forbidden`. The name must
   ship in a release before its routes can serve: the build compiles the Elysia app
   with every secret name any tier of the Worker lists
   ([[backend-patterns#Elysia AOT build on Workers]]), so a route that only a
   secret outside the inventory mounts was never compiled and fails on workerd.
2. Before approving the release that ships that pull request, set the value on the
   Worker from its package directory, keeping your own copy (Cloudflare never returns
   a value):

   ```bash
   cd cire/api   # or osn/api, or zap/api; cire-invites holds no secret
   printf '%s' "$VALUE" | bunx wrangler secret put <NAME> --env production
   ```

   The billing Worker has no Wrangler config, so its secrets go on by name:
   `bunx wrangler secret put <NAME> --name billing-api-cire-production`, which
   prompts for the value (§3.10).

   osn-api's `OSN_PAIRWISE_SALT`, `OSN_TOTP_ENCRYPTION_KEY` and
   `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` go through the `set-osn-api-secret` workflow
   instead (§3.1, §10). A new `OSN_SESSION_IP_PEPPER` ends every handle hold: read
   §1.3 before you change it.
3. `bun run --cwd shared/infra secrets:check-live -- --tier production` compares every
   Worker's live names with the inventory.

What a release does with them:

- `alchemy-plan`, and each stack job again before its deploy, reads every adopted
  Worker's live secret names (`bun run read:live` in the stack's `infra/` directory;
  names only, never a value). The plan guard refuses while a Worker lacks a name its
  production row requires, holds one the row forbids, or declares a var or binding
  under the name of a live secret, which the upload would replace. A live name the row
  does not list is shown under **Live, listed** and kept.
- After the deploy the stack job reads the names again, and its `Check every secret
  live before the deploy is live after it` step fails, naming each, when one live
  before is gone. No record job of that stack runs. Set each again from your copy.
- `wrangler secret put` writes a new version of the Worker holding the value and
  deploys it (`wrangler versions secret put` is the form that does not deploy, §5.0
  item 7). Several pages say a warm isolate keeps the old value until the Worker
  deploys again. A release uploads an API Worker when its code or declaration
  changed, to undo a smoke check's rollback, or when dispatched with `force` for its
  surface, which passes `--force` to Alchemy. So to make a value reach every warm
  isolate now, dispatch Production release with `force` and that surface.

*Unverified — whether a warm isolate of the version before keeps serving with the old
value after `wrangler secret put` deploys a new version.*

The `production` GitHub Environment needs only `CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN`, `INTERNAL_SERVICE_SECRET` (osn-api's smoke check and the
production operator workflow's `register-cire-arc`, §6.2, send it, so it must equal the
Worker's value) and, for the `set-osn-api-secret` workflow, the TOTP key values it
reads. `bun run --cwd shared/infra secrets:check-github -- --tier production` checks
those names. The dev tier is unchanged: its secrets are `dev` Environment
secrets the dev stacks upload on every deploy ([[infrastructure-as-code#GitHub Environment secrets]]).

### 5.10 The first release on the stacks 🔑

The first releases on the stacks adopt osn-api, cire-api, cire-invites and zap-api,
with their databases and buckets, under their live names. The
planner finds no production record for those four surfaces under their record jobs, so
it offers each again. `SHIPS_AFTER` in `scripts/release-plan.ts` sets the order: until
`zap_api` has a production record, the musubi and cire stacks wait whole — every surface
they deploy and their own changes — since a stack uploads every Worker it declares, so
any change to it would upload osn-api or cire-api too. A release that names any surface
of those stacks reads `zap_api`'s record, and a forced release is held too. zap-api
holds a secret its stack does not upload, so its record exists only once a production
deploy has kept every secret.

1. **The first release ships the zap stack alone.** Approval 1's summary shows `ZapApi`
   `create` and `ZapDb` `adopted`. The `create` is an adoption made at deploy time: the
   Worker's database has no state row yet, so the plan cannot adopt the Worker, and the
   guard allows the `create` only because the live read found a Worker of that name.
2. **A later release ships the musubi and cire stacks.** Approval 1 shows `OsnApi` and
   `CireApi` `create`, on the same terms; `OsnDb`, `CireDb`, `CireAssets`, `CireSheets`
   and `CireInvites` `adopted`; and each site `update` or nothing.
3. **From then on** an adopted resource shows `update` or nothing. The live read
   still checks each API Worker's secrets, Durable Object classes and custom domains
   on every release; a cron schedule that differs from the declaration is listed, not
   refused, and storage settings are judged only on a release that adopts them
   ([[infrastructure-as-code#Production API Workers and storage]]).

Before the first of them:

- Run `bun run --cwd shared/infra secrets:check-live -- --tier production`. Every name
  each production row requires must be live, and none it forbids: zap-api's row forbids
  `GROWTHBOOK_CLIENT_KEY`, so if zap-api still holds it, delete it first
  (`cd zap/api && bunx wrangler secret delete GROWTHBOOK_CLIENT_KEY --env production`).
  The guard refuses the stack otherwise.
- Never re-run a **Production release** run whose job list has a `Deploy osn/api —
  production` job: a re-run uses that run's workflow file, whose jobs deploy the API
  Workers with Wrangler, outside the stacks. Dispatch a new release instead.

Read each adoption's summary for refusals and notices: a cron schedule, a database's
read replication or a bucket's settings that differ live from the declaration refuse
the release that adopts them; a live Durable Object class that no declared binding
names refuses any release, since the upload would delete it with its storage; and an
observability change, or a custom domain whose previews flag differs, is listed. A
first release that fails is fixed forward on `main`, and the next release offers the
same stacks again; a short outage of the surface that failed is accepted.

### 5.11 The ARC key-id secret 🔑

`OSN_ARC_KID_SECRET` keys the one MAC on osn-api's outbound ARC key ids, and
zap-api and cire-api check that MAC with their copy before they fetch a key
([[arc-tokens#osn-api as issuer — published outbound keys]]). One value per
tier, held by osn-api, zap-api and cire-api, at least 32 characters, generated
on its own, never a copy of another secret. The inventory requires it on all
three on both tiers: the dev stacks refuse to deploy without the `dev`
Environment secret, or with one shorter than 32 characters or equal to
`INTERNAL_SERVICE_SECRET`, and a release refuses to deploy any of the three
while its Worker lacks it. The release reads names only, never values. So a
tier without it gets it before it deploys again: dev before the next merge,
production before the next release.

Before setting it, check who holds it. For dev:
`gh secret list --env dev --repo englishstreetventures/osn`. For production:
the three `bunx wrangler secret list --env production | grep OSN_ARC_KID_SECRET`
lines from the block below, run on their own. Where all three Workers hold it there
is nothing to put; a new value is a rotation (**Rotating it**). Where only
some hold it, put the value they hold, from your password manager, on the
rest, never a new one.

osn-api checks the value itself: it answers every request 503 while the value
equals `INTERNAL_SERVICE_SECRET`, and on a deployed tier while it is unset or
shorter than 32 characters. A `wrangler secret put` deploys at
once (§5.9), so a bad value on osn-api takes all of it down. Before a put on
osn-api, check the value: a fresh `openssl rand -base64 32` is 44 characters
and never equals another secret; a value pasted from elsewhere must be at
least 32 characters (`string length -- $kid_secret` in fish) and differ from
`INTERNAL_SERVICE_SECRET`. An app holding another value than osn-api's refuses
osn-api's calls: a deletion preview shows that app as "could not check", and
the fan-out retries on the next cron run.

**Dev.** One `dev` Environment secret; each Worker gets it only from its own
stack's next deploy, and a dispatch deploys every stack at once. In fish:

```fish
set -g kid_secret (openssl rand -base64 32)
printf '%s' $kid_secret | gh secret set OSN_ARC_KID_SECRET --env dev --repo englishstreetventures/osn
set -e kid_secret
gh workflow run deploy.yml --repo englishstreetventures/osn --ref main
```

Then check that run deployed `stack-musubi-dev`, `stack-zap-dev` and
`stack-cire-dev`; if one did not, dispatch again until each has.

**Production.** A value of its own, never dev's; keep it in your password
manager, since Cloudflare never returns it. `wrangler` needs the production
account, and with the value piped in it cannot ask which account to use. In
fish, from a checkout of `main`:

```fish
set -gx CLOUDFLARE_ACCOUNT_ID <the production account id>
set -g kid_secret (openssl rand -base64 32)
# store $kid_secret in the password manager now

cd osn/api
printf '%s' $kid_secret | bunx wrangler secret put OSN_ARC_KID_SECRET --env production
bunx wrangler secret list --env production | grep OSN_ARC_KID_SECRET
cd ../../zap/api
printf '%s' $kid_secret | bunx wrangler secret put OSN_ARC_KID_SECRET --env production
bunx wrangler secret list --env production | grep OSN_ARC_KID_SECRET
cd ../../cire/api
printf '%s' $kid_secret | bunx wrangler secret put OSN_ARC_KID_SECRET --env production
bunx wrangler secret list --env production | grep OSN_ARC_KID_SECRET

set -e kid_secret
cd ../..
```

**Rotating it.** Run the same steps with a new value, the three puts back to
back, in any order. Each put deploys a new version of its Worker (§5.9), and
each osn-api isolate signs only with the key it minted under the value it
holds, so calls are refused while the three hold different values: from the
first put to the last, and for as long as a warm isolate keeps the old value.
To end that sooner, dispatch **Production release** with `force` for the three
surfaces (§5.9). A put that fails leaves the Workers on two values: put the
value again on the one that failed.

**Checking the key ids.** osn-api mints each key id with three parts,
`<uuid>.<expiry>.<MAC>`, so this prints `[3]`. A `4` there is a key an older
osn-api minted: apps take one until englishstreetventures/osn#2740 lands, and
it leaves the list when its key expires, within four hours.

```fish
curl -s https://id.musubi.social/.well-known/arc-jwks.json | jq '[.keys[].kid | split(".") | length] | unique'
```

Every address shares the list's 60 reads an hour, so the `curl` can answer
`{"error":"rate_limited"}`, on which `jq` fails: run it again in the next
hour.

### 5.12 The owner-notice mark key 🔑

`CIRE_OWNER_NOTICE_MARK_SECRET` keys the HMAC-SHA-256 each owner-notice mark in
`cire-deletion-records` keeps for each owner told
([[backup-dr#Deletion records outside the databases]]). Four more keys derive from
it, for the tags in the day's counts of vendor invites
([[cire-vendors#How many invites go in a day]]). One value per tier, held
by cire-api alone, at least 32 characters, generated on its own. The inventory
requires it on both tiers: the dev stack refuses to deploy without the `dev`
Environment secret, and a release refuses to deploy cire-api while its Worker
lacks it. Create it on dev before the pull request that requires it merges,
since the merge deploys dev, and on production before the release that ships
it. cire-api would serve without it, but would keep no mark, so a restore could
email an erased holder's co-owners twice, and would refuse to list a vendor or
send its invite again (503); the inventory requires it so no tier runs that way. Never use the fixed local key in the source
(`LOCAL_OWNER_NOTICE_MARK_SECRET`): the Worker treats it as no key.
Keep the production value in your password manager, since Cloudflare never
returns it. A new value makes every kept mark's digests stand for no one, so a
call within a mark's 31 days after a restore can mail its owners once more. It
also starts that day's counts of vendor invites again from none.

**Dev.** In fish:

```fish
set -g mark_secret (openssl rand -base64 32)
printf '%s' $mark_secret | gh secret set CIRE_OWNER_NOTICE_MARK_SECRET --env dev --repo englishstreetventures/osn
set -e mark_secret
```

The next Deploy run uploads it to `cire-api-dev`.

**Production.** A value of its own, never dev's. In fish, from a checkout of
`main`:

```fish
set -gx CLOUDFLARE_ACCOUNT_ID <the production account id>
set -g mark_secret (openssl rand -base64 32)
# store $mark_secret in the password manager now
cd cire/api
printf '%s' $mark_secret | bunx wrangler secret put CIRE_OWNER_NOTICE_MARK_SECRET --env production
bunx wrangler secret list --env production | grep CIRE_OWNER_NOTICE_MARK_SECRET
set -e mark_secret
cd ../..
```

### 5.13 The guest link key 🔑

`CIRE_GUEST_LINK_SECRET` seals the unsubscribe and confirm links in every email
a wedding sends its guests ([[cire-guest-comms#Links]]), and tags each mailbox
in the day's counts of guest email. One value per tier,
held by cire-api alone, at least 32 characters, generated on its own. The
inventory requires it on dev, whose stack refuses to deploy without it or with one
under 32 characters, and lists it as optional on production. Without it cire-api
sends no guest email, and the two link routes answer 503. Guest email starts on
production once this and cire-api's own `RESEND_API_KEY` (§3.2) are both set.

A new value breaks every link already sent: an old unsubscribe link then shows the
page that names the privacy address. It also starts that day's counts for each
mailbox again. So set it once and keep it. Never use the fixed local key in the
source (`LOCAL_GUEST_LINK_SECRET`). Keep the production value in your password
manager, since Cloudflare never returns it.

**Dev.** In fish:

```fish
set -g link_secret (openssl rand -base64 32)
printf '%s' $link_secret | gh secret set CIRE_GUEST_LINK_SECRET --env dev --repo englishstreetventures/osn
set -e link_secret
```

The next Deploy run uploads it to `cire-api-dev`.

**Production.** Turn guest email on with the release that ships the guest privacy
notice that describes it, in this order:

1. Approve that release and wait until its deploy ends. `wrangler secret put` acts
   at once, so a key set earlier would reach the code before it.
2. Open `https://invite.cireweddings.com/privacy` and check that "The first email"
   says that saving an address brings an email.
3. Set `CIRE_GUEST_LINK_SECRET`, as below: a value of its own, never dev's.
4. Set cire-api's `RESEND_API_KEY` last (§3.2). Guest email starts then.

In fish, from a checkout of `main`:

```fish
set -gx CLOUDFLARE_ACCOUNT_ID <the production account id>
set -g link_secret (openssl rand -base64 32)
# store $link_secret in the password manager now
cd cire/api
printf '%s' $link_secret | bunx wrangler secret put CIRE_GUEST_LINK_SECRET --env production
bunx wrangler secret list --env production | grep CIRE_GUEST_LINK_SECRET
set -e link_secret
cd ../..
```

## 6. Optional: guest account-linking bridge (cire → osn)

Account-linking (`POST /api/account/link`) lets a guest attach their household to their
OSN account. It is **additive and opt-in**; skip this section for the minimal launch.

### 6.1 What it needs

- cire-api: `CIRE_API_ARC_PRIVATE_KEY` (ES256 JWK), `CIRE_API_ARC_KEY_ID`, `OSN_API_URL`
  (§3.2). All three absent ⇒ the linking POST answers 503 (`src/index.ts:78-85`).
- osn-api: cire-api's matching ES256 **public** key registered in `service_account_keys`
  under serviceId `cire-api`, and the service's row in `service_accounts` holding every
  scope cire-api signs with (§6.2), so osn-api can verify cire's ARC token on
  `GET /graph/internal/profile-account` (`services/osn-bridge.ts`). The
  `graph:resolve-account` scope is the dedicated gate on that endpoint — a
  `graph:read`-only registration gets 401 on account resolution. When the scopes cire-api
  signs with change, renew them (§6.2).

> ⚠ **Deploy order for the `graph:resolve-account` rollout.** There is no
> order that avoids a brief account-linking outage without the manual step: new
> cire-api mints `graph:resolve-account` (old osn-api's registry rejects it), and new
> osn-api rejects old cire-api's `graph:read` on `/profile-account`. One release ships
> both Workers under one approval, and the `register-service` re-run is manual, so
> `POST /api/account/link` **401s from that release until step 2 below is done**:
> 1. Deploy the osn-api Worker first (its widened `PERMITTED_SCOPES` is
>    backwards-compatible for every route except `/profile-account`).
> 2. Renew cire-api's scopes (§6.2).
>
> Likewise deploy osn-api **before** pulse-api in any environment — a new pulse-api
> booting against an old osn-api gets 400 `Unknown scopes: graph:resolve-account`
> from `/register-service`, which is fatal at boot in non-local envs. Impact is
> availability-only (the linking endpoint is additive/opt-in; failure mode is
> 401/503, never a bypass).

### 6.2 Register cire's ARC public key with osn-api

This is what `INTERNAL_SERVICE_SECRET` is for. Two jobs, done two ways:

- **Changing the scopes** of the key cire-api already holds, after a release changes
  them: the production operator workflow's `register-cire-arc`, below. It needs no key
  and reads no database.
- **Registering a new key** of cire-api's own, the first time or in a rotation: the hand
  POST that follows, which needs the key's public half. The workflow never holds it.

#### A new key

Generate a stable ES256 key pair for
cire-api (same command as §1.2), store the **private** JWK as `CIRE_API_ARC_PRIVATE_KEY`
and the chosen `kid` as `CIRE_API_ARC_KEY_ID`, then register the **public** half:

```bash
curl -X POST "$OSN_ISSUER_URL/graph/internal/register-service" \
  -H "Authorization: Bearer $INTERNAL_SERVICE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"serviceId":"cire-api","keyId":"<CIRE_API_ARC_KEY_ID>","publicKeyJwk":"<public JWK string>","allowedScopes":"graph:read,graph:resolve-account,org:read,account:email-read,step-up:verify"}'
```

(`POST /graph/internal/register-service` returns 501 if `INTERNAL_SERVICE_SECRET` is
unset, 401 on a bad bearer, and 409 when the `kid` belongs to another service
(`kid_serviceid_mismatch`) or has been revoked (`kid_revoked`) — a revoked key is
replaced under a new `kid`; `osn/api/src/routes/graph-internal.ts`.)

cire-api requests five scopes, the `ARC_*_SCOPE` constants of
`cire/api/src/services/osn-bridge.ts`: `graph:read`, `graph:resolve-account`,
`org:read`, `account:email-read`, for the organiser-address lookup
(`POST /internal/accounts/emails`), which refuses `graph:read`, and
`step-up:verify`, for a host's removal of their Cire data
(`/internal/step-up/requests` and `/internal/step-up/verify`). osn-api keeps the
scopes on the service (`service_accounts`), not on the key, and a registration holds
exactly the scopes its last call listed. On dev the musubi stack seeds this
registration with all five, so nobody runs this there
([[infrastructure-as-code#Seeds and the ARC registration]]).

`osn-bridge.ts` is the only cire-api file that calls osn-api server to server.
It mints ARC tokens from `@shared/crypto/jwk`, never the `@shared/crypto` barrel,
which pulls in `bun:sqlite` and does not bundle for Workers. A malformed
`CIRE_API_ARC_PRIVATE_KEY` turns off the features that need it, as an absent one
does, and never throws: a throw there fails every authed request. The organiser
address lookup sends at most 100 ids a request, osn-api's cap (it answers 422
above it), with only a few requests in flight at once, so a large retention run
does not flood the API that serves sign-ins.

#### Changing the scopes

After a release that changes the `ARC_*_SCOPE` constants has deployed osn-api and
cire-api, dispatch the workflow from `main` and approve its run of the `production`
Environment. Until it runs, a feature that needs a new scope is refused: a host's
removal of their Cire data answers 503 without `step-up:verify`, and the vendor
portal answers every caller as a non-member without `org:read` (§8.3).

```bash
gh workflow run production-operator.yml --repo englishstreetventures/osn --ref main -f action=register-cire-arc
```

[`.github/workflows/production-operator.yml`](../../.github/workflows/production-operator.yml)
and [`scripts/production-operator.ts`](../../scripts/production-operator.ts):

- The `check` job, which holds no secret, finds the commits production cire-api and
  osn-api run (the release planner's own records), reads the scopes from
  `osn-bridge.ts` at cire-api's commit, refuses unless osn-api's `PERMITTED_SCOPES`
  holds each at its commit, and prints the commit, the scopes and the method below in
  the run summary before anyone approves.
- The approved job reads them again and refuses unless cire-api's commit and the method
  are still the ones shown, so an approval given after another release sends nothing.
  Approved runs go one at a time, so the last list stored comes from the newest read.
- **renew**, when osn-api's commit has `PUT /graph/internal/service-scopes/:serviceId`:
  one PUT of the scopes, with no key. osn-api sets them in one statement, and only while
  cire-api has a row and a live key: it answers 404 `unknown_service` with no row and
  409 `no_live_key` when every key is revoked or expired, writing nothing. A key comes
  first, by the hand POST above.
- **fallback**, while osn-api's commit predates that route: it POSTs the scopes with a key
  it generates, under a new `kid`, already expired, whose private half is never exported,
  then revokes that `kid` unless osn-api refused the registration before writing. The
  scopes reach cire-api's own key through `service_accounts`; the throwaway key verifies
  nothing, and each run leaves one expired, revoked `cire-api` row in
  `service_account_keys` ([[arc-token-debugging]]). The repository's script tests fail if
  osn-api moves scopes onto the key. englishstreetventures/osn#2432 removes this method
  once production osn-api serves the route.
- Its only secret is `INTERNAL_SERVICE_SECRET`, beside the job's read-only
  `GITHUB_TOKEN`; it installs nothing, follows no redirect, and prints statuses, commits,
  scope names and Cloudflare's one-word `cf-mitigated` value, never a response body.
- Its requests to osn-api carry the smoke check's user agent, `osn-smoke-check`
  (`CI_USER_AGENT` in `scripts/smoke-check.ts`): Cloudflare's Bot Fight Mode answers a
  GitHub runner's request with Bun's own user agent in the Worker's place, with a 403.
  An answer carrying `cf-mitigated` is reported as Cloudflare's, not osn-api's.

A 200 shows osn-api stored the scopes. They apply only while cire-api's own key, the one
`CIRE_API_ARC_KEY_ID` names, is registered and live, and each osn-api isolate keeps a
key's scopes for up to 5 minutes. Five minutes after the run, start "Remove my Cire
data" as a host and stop at Musubi's confirmation page: reaching it, rather than a 503
from `POST /api/organiser/account/removal/confirmation`, shows the scope works
(`cire/api/src/routes/organiser-account.ts`). Nothing is removed until the host confirms.

When the workflow cannot run, the same change by hand is one PUT, once production
osn-api serves the route; before that, the hand POST above with the real key and every
scope listed. Either sets the whole list, so a list naming only some scopes withdraws
the rest:

```bash
curl -X PUT "$OSN_ISSUER_URL/graph/internal/service-scopes/cire-api" \
  -H "Authorization: Bearer $INTERNAL_SERVICE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"scopes":["graph:read","graph:resolve-account","org:read","account:email-read","step-up:verify"]}'
```

It answers `{ "ok": true, "scopes": [...], "staleForUpToSeconds": 300 }`: the scopes are
stored, and each osn-api isolate may keep the old ones for that many seconds. Scope names
must match `PERMITTED_SCOPES` exactly (400 otherwise), and the list must be non-empty with
no name twice (422). A 500 does not show whether the write landed; send it again.

---

## 7. Post-deploy verification (smoke checks)

Each check maps to a startup requirement listed above. The first runs by machine after
every stack deploy, once for each surface of the stack: in production from the stack
jobs of `production-release.yml`, on dev from those of `deploy.yml`. A person runs the
rest.

| Check | Who runs it |
|---|---|
| 1. Each Worker answers: health, JWKS, a first route, the billing Worker's unsigned webhook | **Automatic** — the smoke-check steps after every stack deploy, production and dev, one per surface |
| 2. No ephemeral-key warning in osn-api's logs | A person |
| 3. Coordination-store limits persist across isolates | A person |
| 4. OTP email arrives | A person |
| 5. Passkey sign-in on `musubi.social` | A person |
| 6. Organiser sign-in redirects and lands | A person |
| 7. Organiser dashboard for any OSN user | A person |
| 8. RSVP write | A person |
| 9. Account linking, if enabled | A person |

Every Worker the production stacks deploy, API Workers and sites, is checked after the
stack's deploy, on its production host; a site `PRODUCTION_HOST_HOLDS` holds off has its
custom domains read instead (§5.8). On dev every surface is a Worker and each is
checked. Checks 5 to 7 are the ones that reach `musubi.social` and the organiser
portal.

### The automatic check

[`scripts/smoke-check.ts`](../../scripts/smoke-check.ts) (`bun run scripts/smoke-check.ts <surface> <tier>`)
runs once per surface in each stack job, production and dev, after the Alchemy deploy.
It asks the Worker's own hosts. No target names a host: each check takes its origin from
`SMOKE_ORIGIN`, which the stack job sets from its `dev-hosts` step on dev
([[infrastructure-as-code#Dev hosts]]) and its `production-hosts` step on production,
which writes every API Worker's origin and every non-off site's
([[infrastructure-as-code#Production sites]]):

| Surface | Production | Dev probes (on the dev origin) | A working Worker answers |
|---|---|---|---|
| osn-api | `https://id.musubi.social/health`, `/.well-known/jwks.json` and `/health/coordination` | the same paths | 200 `{"status":"ok"}`; 200 with an ES256 key on P-256; 200 `{"ok":true}`, a write, read and remove through the coordination store ([[coordination-store#The health probe]]). The last answers only the `INTERNAL_SERVICE_SECRET` bearer, which the check sends to no other osn-api path here, from the job's Environment |
| cire-api | `https://api.cireweddings.com/api/auth/session` | the same path | 200 `{"signedIn":false}`. cire-api has no health route — its root and `/health` answer 404 |
| cire-invites | `https://invite.cireweddings.com/`, `/smoke-check-no-such-wedding`, `/robots.txt` and `/favicon.ico` | the same paths, the redirect judged against `SMOKE_MARKETING_ORIGIN` | a redirect to the marketing site; a rendered page, 404 or 200 — so a broken design import fails it, and cire-api being down does not; 200 `text/plain` holding our file's opening line and a `User-agent: *` group whose rules have no `Disallow:` with a value; 200 with an `image/*` type. The guest site has no health route: a page named `health` would shadow a wedding of that slug. On production, with `PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN` set, it also asks for `/privacy/`, and neither page's HTML may name `cloudflareinsights`: a copy there comes from Cloudflare's automatic setup, which no guest can switch off (§3.3b). That fails the check and rolls nothing back, because the setting is not in the Worker |
| cire billing | `POST https://billing.cireweddings.com/webhook` with the body `{}` and no signature | the same | 400 `{"outcome":"invalid_signature"}`: the Worker holds its secrets and database. It reads no D1 row and calls no Stripe API, so it passes on a test-mode key as on a live one; 503 means a secret, the database or the return origins are missing ([[billing-worker#The public route]]) |
| zap-api | `https://zap.cireweddings.com/health` | the same path | 200 `{"status":"ok"}` |
| cire host | `https://host.cireweddings.com/` and `/vendors/enquiries/smoke-check` | the same paths | 200 HTML for both: the second is a path with no file, which the single-page fallback serves. |
| cire vendor | `https://vendor.cireweddings.com/` | `/` | 200 HTML. |
| cire landing | `https://cireweddings.com/` | `/` | 200 HTML. |
| musubi landing | `https://www.musubi.social/` | `/` | 200 HTML |
| musubi social | `https://musubi.social/`, `/smoke-check-deep-link` and `/.well-known/apple-app-site-association` | `/` and `/smoke-check-deep-link` | 200 HTML for both: the second is the single-page fallback; and on production 200 `application/json` holding a JSON object, the file iOS reads to offer the app's passkeys. |
| Musubi AI | none: production has no such Worker | `/health/ai` on osn-api's origin, once osn-api's own check passed | 200 `{"ok":true}`: osn-api reached the Worker and it read its database ([[ai-worker#Health and deploys]]). Sent with the `INTERNAL_SERVICE_SECRET` bearer |
| Musubi support | none: production has no such Worker | `/health/support` on osn-api's origin, once osn-api's own check passed | 200 `{"ok":true}`: osn-api reached the Worker and it read its database ([[support#Health and deploys]]). Sent with the `INTERNAL_SERVICE_SECRET` bearer |
| pulse landing | none (`off` on production) | `/` and `/api/geo` | 200 HTML; 200 with a JSON object, from the Worker's own code |
| every dev browser host: cire-invites, cire host, cire vendor, cire landing, musubi social, musubi landing, pulse landing | none | `/` with no service token, following no redirect | a 301, 302, 303 or 307 to a `*.cloudflareaccess.com` host: Access's sign-in |

The dev browser hosts sit behind Cloudflare Access ([[dev-environment]] §5). The check
sends the service token (`CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`) to those
hosts, on every probe but the last row's, when both are set, and probes without it
otherwise. The last row's probe, asked once each round, proves Access guards the host.

The guest site's `/robots.txt` and `/favicon.ico` are static files in
`cire/invites/public/`. The asset layer serves them, and the Worker passes a request for a
file of its build to that layer too, so these two probes fail when a deploy leaves a file
out of the build or the upload, not when it only runs the Worker first. They are judged as
every other probe is, rollback included: a version holds its static assets, so restoring
the earlier one restores its files.

The `/robots.txt` probe judges the status, the media type and the body. The body must hold
the first line of our file (`GUEST_ROBOTS_LINE` in `scripts/smoke-check.ts`), so an edit
to that line changes the constant with it. Of the rules, only those for `User-agent: *`
count, in every group that names it. Cloudflare's managed `robots.txt`, a zone setting,
puts `Disallow: /` rules for named AI crawlers ahead of our file, which passes; when the
origin has no file it serves one of its own, which lacks our line and fails.

How it decides:

- It asks every 10 seconds for up to a minute, and calls the deploy healthy once every
  probe passes in two rounds in a row. No answer names the version that gave it, so a
  pass straight after the deploy can come from the version before; the second pass
  narrows that window, it does not close it.
  A release attaches only production hosts, each covered by its zone's own
  certificate, so a site gaining one keeps the minute. Each production stack's smoke
  step has five minutes: with every request at its timeout, a check, its rollback and
  the re-check take 186 s (SB4 in `scripts/tests/smoke-check.test.ts`).
- **A held site** (`PRODUCTION_HOST_HOLDS`, §5.8) has no host to ask. Its check reads
  the Worker's custom domains (`GET /accounts/{id}/workers/domains?service=<worker>`,
  tried as a deployments read is) and passes, with a notice naming the host and the
  list, only when the held host is not among them. The host still on the Worker, or a
  read that fails, fails the step. It probes nothing and never rolls back.
- **The Worker answered wrongly** when time runs out: it restores the version that
  served before this deploy, with the message `Smoke check failed: <run URL>`, then
  asks once more and says whether the restored version answers. It reads the Worker's
  deployments before the first probe, trying each read up to three times, 1 s then
  2 s apart, after a network error, a timeout, a 429 or a 5xx, and picks the version
  as `wrangler rollback` would. It sends the rollback itself once, since a second
  could restore twice or race a deploy, and makes it through the Cloudflare API with the job's
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`: `wrangler rollback` in CI
  answers its own "secrets have changed" prompt with yes and forces the rollback
  through, which would put old secret values back. The stack job's compare step passes
  `SMOKE_DEPLOYMENT`, the deployment id the stack deploy made, and the check rolls back
  only while that deployment is the newest, so a deploy made by anything else is never
  overwritten.
- **A Worker the stack deploy left unchanged is never rolled back**
  (`SMOKE_DEPLOYMENT=unchanged`), and one whose newest deployment is a smoke-check
  rollback fails at once without a probe: the stack's state names code that Worker does
  not serve, and the next run's snapshot deploys with `--force` to re-upload it
  ([[infrastructure-as-code#The dev deploy]]). `SMOKE_DEPLOYMENT=unknown`, a Worker
  the compare step could not read, is probed and never rolled back.
- **The rollback was refused** (`Rollback refused`) when the Worker's secrets changed
  since the version it would restore, or when the newest deployment is not this job's.
  **It failed** (`Rollback failed`) when the API refused for another reason or did not
  answer, or when the Worker has no earlier version — always so on its first deploy. Either way a person decides what
  the Worker serves next, starting from its Deployments tab (§5.0 item 7).
- **Nothing answered** (DNS, TLS, a timeout), **or Cloudflare answered** in the Worker's
  place (Access, a bot challenge, a 429): no rollback, since code is not what failed. A
  429 counts here because Cloudflare answers every Worker on the account with one once
  the daily request cap is spent, and anyone can spend it from the public hosts. The
  three probed routes with a limit of their own, osn-api's `/health/coordination`,
  `/health/ai` and `/health/support`, each allow 10 calls a minute per IP, and a check,
  which asks for a minute, asks its route at most 8 times.
- **osn-api refused the bearer**: `/health/coordination`, `/health/ai` or `/health/support`
  answered 401, so the `INTERNAL_SERVICE_SECRET` the job holds is not the Worker's. No rollback: new code
  cannot fix a secret. Set the Environment's value to the Worker's (`gh secret set
  INTERNAL_SERVICE_SECRET --env <tier>`) and run the check again. The check refuses
  to start at all, before any request, when the job has no value for it.
- **The guest site's HTML names `cloudflareinsights`** while the release has the
  Web Analytics token: Cloudflare's automatic setup adds a script no guest can
  switch off. No rollback, since the setting is in the dashboard and not in the
  Worker. Turn it off (§3.3b), then run the check again.
- **On dev, Access did not guard a browser host**: its `/`, asked with no service
  token, got anything but Access's sign-in redirect. The annotation is titled
  `Cloudflare Access`, and nothing is rolled back: the host may be open to anyone,
  and the Worker is not what failed.
- Whichever it was, the step exits 1. The failed job makes GitHub mark its Deployment
  `failure`, which shows on the commit, the pull request and the Environments page.
  In production the planner then treats the surface as not shipped and the next release
  offers it again, the same content included, until the cause is fixed (§5.0 item 7);
  on dev the surface's record job does not run, so the dev gate holds the change back
  from production.
- A rollback restores the Worker version (code and static assets), not data. The
  migrations the job applied stay (§4).
- A rollback leaves the cron triggers as the last deploy set them: they are a
  setting of the Worker, not part of the version restored. Declare a new trigger
  only once production already runs code that knows it or refuses it, or a
  rollback leaves older code answering a trigger it was not written for.
  `cire-api` refuses one and logs
  `scheduled: a trigger this version does not know`; `osn-api` and the billing
  Worker run their whole job on any expression. A rollback past the previous
  release needs the triggers checked by hand against the version restored.
- The rollback path has run on dev. The record, and what the stacks' dev tier
  has not yet proven, are in [[dev-environment]] §2, *Proving the rollback path*.

### The checks

1. **Health / JWKS / a first route — automatic.** The smoke check above. Its 200s confirm the
   Worker booted: no startup throw fired and the edge returned no 503
   `Worker misconfigured`. For osn-api that is the **whole** fail-closed set in one
   check, and `/health/coordination` adds that the Worker reaches its coordination
   store — in a non-local tier the boot throws, or `fetch` answers 503, on a missing
   or malformed:

   | Secret / var | Thrown from |
   |---|---|
   | `OSN_JWT_PRIVATE_KEY` + `OSN_JWT_PUBLIC_KEY` | `osn/api/src/build-deps.ts` |
   | `OSN_SESSION_IP_PEPPER` (≥32 bytes) | `osn/api/src/build-deps.ts` |
   | `OSN_ORIGIN` | `osn/api/src/build-deps.ts` |
   | `OSN_PAIRWISE_SALT` (≥32 bytes) | `osn/api/src/build-deps.ts` |
   | `OSN_TOTP_ENCRYPTION_KEY` (exactly 32 bytes) | `osn/api/src/build-deps.ts` |
   | the `COORDINATION` binding (every tier), `RL_USER_20_60` + `RL_USER_60_60` | `osn/api/src/index.ts` (`fetch`) |
   | `OSN_REFRESH_TOKEN_TTL`, when set | `osn/api/src/build-deps.ts` |
   | `OSN_CORS_ORIGIN` | `osn/api/src/lib/cors-config.ts` |
   | an email provider | `osn/api/src/lib/email-layer.ts` — production carries `RESEND_API_KEY` and no `OSN_EMAIL_OPTIONAL`, so a missing provider fails the boot outright (§1.1) |

   Any one of them missing takes down **every** route, not the feature it belongs to,
   while the deploy itself reports success. That is how production ran without
   `OSN_TOTP_ENCRYPTION_KEY` from the 2026-07-27 cutover to 2026-09-13. The plan guard
   catches a missing secret first: it refuses the release while osn-api lacks any name
   its production inventory row requires (§5.9), so a secret this list gains goes into
   that row too. A missing var, binding or malformed value still reaches the deploy,
   and the smoke check fails it and rolls it back, after up to a minute of 503s.

   `/.well-known/jwks.json` must also return an ES256 (`alg:"ES256"`, P-256) JWK; the
   smoke check asks for one.
2. **No ephemeral-key warning in logs.** Search osn-api boot logs; you must **NOT** see
   `"Using ephemeral JWT key pair — tokens will be invalidated on restart"`
   (`osn/api/src/index.ts:272-275`). If you do, `OSN_ENV` and/or the JWT key vars are not
   set — stop and fix before letting users in.
3. **Coordination store shared.** The smoke check's `/health/coordination` probe
   proves the Worker reaches the store. By hand, prove the state is shared: spend an
   hour-window budget from one IP (`POST /login/recovery/complete` allows 5 an
   hour), then confirm the next call is still refused after the Worker's next
   deploy — the count lives in the store, not in an isolate.
4. **OTP email arrives.** Trigger an OTP flow (e.g. organiser sign-up/step-up): a real
   email must land at the test address — this exercises §1.1 end-to-end. If nothing
   arrives, check `RESEND_API_KEY` and the Resend sender-domain verification, and watch
   `osn.email.send.attempts{outcome="sent"}`. **In a degraded env (`OSN_EMAIL_OPTIONAL`
   set and no provider, §1.1) skip this check** — no OTP/security-notice email is
   delivered by design; instead confirm the boot logs show the loud
   `EMAIL DEGRADED: … booting with a NO-OP email transport` warning, and rely on passkey
   login (step 5) as the primary, unaffected factor.
5. **Passkey sign-in works — on `https://musubi.social`, not on the organiser portal.**
   Register + sign in on the identity app. This validates `OSN_RP_ID`, `OSN_ORIGIN`,
   `OSN_ISSUER_URL`, `OSN_CORS_ORIGIN` (osn-api side) and `VITE_OSN_ISSUER_URL`
   (musubi/social build). **Do not smoke-test this on `host.cireweddings.com`** — since the
   2026-07-27 move that ceremony is illegal (wrong RP ID) and will fail no matter how the
   Worker is configured, so a failure there tells you nothing. The organiser portal signs
   in through the OIDC redirect instead — step 6. [[musubi-identity-migration]]
6. **Organiser sign-in redirects and lands.** From `host.cireweddings.com`, click sign in:
   the browser must leave for `https://musubi.social/authorize`, run the ceremony there,
   and come back to the page it started on with the portal signed in. Landing back on
   `/login?auth_error=sign_in_unavailable` means one of the five OIDC values is
   missing on cire-api (§3.2); `?auth_error=sign_in_failed` on the callback means the
   exchange failed — check that `CIRE_OIDC_CLIENT_SECRET` still matches
   `oauth_clients.client_secret_hash` and that the callback URI is registered byte for
   byte (§3.5). Then confirm `GET /api/auth/session` answers `{signedIn: true}` and that
   sign-out clears it. [[cire-auth]]
7. **Organiser dashboard works for any OSN user.** A freshly signed-in account sees an
   **empty wedding list** (`GET /api/organiser/weddings` → `200 {weddings: []}`, never a
   404/503), and can **create their first wedding** on the first page of the portal's setup
   (`POST /api/organiser/weddings` → `201`). No bootstrap-owner config is involved.
   Confirm a created wedding then appears in the list and is owner-scoped (another
   account's list stays empty). The owner verifies with:
   `bunx wrangler d1 execute cire-db --env production --remote --command "SELECT count(*) FROM weddings;"`.
8. **RSVP write succeeds.** A guest claims their family code on the guest site and submits
   an RSVP (`POST /api/rsvp`). A 2xx + a persisted row confirms cire-api ↔ D1 writes and
   the guest-session cookie path. The owner verifies with:
   `bunx wrangler d1 execute cire-db --env production --remote --command "SELECT count(*) FROM rsvps;"`.
9. **(If enabled) account-linking returns non-503.** `POST /api/account/link` should not
   answer 503 once §6 is wired; a 503 means the ARC bridge config is missing.

---

## Appendix — file:line index

| What | Where |
|---|---|
| JWT key-pair throw / ephemeral fallback | `osn/api/src/index.ts:52-88`, warn at `272-275` |
| Session IP pepper throw (≥32 bytes) | `osn/api/src/build-deps.ts:411-416` |
| `OSN_ENV` cookie-secure switch | `osn/api/src/index.ts:167-170` |
| WebAuthn rpId / origin / issuer | `osn/api/src/index.ts:103-113` |
| CORS allowlist fail-closed | `osn/api/src/lib/cors-config.ts:41-62` |
| Email transport selection (fail-closed default + `OSN_EMAIL_OPTIONAL` degraded opt-in + sender) | `osn/api/src/lib/email-layer.ts`; no-op transport `shared/email/src/noop.ts` |
| Coordination store: class, binding, `v1` migration, bundle | `shared/coordination/src/store.ts`; `osn/api/wrangler.toml`; `osn/api/src/lib/coordination/durable.ts` |
| Client-IP extraction (proxy) | `shared/rate-limit/src/index.ts:82-89` |
| `INTERNAL_SERVICE_SECRET` register-service, key revoke, scope renewal | `refuseWithoutServiceSecret` in `osn/api/src/routes/graph-internal.ts` |
| osn-api Worker entry (fetch + scheduled) | module `osn/api/src/entry.ts` (handler + `CoordinationStore`), handler `osn/api/src/index.ts`, app built in `osn/api/src/worker-app.ts`, AOT capture `osn/api/src/aot-capture.ts`; bundle `bun run --cwd osn/api build`; production deploy `musubiProductionApis()` in `musubi/infra/src/declaration.ts` |
| osn-api missing-binding 503 (`COORDINATION`; `RL_USER_*` outside local) | `osn/api/src/index.ts` (`fetch`) |
| osn D1 bindings + per-env vars | `osn/api/wrangler.toml` (`[[env.<env>.d1_databases]]`, `[env.<env>.vars]`) |
| osn migrations | `osn/db/drizzle/`; local and staging scripts `osn/db/package.json` (`db:migrate:local|staging`); prod applied by Alchemy in the musubi stack job's `migrate` step (`stack-musubi-production` in `production-release.yml`, `migrate:production` in `musubi/infra/package.json`) |
| Production migration ledger read and judged (§4) | `shared/infra/src/production-live.ts` (`readLedger`, `countLedger`, `judgeLedger`); production's extra migration files `shared/infra/src/migrations.ts` (`archivedPlaceholder`, `FREEZE_MIGRATION`); proof `shared/infra/tests/d1/ledger-conversion.test.ts` |
| Post-deploy smoke check + rollback (§7) | `scripts/smoke-check.ts` (`SMOKE_TARGETS` names each Worker and its probes; the origin comes from `SMOKE_ORIGIN`); production Worker names held to the Wrangler configs by `scripts/tests/smoke-targets.test.ts` |
| Production secrets: inventory, live read, kept after the deploy (§5.9) | `shared/infra/src/secrets/inventory.ts`; `shared/infra/src/production-live.ts`; each stack's `scripts/read-live.ts` (`bun run read:live`); the provider patch `patches/@alchemy.run%2Fcloudflare@2.0.0-beta.88.patch`, held by `shared/infra/tests/keep-secrets.test.ts` |
| cire D1 / R2 bindings + prod vars | `cire/api/wrangler.toml:12-43` |
| cire edge fail-closed + WEB_ORIGIN parse | `cire/api/src/index.ts` (`fetch`), rule in `cire/api/src/lib/web-origin.ts` |
| cire ARC bridge (account-linking) | `cire/api/src/services/osn-bridge.ts`, env `cire/api/src/index.ts:25-27,80-85` |
| Drop orphaned demo wedding (`wed_bootstrap`) | `cire/db/migrations-archive/0015_drop_bootstrap_wedding.sql` (applied; squashed out of the live set 2026-09-10) |
| Organiser open access (any OSN user; no boot gate) | list/create `cire/api/src/routes/organiser-weddings.ts`; per-wedding authz `cire/api/src/middleware/wedding-owner.ts`, `wedding-member.ts` |
| cire migrate scripts | local: `cire/db/package.json` (`db:push`, `db:migrate:local`); dev's and production's databases: the cire stack (`cire/infra`, `migrate:production` on production) |
| cire seed (local; the dev tier imports it through the cire stack) | `cire/db/seed/dev-seed.sql`; `scripts/cire-db-seed.sh`; `cire/infra/src/declaration.ts` |
| Dev deploys per push | `.github/workflows/deploy.yml` (`changes` → `stack-<stack>-dev` → `deploy-<surface>-dev`); the stacks under `*/infra/` ([[infrastructure-as-code]]) |
| Production releases (daily or by hand; two approvals) | `.github/workflows/production-release.yml` (`plan`, then `build` and `sites` side by side, then `alchemy-plan`, then `stack-<stack>-production` for musubi, cire and zap, then `record-<surface>`); planner `scripts/release-plan.ts` (`SHIPS_AFTER`); surface map `scripts/deploy-surfaces.ts`; site modes, host holds and adopted names `shared/infra/src/production-sites.ts`; plan guard `shared/infra/src/plan-guard.ts`; live read `shared/infra/src/production-live.ts`; live custom domains `scripts/worker-deployments.ts domains`; site-build check `scripts/production-sites-artifact.ts` |

## Related

- [[observability-setup]] — OTel/Grafana endpoint + header wiring
- [[cire-auth]] — guest/organiser two-auth model + cire→osn ARC bridge
- [[database-environments]] — local bun:sqlite vs dev/staging/prod D1
- [[coordination-store]] — osn-api's limiters, ceremonies and lockouts on a Durable Object, and its health probe
- [[email]] — transactional email transport (Resend; Cloudflare Email Service is the legacy fallback)
- [[cire-vendors]] — vendor portal screens, API surface, token-stripping, Referrer-Policy, ARC org:read scope


---

## 8. Vendor portal first-run (manual, one-time)

> **These steps are NOT automated.** A team member with Cloudflare account access runs them by hand. See [[cire-vendors]] for the full vendor portal system doc; see [[cire-auth]] for the auth model the portal relies on.

> [!note]
> Cire vendor is `worker` in `shared/infra/src/production-sites.ts`: the cire stack deploys the portal to the `cire-vendor` Worker, which holds `vendor.cireweddings.com` since release 42329249886 (2026-11-07). The `cire-vendor` Pages project is deleted. §8.4 rolls back the portal's allowlist entries.

### 8.1 Confirm CORS allowlist changes are live

After the release that ships the portal's allowlist entry to production completes, check that cire-api allows the portal's origin. `WEB_ORIGIN` holds `https://vendor.cireweddings.com`, in `cireProductionApis()` and its mirror in `cire/api/wrangler.toml`, and ships through the cire stack job (§5.5). osn-api lists no cire origin: the portal does not call it from the browser ([[cire-vendors]]).

Quick smoke check:

```bash
# CORS preflight to cire-api
curl -si -X OPTIONS https://api.cireweddings.com/api/vendor/orgs \
  -H "Origin: https://vendor.cireweddings.com" \
  -H "Access-Control-Request-Method: GET" \
  | grep -i "access-control"
```

Expected: `access-control-allow-origin: https://vendor.cireweddings.com`.

### 8.2 Secrets

No new secret is required for the vendor portal itself:

- `RESEND_API_KEY` and `CIRE_OTHER_EMAIL_ENABLED = "true"` — the `vendor-claim-invite` email needs both on **cire-api** (`otherEmailConfig` in `cire/api/src/lib/resend-email.ts`). The key alone sends guest email, once `CIRE_GUEST_LINK_SECRET` is beside it (§5.13), and the variable is a plain one for the production vars, set on no tier today. Confirm with `bunx wrangler secret list --env production` from `cire/api` before the first vendor invite; without it the invite email is not sent. See §1.1 and §3.2.
- The vendor portal (`cire/vendor`) is a static site, served by the `cire-vendor` Worker, with no server-side secrets. It reads from `cire-api` and `osn-api` via `authFetch` in the browser.

### 8.3 ARC re-registration (org:read scope)

cire-api asks osn-api for a vendor's role in their organisation on every request, which needs the `org:read` scope on cire-api's ARC key registration. ⚠️ Until this step runs, every vendor is answered as a non-member: the listing, claim, availability and billing routes answer 403 `not_org_member`, an enquiry 404, and the organisation list and the enquiry inbox come back empty. The organiser CRM and claim-link generation keep working. After deploying, renew cire-api's scopes as §6.2 says, which registers every scope cire-api signs with; a list naming only some of them withdraws the rest.

### 8.4 Rollback

To roll the vendor portal back:

1. Remove the `https://vendor.cireweddings.com` entry from `WEB_ORIGIN`: from the host list `cireProductionApis()` joins in `cire/infra/src/declaration.ts`, and from its mirror in `cire/api/wrangler.toml` `[env.production.vars]`.
2. Merge the revert PR — the merge redeploys the dev Worker. Then dispatch a release with `surfaces: cire_api` and approve both gates (§5.5), which ships the narrowed allowlist to production with the rest of the cire stack.
3. To take the portal off `vendor.cireweddings.com` as well, hold the host off the `cire-vendor` Worker as §5.8 says: a pull request adding `cire_vendor`'s entry to `PRODUCTION_HOST_HOLDS`, then the host removed in the dashboard (**Workers & Pages**, the Worker, **Settings**, **Domains & Routes**). No release takes it off, and without the entry the next release that ships the cire stack attaches it again.

---

## 9. zap-api production bring-up (PR A follow-up)

> ⚠️ **Requires explicit authorization; prod writes.** Every step in this section changes production infrastructure or sets production secrets. Do NOT run any of these steps without explicit human authorisation from the team. They are a deploy-time checklist, not automated tasks.

These steps are manual follow-ups to the c2b chats PR (Zap PR A). Step 9.1 is done: `zap-db-prod` exists and `zap/api/wrangler.toml` carries its real id. zap-api deploys through the zap stack job (`stack-zap-production` in `.github/workflows/production-release.yml`), which adopts `zap-api-production` and `zap-db-prod` under those names (`zapProductionApis()` in `zap/infra/src/declaration.ts`), applies the database's migrations with Alchemy before each deploy (§4), and uploads no secret ([[zap]]).

### 9.1 Create the zap-db-prod D1 database

> **Region:** use `--location oc` (Oceania / Sydney) to co-locate with the other D1 databases (osn-db-prod and cire-db, all `oc`). AU-centric traffic, low write latency.

```bash
# From repo root or zap/api/
bunx wrangler d1 create zap-db-prod --location oc
```

Copy the returned `database_id` and paste it into `zap/api/wrangler.toml` under `[env.production]`:

```toml
[[env.production.d1_databases]]
binding = "DB"
database_name = "zap-db-prod"
database_id = "<paste-id-here>"          # replace "placeholder-replace-after-d1-create"
```

The zap stack names the database by name and the parity test holds the binding equal to it. The block names no `migrations_dir`: the zap stack migrates the database (§4). Commit and merge the change.

### 9.2 Set zap-api production secrets

```bash
# From zap/api/
cd zap/api

# REQUIRED: OSN JWKS URL for access-token verification (also set as a [vars] entry in
# wrangler.toml [env.production.vars]; confirm it is already OSN_JWKS_URL = "https://id.musubi.social/.well-known/jwks.json")
# No secret needed for OSN_JWKS_URL — it is a plaintext var.

# REQUIRED: S2S bearer secret for ARC key registration at POST /internal/register-service.
# Needed to register cire-api's ARC public key with zap-api (§9.3 below). The
# release refuses to deploy zap-api while its Worker lacks it (§5.9).
bunx wrangler secret put INTERNAL_SERVICE_SECRET --env production

# REQUIRED: osn-api's ARC key-id secret, the value osn-api holds (§5.11). The
# release refuses to deploy zap-api while its Worker lacks it.
bunx wrangler secret put OSN_ARC_KID_SECRET --env production

# OPTIONAL: ZAP_CORS_ORIGIN — comma-sep origins that may call user-facing /chats* routes
# (zap/app when it ships). Not required for c2b which uses internal routes only.
# bunx wrangler secret put ZAP_CORS_ORIGIN --env production
```

| Secret | Required? | Notes |
|---|---|---|
| `OSN_JWKS_URL` | Set as `[vars]` in wrangler.toml | Already in `zap/api/wrangler.toml [env.production.vars]` = `https://id.musubi.social/.well-known/jwks.json`. No separate secret needed. |
| `INTERNAL_SERVICE_SECRET` | **Yes (for §9.3)** | Guards `POST /internal/register-service`. Without it zap-api returns 501 on that endpoint. |
| `OSN_ARC_KID_SECRET` | **Yes** | Checks the MAC on osn-api's ARC key ids before any key fetch; the value osn-api holds (§5.11). Unset or shorter than 32 characters ⇒ no key id is checked, and a short one is logged once per app build. |
| `ZAP_CORS_ORIGIN` | Optional | Only needed once `@zap/app` client ships and calls user-facing routes. `c2b` uses only internal ARC routes. |

### 9.3 Register cire-api's ARC public key with zap-api

cire-api signs its calls to zap-api with the key it signs its osn-api calls with: `CIRE_API_ARC_PRIVATE_KEY` and `CIRE_API_ARC_KEY_ID` (`createZapChatClientFromEnv` in [`zap-bridge.ts`](../../cire/api/src/services/zap-bridge.ts)). So this step makes no key and sets no secret. It registers the public half of the §6.2 key with zap-api, under the same `kid` and with the `chat:c2b` scope, which cire-api needs to open vendor chats and to read and write in them.

> ⚠️ **Requires explicit authorization; prod writes.** A human runs this step, not CI, once zap-api is deployed and `INTERNAL_SERVICE_SECRET` is set on it. Run it again whenever cire-api's key changes: zap-api refuses a `kid` it does not hold. Dev needs no registration, since its cire-api has no `ZAP_API_URL` and never calls zap-api.
>
> **Trigger condition:** if `POST https://zap.cireweddings.com/internal/register-service` returns 501, `INTERNAL_SERVICE_SECRET` is not yet set on zap-api. Finish §9.2 first, then try again.

`ZAP_API_URL` is a plain var, not a secret: `https://zap.cireweddings.com`, from `cireProductionApis()` in `cire/infra/src/declaration.ts` and its mirror in `cire/api/wrangler.toml` `[env.production.vars]`.

`publicKeyJwk` is the public JWK's JSON as one string, its quotes escaped, and not the base64 that §1.2's command prints. `$INTERNAL_SERVICE_SECRET` is zap-api's value. Use the public JWK kept when the §6.2 key was made. If nobody kept it, make a new key (§6.2, A new key), store its private half and `kid`, and register its public half with osn-api and then here:

```bash
curl -X POST "https://zap.cireweddings.com/internal/register-service" \
  -H "Authorization: Bearer $INTERNAL_SERVICE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"serviceId":"cire-api","keyId":"<CIRE_API_ARC_KEY_ID>","publicKeyJwk":"<public JWK string>","allowedScopes":"chat:c2b"}'
```

(`POST /internal/register-service` returns 501 if `INTERNAL_SERVICE_SECRET` is unset on zap-api, 401 on a bad bearer. The registration is an upsert — safe to re-run.) Until this step runs, no enquiry opens a chat: a couple's new enquiry still answers 201 and is kept for the daily hand-off ([[cire-vendors#How a chat opens]]), and reading a thread that has a chat, or replying or quoting in it, answers 503 `vendor_chat_unavailable`.

### 9.4 Apply zap-db-prod migrations

No hand step. The zap stack job's `migrate` step applies `zap/db/drizzle/`'s pending migrations with Alchemy (`bun run migrate:production` in `zap/infra`) in every release that ships the zap stack, before its deploy (§4). Never run `wrangler d1 migrations apply` against `zap-db-prod`: Wrangler's ledger stopped when Alchemy took the database over, so it would apply again every migration since (§4.1).

### 9.5 Smoke-check zap-api production

After a release that ships zap-api completes:

1. **Health check — automatic.** The zap stack job's smoke check asks `https://zap.cireweddings.com/health` for a 200 after every deploy and rolls the Worker back when it answers wrongly (§7). It confirms the Worker booted, the D1 binding is present and the JWKS URL is set.
2. **D1 row count (owner step).** `bunx wrangler d1 execute zap-db-prod --env production --remote --command "SELECT count(*) FROM chats;"` → `0` (empty schema, migrations applied).
3. **ARC registration (smoke).** After §9.3, a test `POST /internal/chats` from cire-api should return 201 (not 401/403/503). Confirm the `class` column on the returned row is `'c2b'`.


---

## 10. Rotating `OSN_TOTP_ENCRYPTION_KEY`

This key decrypts **every enrolled second factor on every account**. A rotation
is three secret changes, each followed by a deploy of osn-api, with an unattended
wait before the last; it
costs no downtime and no re-enrolment, provided the order below is kept. The
mechanism — the two-key ring, the lazy re-encryption — is in
[[totp#Rotating the encryption key]]. This section is the procedure for
production. On dev, osn-api's secrets are `dev` Environment secrets the musubi stack
uploads on every deploy: keep the same order, setting each value there with
`gh secret set … --env dev` and dispatching **Deploy** after each step
([[infrastructure-as-code#GitHub Environment secrets]]).

> [!warning] You cannot rotate a key you do not have a copy of
> Cloudflare never returns a secret's value; `wrangler secret list` shows names
> only. Step 1 hands the **outgoing** value back to the Worker, so a key nobody
> escrowed cannot be rotated at all — only replaced, which makes every enrolled
> user re-enrol. Tiers whose key was generated in-job by an older version of
> `set-osn-api-secret.yml` are in that position. If you must replace such a key,
> do it by hand with `wrangler secret put` and tell users to re-enrol; the
> workflow deliberately will not do it for you.

### 10.0 Before you start

- The tier is running a build that includes the two-key ring. A Worker on an
  older bundle refuses any row stamped with a version it does not know, so
  staging a previous key while old isolates survive answers 500 on the recovery
  route for the length of the overlap. Wait for the deploy to complete.
- The current drain is finished — that is, **you are not already mid-rotation**.
  There are two key slots and no third: starting a second rotation while rows
  remain on the first outgoing key strands them, and the only recovery is to
  choose which group of users to lock out. §10.3 is how you know.
- You have the value currently live, and a way to keep the new one.
- The Worker's newest version is the one serving. After a smoke check rolls osn-api
  back (§5.0 item 7) it is not, and both `wrangler secret put` and the workflow refuse
  until a release deploys osn-api again.

### 10.1 Step 1 — stage the outgoing key

Set `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` to the value **currently live** in
`OSN_TOTP_ENCRYPTION_KEY`, then redeploy.

> [!warning] The by-hand line below skips every guard the workflow gives you
> Run straight from a laptop, `wrangler secret put` checks nothing: not the
> required 32-byte length, not the `production` GitHub Environment's reviewer
> (there is no Actions run here for one to gate). A bad value still goes in clean — osn-api only checks length at boot —
> so the tier looks fine until the next cold start, then every route on it
> 503s, with no canary to have caught it first. Use the workflow. Keep the
> by-hand line for when GitHub Actions itself will not run, and check the
> length yourself before you paste the value in:
> `printf '%s' "$OLD_KEY" | base64 -d | wc -c` must print `32`.

```bash
gh secret set OSN_TOTP_ENCRYPTION_KEY_PREVIOUS --repo englishstreetventures/osn --env production
# then run the `set-osn-api-secret` workflow: secret=OSN_TOTP_ENCRYPTION_KEY_PREVIOUS, tier=production
# or, by hand — read the warning above first:
cd osn/api && printf '%s' "$OLD_KEY" | bunx wrangler secret put OSN_TOTP_ENCRYPTION_KEY_PREVIOUS --env production
# then let a release deploy osn-api: see the box below
```

Nothing changes for users: both slots hold the same key, so every credential
still verifies and none is rewritten.

> [!important] Redeploy, every time
> Treat `wrangler secret put` as not reaching warm isolates (§5.9): until osn-api
> deploys again, some requests may be served by isolates that have never seen the
> new secret. This applies to every step below, including the deletion in §10.4.
> After each step, dispatch Production release with `force` and `surfaces: osn_api`
> (`gh workflow run production-release.yml -f surfaces=osn_api -f force=true`),
> which passes `--force` to Alchemy and uploads osn-api again, and wait for its
> musubi stack job to pass before the next step.

### 10.2 Step 2 — install the new key

Generate the new key, **keep a copy**, set it, redeploy.

```bash
openssl rand -base64 32          # keep this value; you will need it to rotate again
gh secret set OSN_TOTP_ENCRYPTION_KEY --repo englishstreetventures/osn --env production
# then run the `set-osn-api-secret` workflow: secret=OSN_TOTP_ENCRYPTION_KEY, tier=production
```

The workflow **refuses** this step if `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` is not
already set on that tier, because doing it first strands every enrolled
credential until step 1 lands. That check is on presence, not value: it cannot
tell whether the previous slot holds the outgoing key, a stale one from the last
rotation, or a typo. Getting that right is this procedure's job. The workflow
also refuses a value that does not decode to exactly 32 bytes — its `base64 -d`
is stricter than the Worker's own decoder, so a rejection there is the job being
fussy rather than a Worker bug.

From here, every successful TOTP check re-encrypts its own row under the new key.

### 10.3 Wait for the drain, and measure it

A credential moves onto the new key the next time its owner enters a code, so
the drain takes as long as your least active user takes to use their second
factor. **Do not guess, and do not use `key_version`** — slot numbers are reused
by the next rotation, so a stamp cannot tell a drained row from a stale one.
`last_used_at` can, because the statement that re-encrypts a row is the one that
sets it:

```bash
# Rows that have NOT been used since the rotation began, and so may still be
# under the outgoing key. Zero means the drain is complete.
# Owner step: an agent never runs this.
# <started> is the unix time you completed §10.2.
cd osn/api && bunx wrangler d1 execute osn-db-prod --remote --env production --command \
  "SELECT count(*) FROM totp_credentials WHERE confirmed_at IS NOT NULL AND (last_used_at IS NULL OR last_used_at < <started>);"
```

Watch two dashboard signals alongside it:

- `osn.auth.totp.rekeyed{result="ok"}` climbing — rows are draining.
- `osn.auth.totp.rekeyed{result="failed"}` non-zero — those rows still verify
  but are **not** draining, and the count above will never reach zero while it
  persists. Investigate before continuing.

Users are unaffected throughout. If some accounts never drain, they are accounts
nobody is using; deleting the previous key costs those users their second factor
and nothing else, and they can re-enrol.

### 10.4 Step 3 — remove the outgoing key

Once the count is zero (or you have accepted the remainder):

```bash
cd osn/api && bunx wrangler secret delete OSN_TOTP_ENCRYPTION_KEY_PREVIOUS --env production
# then let a release deploy osn-api (§10.1, Redeploy, every time)
```

osn-api's production inventory row lists `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` as
optional, so the release refuses nothing once it is gone.

Rows still stamped with the old slot number keep working — the stamp is a hint,
and the remaining key opens them by trial. Do not "tidy" those stamps.

### 10.5 When it goes wrong

| Symptom | What happened | What to do |
|---|---|---|
| `osn.auth.totp.verified{result="unreadable"}` climbing, TOTP step-up failing | No configured key opens those rows — the previous key is missing, or the wrong value | Set `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` to the correct outgoing value and redeploy. Nothing was written; the rows are intact |
| Every route on the tier 503s after a secret change | A key is present but malformed. Both keys fail the boot on a bad value | Fix the **value** and redeploy. Deleting the secret alone leaves crashed warm isolates crashed |
| You want to undo the new key | A rollback is a rotation **back**, not a revert | Put the value you are rolling back **from** into `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS`, the old value into `OSN_TOTP_ENCRYPTION_KEY`, redeploy, and drain again. Simply restoring the old key strands every row already re-encrypted under the new one |
| Users report being locked out after you fixed the key | Failed checks during the outage spent their per-account lockout budget | Wait. The lockout expires on its own; do not reset counters by hand |

> [!note] Rotating because the key leaked
> Lazy re-encryption keeps the compromised key **live** until the drain
> finishes, because that is what lets un-drained users keep verifying. That is
> the trade this design makes. If the exposure will not tolerate it, delete
> `OSN_TOTP_ENCRYPTION_KEY_PREVIOUS` early and accept that everyone not yet
> drained must re-enrol — the credential rows survive, they simply stop opening.
