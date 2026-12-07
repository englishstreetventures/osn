---
title: Cross-Package S2S Patterns
aliases:
  - service-to-service
  - graphBridge
  - S2S
  - cross-domain access
tags:
  - architecture
  - s2s
  - integration
status: current
related:
  - "[[arc-tokens]]"
  - "[[social-graph]]"
  - "[[platform-limits]]"
packages:
  - "@pulse/api"
  - "@osn/api"
  - "@shared/crypto"
last-reviewed: 2026-12-08
---
# Cross-Package S2S Patterns

When a Pulse service needs identity or graph data (RSVP visibility, profile displays, connection eligibility checks), **every call must go through `pulse/api/src/services/graphBridge.ts`**. The leave-Pulse calls (step-up verify, app-enrollment join and leave) go through `pulse/api/src/lib/osn-bridge.ts`, with their own ARC key (`lib/outbound-arc.ts`). Both call osn-api through `osnFetch()` (`lib/osn-api-url.ts`), which reads its origin at each call and never follows a redirect.

## Why a Bridge?

Three reasons for the indirection:

1. **Auditable surface.** A reviewer can `grep 'osn/api' pulse/api/src` and see every cross-boundary call in one place.

2. **Error mapping.** The bridge maps all HTTP/network failures onto a single `GraphBridgeError` tagged error so callers catch one tag instead of a union they don't own.

3. **Transport isolation.** Auth, URL construction, and retry logic are local to this file — no other Pulse file knows about ARC tokens or endpoint paths.

## Current Architecture

`@pulse/api` calls `@osn/api`'s `/graph/internal/*` HTTP endpoints, authenticated with [[arc-tokens|ARC tokens]]. The one OSN module Pulse imports is the display-name rule, `@osn/db/display-name`, which imports nothing: Pulse applies it to the creator name it copies into each event and series ([[pulse#Names from OSN]]), so the rule has one copy. An `oxlintrc.json` override refuses every other `@osn/api` or `@osn/db` import in `pulse/api/src`.

```
pulse/api --[ARC token HTTP]--> osn/api /graph/internal/*
                                     |
                                     +--> /connections
                                     +--> /profile-displays
                                     +--> /register-service  (bootstrap only)
```

## Exports

```typescript
getConnectionIds(profileId)                    // accepted connections set
getProfileDisplays(profileIds[])               // batched profile metadata join
getAccountIdForProfile(profileId)              // the owning account, for onboarding
startKeyRotation()                             // startup: register key + schedule auto-rotation
```

## Bounded Sets

Graph membership sets are bounded by `MAX_EVENT_GUESTS` (see [[platform-limits]]) — the bridge is not paginated and never returns partial sets for the visibility filter.

## S2S Strategy

| Phase | Strategy | Overhead |
|-------|----------|----------|
| **Current** | HTTP calls to `osn/api /graph/internal/*` with ARC token auth | Network round-trip + token overhead |
| **Third-party** | External apps call OSN endpoints with ARC tokens | Full S2S auth + rate limiting |

## ARC Key Management

`pulse/api` uses **ephemeral key + auto-rotation** exclusively, for two keys: the graph bridge's and the leave-Pulse calls'. Only the Bun host (`src/local.ts`) registers them; the Worker entry (`src/index.ts`) registers neither (englishstreetventures/osn#2721).

**The graph-bridge key** (`services/graphBridge.ts`):

1. On startup, the Bun host (`src/local.ts`) calls `startKeyRotation()`, which generates a fresh P-256 key pair and registers the public key via `POST /graph/internal/register-service` (authenticated with `INTERNAL_SERVICE_SECRET`). Outside a local environment it throws at startup if `INTERNAL_SERVICE_SECRET` is unset.
2. Rotation fires `KEY_ROTATION_BUFFER_HOURS` (default 2h) before expiry. It registers the new key BEFORE it swaps the signing singleton — zero downtime.
3. On rotation failure, it retries after 5 min with ±30 s jitter to prevent a thundering herd across horizontal instances.

**The leave-app key** (`lib/outbound-arc.ts`), which signs the step-up verify and the app-enrollment join and leave calls:

1. On startup, the Bun host calls `registerLeaveAppKeyWithOsnApi()`, which registers it the same way, with the same scope string. Outside a local environment it throws if `INTERNAL_SERVICE_SECRET` is unset.
2. The key lives `PULSE_LEAVE_ARC_KEY_TTL_HOURS` (default 24, kept between 10 minutes and about 24.8 days, the longest timer a process keeps), read when each key is made. It is replaced 2 h before its end, or half way through a life under 4 h, and the new key signs nothing until osn-api has accepted it.
3. A registration that fails, at startup or at a rotation, in any environment, is tried again 5 s later, then 10 s, 20 s and so on, doubling up to 5 min, ±1 s, while the current key keeps signing. Each try registers a fresh key, and a try with no answer in 10 s counts as failed. Each failure writes a warning, `pulse-api: leave-app ARC key registration failed; retrying`, and each rotation an info line, `pulse-api: leave-app ARC key rotated`.

No private key in any file. No manual key management needed.

See [[arc-tokens]] for the full ARC token system, `kid`-based key lookup, and `service_account_keys` schema.

## Performance Notes

- The bridge issues `getCloseFriendsOf` and `getConnectionIds` in parallel (`Effect.all` with `concurrency: "unbounded"`) when `filterByAttendeePrivacy` needs both.
- The bridge issues `getProfileDisplays` only after it fetches the RSVP rows, because it depends on the profile IDs in those rows.
- Short-circuits to `Effect.succeed(new Set/Map())` when the input array is empty — no HTTP call.

## Adding a New Cross-Domain Call

1. Add the function to `graphBridge.ts` — use `osGet<T>` or `osPost<T>`
2. Wrap in `Effect.tryPromise` catching to `GraphBridgeError`
3. Export the function
4. Consume in the Pulse service that needs the data
5. Never import `@osn/api` or `@osn/db` from any Pulse file; the one exception is `@osn/db/display-name`, the display-name rule (oxlint refuses the rest)

## Source Files

- [pulse/api/src/services/graphBridge.ts](../../pulse/api/src/services/graphBridge.ts) — the bridge module
- [pulse/api/src/lib/outbound-arc.ts](../../pulse/api/src/lib/outbound-arc.ts) — the leave-app key: signing, registration, rotation
- [osn/api/src/routes/graph-internal.ts](../../osn/api/src/routes/graph-internal.ts) — internal graph routes (`/register-service` + graph reads)
