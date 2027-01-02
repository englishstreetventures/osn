---
title: Rate Limiting
aliases:
  - rate limiter
  - per-IP rate limiting
  - fixed-window rate limiting
tags:
  - systems
  - security
  - auth
  - infrastructure
status: current
related:
  - "[[coordination-store]]"
  - "[[arc-tokens]]"
  - "[[rate-limit-incident]]"
  - "[[shared/observability/metrics]]"
  - "[[ai-worker]]"
  - "[[cire-guest-event-editor]]"
  - "[[support]]"
packages:
  - "@osn/api"
  - "@pulse/api"
  - "@zap/api"
  - "@cire/api"
  - "@shared/rate-limit"
  - "@shared/coordination"
  - "@musubi/ai"
last-reviewed: 2027-01-01
---
# Rate Limiting

OSN uses **per-IP fixed-window rate limiting** on all auth endpoints and **per-user** limiting on graph write endpoints. osn-api's limiters run on three backends: Cloudflare's **native Rate Limiting bindings** (one-minute windows, deployed tiers), the **coordination store** (longer windows and per-account caps, deployed tiers — [[coordination-store]]) and **in-memory** counters (the Bun dev server and tests). Every limit is set once, in a budget table every backend reads.

## Architecture

```
shared/rate-limit/src/                   # RateLimiterBackend interface + in-memory createRateLimiter + getClientIp + createWorkersRateLimiter
shared/coordination/src/client.ts        # createCoordinationRateLimiter() — fixed window on the coordination store
osn/api/src/routes/auth/limiters.ts      # AUTH_RATE_LIMITS + OSN_RATE_LIMITS: every osn-api budget, set once
osn/api/src/lib/coordination/            # the two bundles every limiter comes from: in-memory and durable
osn/api/src/lib/native-rate-limiters.ts  # selectAuthRateLimiters() + selectOsnLimiters() — one-minute limiters onto native bindings
osn/api/src/routes/graph.ts              # graph write rate limiter (60 req/user/min)
osn/api/src/metrics.ts                   # osn.auth.rate_limited counter
osn/api/src/build-deps.ts                # buildAppDeps: clientIpConfig (trustCloudflare) + native-vs-store limiter selection
osn/api/src/index.ts                     # Workers entry: reads native bindings + sets trustCloudflare for non-local
osn/api/wrangler.toml                    # [[ratelimits]] tiers + [observability] (mirrored into every named env)
shared/observability/src/metrics/attrs.ts  # AuthRateLimitedEndpoint bounded union
```

## Backend Selection

`buildAppDeps` (`osn/api/src/build-deps.ts`) takes every limiter from the coordination bundle it is given, then moves each one-minute limiter onto its native binding when that binding is present:

| Runtime | Bundle | One-minute limiters | Behaviour |
|---|---|---|---|
| Deployed Worker (dev, staging, production) | `createDurableCoordination(env.COORDINATION)` | Native bindings | Shared by every isolate; survives restarts and deploys |
| Bun dev server, tests | `createInMemoryCoordination()` | Stay in memory | Process-local, reset on restart |

Every check is **fail-closed**: a binding that throws or a coordination-store call that fails denies the request. A deployed Worker missing `COORDINATION`, or a non-local one missing either `RL_USER_*` binding, answers 503 on every route rather than fall back to per-isolate counters.

The in-memory limiter (`createRateLimiter`) does not count a refused hit, and sweeps expired keys once it holds more than 10,000. The coordination-store limiter counts every hit, refused ones included, and refuses a key over 256 characters without a call.

## Native Workers Rate Limiting (osn-api, behind Cloudflare)

osn-api runs on Cloudflare Workers. Its **one-minute limiters** run on the **Cloudflare Workers native Rate Limiting binding** (the GA `[[ratelimits]]` binding): atomic enforcement at the edge, with no store call on the hot path. The wrapper `createWorkersRateLimiter(binding)` lives in `@shared/rate-limit` (shared with cire-api) and satisfies the same `RateLimiterBackend` contract, so route call sites are unchanged and **fail-closed** (a binding throw → deny).

**Which backend each limiter runs on, deployed:**

| Limiter group | Backend | Why |
|---|---|---|
| One-minute per-IP auth limiters (register, login, passkey, step-up, session, security-event, passkey management, cross-device, recovery status and code entry, TOTP, OIDC) | **Native binding**, `RL_AUTH_IP_*` | Brute-force-facing throttles; the binding is atomic at the edge and costs no store call |
| Graph and organisation writes, recommendation suggest and search (per user) | **Native binding**, `RL_USER_20_60` / `RL_USER_60_60` | Search fires once per keystroke; a binding costs nothing per call |
| Organisation invites and ownership offers (`orgInvite`, 20 a minute per **account**, under `org.invite:<accountId>`, checked after `orgWrite` and an account read, since the token carries no account id) | **Native binding**, `RL_USER_20_60` | One person with several profiles shares one budget ([[identity-model#Organisation Invites]]) |
| Profile create, delete and rename (`PATCH /profiles/:profileId`, ten a minute), `GET /health/coordination`, `GET /health/ai` and `GET /health/support` (one budget, counted apart), the account export's per-IP guard, `GET /account/deletion-status` (per IP; `GET /account/deletion-preview` spends the same limiter) and the minute budgets of `GET /.well-known/arc-jwks.json?kid=` (`arcJwksIp`: a direct caller's asks per address, and asks for a kid osn-api cannot verify under `probe:` keys) | **Native binding**, the `RL_AUTH_IP_*` tiers under their own key prefix | One-minute windows |
| Hour-window per-IP auth limiters (`recoveryGenerate`, `recoveryComplete`, `recoveryEmailBegin`, `emailChangeBegin`, `oidcClientCreate`) | **Coordination store** | The native binding supports only `period` 10 or 60 s |
| Per-account caps (`profileSwitchCap`, `emailChangeBeginCap`), the recovery link caps (`recoveryLinkAddressCap`, three a day per account and client network, an IPv6 client counted by its /64 (`clientNetwork` in `@shared/rate-limit`); `recoveryResendCap`, three Resends a day per account; `recoveryLinkCeiling`, twenty links a day per account — [[email-links]] §Recovery), the cap on resent sign-up links per mailbox key (`registrationSendCap`, six an hour; [[email-links]]), the cap on first sign-up links per mailbox key (`registrationFirstLinkCap`, ten an hour, the mailbox's first always admitted; [[email-links#Sign-up]]), the account export limiter (one a day per account), the organisation invite email budget (`orgInviteEmail`, 100 emails a day per sending account, checked once an invite or offer is written: refused, or with the store down, the invite stands and no email goes, counted on `osn.org.invite.email_skipped`) and the account deletion and restore limiters (per IP, an hour) | **Coordination store** | Windows of an hour or a day |

**cire-api's support routes** have two limiters, on native bindings of their own ([[support#cire-api's routes]], [[support#The open form]]):

| Binding | Counts | Budget |
|---|---|---|
| `SUPPORT_RATE_LIMITER` | The signed-in routes, by profile, and `GET /api/support/open`, by address under the key `open:<address>` | 60 a minute for each key |
| `SUPPORT_OPEN_RATE_LIMITER` | `POST /api/support/open`, by address | 5 a minute |

An IPv6 address counts by its /64 (`clientNetwork` in `@shared/rate-limit`), for the read and the send. Both fail closed. A binding that throws answers 429, and so does an address that cannot be read. A deployed Worker without the binding answers 503 `rate_limiter_unavailable`, except on `GET /api/support`, which then says support is off. While support is closed the routes answer before they ask either, so no request on a deployed tier spends one.

**The Musubi AI Worker** has one limiter, on a native binding of its own: 20 calls a minute from one profile, `RL_AI_PROFILE_20_60` ([[ai-worker#The limits]]). It fails closed too: a binding that throws answers `rate_limited`, and a missing one `unavailable`.

**Tiers + keying.** The native binding's `limit`/`period` live in `wrangler.toml`, so there is one binding per request-budget tier — `RL_AUTH_IP_{5,10,20,30,60}_60` per IP and `RL_USER_{20,60}_60` per user, each `simple = { limit, period = 60 }` — declared at top level **and mirrored into every named env** (named envs do NOT inherit top-level bindings). Each limiter maps to the tier whose limit is its budget. `selectAuthRateLimiters` keys an auth limiter `"<endpoint>:" + ip`, and `selectOsnLimiters` keys the others `"<store>:" + key` (`osn/api/src/lib/native-rate-limiters.ts`), so limiters sharing a tier never share a counter. Both run **once per isolate** (inside the per-isolate-cached `buildAll`), not per request. `osn/api/tests/lib/native-rate-limiters.test.ts` holds every `limit` in `wrangler.toml` to its budget.

**Per-colo trade-off (accepted).** Cloudflare counts native rate limits **per colo**, not globally. A single caller's requests reach one colo, so a per-IP limit holds. A user's devices can reach several, so a per-user limit can be looser than its budget by up to the number of colos in use; accepted, since no per-user limit guards a secret ([[coordination-store-on-durable-objects]]). The brute-force guards that matter — the lockout counters — are on the coordination store, which is global. The `namespace_id`s are account-scoped: production 2001–2007, staging 2201–2207, dev 2101–2108, the last of them the Musubi AI Worker's — verify they're unused in the account at deploy.

**Observability.** `[observability]` is enabled in `wrangler.toml` (every tier) so Workers Logs/invocations are captured in the Cloudflare dashboard — interim while OTel export stays deferred on workerd (the redacting `osnLoggerLayer` is unchanged).

## When to Add Rate Limiting

| Scenario | Rate limit? | Key | Why |
|----------|-------------|-----|-----|
| New **unauthenticated** endpoint | **Yes** | IP (`getClientIp(headers)`) | No user identity; IP is the only option |
| New **authenticated** endpoint (write) | **Yes** | User ID | Already done for graph writes (`routes/graph.ts:12-31`) |
| New **authenticated** endpoint (read) | **Maybe** | User ID | Only if the read is expensive or enumerable |
| Internal S2S endpoint (ARC-gated) | **No** | -- | ARC tokens are machine-to-machine; rate limit at the service mesh level |

## How to Add a Rate Limiter

### Step 1: Create a limiter instance

Inside the route factory:

```typescript
import { createRateLimiter, getClientIp } from "../lib/rate-limit";
const rl = createRateLimiter({ maxRequests: 10, windowMs: 60_000 });
```

### Step 2: Check at the top of the handler

```typescript
async ({ body, set, headers }) => {
  const ip = getClientIp(headers);
  if (!rl.check(ip)) {
    metricAuthRateLimited("endpoint_name");
    set.status = 429;
    return { error: "rate_limited" };
  }
  // ... handler logic
}
```

### Step 3: Add the endpoint name to the bounded union

Add the endpoint name to `AuthRateLimitedEndpoint` in [attrs.ts](../../shared/observability/src/metrics/attrs.ts). This is a bounded union -- no free-form strings allowed.

### Step 4: Write a route test

Send `maxRequests + 1` requests and assert the last returns 429.

## Current Limits

Every auth budget is set in `AUTH_RATE_LIMITS` (`osn/api/src/routes/auth/limiters.ts`), per IP; this is a summary of it. One limiter takes another key for some calls: recovery end counts a call whose access token verifies against that token's session binding, so strangers sharing an address cannot spend it, and every other call against the address ([[sessions#Ending one by its own token]]).

| Budget | Auth limiters | Rationale |
|---|---|---|
| 5 / min | register begin, sign-up link resend, step-up email begin and resend, email change resend, TOTP enrolment begin, cross-device begin | Each sends mail or starts a ceremony that holds state — prevents email bombing |
| 10 / min | emailed-link confirm, passkey register begin and complete, profile switch and list, emailed and TOTP recovery complete, recovery disown, recovery end, step-up passkey begin and complete, step-up TOTP complete, TOTP enrolment complete and disable, session revoke, email change complete, security-event acknowledge, passkey delete, cross-device approve and reject, OIDC consent decision and signed-out decline (one budget), connections revoke, client disable | Code and assertion checks — room for honest retries |
| 20 / min | passkey login complete, passkey rename, OIDC `/authorize`, emailed-link candidates | A top-level navigation or a cheap settings write |
| 30 / min | handle check, recovery status, TOTP status, session list, security-event list, passkey list, OIDC connections list, client list | Cheap reads; the Security panel polls recovery status, and `@musubi/social`'s shell reads the security events once per load |
| 60 / min | passkey login begin, cross-device poll, sign-up, step-up and email-change status polls, OIDC `/authorize/context`, OIDC token | Fired automatically: conditional-UI autofill, 2 s polling, one call per consent screen, a relying party's server |
| 10 / hour | `/recovery/generate` | Flood control on a destructive action — each call burns the previous set |
| 5 / hour | `/login/recovery/complete`, `/login/recovery/email/begin`, OIDC client registration | Brute-force defence on the lost-device escape hatch; mail to the address on file; each registration mints a credential |
| 3 / hour | `/account/email/begin` | Each call mails a user-chosen address |

**osn-api's outbound keys.** `GET /.well-known/arc-jwks.json?kid=<kid>` is public and requires `kid` (requests without `kid` return `422`; `osn/api/src/routes/arc-jwks.ts`; budget `OSN_RATE_LIMITS.arcJwksIp` in `osn/api/src/routes/auth/limiters.ts`; [[arc-tokens#osn-api as issuer — published outbound keys]]). A request comes in one of two lanes:

| Lane | Key | When |
|---|---|---|
| `app` | `zone:<zone>` | Behind Cloudflare, the request's `CF-Worker` header names the zone of a configured app host (the deletion app URLs; never `workers.dev` or `pages.dev`), and it comes from `2a06:98c0:3600::103`, the address Cloudflare gives every Worker's subrequest to another zone, or carries no `CF-Connecting-IP` |
| `address` | the caller's address, an IPv6 one by its /64 | Every other request; one that cannot be resolved is refused |

| Request | `app` lane | `address` lane |
|---|---|---|
| One key, a kid osn-api verifies | **No budget**, no store call | 30 a minute per address |
| One key, a kid osn-api cannot verify (made up, or minted under a secret value the isolate does not hold) | 30 a minute per zone in each Cloudflare location (`probe:zone:<zone>`), after osn-api's memory | 30 a minute per address, and 30 under `probe:<address>` |

The minute budgets are native bindings, refused at the edge; asks by kid never touch the coordination store. An ask osn-api could not have minted a kid for is answered with no key and no read, after the address lane's minute budget. A kid osn-api verifies is answered from the isolate's memory, read at most once a minute; while osn-api holds the kid secret value a key was minted under, nothing a sender makes an app ask for can spend a budget the apps' asks for it need. A kid osn-api cannot verify is answered from memory when its key is held, and otherwise costs one primary-key read, which is why it has a budget (counted, as every native binding is, in each Cloudflare location); a key it finds is held, an absence never. Only a rotation makes such a kid real: a key minted under the old value then takes that budget on its first ask in each isolate each minute, and a sender can spend the budget through an app holding no kid secret. An app holding `OSN_ARC_KID_SECRET`, as zap-api and cire-api must, refuses a key id with no MAC that verifies under it before it asks ([[production-deploy#5.11 The ARC key-id secret 🔑]]).

> [!important] A refused app recovers by itself
> A refused app fetches again 30 seconds later, so it recovers when its minute window ends. Meanwhile some of osn-api's calls to it can be refused: a deletion preview shows the app as "could not check", the fan-out retries the job on the next cron run, an export marks that app's section degraded. **To see it:** the counter `osn.arc.jwks.refused` (`lane`: `app` or `address`; `reason`: `minute`, `probe` or `unresolved`) and the warning `osn.arc key list refused a caller over its budget`, logged on the first refusal in each minute per lane in each isolate; `osn.arc.jwks.key_lookups` (`lane`; `result`: `memory`, `read`, `probe` or `refused`) counts every answer by kid. Asks by kid never touch the coordination store. Tests: `osn/api/tests/routes/arc-jwks.test.ts`, `osn/api/tests/routes/arc-key-by-id.test.ts`.

Graph write endpoints allow 60 requests per user per minute. Contact suggestions (`/recommendations/connections`) allow 20 requests per user per minute — tighter because each call runs an FOF fan-out query. People search (`/recommendations/search`) has its own counter, `recs.search`, at 60/user/min: the query is index-backed in the common case but fires once per debounced keystroke, so the suggestion budget would 429 a user mid-word. Both are per-user and fail-closed; the search cap is what bounds handle enumeration.

**What a search token buys.** The 60/min figure was sized when a people search was ~4 queries. It is now up to **7** — two edge-direction seeks for the caller's-connections pass, the handle-range seek, the optional infix scan, then the concurrent blocks / connection-state / shared-organisation probes — plus up to 4 for the organisation half, and the client now fires from the first keystroke rather than the second. Every added query is a bounded index seek (the caller's-edges pass is capped at 50 rows per direction, the candidate set peaks near 160 ids), and the query *count* is capped independently of query length by `MAX_QUERY_TOKENS`. Recorded rather than re-tuned: the budget still bounds request volume, but the next revision of it should start from 7, not 4. See [[social-graph]] §Search.

### Zap (`@zap/api`)

Zap applies the same per-IP fixed-window limiter to its write endpoints
(`createDefaultZapRateLimiters` in `zap/api/src/routes/chats.ts`):
`POST /chats` 20/min, `POST /chats/:id/messages` 60/min,
`POST /chats/:id/members` 30/min. These sit in front of ES256/JWKS token
verification and the social-graph consent gate — see [[zap]]. The limiter
check runs first so an unauthenticated flood is shed before any crypto or S2S
work.

### Pulse Per-User Write Limits (W4)

`@pulse/api` applies **per-user** fixed-window limiting to every authenticated write endpoint. The key is the JWT-asserted `claims.profileId`, **not** the client IP — so the Pulse write layer has no dependency on the `X-Forwarded-For` trust model that gates the unauthenticated reads. Limits live in one place (`pulse/api/src/lib/rate-limit.ts`, `PULSE_WRITE_LIMITS`), which every builder reads.

| Endpoint | Limit | Rationale |
|----------|-------|-----------|
| `POST /events` (create) | 20 / 5 min | Heaviest write (insert + re-read); covers a power-organiser batching a week of events |
| `PATCH /events/:id` (update) | 60 / min | Cheap, legitimately bursty (drag-resize, typo fix); matches osn graph-write posture |
| `POST /events/:id/rsvps` | 30 / min | User-initiated + idempotent; absorbs double-taps |
| `POST /events/:id/invite` | 10 / min | Organiser-only; fans out to many rows per call |
| `POST /events/:id/comms/blasts` | 5 / min | Most expensive/abusable write (SMS/email fan-out) |
| `POST /series` (create) | 10 / hr | Materialises many instances; hourly window |
| `PATCH /series/:id` | 60 / hr | Re-materialises future instances; generous for iterative editing |
| `POST/DELETE /close-friends/:id` | 60 / min | Tiny list writes; absorbs rapid picker toggling |

The shared `checkWriteRateLimit(limiter, endpoint, profileId)` helper runs the check **after** authentication (so anonymous callers get 401, not 429), is **fail-closed** (a thrown/rejected backend `check()` counts as rate-limited), and records the bounded `pulse.write.rate_limited{ endpoint }` counter on every deny. The `endpoint` attribute is the closed `PulseWriteEndpoint` union — same cardinality discipline as `AuthRateLimitedEndpoint`.

Pulse's limiters are in-memory only: both entries, the Bun server (`pulse/api/src/local.ts`) and the Workers `index.ts`, build them with `makeMemoryRateLimiters()` from `pulse/api/src/lib/rate-limit.ts`. Each process, and each Worker isolate, counts on its own, and a restart resets the counts. A refused hit is not counted, and a limiter sweeps expired keys once it holds more than 10,000.

### Pulse Per-IP Read / Share Limits (W4 / P4)

The **unauthenticated** Pulse surfaces — `GET /events/discover`, `POST /events/:id/share`, `POST /events/:id/exposure` — are limited **per IP** (discover 60/min, share 60/min, exposure 120/min; the exposure ceiling is higher because legitimate page reloads, link previews, and bot scans of a sourced URL all register there). `getClientIp(headers, options)` resolves the keying IP under its spoofing-resistant trust policy (`PULSE_TRUSTED_PROXY_COUNT`, or `trustCloudflare` behind CF; `socketIp` wired from Bun's `server.requestIP` in direct mode). An **unresolved IP fails closed** (429) via `isUnresolvedIp` rather than sharing a single `unknown` bucket — see [[#Client-IP Trust Policy]]. The budgets are `PULSE_IP_LIMITS` in `pulse/api/src/lib/rate-limit.ts`, which the routes' default limiters read too, with the OIDC sign-in legs beside them (20/min for `/api/auth/oidc/start` and `/callback`, 120/min for the session probe and sign-out). A deferred follow-up will bind these pings to an HMAC-signed share token so the counters cannot be inflated by a caller who simply replays the endpoint with a fresh IP.

### Cire per-organiser change limits

An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten. The key is the OSN profile id, so two organisers of one wedding count apart, and one organiser's weddings count together.

| Route under `/api/organiser/weddings/:weddingId/changes` | Limit | Option on `createApp` |
|---|---|---|
| `POST /preview` | 10 / min | `changePreviewLimiter` |
| `POST /apply` | 10 / min | `changeApplyLimiter` |
| `POST /revert` | 10 / min | `changeRevertLimiter` |
| `GET /head`, `GET /list` | none | |

- **One budget each**, because a save in the portal is a preview and then an apply. One shared budget of ten would refuse the sixth save in a minute.
- **The check runs after the editor gate and before the body is read**, so a refused change stores no upload and writes no row. Someone who may not edit the wedding gets 403 and spends nothing. A request the route then refuses, such as a sheet with a fault, has spent one.
- **The answer is 429** `{ "error": "Too many requests" }` with `Retry-After: 60`, from `limitByUser` ([rate-limit.ts](../../cire/api/src/middleware/rate-limit.ts)). The portal keeps the edits, or the chosen sheet, and asks the host to wait a minute ([change-limit.ts](../../cire/host/src/lib/change-limit.ts)).
- **The counters are in memory**, made with the app in [app.ts](../../cire/api/src/app.ts), like cire's other per-organiser limits on the guest list and the exports.

The routes are in [[cire-guest-event-editor#7. API surface]]. The E2E stack turns these three limits off ([[testing-patterns]]).

## Config

```typescript
interface RateLimiterConfig {
  maxRequests: number;     // requests allowed per window
  windowMs: number;        // window duration in milliseconds
  maxEntries?: number;     // max distinct keys before expired-entry sweep (default: 10_000)
}
```

## Dependency Injection

Rate limiters are injected into route factories via a typed `AuthRateLimiters` object (declared `Readonly`). Routes accept injected limiter instances for testability -- tests can provide custom limiters with different configs or mock backends.

The `RateLimiterBackend` interface abstracts the storage backend:

```typescript
interface RateLimiterBackend {
  check(key: string): boolean | Promise<boolean>;
}
```

The abstraction is what lets a deployed Worker put each limiter on a native binding or the [[coordination-store]] without touching route code.

## Fail-Closed Posture

If the rate limiter backend throws (a native binding that throws, a coordination-store call that fails), the check defaults to `false` (deny). This is the fail-closed posture -- an unresponsive backend blocks requests rather than allowing unlimited throughput. We added the try/catch wrapping because async `check()` rejections surfaced as 500 errors instead of 429s.

## Proactive Sweep

The limiter evicts expired entries on every `check()` call when at least one window has passed since the last sweep. The `maxEntries` cap is a hard backstop; periodic sweeping keeps memory deterministic under normal load.

## Client-IP Trust Policy

`getClientIp(headers, options?)` in `@shared/rate-limit` resolves the keying IP under an explicit, **fail-closed** trust policy. Resolution order:

1. `trustCloudflare: true` → trust `cf-connecting-ip` only. Never falls back to `x-forwarded-for` (Cloudflare also sets XFF, but an attacker upstream of CF could pollute it). Missing/invalid → `UNRESOLVED_IP`.
2. `trustedProxyCount: N` (N > 0) → take the entry **N from the right** of `x-forwarded-for`. The right-most entry is the one the closest trusted proxy appended and is the only entry a client cannot forge — counting from the right is the only spoofing-resistant strategy. Chain missing / shorter than N / selected entry malformed → `UNRESOLVED_IP`.
3. otherwise (direct / dev) → trust the transport **socket peer** (`socketIp`, e.g. Bun `server.requestIP(request)?.address`) only; absent/invalid → `UNRESOLVED_IP`.

`isUnresolvedIp(ip)` reports the sentinel; `isValidIp(value)` is a cheap shape-only guard. **Callers MUST deny (429) on an unresolved IP** rather than rate-limiting on it — a shared "unknown" bucket is both a DoS amplifier (one attacker drains everyone's budget) and a spoofing bypass.

**Backward compatibility:** the no-options form `getClientIp(headers)` is `@deprecated` but preserved — it keeps the legacy left-most-XFF / `"unknown"` behaviour so un-migrated services still build. Hardening is opt-in per service via the options argument.

Every `osn/api` route that keys per IP passes `clientIpConfig` to `getClientIp` (`getClientIp(headers, { ...clientIpConfig, socketIp })` in the auth, profile and account-erasure routes) and refuses an unresolved IP rather than bucketing it; none calls the no-options form. `pulse/api`'s onboarding and venue limiters still do (see Integration Notes below).

**`@osn/api` wiring (behind Cloudflare):** osn-api is deployed on Cloudflare Workers serving `id.musubi.social`, so every **non-local** tier keys per-IP rate limiting on `cf-connecting-ip` **exclusively** (`trustCloudflare: true`); a spoofed `X-Forwarded-For` never sets the key. The Workers entry (`osn/api/src/index.ts` `buildAll`) sets `trustCloudflare: isNonLocal(env)`; `buildAppDeps` (`build-deps.ts`) then builds `clientIpConfig = { trustCloudflare: true }` for deployed tiers. `TRUSTED_PROXY_COUNT` is **ignored** in deployed tiers (it only feeds the legacy XFF/socket path on the local Bun dev server, where `trustCloudflare` is `false` and the per-request `socketIp` comes from Bun's `server.requestIP`). Under Cloudflare, the trusted-proxy startup warning about the proxy count stays suppressed. Unresolved IPs still deny (429) at the call sites via `isUnresolvedIp`. Pulse / Zap still use their own options; Cire is CF-aware in its own surface.

## Integration Notes — adopting the hardened policy

A consuming service migrates off the deprecated default by:

1. Deciding its edge topology and passing the matching option to `getClientIp`: `{ trustCloudflare: true }` behind Cloudflare, or `{ trustedProxyCount: N }` behind N trusted proxies (wire `socketIp` from the runtime's socket peer for direct/Bun deployments).
2. Treating `isUnresolvedIp(ip) === true` as **deny**, not as a bucket key.

- **Pulse**'s onboarding and venue routes (`pulse/api/src/routes/{onboarding,venues}.ts`) call `getClientIp(headers)` with no options today and run behind whatever proxy the deployment fronts them with; they adopt `{ trustedProxyCount: N }` (+ `socketIp`) when their own hardening lands. Its events and auth routes already pass their trust options.
- **Zap** (`zap/api/src/routes/chats.ts`) keys on `cf-connecting-ip` alone (`{ trustCloudflare: true }`). A missing or malformed header resolves to the unresolved value and answers 429, rather than sharing one bucket any caller could spoof their way into.
- **Cire** runs on Cloudflare Workers and has its own `cire/api/src/lib/client-ip.ts` (CF-aware already); when it consolidates onto `@shared/rate-limit` it passes `{ trustCloudflare: true }`.

## Known Limitations

- **`X-Forwarded-For` trust is policy-gated** -- see Client-IP Trust Policy above. The residual caveat is operational: each service must declare its proxy topology (`TRUSTED_PROXY_COUNT` for `@osn/api`) or it falls back to socket-peer / unresolved-deny.
- **Fixed window** -- a burst at the window boundary can allow 2x the limit. Acceptable for auth endpoints; sliding window is overkill for current traffic.
- **In-memory on the Bun dev server** -- osn-api's Bun entry, and every Pulse entry, keep limits in process memory: process-local, reset on restart. A deployed osn-api never falls back to them; it answers 503 without its bindings.
- **Per-colo native counting** -- a per-user native limit can be looser than its budget for a user whose devices reach several colos (above).

## Source Files

- [shared/rate-limit/src/](../../shared/rate-limit/src/) — `RateLimiterBackend` interface + in-memory implementation + `getClientIp` + `createWorkersRateLimiter`
- [shared/coordination/src/client.ts](../../shared/coordination/src/client.ts) — `createCoordinationRateLimiter()`, the fixed-window limiter on the coordination store
- [osn/api/src/lib/coordination/](../../osn/api/src/lib/coordination/) — the in-memory and durable bundles every osn-api limiter comes from
- [osn/api/src/lib/native-rate-limiters.ts](../../osn/api/src/lib/native-rate-limiters.ts) — `selectAuthRateLimiters`, `selectOsnLimiters` (native binding routing for the one-minute limiters)
- [osn/api/wrangler.toml](../../osn/api/wrangler.toml) — `[[ratelimits]]` tier bindings + `[observability]` (mirrored into every named env)
- [osn/api/src/routes/auth/limiters.ts](../../osn/api/src/routes/auth/limiters.ts) — `AUTH_RATE_LIMITS`, `OSN_RATE_LIMITS`: every osn-api budget
- [osn/api/src/routes/graph.ts](../../osn/api/src/routes/graph.ts) — graph route rate limiting
- [osn/api/src/metrics.ts](../../osn/api/src/metrics.ts) — `osn.auth.rate_limited` metric
- [osn/api/src/index.ts](../../osn/api/src/index.ts) — Workers entry: the durable bundle, the native bindings, the 503 on a missing one
- [shared/observability/src/metrics/attrs.ts](../../shared/observability/src/metrics/attrs.ts) — `AuthRateLimitedEndpoint` type
- [pulse/api/src/lib/rate-limit.ts](../../pulse/api/src/lib/rate-limit.ts) — `PULSE_WRITE_LIMITS`, `PULSE_IP_LIMITS`, `makeMemoryRateLimiters`, `checkWriteRateLimit` (W4)
- [pulse/api/src/routes/events.ts](../../pulse/api/src/routes/events.ts) — per-IP discover/share/exposure limiting + `getClientIp` trust policy (P4)
