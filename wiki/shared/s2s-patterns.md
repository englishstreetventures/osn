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
startKeyRotation()                             // Bun host startup: register key + schedule auto-rotation
registerNewGraphKey()                          // Worker: make and register a new key, then sign with it
```

## Bounded Sets

Graph membership sets are bounded by `MAX_EVENT_GUESTS` (see [[platform-limits]]) — the bridge is not paginated and never returns partial sets for the visibility filter.

## S2S Strategy

| Phase           | Strategy                                                      | Overhead                            |
| --------------- | ------------------------------------------------------------- | ----------------------------------- |
| **Current**     | HTTP calls to `osn/api /graph/internal/*` with ARC token auth | Network round-trip + token overhead |
| **Third-party** | External apps call OSN endpoints with ARC tokens              | Full S2S auth + rate limiting       |

## ARC Key Management

`pulse/api` uses **ephemeral key + auto-rotation** exclusively, for two keys: the graph bridge's and the leave-Pulse calls'. Both register through `POST /graph/internal/register-service`, authenticated with `INTERNAL_SERVICE_SECRET`, under the same scope string; osn-api keeps one scope list per service, so the two must never differ. A key that replaces another signs nothing until osn-api has accepted it, and the key before keeps signing until then, through a refused or unanswered registration too. Until a process's or isolate's first registration succeeds, its calls sign with a key osn-api does not hold, and osn-api refuses them.

Both keys follow one life rule (`lib/arc-key-life.ts`), read when each key is made: a setting that is not a positive number means its default, and a life is kept between 2 hours and about 24.8 days, the longest timer a process keeps. A key is replaced its buffer before its end, but never less than an ARC token's life (5 min) before it and never earlier than half way through.

| Key                                      | Signs                                         | Life                                         | Buffer                                  |
| ---------------------------------------- | --------------------------------------------- | -------------------------------------------- | --------------------------------------- |
| Graph bridge (`services/graphBridge.ts`) | Graph reads, account lookup                   | `KEY_TTL_HOURS` (default 24)                 | `KEY_ROTATION_BUFFER_HOURS` (default 2) |
| Leave-app (`lib/outbound-arc.ts`)        | Step-up verify, app-enrollment join and leave | `PULSE_LEAVE_ARC_KEY_TTL_HOURS` (default 24) | 2 hours                                 |

Local development means `OSN_ENV` unset or `local`, and `NODE_ENV` not `production` (`isLocalDevelopment` in `lib/osn-api-url.ts`). There, an unset `INTERNAL_SERVICE_SECRET` skips registration; on any other tier it is an error. `osnFetch()` sends the secret and every ARC token only to an `https:` origin, or to `http:` on `localhost`, `127.0.0.1` or `[::1]` in local development; any other origin fails the call before it leaves.

### The Bun host

`src/local.ts` registers both keys at startup and keeps them registered with timers.

1. `startKeyRotation()` registers the graph key and schedules its rotation. Outside local development it throws if `INTERNAL_SERVICE_SECRET` is unset. In local development a network failure (osn-api not up yet) is tried again 5 s later, doubling up to 5 min. A failed rotation is tried again after 5 min, plus up to 30 s.
2. `registerLeaveAppKeyWithOsnApi()` registers the leave-app key and schedules its rotation. Outside local development it throws if `INTERNAL_SERVICE_SECRET` is unset. A registration that fails, at startup or at a rotation, in any environment, is tried again 5 s later, then 10 s, 20 s and so on, doubling up to 5 min, ±1 s. Each try registers a fresh key, and a try with no answer in 10 s counts as failed. Each failure writes a warning, `pulse-api: leave-app ARC key registration failed; retrying`, and each rotation an info line, `pulse-api: leave-app ARC key rotated`.

### The Worker

A Worker isolate keeps no timer between requests, so the Worker entry (`src/index.ts`) keeps both keys registered from the requests it serves, through `makeArcKeyKeeper` (`lib/worker-arc-keys.ts`), which calls `registerNewGraphKey()` and `registerNewLeaveAppKey()`. Per key, per isolate:

| Key state                                                              | What a request does                                                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Accepted, before its rotation point                                    | Nothing                                                                                                     |
| None accepted yet, or the accepted one ends within an ARC token's life | Starts an attempt if none is in flight, waits for it up to 3 s (`BLOCK_BUDGET_MS`), then is answered anyway |
| Accepted, past its rotation point, still usable                        | Starts an attempt if none is in flight, and is answered without waiting                                     |
| `INTERNAL_SERVICE_SECRET` unset in local development                   | Nothing, after one warning                                                                                  |

- Each attempt runs under the `waitUntil` of the request that started it, to its 10 s timeout. Concurrent requests share one attempt per key.
- A failed attempt writes an error line, `pulse-api: ARC key registration failed`, with the key's name (`graph` or `leave-app`), and the next request starts another. No request is refused for it: osn-api refuses calls signed with a key it does not hold, so a route that needs osn-api fails closed (the graph bridge's routes answer 502) until a registration succeeds.
- A key osn-api revokes or loses after accepting it stays in use until its rotation point or the isolate's end. Nothing registers again on a 401.
- Each new isolate registers two keys, so it adds two rows to osn-api's `service_account_keys`.

The Worker reads `INTERNAL_SERVICE_SECRET` from `process.env`, which workerd fills only under the `nodejs_compat_populate_process_env` flag (`wrangler.toml`), and only inside a handler.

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
