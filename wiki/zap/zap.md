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
  - "[[cire-vendors]]"
last-reviewed: 2026-12-25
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
| `c2b` (consumer-to-business) | Conversations between a user and a business/service (e.g. a cire vendor inquiry). The business endpoint is a server-side service, not a user device, so full E2E is not applicable. `messages.body` is a **plaintext string**, visible to the server. | `body`, plain text |

The c2b PR added the `class` column to `@zap/db`. It defaults to `'c2c'` for all existing chats, which preserves the E2E invariant for all consumer messaging.

Each message fills one path by its chat's class: `ciphertext` with `nonce`, or `body`. All three columns are nullable in the schema; only the service layer holds the rule. A c2b message also holds `sender_side`, the side it was written from: `consumer` or `business`. The service that sends it says which, since one person can write from both sides of a chat; without one, the chat's creator is `consumer` and anyone else `business`. It is null on a c2c message and on a c2b row stored without one, which is read by that same rule. A CHECK on the column, `messages_sender_side_ck`, refuses any other value.

`messages_chat_created_idx` on `(chat_id, created_at, id)` serves the list order with no sort, and the other reads of a chat's messages, except the lookup of a key, which the partial unique `messages_client_key_idx` serves; the unique `(chat_id, profile_id)` serves every read of its members, so neither table has an index on `chat_id` alone. `class` has no index, since the planner gains nothing from one; add a partial `WHERE class = 'c2b'` index if a query ever scans chats by class alone.

### Internal API surface

Only **ARC-gated internal routes** expose c2b chat provisioning and messaging — a user client can never reach them:

| Route | Method | Purpose |
|---|---|---|
| `/internal/chats` | `POST` | Provision a new c2b chat (sets `class = 'c2b'`) with 1 to 500 members, a repeated id counted once. A chat of one is a consumer waiting for the business: its people join as they write. |
| `/internal/chats/:chatId/members` | `POST` | Add one member, `{ profileId }`. 200 `{ member: true }` for a new member and for one already in, even when the chat is full. 404 `Chat not found`, 409 `Not a c2b chat`, 422 `Chat is full` at 500 members. |
| `/internal/chats/:chatId/messages` | `POST` | Send a message into a c2b chat: `{ senderProfileId, body, side?, key? }`, with `side` `consumer` or `business` and a body of 1 to 8,000 characters, stored as plain text. 403 `Sender is not a chat member` for anyone not in the chat. `key` is 1 to 64 characters from `[A-Za-z0-9_-]`, stored in `messages.client_key`. A second send by the same person in the same chat under one key writes nothing and answers the message the first one stored, its body included, also when the two arrive at once: a partial unique index on chat, sender and key holds it. |
| `/internal/chats/:chatId/messages` | `GET` | List messages in a c2b chat with cursor-based pagination, each with its `side`. The chat and its latest page are read in one statement; a page after a cursor takes a second one, to find the cursor. |

A profile id in these bodies is 1 to 50 characters.

All four routes are protected by ARC token verification (audience `zap-api`, scope `chat:c2b`). A missing or invalid token, or one without the scope, gets 401 `Unauthorized`. Too many calls with an unknown key id get 429. Zap does not decide who may join a c2b chat: the calling service has. What cire does with these routes is in [[cire-vendors#Enquiry conversations]]. Consumer chat routes (`/chats*`) enforce OSN user-token auth (ES256, audience `osn-access`) and refuse a c2b chat on every verb, reads included, with 409 `Not a c2c chat`, decided after the membership check so a caller with no standing gets the 404 a missing chat gets; `GET /chats` lists c2c chats only and refuses a c2b chat as its cursor.

#### `chat:c2b` scope

The `chat:c2b` scope is the ARC permission gate for all c2b operations. It is granted when a service (e.g. `cire-api`) registers its ARC public key with zap-api's `POST /internal/register-service` requesting `allowedScopes: "chat:c2b"`, the only scope a registration may hold. Inbound registrations and revocations (`DELETE /internal/service-keys/:keyId`) are persisted in Zap's D1 tables (`service_accounts` and `service_account_keys`, mirroring `osn/db`) with a bounded per-isolate LRU public-key cache (1,000 entries, 300 s TTL, immediately evicted on register or revoke). Both registration and revocation routes are gated by per-IP rate limiting (currently per-isolate in-memory behind `RateLimiterBackend`) and `INTERNAL_SERVICE_SECRET` compared with `timingSafeEqualString` (`@shared/crypto/timing-safe`), requiring at least 32 characters in non-local tiers. A token that claims `iss: "osn-api"` never reaches the registry: it is verified against the keys osn-api publishes, and the registry refuses a key registered for `osn-api` ([[arc-tokens#osn-api as issuer — published outbound keys]]). See the zap-api production bring-up runbook for the registration steps. Registration also refuses to overwrite a kid registered to another `serviceId` or a revoked kid: every caller holds the same `INTERNAL_SERVICE_SECRET`, so an overwrite would let one service take over another's kid or un-revoke a compromised key.

### DSAR / account-export

The DSAR account-export (`GET /account/export`) includes c2b message bodies:

- **c2b chats**: `messages.body` (plaintext) is included, as the section `zap.c2b_messages` (`chatId`, `body`, `createdAt`), at most the latest 5,000. A person exports every message they wrote, and every message of a chat they were in when it opened. Someone added later, as a colleague who answers for a business is, exports only what they wrote themselves. The test is `chat_members.joined_at` against the chat's `created_at`: a member added through `/internal/chats/:chatId/members` is stamped at least one second after the chat opened.
- **c2c chats**: ciphertext is still **excluded** — the server never holds the plaintext and cannot export it. The export includes c2c chat metadata (chat id, member list, timestamps) but not the encrypted payload.

This split is by design: c2b body content is server-visible, user-attributed data that users have a right to receive under GDPR/DSAR; c2c ciphertext is opaque to the server and cannot be exported.

The export never selects `messages.ciphertext` or `nonce`. Its c2b read groups by `messages.id`, not `DISTINCT`: the selected columns leave the id out, so `DISTINCT` would merge two messages with the same body sent in the same second, and the person would lose one. Its `profileIds` bind as one JSON parameter ([[d1-limits]]).

### Account deletion

osn-api reaches Zap for every account deleted, verified against its published keys:

| Route | Scope | What it does |
|---|---|---|
| `POST /internal/account-deletion-preview` | `account:deletion-preview` | `{ profileIds, deletesAt }`: answers no actions, as Zap holds nothing that needs the person's answer. |
| `POST /internal/account-deleted` | `account:erase` | Once the account's 7-day window has passed ([`services/accountErasure.ts`](../../zap/api/src/services/accountErasure.ts)): deletes each chat the person's profiles leave with no one, with its messages; removes their other memberships; replaces their sender id with `deleted` on what stays, and wipes the body and the key of a plain-text message they wrote, while an end-to-end message keeps its ciphertext; replaces them as creator of every chat that stays. One read (the ledger row and the profiles' chats), then one batch whose statements each check membership as they run, so a member who joins in between keeps the chat. The batch writes the `zap_account_purges` row after the deletes and before the senders are replaced, counting the end-to-end messages that stayed, so the count agrees with what the batch kept. Answers what Zap kept, from the count that row's insert returns: one item when end-to-end messages stay in chats with other members. The call whose batch wrote the row is the one that erased the account; a repeat, or a second call that overlaps the first, writes nothing more and answers `alreadyProcessed: true` with what the first kept, read from the row. The body carries no email address. |

The list route answers `""` for a body the erasure wiped, and an export leaves wiped messages out, so the other members of a consumer-to-business chat read the erased person's message as empty and unnamed (`zap/api/tests/routes/internal.test.ts`). A c2b chat whose only member is erased goes whole, with its messages, and every route then answers 404 `Chat not found` for it; cire shows that conversation as ended.

Counted as `zap.account.erased`: `ok` for the call that wrote the ledger row, `repeat` for every other call, `error` for a failed batch. The contract all apps implement is in [[account-deletion#The app contract]].

zap-api writes each erasure to its deletion-records bucket before it erases anything ([[backup-dr]]). When that write fails it erases nothing and answers 503, and osn-api calls again on its next pass. A Worker with no bucket bound refuses every erasure.

### CI pipeline

The zap stack job, `stack-zap-production` in `.github/workflows/production-release.yml`, deploys production: `zapProductionApis()` in `zap/infra/src/declaration.ts` adopts `zap-api-production` and `zap-db-prod` under those names, with the vars, binding, custom domain and compatibility that `[env.production]` in `zap/api/wrangler.toml` mirrors (`zap/infra/tests/parity.test.ts` holds them equal), and uploads no secret: `INTERNAL_SERVICE_SECRET` stays on the Worker, and the release refuses zap-api while it is missing ([[production-deploy#5.9 Setting a production secret 🔑]]). Before the deploy the job applies `zap/db/drizzle/`'s pending migrations to `zap-db-prod` with Alchemy, by deploying the database alone (`migrate:production` in `zap/infra`, [[production-deploy#4.1 How a production database is migrated]]); Wrangler migrates no deployed zap database. Only `[env.dev]` and staging hold `placeholder-replace-after-d1-create`. After the deploy it smoke-checks the Worker, and `Record zap/api — production` records it. It runs in a production release that finds `zap/` or the zap stack's paths changed since zap-api last deployed, after that release's two approvals of the `production` GitHub Environment — see [[production-deploy]] §5.5. zap-api ships before osn-api and cire-api on the first releases on the stacks ([[production-deploy]] §5.10). On dev, the zap stack (`zap/infra`) deploys `zap-api-dev` and its database `zap-db-dev` in the dev account on every merge that touches zap; the release ships zap-api only once a dev deploy of the same content passed its smoke check, as it does every surface ([[dev-environment]]). `[env.dev]` in `zap/api/wrangler.toml` deploys nothing; Wrangler's own build cannot serve zap-api, which needs the stack's AOT build.

## Authentication & authorization

### User-token verification

Every `/chats*` route verifies the caller's OSN access token the same way Pulse
does: ES256 signature against the OSN JWKS via `extractClaims` from
`@shared/osn-auth-client/verify`, with `audience: "osn-access"` enforced inside
the verify pass. There is **no shared HS256 secret** any more (`OSN_JWT_SECRET`
was removed). Keys are resolved from `OSN_JWKS_URL` (`zap/api/src/lib/jwks.ts`);
`zap/api/src/index.ts` refuses to boot in a non-local env if that URL is
plaintext `http://`.

Every env needs an expected issuer, `OSN_ISSUER_URL`, whatever its tier. It
must equal osn-api's own `OSN_ISSUER_URL` byte for byte, or every signed-in
request is refused, so change both in one deploy. Production declares
`OSN_ENV = "production"` and `ZAP_CORS_ORIGIN = "https://musubi.social"` (in
both `zap/infra/src/declaration.ts` and `zap/api/wrangler.toml`), and
`zap/api/src/index.ts` passes `ZAP_ENV` and `OSN_ENV` into `resolveCorsOrigins`
so any non-local deploy without an explicit `ZAP_CORS_ORIGIN` fails closed at
boot. Only the `https` rule depends
on the tier, since a Worker with no tier var reads as local. The verifier checks
`iss` because another OSN deployment's token verifies against that deployment's
own JWKS. zap-api reads its tier (`ZAP_ENV ?? OSN_ENV`) from the request's
`env`, never from `process.env` at import, which workerd fills only inside a
handler; a deployed Worker logs at `dev` level or above. An
`OSN_ARC_KID_SECRET` shorter than 32 characters keys no MAC, so every kid passes
before the key fetch; zap-api logs that once per build ([[arc-tokens]]).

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
  (K10 in `zap/infra/tests/bundle.test.ts` checks it), and it ships the
  Elysia app compiled at build time
  ([[backend-patterns#Elysia AOT build on Workers]]). The Bun host (`src/local.ts`) is local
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

More rules in `zap/api/src/services/chats.ts`:

- `createChat` checks consent for every member before any insert, so a refused member never leaves a half-built chat. It inserts members `MAX_MEMBER_ROWS_PER_INSERT` (20) rows to a statement to stay under D1's 100 bound parameters: 500 members take 26 statements, under the Free plan's 50 queries an invocation. The batch is atomic on D1, not on bun:sqlite.
- The `(chat_id, profile_id)` unique index turns a duplicate add into `AlreadyMember`.
- Chat and message lists page by `(createdAt, id)`: `created_at` holds whole seconds and is not unique, so `createdAt` alone would skip rows that share the cursor's second. A cursor outside the caller's chats is refused, never read as page one.
- `updateChat` answers with the row built from the values in hand, so its timestamps go through `storedNow()` (whole seconds, as Drizzle stores them), and it tests `title === undefined`: Drizzle leaves only `undefined` out of a `SET` and would write a `null`.
- On admin routes a member who is not an admin and a caller with no membership both fail `NotChatAdmin` (403); `NotChatMember` would turn it into a 404.
- Every `ValidationError` on the ARC-gated `/internal` API answers 400, and every one on the public API 422.

> **Ops provisioning:** consent checks require `zap-api` to be registered as an
> ARC issuer in the OSN `service_accounts` table (allowed scope `graph:read`).
> Local dev self-registers on boot when `INTERNAL_SERVICE_SECRET` is set;
> production must seed the public key out-of-band. Until then consent fails
> closed and member-adds are rejected.

A Worker has no boot hook, so `src/index.ts` registers the key the first time an
isolate serves a request, once per isolate, and tries again after a failure; it
logs through the redacting logger. Production signs with a stable key,
`ZAP_API_ARC_PRIVATE_KEY` with `ZAP_API_ARC_KEY_ID`, whose public half is seeded
in osn-api's `service_account_keys`. Without it each isolate makes a fresh key
and a new `service_account_keys` row, so a fresh key with self-registration is
for local development only.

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

The span `zap.chats.add_c2b_member` covers adding a member to a c2b chat, and `zap.chats.members.added` counts each member it adds; a call for someone already in the chat counts nothing.

WebSocket per-message spans are out of scope for the initial observability rollout — they land alongside M1.

## Related

- [[social-graph]] — user relationships drive messaging visibility
- [[arc-tokens]] — S2S auth for Zap API → OSN API calls
- [[monorepo-structure]] — workspace layout and the `@zap/*` prefix
- [[cire-vendors]] — the enquiry conversations cire holds in c2b chats
