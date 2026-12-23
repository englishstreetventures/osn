---
title: OSN Core
description: OSN identity and authentication stack overview
tags: [app, auth, identity]
status: active
packages:
  - "@osn/api"
  - "@osn/client"
  - "@osn/db"
  - "@osn/auth-ui"
  - "@shared/crypto"
related:
  - "[[identity-model]]"
  - "[[osn-and-musubi]]"
  - "[[component-library]]"
  - "[[passkey-primary]]"
  - "[[social-graph]]"
  - "[[arc-tokens]]"
  - "[[rate-limiting]]"
  - "[[auth-failure]]"
  - "[[account-deletion]]"
dev-host: https://id.musubi.localhost
last-reviewed: 2026-12-22
---

# OSN Core

OSN Core is the identity stack every other OSN app builds on. It owns auth (passkey-primary), the social graph, organisations, recommendations, and the handle namespace. The runtime is a single Bun/Elysia binary — `@osn/api` on port 4000 — that serves ARC-protected internal routes for service-to-service callers and Bearer-protected public routes for end users.

## Packages

| Package | Role |
|---|---|
| `@osn/api` | Binary server (port 4000). Hosts auth, graph, organisations, recommendations, S2S routes, and JWKS. |
| `@osn/client` | Browser/SDK: `createOsnAuthRuntime` (the page's one `OsnAuthService` and its renewing `authFetch`), `useAuth`, plus typed clients for the auth ceremonies, graph, organisations and recommendations, the authenticated ones built on that `authFetch`. Every REST client's error extends `OsnApiError`, carrying the response's `status` (`0` when none arrived) and the server's `code`. `ProfileManagementError`, from `OsnAuthService`'s profile calls, carries both as optional fields. `describeAuthError` reads either and turns it into a plain sentence. |
| `@osn/db` | Drizzle + SQLite schema (accounts, profiles, passkeys, sessions, social graph, organisations, service accounts). |
| `@osn/auth-ui` | SolidJS views for the ceremonies below: `<SignIn>`, `<Register>`, `<PasskeysView>`, `<RecoveryCodesView>`, `<RecoveryLoginForm>`, `<SessionsView>`, `<TotpView>`, `<SecurityEventsBanner>`, `<StepUpDialog>`, `<ChangeEmailForm>`, `<CheckEmailView>` (the wait after a flow emails a link), `<ConfirmLinkPage>` (the page the link opens), the profile forms, `<TurnstileWidget>`; and `describePasskeyError`, a plain sentence for a failed passkey step. |
| `@shared/crypto` | ARC token primitives + recovery-code helpers. |

`@osn/auth-ui` renders `@shared/ui` primitives but is not itself one of them: a
primitive is styling nobody has to share to interoperate, while each view here
is paired with a named route in the table below. `@shared/ui` sits under
`shared/` for that reason — see [[component-library]] for the three layers and
[[osn-and-musubi]] for why the line falls there.

## Authentication model

Passkey-only primary login. The OTP and magic-link primary surfaces are gone; OTP remains only as a step-up / email-change verification factor. See [[passkey-primary]] for the full contract.

| Factor | Where it's used |
|---|---|
| WebAuthn passkey or security key | Primary login (`POST /login/passkey/*`), required at register |
| Recovery code | Lost-device fallback (`POST /login/recovery/complete`) |
| Step-up passkey ceremony | Sudo gate for sensitive endpoints — see [[step-up]] |
| Emailed link (to the address being signed up, on the account, or a new one) | Proves the address at sign-up, the mailbox in email recovery and step-up, and the new inbox in an email change; confirms it and signs nobody in — the tab that began gets the result — see [[email-links]] |
| Authenticator code (TOTP) | Step-up factor, and a recovery factor — see [[totp]] |

### Public route surface

| Route | Purpose |
|---|---|
| `POST /register/begin` | Opens a sign-up and mails its link; answers the request id, claim secret, retire secret (it can only end the request, as a later begin's `previous` for the same address) and pairing number |
| `POST /register/:requestId/{status,resend}` | The tab that began polls (the poll that finds the link confirmed makes the account and issues access + session cookie), or asks for another link |
| `POST /email-link/:requestId/{candidates,confirm}` | The link's page: the numbers to pick from (sign-up), then the confirm with the number picked or typed. Never a session |
| `POST /passkey/register/{begin,complete}` | Bind a passkey (mandatory at signup; step-up gated thereafter) |
| `POST /login/passkey/{begin,complete}` | Identifier-bound or discoverable WebAuthn login |
| `POST /login/recovery/complete` | Recovery-code login |
| `POST /login/recovery/email/begin`, `…/:requestId/{status,resend}` | Email recovery: mails a link; the tab that began polls, and gets a restricted session (passkey enrolment only) once the link is confirmed — see [[account-recovery-factors]] |
| `POST /login/recovery/totp/complete` | Authenticator recovery: a restricted session |
| `POST /login/recovery/end` | Ends a restricted session by its own access token, as the tab leaves recovery without a passkey; never the session the cookie names unless it is that one ([[sessions#Ending one by its own token]]) |
| `POST /token` | Refresh-grant rotation (refresh token read **only** from HttpOnly cookie); an optional `profile_id` names the profile to mint for ([[identity-model#Session load on mount — durable refresh across reloads]]) |
| `POST /logout` | Server-side session destruction |
| `POST /step-up/{passkey,otp}/{begin,complete}` | Mint a single-use sudo token |
| `GET/DELETE /sessions[/:id]`, `POST /sessions/revoke-all-other` | Per-device session management |
| `POST /recovery/generate` | Mint 10 single-use recovery codes (requires step-up) |
| `POST /account/email/{begin,complete}` | Step-up gated email change |
| `GET /account/security-events`, `POST .../ack[-all]` | Audit banner + acknowledgement (step-up gated) |
| `GET /account/export`, `POST /account/data-link` | The account's data download, and an email with a link to it ([[dsar#Art. 15 — Right of access]]) |
| `GET /account/deletion-preview`, `DELETE /account`, `POST /account/restore`, `GET /account/deletion-status` | Account deletion and its seven-day window ([[account-deletion]]) |
| `GET/PATCH/DELETE /passkeys[/:id]` | Settings-surface passkey management |
| `GET /profiles/list`, `POST /profiles/switch` | Multi-profile session operations |
| `POST /profiles/create`, `PATCH /profiles/:profileId` | Add and rename (the display name; a handle never changes) a profile of the caller's account ([[identity-model]]) |
| `POST /profiles/delete` | Answers 409 `profile_delete_unavailable` for every profile until englishstreetventures/osn#2989 ([[identity-model]]) |
| `GET /handle/:handle` | Real-time handle availability |
| `GET /.well-known/{jwks.json,openid-configuration}` | JWKS for downstream JWT verification |

### Internal route surface

`/graph/internal/*` and `/organisation-internal/*` are ARC-token gated and reserved for service-to-service callers (e.g. `@pulse/api`). See [[arc-tokens]] and [[s2s-patterns]].

## Social graph

Three relationship types backed by `@osn/db`:

| Relationship | Direction | Notes |
|---|---|---|
| **Connection** | Mutual | Request / accept model |
| **Close friend** | One-directional | One-way flag on an existing connection; not notified |
| **Block** | One-directional | Hard wall on all interaction |

Cross-domain consumers reach the graph through the bridge pattern in `pulse/api/src/services/graphBridge.ts` — see [[s2s-patterns]].

## Handle system

Handles live in a single namespace shared with organisations. A handle is immutable, the schema layer validates it, and `GET /handle/:handle` reports availability in real time. A deleted account's handles stay held while its deletion is pending and for 30 days after it ([[account-deletion#Handle holds]]).

## Testing

```bash
bun run --cwd osn/api test:run     # auth + graph + organisation routes and services
bun run --cwd osn/client test:run  # client SDK
bun run --cwd osn/auth-ui test:run # auth views
```

Auth routes use `createAuthRoutes(authConfig, dbLayer?)` — `authConfig` is required, `dbLayer` defaults to `DbLive`.

## Related

- [[identity-model]] — accounts, profiles, organisations, token model
- [[passkey-primary]] — primary login contract
- [[email-links]] — the emailed-link challenge sign-up uses
- [[recovery-codes]] — Copenhagen Book M2 recovery flow
- [[sessions]] — per-device session management
- [[account-deletion]] — deleting an account, the contract every app implements, leaving one app
- [[step-up]] — sudo token gating
- [[social-graph]] — connection / close-friend / block semantics
- [[arc-tokens]] — S2S token model used on internal routes
- [[auth-failure]] — debugging runbook
