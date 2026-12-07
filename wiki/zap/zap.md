---
title: Zap
description: Zap messaging app — API + DB scaffolded; client app planned
tags: [app, messaging]
status: in-progress
packages:
  - "@zap/api"
  - "@zap/db"
related:
  - "[[social-graph]]"
  - "[[arc-tokens]]"
  - "[[monorepo-structure]]"
  - "[[account-deletion]]"
last-reviewed: 2026-12-07
---

# Zap

Zap is OSN's end-to-end encrypted messaging app. The backend (`@zap/api`, `@zap/db`) is scaffolded and runs on **port 3002**. The `@zap/app` client has not been started yet — see the open `product:zap` issues for milestone status.

## Status by package

| Package | Purpose | Status |
|---|---|---|
| `@zap/api` | Elysia messaging server (port 3002) | M0 scaffolded — routes/services skeleton in place; M1 (1:1 DMs over Signal) in progress |
| `@zap/db` | Drizzle + SQLite schema (chats, messages, group state) | M0 scaffolded |
| `@zap/app` | SolidJS messaging client | Not started |

The Signal Protocol implementation lives in `@shared/crypto` (alongside ARC tokens), not in `zap/` — every OSN app that needs E2E messaging consumes it from there.

### Shared messaging backend

`@zap/api` is a **shared service**:

- **Zap** consumes it directly as its primary interface.
- **Pulse** uses it indirectly for event group chats.
- Users do **not** need a Zap install to participate in event group chats.

## Milestone roadmap

| Milestone | Scope |
|---|---|
| **M0 – Scaffold** | App / API / DB skeletons, OSN auth integration, test infra, Turbo pipeline |
| **M1 – 1:1 DMs** | Signal Protocol (Double Ratchet, **PQXDH** — X25519 + ML-KEM-768 hybrid; classical-only X3DH is HNDL-exposed), message CRUD, WebSocket transport, read/delivery receipts, disappearing messages |
| **M2 – Group chats** | MLS or Sender Keys for group encryption (hybrid PQ KEM required either way), roles, invites; Pulse event-chat hookup |
| **M3 – Organisation chats** | Verified accounts, dashboards, embeddable widget, e-commerce hooks |
| **M4 – Locality / government channels** | Location-based + institutional channels |
| **M5 – Polish + AI view + native** | AI message views, native polish, perf |

## Open questions (deferred)

| Question | Options | Notes |
|----------|---------|-------|
| Signal vs MLS | Signal Protocol (1:1), MLS (group) | Likely Signal for 1:1 + MLS for groups. Hybrid PQ KEM (ML-KEM-768 + X25519) required either way — durable message ciphertext is HNDL-exposed |
| Storage backend | Local SQLite vs server-side | E2E means the server stores ciphertext only |
| Media handling | Direct upload, CDN, P2P | Encrypted media blobs need a delivery mechanism |
| Spam / abuse | Content moderation on ciphertext? | E2E rules out server-side moderation; need client-side reporting |

Tracked as an open decision issue in `englishstreetventures/osn`.

## c2b (consumer-to-business) chats

### The `class` axis: c2c vs c2b

Every chat row carries a `class` column with two values:

| Class | Description | Body storage |
|---|---|---|
| `c2c` (consumer-to-consumer) | Traditional E2E-encrypted DMs and group chats. The server stores **ciphertext only** — `messages.body` is `NULL`. Decryption happens entirely on-device using the Signal Protocol (`@shared/crypto`). | `NULL` (ciphertext in Signal payload, outside this column) |
| `c2b` (consumer-to-business) | Conversations between a user and a business/service (e.g. a cire vendor inquiry). The business endpoint is a server-side service, not a user device, so full E2E is not applicable. `messages.body` is a **plaintext string**, visible to the server. | `TEXT NOT NULL` |

The c2b PR added the `class` column to `@zap/db`. It defaults to `'c2c'` for all existing chats, which preserves the E2E invariant for all consumer messaging.

### Internal API surface

Only **ARC-gated internal routes** expose c2b chat provisioning and messaging — a user client can never reach them:

| Route | Method | Purpose |
|---|---|---|
| `/internal/chats` | `POST` | Provision a new c2b chat (sets `class = 'c2b'`). Caller must hold the `chat:c2b` scope. |
| `/internal/chats/:chatId/messages` | `POST` | Send a message into a c2b chat (writes plaintext `body`). |
| `/internal/chats/:chatId/messages` | `GET` | List messages in a c2b chat with cursor-based pagination. |

All three routes are protected by ARC token verification (audience `zap-api`, scope `chat:c2b`). A caller without the scope receives `403 Forbidden`. Consumer chat routes (`/chats*`) enforce OSN user-token auth (ES256, audience `osn-access`) and refuse a c2b chat on every verb, reads included, with 409 `Not a c2c chat`, decided after the membership check so a caller with no standing gets the 404 a missing chat gets; `GET /chats` lists c2c chats only and refuses a c2b chat as its cursor.

#### `chat:c2b` scope

The `chat:c2b` scope is the ARC permission gate for all c2b operations. It is granted when a service (e.g. `cire-api`) registers its ARC public key with zap-api's `POST /internal/register-service` requesting `allowedScopes: "chat:c2b"`, the only scope a registration may hold. A token that claims `iss: "osn-api"` never reaches the registry: it is verified against the keys osn-api publishes, and the registry refuses a key registered for `osn-api` ([[arc-tokens#osn-api as issuer — published outbound keys]]). See the zap-api production bring-up runbook for the registration steps.

### DSAR / account-export

The DSAR account-export (`GET /account/export`) includes c2b message bodies:

- **c2b chats**: `messages.body` (plaintext) is included in the export under the user's own messages.
- **c2c chats**: ciphertext is still **excluded** — the server never holds the plaintext and cannot export it. The export includes c2c chat metadata (chat id, member list, timestamps) but not the encrypted payload.

This split is by design: c2b body content is server-visible, user-attributed data that users have a right to receive under GDPR/DSAR; c2c ciphertext is opaque to the server and cannot be exported.

### Account deletion

osn-api reaches Zap for every account deleted, verified against its published keys:

| Route | Scope | What it does |
|---|---|---|
| `POST /internal/account-deletion-preview` | `account:deletion-preview` | `{ profileIds, deletesAt }`: answers no actions, as Zap holds nothing that needs the person's answer. |
| `POST /internal/account-deleted` | `account:erase` | Once the account's 7-day window has passed ([`services/accountErasure.ts`](../../zap/api/src/services/accountErasure.ts)): deletes each chat the person's profiles leave with no one, with its messages; removes their other memberships; replaces their sender id with `deleted` on what stays, and wipes the body of a plain-text message they wrote, while an end-to-end message keeps its ciphertext; replaces them as creator of every chat that stays. One read (the ledger row and the profiles' chats), then one batch whose statements each check membership as they run, so a member who joins in between keeps the chat. The batch writes the `zap_account_purges` row after the deletes and before the senders are replaced, counting the end-to-end messages that stayed, so the count agrees with what the batch kept. Answers what Zap kept, read back from that row: one item when end-to-end messages stay in chats with other members. A repeat, or a second call that overlaps the first, writes nothing more and answers the same. The body carries no email address. |

The list route answers `""` for a body the erasure wiped, and an export leaves wiped messages out, so the other member of a consumer-to-business chat reads the erased person's message as empty and unnamed (`zap/api/tests/routes/internal.test.ts`).

Counted as `zap.account.erased` (`ok`, `repeat`, `error`). The contract all apps implement is in [[account-deletion#The app contract]].

### CI pipeline

The zap stack job, `stack-zap-production` in `.github/workflows/production-release.yml`, deploys production: `zapProductionApis()` in `zap/infra/src/declaration.ts` adopts `zap-api-production` and `zap-db-prod` under those names, with the vars, binding, custom domain and compatibility that `[env.production]` in `zap/api/wrangler.toml` mirrors (`zap/infra/tests/parity.test.ts` holds them equal), and uploads no secret: `INTERNAL_SERVICE_SECRET` stays on the Worker, and the release refuses zap-api while it is missing ([[production-deploy#5.9 Setting a production secret 🔑]]). Before the deploy the job applies `zap/db/drizzle/`'s pending migrations to `zap-db-prod` with Alchemy, by deploying the database alone (`migrate:production` in `zap/infra`, [[production-deploy#4.1 How a production database is migrated]]); Wrangler migrates no deployed zap database. Only `[env.dev]` (local `wrangler dev` only) and staging hold `placeholder-replace-after-d1-create`. After the deploy it smoke-checks the Worker, and `Record zap/api — production` records it. It runs in a production release that finds `zap/` or the zap stack's paths changed since zap-api last deployed, after that release's two approvals of the `production` GitHub Environment — see [[production-deploy]] §5.5. zap-api ships before osn-api and cire-api on the first releases on the stacks ([[production-deploy]] §5.10). On dev, the zap stack (`zap/infra`) deploys `zap-api-dev` and its database `zap-db-dev` in the dev account on every merge that touches zap; the release ships zap-api only once a dev deploy of the same content passed its smoke check, as it does every surface ([[dev-environment]]). `[env.dev]` in `zap/api/wrangler.toml` is the local `wrangler dev` posture and deploys nothing.

## Authentication & authorization

### User-token verification

Every `/chats*` route verifies the caller's OSN access token the same way Pulse
does: ES256 signature against the OSN JWKS via `extractClaims` from
`@shared/osn-auth-client/verify`, with `audience: "osn-access"` enforced inside
the verify pass. There is **no shared HS256 secret** any more (`OSN_JWT_SECRET`
was removed). Keys are resolved from `OSN_JWKS_URL` (`zap/api/src/lib/jwks.ts`);
`zap/api/src/index.ts` refuses to boot in a non-local env if that URL is
plaintext `http://`.

A single chokepoint (`resolveProfileId` in `zap/api/src/routes/chats.ts`)
derives the actor's `profileId`. It drops any verified token whose
`sub` does not start with `usr_`, so nothing but a user principal can reach
`created_by_profile_id` / `sender_profile_id`.

The factory signature mirrors Pulse:
`createChatsRoutes(dbLayer, jwksUrl, _testKey?, rateLimiters?)`. Route tests
inject a test public key and mint ES256 tokens.

### Social-graph consent

A user may only pull another profile into a chat (create-with-members or
add-member) when the two share a permitted OSN social-graph relationship.

- `zap/api/src/services/zapGraphBridge.ts` is the **only** file that makes S2S
  calls to `@osn/api` — an ARC-authenticated (`graph:read`, audience `osn-api`)
  call to `/graph/internal/connection-status`. Mirrors
  `pulse/api/src/services/graphBridge.ts`. See [[arc-tokens]].
- Both of the bridge's calls to osn-api — `connection-status`, and
  `register-service`, which registers zap-api's ARC key with
  `INTERNAL_SERVICE_SECRET` — read osn-api's origin from `OSN_API_URL` at each
  call, and refuse one that is not `https://` outside local development,
  before any request leaves. Local means `ZAP_ENV ?? OSN_ENV` is unset or
  `local`, as `isNonLocalEnv` in `zap/api/src/lib/cors-config.ts` reads the
  tier, and `NODE_ENV` is not `production`. A deployed Worker is never local:
  the zap stack's Alchemy bundle compiles `NODE_ENV` in as `production`
  (K10 in `zap/infra/tests/bundle.test.ts` checks it), as `wrangler deploy`
  does when the shell sets none. The Bun host (`src/local.ts`) is local
  unless a tier var names another tier. Neither call follows a redirect, so
  the credential goes to that origin alone. A refused or redirected
  `connection-status` call fails consent closed, as an unreachable graph does
  (next point).
- `zap/api/src/services/consent.ts` wraps that bridge in `checkConsent`, which
  **fails closed**: if the graph is unreachable the add is rejected
  (`ConsentDenied{reason:"graph_unreachable"}`) and the `blocked` denial metric
  fires. `not_connected` is the definitive-no path. The gate is swappable via
  `setConsentGate` for tests.
- Invariants enforced in `zap/api/src/services/chats.ts`: a **DM is exactly two
  members** (`InvalidDmMembership`): `createChat` refuses any other count,
  `addMember` refuses an add, and `removeMember` refuses to remove anyone from
  one, the member leaving included (422 on
  `DELETE /chats/:id/members/:profileId`). The **last admin** of a chat cannot be
  removed (`LastAdmin`). `removeMember`'s delete holds both rules and the
  requester's admin row as it runs, so of two admins leaving at once one is
  refused, and a requester removed in the meantime removes no one.
  `addMember` and `updateChat` hold the requester's admin row in their write
  the same way. A chat holds at most `MAX_CHAT_MEMBERS` (500) members, the
  creator included: `createChat` refuses a longer list with
  `MemberLimitReached` (422) before any consent check or write, counting each
  person once, and `addMember`'s insert holds the cap as it runs, so of two adds
  that both read the last free place, the second inserts nothing and is refused
  `MemberLimitReached`. Message-list cursors are scoped to their chat and
  unknown cursors are rejected (`zap/api/src/services/messages.ts`).

> **Ops provisioning:** consent checks require `zap-api` to be registered as an
> ARC issuer in the OSN `service_accounts` table (allowed scope `graph:read`).
> Local dev self-registers on boot when `INTERNAL_SERVICE_SECRET` is set;
> production must seed the public key out-of-band. Until then consent fails
> closed and member-adds are rejected.

### CORS

`zap/api/src/lib/cors-config.ts` derives the allowlist from `ZAP_CORS_ORIGIN`
(comma-separated), falling back to the local dev ports only in a local env and
**failing closed** (throwing at boot) if a non-local deploy leaves it unset.

On dev the zap stack sets two vars production's Wrangler config does not:
`OSN_ENV=dev`, which marks a deployed tier, so zap-api runs its non-local
checks on the JWKS URL, the issuer, the osn-api origin and this CORS list;
and `ZAP_CORS_ORIGIN`,
set to the dev musubi social origin, the one dev browser origin that calls it
([[infrastructure-as-code#Dev hosts]]). The binding-names test in
`zap/infra/tests/parity.test.ts` lists both as the dev tier's differences from
production.

### Deferred

- Pulse-driven event group chats: separate PR.
- Widen the 48-bit UUID-slice IDs (`chat_`/`cmem_`/`msg_`): separate PR.

## Observability

WebSocket per-message spans are out of scope for the initial observability rollout — they land alongside M1.

## Related

- [[social-graph]] — user relationships drive messaging visibility
- [[arc-tokens]] — S2S auth for Zap API → OSN API calls
- [[monorepo-structure]] — workspace layout and the `@zap/*` prefix
