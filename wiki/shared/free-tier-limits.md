---
title: Free-Tier Limits & Unavailability Runbook
description: Our provider ceilings (Cloudflare Workers / Durable Objects / D1 / Pages / Turnstile / WAF) on the dev account's Free plan and the production account's Workers Paid plan, what breaks when each is exceeded, how to detect it, the immediate mitigation, and the upgrade trigger/cost. Plus a per-dependency unavailability playbook keyed to the actual fail-open/fail-closed posture in code.
tags: [runbook, ops, free-tier, limits, cloudflare, d1, durable-objects, observability, incident]
severity: high
related:
  - "[[production-deploy]]"
  - "[[rate-limit-incident]]"
  - "[[rate-limiting]]"
  - "[[coordination-store]]"
  - "[[database-environments]]"
  - "[[observability-setup]]"
  - "[[cire-auth]]"
  - "[[dev-environment]]"
  - "[[realtime]]"
  - "[[ai-worker]]"
  - "[[support]]"
last-reviewed: 2027-01-01
---

# Free-Tier Limits & Unavailability Runbook

> Scope: **the production Cloudflare account is on Workers Paid; the dev
> account and every other provider are on their free tiers.** Workers Paid
> covers the production account's Workers, Durable Objects and D1: their daily
> caps become monthly allowances with billed overage, because osn-api's
> coordination store sits on every sign-in path and fails closed
> ([[coordination-store-on-durable-objects]]). The Free ceilings below therefore bind the
> dev account, and production wherever a section says so. Cloudflare Free zone,
> Pages and Turnstile cost nothing. This runbook records every ceiling, what
> breaks when we hit it, how to detect it, the immediate mitigation, and the
> upgrade trigger + cost.
>
> **All numbers below are the documented limits as of `last-reviewed` and
> WILL drift — re-verify against the provider's own pricing page before
> acting on a quota decision.** Each section links its source page.
>
> That covers the ceilings. A figure of **ours** — one only a command here can
> produce — carries that command and the date it was run, in italics under it.
> Re-run it rather than trusting `last-reviewed`, which says someone read the
> page and nothing about whether its numbers are still true.

## Dependency → service map (who depends on what)

| Dependency | Used by | NOT used by |
|---|---|---|
| **Cloudflare Workers** | `osn-api`, **cire-api**, `zap-api`, `billing-api-cire` (vendor billing, its `*/15 * * * *` cron), `cire-invites` (guest SSR), and the site Workers the production stacks deploy: `musubi-landing`, `cire-vendor`, `cire-host`, `cire-landing`, `osn-social` | — |
| **Cloudflare D1** | `osn-db-prod` (osn-api), `billing-db-prod` (billing-api-cire), `cire-db` (cire-api), `zap-db-prod` (zap-api) | — |
| **Cloudflare Pages** | nothing: every production site is a Worker | the Workers |
| **Cloudflare Rate Limiting binding** (Workers, not WAF) | **cire-api** `CLAIM_RATE_LIMITER` (the pre-auth `/api/claim` edge limiter) and the other bindings in its `wrangler.toml`; **osn-api**'s one-minute limiters, `RL_AUTH_IP_*` and `RL_USER_*` ([[rate-limiting]]); on dev, **musubi-ai**'s `RL_AI_PROFILE_20_60` ([[ai-worker]]) | — |
| **Cloudflare Queues** | dev only: `billing-api-cire-dev` sends purchase changes to `billing-events-cire-dev`, which cire-api consumes ([[cire-upgrades#Settling a purchase the billing Worker holds]]), and drops a tick on `billing-tick-dev`, which it consumes itself ([[billing-worker#The tick]]) | production, until wedding upgrades go live; osn-api, zap-api |
| **Cloudflare Durable Objects** | **cire-api** `REALTIME_HUB` (`TopicHub`, realtime push — [[realtime]]); **osn-api** `COORDINATION` (`CoordinationStore`, the limiters longer than a minute, ceremonies, single-use claims and lockouts — [[coordination-store]]) | zap-api |
| **Turnstile** (widget live; the cire gate is inert — see the 2026-07-20 incident below) | osn-api register + passkey-login, cire-api guest claim + RSVP — gated only while the Worker secret is set | — |

> **Key accuracy note:** **cire-api does NOT use the coordination store.** Its
> rate limiters are native Cloudflare Workers Rate Limiting bindings, declared
> per tier in `cire/api/wrangler.toml`, and in-memory counters per isolate for
> every route without a binding. Its state lives in D1. So a **coordination-store
> failure does not touch cire's own routes** — it degrades **osn-api** auth + (via
> osn-api) any downstream that needs an osn access token, cire sign-in included.
> On dev the two do share one thing: the account's daily Durable Object
> allowance, spent by cire's hub and osn-api's store together.

---

## Cloudflare Workers

**Source:** [workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [limits](https://developers.cloudflare.com/workers/platform/limits/) — re-verify.

The table is Workers Free, which the dev account runs. The production account
is on Workers Paid (see Upgrade path below).

| Limit | Free value (re-verify) |
|---|---|
| Requests | **100,000 / day** (per account, across all Workers) |
| CPU time | **10 ms / invocation** |
| External subrequests | **50 / invocation** |
| Subrequests to CF services (D1/R2/KV) | **1,000 / invocation** |
| Worker invocations one run may start through [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) | **32**, each call counting as one; the same on Workers Paid |
| Worker size | **3 MB / Worker, compressed** |
| WebSocket connections | each connection to a Worker is **one request**; messages over it are **not** requests |
| Cron Triggers | **5 / account** (Workers Paid: 1,000 / account) |

**Cron Triggers.** Each expression in a Worker's `crons` list is one trigger, and the allowance is per account. The dev account holds four: osn-api's `0 */6 * * *`, cire-api's `0 4 * * *` and `30 * * * *` (the daily run; and at 04:30 the retired Stripe account hand-back, [[cire-registry#Retiring an account]], the queued Musubi AI endings, [[ai-worker#The two queues]], and the queued Musubi support forgets, [[support#The two queues]], at any other hour the guest emails that wait, [[cire-guest-comms#An email that waits]]), and the billing Worker's `*/15 * * * *` on `billing-api-cire-dev` ([[billing-worker#Cron]]). The billing Worker's dev Worker from before it moved to the cire stack holds the same cron until the owner deletes it, the day the cire stack's first dev deploy of it passes; until then the account holds five, its whole allowance, and if that first deploy is refused at the cap the owner deletes the old Worker first ([[cire-billing#Retiring the old billing Workers]]). osn-api's `[env.staging]` cron would take a fifth if a staging Worker were ever deployed there. The production account, on Workers Paid, declares all four of its 1,000. A sixth trigger on dev is refused at deploy. The billing Worker's purchases run takes no trigger: its cron drops a message on a queue the Worker consumes (§Cloudflare Queues). Nor do the Musubi AI and support Workers: osn-api's run calls each one's `tidy` ([[ai-worker#Endings]], [[support#Who calls it]]).

*Measured 2026-11-27 — dev account, before cire-api's second trigger: `GET /accounts/<dev account>/workers/scripts`, then `GET …/workers/scripts/<name>/schedules` for each Worker: `cire-api-dev ["0 4 * * *"]`, `osn-api-dev ["0 */6 * * *"]`, none on the other nine. Production not read; its count is the stacks' declarations.*

**Worker size.** An upload over the limit is refused, so the Worker keeps its
last version. Alchemy uploads every file a bundled Worker's bundle holds, source
maps included, so each stack's K10 test bundles its API Worker offline and fails
when those files gzip to more than 3 MiB, 3,145,728 bytes
([[infrastructure-as-code#The stacks]]):

| Worker | Bundle, gzip, maps included | Of which source maps | Room left under 3 MiB |
|---|---|---|---|
| osn-api | 2,591,192 B | 2,113,830 B | 554,536 B |
| cire-api | 3,114,718 B | 2,552,562 B | 31,010 B |
| zap-api | 1,254,813 B | 1,033,247 B | 1,890,915 B |

Source maps are most of each bundle. Rolldown 1.2.13, which `@alchemy.run/cloudflare@2.0.0-beta.85` bundles with, as beta.84 did, writes larger maps than 1.2.5 did: against commit bf7a39a5f, each Worker's modules changed by under 1,300 bytes and its maps grew by 70,040 to 148,275 bytes.

*cire-api measured 2027-01-01 at commit 7c6ae4d86, on `effect` 4.1.7 and Alchemy beta.85, in a worktree. The other two measured 2026-11-04 at commit 9d512aead, on `effect` 4.0.7 and Alchemy beta.84, and not measured again on 4.1.2 and beta.85, under which each stack's K10 test passes (osn-api 2,443,031 B, cire-api 2,676,817 B and zap-api 1,184,106 B at bf7a39a5f, measured the same way) — the sum each stack's K10 test computes (`node:zlib` gzip at its default level, file by file, maps included), for those two in a `git archive` export of each commit installed with `bun install --frozen-lockfile --ignore-scripts`. The test prints it only when it fails, so run an untracked copy of `<stack>/infra/tests/bundle.test.ts` that prints `gzipBytes` in place of its last `expect`, with `bunx --bun vitest run tests/<copy>.test.ts` in `<stack>/infra`; for the maps, sum only the files whose path ends in `.map`.*

The Musubi AI Worker, on dev alone, has a test of its own for the same limit (MA1 in `musubi/infra/tests/ai-bundle.test.ts`): **1,490,116 B** with its maps, of which 244,995 B is code, leaves 1,655,612 B.

The Musubi support Worker, on dev alone, is held to the same limit by
`musubi/infra/tests/support-bundle.test.ts`.

*Measured 2026-12-24 at commit b1fd519a8, on Bun 1.5.0 — the sum MA1 computes, printed by an untracked copy of that file run in `musubi/infra` with `bunx --bun vitest run tests/<copy>.test.ts -t MA1`.*

The guest site's Worker, cire-invites, is a prebuilt upload: the cire stack
stages its Astro server output with each module's source map
([[infrastructure-as-code#Bundling and the module registry]]), and
`scripts/guard-bundle-size.sh` refuses it before upload when modules and maps
together gzip past 3 MiB ([[bundle-size-guards]]):

| Worker | Modules, gzip | Source maps, gzip | Together |
|---|---|---|---|
| cire-invites | 260,833 B (40 files) | 1,069,872 B (33 files) | 1,330,705 B |

*Measured 2026-12-22 — `bun run --cwd cire/invites build`, whose guard prints both totals from `dist/server`. The copy the cire stack stages reads about 1% higher than the guard: 998,966 B against 992,571 B on one build, 2026-10-23, by `planPrebuiltStage()` and `writePrebuiltStage()` from `@shared/infra` and `node:zlib` gzip file by file.*

**WebSocket connections.** [workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) — "WebSocket connections made to a Worker are charged as a request … WebSocket messages routed through a Worker do not count as requests."

**What happens at the cap.** Past 100K requests/day a Free account's Workers
(osn-api **and** cire-api **and** zap-api **and** cire-invites together: the
limit is account-wide, not per Worker) start returning **HTTP 429 from
Cloudflare's edge** — before our handler runs. That is the dev account: the
dev tier runs in its own Cloudflare account ([[dev-environment]]), with its own
100K a day, so dev load cannot 429 production. Production's account, on Workers
Paid, has no daily cap. Cloudflare Access on the dev browser hosts keeps
crawlers and randoms off dev's share.
CPU overruns terminate the
single invocation (`exceededCpu`); subrequest overruns throw "Too many
subrequests" (`exceededResources`).

**User-visible symptom:** site-wide 429s once the daily cap is hit (resets at
UTC midnight); sporadic 5xx/`exceededResources` on unusually heavy single
requests (e.g. a large spreadsheet import making many D1 calls).

**How to detect:** CF dashboard → Workers & Pages → account-level **Requests**
metric vs the 100K line; per-Worker invocation statuses showing
`exceededResources` / `exceededCpu`; Workers Logs invocation records.

**Upgrade path:** **Workers Paid** ($5/mo) — 10M requests/mo included, 30s CPU
default, far higher subrequest ceilings. The production account runs it; the
release checklist confirms the plan before a release ([[production-deploy]]
§5.5). Dev would move with no code change. Re-verify pricing.

---

## Cloudflare Queues

**Source:** [queues pricing](https://developers.cloudflare.com/queues/platform/pricing/) · [limits](https://developers.cloudflare.com/queues/platform/limits/) — re-verify. Queues run on Workers Free.

| Limit | Free value (re-verify) |
|---|---|
| Operations | **10,000 / day** (per account) |
| What one operation is | one write, read or delete of up to 64 KB of one message |
| One delivered message | about **3 operations**: the write, the read, the delete |
| A retry | one more read |
| A message no consumer reads | a write, and a delete when it expires |
| Retention | **24 hours**, fixed on Free |
| Queues | 10,000 / account |
| Batch | at most 100 messages |
| Message size | 128 KB |
| Consumer wall clock | 15 minutes / invocation |

Only the dev account declares queues, and only on the `dev` stage; an investigation stage declares none, so it sells nothing ([[cire-billing#Queues]]). `billing-api-cire-dev` drops one tick on `billing-tick-dev` each 15-minute cron run and consumes it itself: 96 messages and about **288 operations a day**, 3% of the allowance. It sends each purchase change to `billing-events-cire-dev`, which cire-api consumes: each message costs a write, a read and a delete, and one more read for each retry, five at most. Dev keeps `BILLING_PURCHASE_ENABLED` off, so it starts no purchase and sends no change. With purchases on, a payment cire cannot place is never acknowledged, so it is sent again at each 15-minute tick for 2 hours and then every 6 hours: at most 13 sends and 39 operations its first day, and 12 operations each day after. The Worker sets the early gap to 14 minutes (`PURCHASE_TUNING`), so a run that starts a little earlier past its schedule than the last still sends it ([[billing-worker#The tick]]).

**The stack never declares `messageRetentionPeriod`.** Workers Free refuses a change to it, so a queue that declared one would fail its deploy.

**What happens at the cap.** Past 10,000 operations a day a send fails. The billing Worker logs a failed tick send and counts it (`osn.billing_worker.cron.steps{step="tick",outcome="error"}`), and a failed change send waits for the next tick's re-send; neither fails the cron's other steps or Stripe's webhook.

**Upgrade path:** **Workers Paid** — 1,000,000 operations a month included, then billed. The production account runs it; production declares its queues when wedding upgrades go live ([[billing-worker#Configuration]]). Re-verify pricing.

---

## Cloudflare Durable Objects

**Source:** [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/) · [state API](https://developers.cloudflare.com/durable-objects/api/state/) · [lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/) — re-verify.

Durable Objects run on Workers Free since 2025-04-07, **SQLite storage backend only**. The repo defines two classes, both SQLite-backed and both bound on both tiers: `@shared/realtime`'s `TopicHub`, which cire-api binds as `REALTIME_HUB` ([[realtime]]), and `@shared/coordination`'s `CoordinationStore`, which osn-api binds as `COORDINATION` ([[coordination-store]]). The allowance is per account: on dev the two namespaces spend the Free allowance together; production's account is on Workers Paid, where the daily figures below are monthly allowances with billed overage. The realtime client's pings are not counted as requests (measured below).

**osn-api's coordination store.** Every request through a limiter the store holds, every ceremony step, every use of a step-up token and every lockout check is one or more Durable Object requests; [[coordination-store#Cost]] lists what each call costs. A token refresh makes none. The store is on every sign-in path and fails closed, so once an account's allowance is spent sign-in stops until 00:00 UTC: the limiters deny, the ceremonies answer 503 and step-up refuses. That is why production's account is on Workers Paid. On dev it stops dev sign-in only.

**cire's bound.** Each organiser gets at most 300 subscribes a UTC day (`REALTIME_SUBSCRIBES_PER_DAY` in `cire/api/src/services/realtime.ts`), so spending the allowance on subscribes alone takes more than 333 accounts (100,000 ÷ 300). A helper is an organiser account with the same ceiling, and any account can already create a wedding and subscribe as its owner, so helpers listening adds no subscriber the ceiling did not already bound. The count lives in D1 (`realtime_subscribe_budget`), from the same account-wide 100,000 rows written a day: each subscribe under the ceiling writes one row, whether or not the membership check then admits it, plus one primary-key entry on an organiser's first of the day; a refusal at the ceiling writes none.

Publishes and the client's pings are not bounded per day. A publish is one request (one RPC on the hub's stub; the fan-out to the topic's sockets is outgoing and free), sent only by a write that changed something: a seat change (owner-only but for a member's own leave; 20 a minute per organiser) and a checklist write (`tasks-changed`, [[cire-checklist-tasks#Live refresh]]; 120 a minute per organiser, `defaultTaskWriteLimiter` in `cire/api/src/app.ts`). Every publish and every subscribe also costs a Worker request, so neither spends the Durable Object allowance faster than the Workers allowance anyone can spend.

What a publish costs beyond itself is the re-reads it prompts, from the Workers and D1 allowances. A topic holds at most 50 sockets (`TopicHub.socketCap`), so a publish reaches at most 50 tabs:

- **`members-changed`**: every listening tab re-reads the wedding list (1 Worker request), a helper's included; a tab with the co-host panel open, or a checklist that has read the seats, also reads `GET …/hosts`.
- **`tasks-changed`**: only a tab showing the tasks re-reads them: Overview, the dashboard's default module, or the checklist, on a Gold wedding. Every other tab marks its cache stale and sends nothing. A task re-read is 1 Worker request and 4 D1 statements (the session lookup, the seat lookup, and the two-statement list batch), reading about 3 + T + A rows, T being the wedding's tasks and A its holder rows; the list has no LIMIT. Signals coalesce in each tab: however many land while a re-read is out, one more read follows it.
- So one task write costs, beyond its own request, 1 Durable Object request and at most 50 Worker requests and 200 D1 statements. With 5 tabs showing tasks and T + A = 50, it is 5 Worker requests, 20 statements and about 265 rows read; a busy wedding's 100 task writes a day are 100 Durable Object requests, 500 Worker requests, 2,000 statements and about 26,500 rows read.

A wedding opened costs its subscribe and one wedding-list read when the socket first opens: 2 Worker requests, 1 Durable Object request, about 7 D1 statements and one row written (about 4 for the subscribe; 3 for the list: the session, the seats with their weddings, and the premium templates, plus one more where a wedding near its three years has an event Cire cannot date). A page opened at a wedding's address has also read the list to draw it. The list is read once more where the socket takes over a second on a list a minute old, or the topic is full. A helper's seat on a Gold wedding reads the run sheet once more. Where the socket cannot open, the list is read when the client gives up, then at most once a minute however many weddings are opened. A list read sent for a first open, a `members-changed` signal, a reconnect, a stop, a give-up, a return or a move goes again a minute after it fails, or 90 seconds after it was sent if nothing answers: while the API is down, each shown tab sends one such repeat a minute for all of them together (1 Worker request, and 3 D1 statements if it reaches D1). It goes even where another read has been answered meanwhile. A give-up's read and these repeats wait while the tab is hidden, and the one owed goes when the tab is shown, in place of the return's own read.

Two kinds of subscribe come on top of a tab's first. The hub closes, at the next publish, any socket accepted more than an hour ago (`TopicHub.maxSocketAgeMs`), so the reconnect re-checks the session and the seat; with checklist writes publishing, every listening tab on an active wedding meets this about once an hour. Each reconnect is a subscribe (1 Worker request, 1 Durable Object request, about 4 D1 statements, 1 D1 row written), two wedding-list reads (the client's `dropped` and `reconnected`), and a task re-read where the tab shows tasks: 10 tabs over an 8-hour day are about 80 Durable Object requests, 80 rows written and 240 to 320 Worker requests. And a tab hidden for two ping intervals closes its socket, so a helper's phone subscribes again on every return to the page. Such a return sends no `dropped`; it costs the subscribe, a task re-read where the tab shows tasks, and one wedding-list read. The `reconnected` sends that read. Where the last list read is a minute old and the socket takes over a second to reopen, the return has sent one of its own, so it costs two. The daily ceiling bounds both: at most 300 Durable Object requests a day per organiser, a helper's included.

*A wedding opened: counted from the code on 2027-01-01, not measured. The rest: counted from the code on 2026-10-21 (`socketCap`, `maxSocketAgeMs` and the ping interval in `@shared/realtime`, the statements each cire route runs), not measured.*

Pings are not counted (below), so a helper who keeps a phone open on the day costs about one request a connection, plus one for each reconnect. A helper's screen is the run sheet ([[cire-run-sheet]]), and every `tasks-changed` or `members-changed` sends each open one to read `GET …/run-sheet` again: one cire-api request with three D1 round trips — the session lookup, the seat lookup (which carries the tier) and one batch of four statements, six statements in all — bounded per organiser at 120 a minute by its limiter. A read whose answer names anyone also asks osn-api over ARC for the names the Worker isolate has not cached in the last five minutes: that is a second Worker request on the same account, with osn-api's own D1 reads. Within five minutes of a first read, a burst of publishes costs no ARC call in that isolate.

Downloading `run-sheet.csv` costs the same six statements and the same name lookup once per press, never on a publish, and spends the 10 a minute every CSV download shares.

*Counted from the code on 2026-10-21, and the file's read on 2026-12-22 (`osnAuth`, `weddingRunSheet`, `runSheetService.read`, `runSheetExportService.csv`, `createRunSheetRoutes` and `cacheProfileDisplayResolver`), not measured.*

| Limit | Free value, the dev account (re-verify) | Workers Paid, the production account (re-verify) |
|---|---|---|
| Requests | **100,000 / day** | 1 million / month included, then $0.15 / million |
| Duration | **13,000 GB-s / day** — billed at 128 MB per awake object, so about 101,000 awake-object-seconds a day (13,000 ÷ 0.128) | 400,000 GB-s / month included, then $12.50 / million GB-s |
| SQLite rows read | 5,000,000 / day | 25 billion / month included, then $0.001 / million |
| SQLite rows written | 100,000 / day | 50 million / month included, then $1.00 / million |
| SQLite storage | 5 GB total | 5 GB-month included, then $0.20 / GB-month |
| Classes per account | 100 | |
| WebSocket connections per object | 32,768 | |
| Received WebSocket message | 32 MiB | |

**What counts.** A request "Includes HTTP requests, RPC sessions, WebSocket messages, and alarm invocations". Creating a WebSocket connection is one request, and every RPC call on a stub (the hub's `publish`, each coordination-store call) is one. "There is no charge for outgoing WebSocket messages, nor for incoming WebSocket protocol pings." "Each setAlarm() is billed as a single row written", and "deletes are counted as rows written", so a coordination-store entry with a TTL costs a row for its alarm as well as its own.

The client's `ping` is an application text frame, not a protocol ping. The page says only this about it: "Application level auto-response messages handled by state.setWebSocketAutoResponse() will not incur additional wall-clock time, and so they will not be charged". It does not say whether that sentence covers the request count. The 20:1 ratio for incoming messages is stated "for compute requests billing-only", and the page does not say whether it applies on Free.

A visible tab's pings cost no requests. At the client's 25 s interval (`PING_INTERVAL_MS`), a visible tab open for 8 hours sends 1,152 pings; if each counted, that tab would cost 1,152 requests, or 58 at 20:1. Neither happens: a live connection costs about one request however long it stays open. A hidden tab sends at most two pings before the client closes its socket, two ping intervals after the tab was hidden; showing the tab again opens a new connection, so each reconnect is one more request.

Over about an hour of one organiser checklist tab on `host.dev.cireweddings.com`, in several sessions of about 30 minutes, with its socket open (`101 Switching Protocols`) and pinging every 25 s, the namespace's request chart showed only isolated spikes of 1 to 3 when a connection opened or closed, and nothing between them. Across the 24 hours of testing the namespace logged about 10 requests. If each ping counted, an open socket would add about 144 an hour. A connection's one request is recorded when it closes, not when it opens. Requests that end because the browser dropped the socket (tab closed, hidden-tab pause, reconnect) show as "Errors" in that chart; they are disconnect outcomes, not failures. The session start and end times were not recorded to the minute.

*Measured 2026-10-22 on the dev tier as it then ran in the production account — Cloudflare dashboard, Workers & Pages, Durable Objects, the `cire-api-dev` Worker's `TopicHub` namespace (binding `REALTIME_HUB`), Metrics, Requests, 24-hour view; one organiser checklist tab, about 1 hour.*

**What keeps an object awake.** A pending `setTimeout`/`setInterval`, pending I/O or a request in flight stops hibernation. An idle object that meets the hibernation conditions hibernates after 10 s and is not billed for duration, even in those 10 s. One that does not meet them stays in memory, billed, until it is evicted 70–140 s after its last request. `TopicHub` holds no timer, alarm or storage write, so it is billed only while a handler runs. `CoordinationStore` holds no timer and no socket; its alarm is stored, wakes the object when due, and counts as one request.

**What happens at the cap.** On a Free account, "Further operations of that type will fail with an error" until the reset at **00:00 UTC**. A realtime subscribe then answers 503 and the client falls back; a publish logs and counts an error, and the write that called it succeeds. The docs do not say which error a WebSocket upgrade sees. A coordination-store call fails like any other, with the posture in [[coordination-store#What each consumer does when a call fails]]. On production's Paid account there is no daily cap; use past the included amounts is billed.

**How to detect:** in the Cloudflare dashboard, Workers & Pages, Durable Objects, compare each namespace's requests and duration with the daily lines (dev) or the month's included amounts (production). The allowance is per account, so dev's namespaces spend the dev account's and production's spend production's. Adding Durable Objects to `scripts/check-free-tier-ceilings.ts` is englishstreetventures/osn#1256. A spent allowance shows in the product's logs as `realtime subscribe failed` at step `hub` and `realtime publish failed` for cire, and `coordination store call failed` for osn-api, whose `GET /health/coordination` then answers 503; the counters record nothing on workerd until englishstreetventures/osn#501 lands.

**Upgrade path:** the production account runs Workers Paid. Dev would move with no code change.

---

## Cloudflare D1

**Source:** [d1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [limits](https://developers.cloudflare.com/d1/platform/limits/) — re-verify. Applies per account. Production: `osn-db-prod`, `billing-db-prod`, `cire-db`, `zap-db-prod` and the unused `osn-db-staging` and `osn-db`. Dev: `cire-db-dev`, `osn-db-dev`, `zap-db-dev`, `billing-db-dev`, `musubi-ai-db-dev` and `musubi-support-db-dev`.

The table is D1 on Workers Free, which the dev account runs. The production
account is on Workers Paid, with the D1 allowances under Upgrade path below and
no daily cap.

| Limit | Free value (re-verify) |
|---|---|
| Rows read | **5,000,000 / day** |
| Rows written | **100,000 / day** |
| Storage | **5 GB / account total** |
| Max DB size | **500 MB** |
| Databases | **10 / account** — production 6, dev 6 (see below) |
| Queries per Worker invocation | **50** |
| Max row size | **2 MB** |

D1 counts a `batch()` as one query against the queries-per-invocation ceiling, however many statements it holds; every other limit applies to each statement in it (the limits page above).

**What breaks.** When the daily rows-read or rows-written ceiling is hit, D1
queries start **failing** (the binding returns errors). Because both cire-api
and osn-api **fail closed** on a missing/erroring DB (cire-api: `index.ts`
returns **503** if `env.DB` is absent/erroring), the symptom is **503s on any
DB-touching route** — i.e. effectively the whole app, since auth, claims, RSVP,
graph all read D1. Note the daily counters are **shared across every DB on the
one account** (5 GB storage and the day's read/write counts are account-wide).

**A Musubi AI hold reads every call its payer's fund has paid for,** so the rows it reads grow with use: 24 in a near-empty database, and on a fund with 10,000 calls, 10,033 when they are from before this month and 20,018 when they are this month's and the call is on an approval or a loan. It reads the calls of a source that cannot pay too, and none of a later one than the payer's. At that size 250 to 500 holds would spend dev's day ([[ai-worker#What it reads]]).

**The Musubi support Worker bounds each call.** A send run is at most 40 emails and 26 statements, a tidy-up deletes at most 500 tickets and 500 alerts, one answer reaches at most 40 tickets, a ticket takes at most 500 messages from its person, and a forget takes at most 200 profiles. The rows a page or an answer reads are bounded by what it draws, but for the tickets that cite a limit: a limit's page counts every one that cites it, and the waiting list reads every one that waits and counts every one that cites an alert still shown ([[support#Ceilings]] has the figures). Its tests hold a group answered and emailed, a tidy-up and a forget within 50 statements, counted singly ([[support#Ceilings]]). On dev it can email only addresses verified on the account.

**Two accounts, two budgets.** The production account holds `cire-db`,
`osn-db-prod`, `billing-db-prod`, `zap-db-prod` and the unused `osn-db-staging` and `osn-db`; the
dev account holds `cire-db-dev`, `osn-db-dev`, `zap-db-dev`, `billing-db-dev`,
`musubi-ai-db-dev` and `musubi-support-db-dev`. Each account has
its own 10-database limit and its own daily row counts, so dev's D1 use never
spends production's.

**A rebuild from zero is the expensive thing.** Replaying the cire chain from
`0001` (then 57 migrations) and re-seeding cost **8,007 rows written and about
22,630 read**. Run on every merge, thirteen merges on 2026-09-09 spent 104,091
rows written and went over the 100K/day ceiling, as did 2026-08-30, while
production wrote between 3 and 116 rows a day.

*Measured 2026-09-10 — per-day, per-database totals from the Cloudflare GraphQL
`d1AnalyticsAdaptiveGroups` dataset, dimensions `databaseId` and `date`, summing
`rowsRead` and `rowsWritten`.*

An earlier version of this page said a seed was "on the order of tens of rows".
That was wrong by three orders of magnitude, and it blamed the wrong step. The
seed is about 2,060 rows; the cost is the **migration replay**. SQLite rewrites
the table for every `ALTER TABLE ... DROP COLUMN`, and D1 bills that schema
churn even when the table is empty. Of the 200 heaviest queries on `cire-db-dev` in the week to
2026-09-10, DDL was 89% of rows written and 99.7% of rows read.

*Measured 2026-09-10 — `bunx wrangler d1 insights cire-db-dev --time-period=7d --sort-by=writes`, and the same with `--sort-by=reads`.*

With 291 rows in `sqlite_master` (`SELECT count(*) FROM sqlite_master`), one
`DROP COLUMN` on `tasks` or `guests` writes 226 rows, plus one per row of the table.

*Measured 2027-01-01 — Miniflare D1 over the live chain: `rows_written` of the
drop on each table at 0, 500 and 5,000 rows (226, 726 and 5,226).*

No job rebuilds a database from zero. The dev stacks migrate each dev database
forward, as production does, and import a seed only when its file changes. A
new investigation stage's database replays the squashed baseline once; a
rebuilt `cire-db-dev` would replay the chain dev and production ran,
`cire/db/migrations-archive/long-lived/` (311 schema writes), which the guard
below does not price ([[dev-environment]]).

**The number to watch is per-deploy, not per-day.** Any job that rebuilds a
database from zero costs rows in proportion to the *number of migrations*, not
the amount of data, and that number only grows. Before adding one, work out its
cost against 100K/day. `scripts/guard-d1-migration-cost.ts` works the cire chain
out on every pull request — replaying it offline into an in-memory SQLite and
failing when the estimate passes the budget in
`scripts/d1-migration-cost-budgets.txt`. The chain is **239 schema writes**,
the baseline squashed on 2026-12-30 and the migrations since, against a line of
250; priced at 27 rows each that is about 6,453 written and roughly 15 replays a
day, but the price per schema write is only pinned to about 22–27, so read the
row figure as indicative and the schema-write count as exact. When the chain reaches the
line, a squash brings it back to its baseline, one write per table, index and
trigger (`cire/db/README.md`).
Method, calibration and how to re-baseline: [[bundle-size-guards]], which also
sets out why the "89% / 11%" split above cannot be read as a share of one
rebuild.
*Measured 2027-01-01 — `bun run scripts/guard-d1-migration-cost.ts --all`.*

**Seating plan copies have a daily ceiling.** One copy of a seating plan writes
the plan, up to 100 tables and a seat for every guest seated in it, and D1
bills a row written for each row and each index entry it enters (the D1
pricing page above): four for a table or a seat. A copy of a full plan for a
1,000-guest event is therefore about 4,400 rows written. Each wedding copies at
most 3,000 tables and seats a UTC day (`MAX_COPIED_ROWS_PER_DAY` in
`cire/api/src/schemas/seating.ts`), counted in D1 (`seating_copy_budget`) and
checked in the copy's own INSERT, so one wedding's copies write at most about
12,000 rows a day, whichever isolate serves them; deleting a plan removes only
rows that were written first ([[cire-seating]]).

**Seating writes have a daily ceiling.** Arranging a room saves the
room, tables and features that moved in one batch: at most the room, 100
tables and 20 features, 121 rows, and no index covers a position or size
column, so each is one row written. A room change moves every placed table and
feature, so it is the batch that reaches that bound. Seating guests writes
more a request: a seats batch moves up to 100 guests, a table put back seats
up to 100, and a chair-count change renumbers every guest at the table. The
layout limiter allows each person 120 writes a minute
(`defaultSeatingLayoutLimiter` in `cire/api/src/app.ts`), on every seat and
table write: the layout batch, features, table adds, edits, reorders and
deletes, and every seat, one guest or a batch. It is each isolate's own, so it
bounds a burst, not a day. The day is bounded per wedding
(`MAX_LAYOUT_ROWS_PER_DAY` in `cire/api/src/schemas/seating.ts`, counted in D1
in `seating_layout_budget`): every request of the layout group is charged what
D1 bills for the most it can write (`cire/api/src/services/seating-budget.ts`)
— one row a moved table, feature or room, or a table named in a reorder; four for a
table, feature or cascaded seat made or deleted (the row and its three index
entries, the D1 pricing page above); five for a seat, each guest of a seats
batch or of a table put back, and each guest a chair-count change renumbers
(their row, its three index entries, and the chair cleared first); one for the
count's own row — landed or refused, and refused 409 past 20,000, writing
nothing. So a seat costs 5, a seats batch of 100 guests 501, a table put back
with 100 guests 505, a chair-count change at a full 100-chair table 502, and a
reorder of 100 tables 101. The limiter alone would let one person spend
120 × 505 = 60,600 a minute, but the ceiling is checked inside each request's
own batch, so one wedding's seating writes at most about 20,000 billed rows a
day, a fifth of Workers Free's 100,000, whichever isolates serve it; the first
charge of a day adds the count's two index entries, an event's first table
writes its plan (4) uncharged, and the delete of earlier days' counts (3 a
row) is charged to nobody. The ceiling is about 160 room changes on a full
plan, 4,000 seats, or 39 full seats batches. A chair-count change that would
send guests back to Not seated is refused 409 `capacity_below_seated` and
charged 2; the same change sent again with `unseat` is charged 2 again, then
five a guest, so the pair pays the first step twice. Reads: the layout save
reads about four rows a named row: its guard, each row at its old place or its
new one, once inside the charge, then the writes' own lookups — about 480 for
a full 121-row save. The guard does not run for a wedding past the ceiling,
whose requests read only their gates and the count's row and are bounded by
the limiter alone. Choosing and renaming a plan sit outside both the limiter
and the ceiling ([[cire-seating]]).

*Unverified — reads computed from the statements, not measured: the guard and the writes each walk the `json_each` lists and seek each row, `2 × (1 + 2N + 2M)` for N tables and M features.*

**Every osn-api token refresh writes about eight more rows.** A refresh inserts
one `rotated_sessions` record in the batch that inserts the new session
([[sessions]]): the row, its primary-key index and its two secondary indexes,
about 4 rows written. The 6-hourly cron deletes the record once it expires,
30 days later, about 4 more. A sweep run deletes chunks of 500
(`ROTATED_SESSION_SWEEP_CHUNK` in `osn/api/src/services/auth/constants.ts`), at
most the tier's chunk count (`OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS`, read by
`rotatedSweepMaxChunks` in `tokens.ts`). Dev leaves it unset, so 6 chunks:
3,000 records and about 12,000 rows written a run, 6 of the 50 D1 queries
every sweep of the cron's tick shares (below). Staging and production set 100: 50,000 records a
run, 100 statements, inside Workers Paid's 1,000 queries per invocation, which
keeps up with about 2,000 people signed in eight hours a day. On dev's 100,000
rows a day, eight rows a refresh is about 12,500 refreshes a day, shared with
everything else on the dev account. Dev's four runs a day delete at most 12,000
records, a little fewer than that: if dev ever ran at its whole row allowance on
refreshes alone, the table would grow by about 500 records a day. On a tier with
more calls to spend, raising `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` is the way
out; dev has none to spare. A run that ends on a full chunk logs
`auth.session.rotated_sweep ended on a full chunk`; watch for it in Workers Logs.

*Counted from the schema (`osn/db/src/schema/index.ts`, `rotatedSessions`) and the pricing page's rule that each index entry is a row written, on 2026-10-27, and dev's 6 chunks from `ROTATED_SESSION_SWEEP_MAX_CHUNKS` in `osn/api/src/services/auth/constants.ts` on 2026-12-31; not measured.*

**The osn-api 6-hourly cron shares one invocation.** Its sweeps (`osn/api/src/index.ts` `scheduled`) all count against the same queries-per-invocation ceiling: 50 on Workers Free (dev), 1,000 on Workers Paid. Each sweep's first query runs even when it finds nothing:

| Sweep | D1 calls a run |
|---|---|
| Deletion fan-out (`runFanOutRetrySweep`) | 2 reads (the jobs due, with what each app is sent, and each app's oldest unfinished job), 1 key publish (one batch) when the isolate's key is new or due for replacement, made at the start of every run whose deletion app settings parse, whatever it finds, and, when the run calls an app, 1 read checking the key is still served, shared by the calls in each 30 seconds (C below; 1 on dev, whose at most 4 jobs run at once, each app timing out at 10 s; a key found left out costs 1 more publish and 1 more read), plus per job: on its first pass its claim, which also marks every app the tier does not run as skipped, then one mark per app with an address, the last of them replaced by the failure stamp when any app does not finish. Dev and production give two apps an address (Zap and cire) and declare the other absent (Pulse), so at most 3 per job. At most `OSN_DELETION_FANOUT_MAX_JOBS` jobs (unset: 4) |
| Hard delete (`runHardDeleteSweep`) | 1 read, plus 2 per account (its claim and its batch; the batch's first statement reads each owned organisation's successor and address for the emails, at no extra call), plus 1 per account whose hard delete fails (the stamp), at most `OSN_DELETION_FANOUT_MAX_JOBS` accounts (unset: 4). A pass stops after three failures in a row, so a cap or an outage costs it at most three more claims and three stamps |
| Organisation billing (`drainOrganisationBillingQueue`), after the hard delete | Each pass: 1 read, plus 1 batch when it called the billing Worker for any of its at most 8 rows (`FORGETS_PER_PASS`). Another pass runs only while the last sent all 8 and the Worker answered `ok: true` for at least one, at most P passes, `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production: 3) |
| Musubi AI forgets (`drainAiForgets`), after the billing drain | 1 read, plus 1 batch when it called the AI Worker for any of its at most 200 rows |
| Musubi support forgets (`drainSupportForgets`), after the AI forgets | 1 read, plus 1 batch when it called the support Worker for any of its at most 200 rows |
| OIDC codes (`runExpiredAuthCodeSweep`) | 1 |
| `rotated_sessions` (`runRotatedSessionSweep`) | 1 up to the tier's cap: 6 where `OSN_ROTATED_SESSION_SWEEP_MAX_CHUNKS` is unset (dev), 100 where it is set to 100 |
| `security_events`, `email_changes`, `handle_holds` (`services/retention.ts`) | 1 or 2 each |
| `organisation_invites` (`runOrganisationInviteSweep`), last: it starts once every other sweep of the run has settled | 1 |

On dev the run also calls the Musubi AI Worker's `tidy` over its binding, outside that list, so nothing waits for it ([[ai-worker#Endings]]). That is one Worker invocation of the 32 a run may start and one subrequest, and no D1 call of osn-api's: the batch and the one to five updates it sends count in the AI Worker's own invocation, against the account's daily rows. On dev it calls the Musubi support Worker's `tidy` too, over the `SUPPORT` binding, and waits at most 10 seconds for it: one more invocation of the 32 and one more subrequest, with every D1 call in the support Worker's own invocation ([[support#Who calls it]]). The queued support forgets are at most three more of each: one `forget`, and its two halves when that fails.

A quiet run costs 12 calls, 13 in an isolate whose key is new or due for replacement. With F fan-out jobs due, H accounts hard-deleted and C key checks, the worst case on dev and production is 22 + 2P + C + 3F + 2H calls, plus 1 per failed hard delete (at most 3) and 2 when the key is found left out; with the rotated-session cap at 100 it is 116 + 2P + C + 3F + 2H, two fewer where nothing queues a Musubi AI or a Musubi support forget, as on production, which reads both empty tables and writes neither. Dev leaves `OSN_DELETION_FANOUT_MAX_JOBS` and `OSN_BILLING_FORGET_MAX_PASSES` unset, so F and H are at most 4, P is 1 and C is 1: 22 + 2 + 1 + 12 + 8 + 3 = 48 of its 50, 50 with a key replaced, so dev has no headroom left. The invite sweep runs last for that reason: a run that would pass 50 fails only that sweep, which deletes nothing that run and catches up on the next; expired invites are refused whether or not they are deleted. Production sets 50 jobs and 3 passes, inside Workers Paid's 1,000: 50 jobs, 4 at a time, each up to 10 s, is about 130 s of fan-out and C about 5, so 114 + 6 + 5 + 150 + 100 + 3 = 378. Each job's fan-out also makes one external subrequest per app with an address (Zap and cire on dev and production, where Pulse has no API), each hard-deleted account at most two more to the mail provider (its own `account-deleted` email, and one batch of up to 100 ownership notices; a transport with no batch send sends at most 10 notices one by one instead), and the billing drain at most 8 `forget` calls a pass to the billing Worker over the `BILLING` service binding: on dev, one pass, at most 2F + 2H + 8 = 24 of Workers Free's 50, and 32 with the AI and the support Workers' `tidy` and at most three `forget` calls to each. The 8 to the billing Worker, those 8 and the run itself make 17 of the 32 Worker invocations; on production, at most 24 `forget` calls, inside the 32 Worker invocations one request may make over service bindings ([service bindings limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) — re-verify), which is why `OSN_BILLING_FORGET_MAX_PASSES` stops at 3. Each of those sends gives up after 10 seconds, so a slow provider costs a pass at most 10 seconds an account.

*Counted from the code on 2026-11-25 (`osn/api/src/services/account-erasure.ts`, `osn/api/src/lib/outbound-arc.ts`, `osn/api/src/index.ts` `scheduled`), for the billing drain on 2026-12-09 (`osn/api/src/services/organisation-billing.ts`), for the invite sweep on 2026-12-10 (`osn/api/src/services/retention.ts`, `maxChunks: 1`), and for the support forgets and the rotated sessions' 6 chunks on 2026-12-31 (`osn/api/src/services/support-forgets.ts`), a batch as one call. `osn/api/tests/d1/cron-budget.test.ts` runs dev's cron with its sweeps at their caps on Miniflare's D1, where it makes exactly the 48 calls, and the 50 when the run finds its key gone and writes another; production's figures are not measured. `osn/api/tests/services/d1-param-counts.test.ts` pins the drain's read, delete and stamp at one statement each, and `osn/api/tests/d1/scheduled-deletion-sweeps.test.ts` the passes one cron run makes. `osn/api/tests/services/deletion-fanout.test.ts` ("reads each job once…") pins the fan-out's three writes a job on a deployed tier, and `osn/api/tests/lib/outbound-arc.test.ts` ("four first calls at once share one write", "checks once for the calls within thirty seconds") the single publish and the shared check. D1 counts a batch as one query against the ceiling (the D1 limits page).*

**Every osn-api isolate writes its outbound ARC key.** Each isolate writes its key after its first request, whatever the route, and a replacement every two hours it lives ([[arc-tokens#osn-api as issuer — published outbound keys]]): one batch, about 3 rows written (the row and its two index entries), plus the delete of rows a day past expiry. On dev's 100,000 rows a day that is about 33,000 isolate starts. The served check before a call signs reads at most 1,001 rows of the expiry index and the key's own row by its primary key, at most once every 30 seconds an isolate.

**An app's ask for one key is at most one primary-key read.** `GET /.well-known/arc-jwks.json?kid=` requires `kid` (bare requests return `422`; there is no whole-list endpoint) and reads one key down the primary key's index: 2 rows read for a key that is there, 1 for one that is not, with a thousand keys published. A kid osn-api verifies is read at most once a minute per isolate however often it is asked, and an ask no osn-api could have minted a kid for reads nothing. A kid osn-api cannot verify reads on every ask whose key is not held, under 30 a minute per app zone in each Cloudflare location and per address ([[rate-limiting]]); a key it finds is held, an absence never. So the asks read at most about 2 rows per request that reaches them: on dev, whose account serves 100,000 Worker requests a day across every Worker, at most about 200,000 rows. None calls the coordination store.

*Measured 2026-11-26 — `bun run --cwd osn/api test:d1`: `keyById` in `e2e-artifacts/osn-api-workerd/results.json`, `meta.rows_read` of the read on Miniflare's D1 with 1,000 keys seeded, and its query plan, `SEARCH arc_outbound_keys USING INDEX sqlite_autoindex_arc_outbound_keys_1 (key_id>? AND key_id<?)`.*

**The daily cire cron shares one invocation.** Its jobs (`cire/api/src/index.ts` `scheduled`) all count against the same queries-per-invocation ceiling: 50 on Workers Free (dev), 1,000 on Workers Paid. A quiet day makes 16 D1 calls (one of them, on every tier, deletes the earlier days' counts of vendor invites; two, on every tier, count the upgrade refunds waiting for a person and the refunded upgrades whose wedding still has the tier; one, on every tier, deletes finished upgrade refund records last changed more than seven years ago, at most 500 a run ([[retention]]); 3 are the vendor claim sweep's reads), and the busiest at most 46 on dev and 731 on production (counted below). The vendor claim sweep (`cire/api/src/services/claim-review.ts`) makes its 3 reads, one claim for its hand-offs, two reads per hand-off that its claim stands (one before the chat is made, one before the first message), one such read per email it sends in place of a hand-off or owes, one write per hand-off, one more for each hand-off whose own write fails, one write, however many, for the enquiries whose sender has no seat that may read enquiries or no profile, at most 5 writes for enquiries it sends as email, however many (two claims, one clear, one give-up, one move to the back), one write, however many, for emails the mail service refused, and one batch that counts what is left when it fills a cap. Each read of enquiries takes up to 20 rows past its cap (`READ_PAST_CAP`), which adds no call: those past the cap are neither sent nor asked about. `ENQUIRY_HANDOFFS_PER_RUN` caps the hand-offs and `ENQUIRY_OWED_EMAILS_PER_RUN` the owed emails: 20 and 10 on production, 10 and 5 where they are not set, as on dev. At production's caps that is at most 101: the 3 reads, the claim, 4 for each of 20 hand-offs, 1 for each of 10 owed emails, the 5 writes, the 1 for enquiries left without a sender and the count. At the unset caps it is 56, more than all of dev's 50, so a tier on Workers Free that has a Zap origin and a mail key needs lower caps; dev has neither, so it makes none of those calls. The record of an email about to go (`vendor_enquiry_sends`) is one more statement in the batch that stores each chat it opens, and one in the batch of each of the two claims, so it adds no call. Each enquiry it hands over takes 2 zap-api calls and at most 1 Resend call, the vendor's email. A run with any enquiry to hand over first makes one osn-api call for the senders' profiles. With `VENDOR_BILLING_ENFORCED` on it also makes up to 25 billing calls on production (one per organisation: the cap of 20 and the 5 enquiries considered beside it, whose sender has no seat that may read enquiries), inside the 32 Worker invocations a run may start, and one osn-api lookup, an enquiry it sends as email takes 1 Resend call and no zap-api call, and up to 10 owed emails go again, so a run on production makes at most 30 Resend calls about enquiries, and 15 at the unset caps. The purge of soft-deleted weddings adds one batch of 2 reads, plus one batch per wedding, of 7 statements, one more where the Musubi AI Worker is expected ([[ai-worker#The two queues]]) and one more where the Musubi support Worker is ([[support#The two queues]]), so 9 on dev. This paragraph counts a batch as one query, as the note on `MAX_PURGES_PER_RUN` does, so those two add nothing to it. The purge is capped at `MAX_PURGES_PER_RUN` = 3 (`cire/api/src/services/maintenance-sweeps.ts`); a purged wedding with a Standard Stripe account of its own, or one it retired that cire still holds, adds one read and, for each account nothing else holds, one subrequest to Stripe to hand it back, at most `PURGE_HAND_BACKS` = 2 a wedding, so at most 6 Stripe calls a run. Before the purge the run makes one R2 `head` of `sweep/stop` in `cire-deletion-records`, and skips the purge while it stands ([[backup-dr#cire-api, after a restore of cire-db]]); a replay's hold on a wedding rides the purge's existing reads, so the purge's D1 count is unchanged. Where the Musubi support Worker is expected, a run that purged a wedding makes one call to it at the end. The RSVP digest makes the same `head` once more before its first read, on a run that has osn-api and Resend to send with, and does nothing else while the stop stands. The purge's rows written are the cascade of each wedding it deletes — mostly rows the 1-year guest sweep would delete anyway (measured below). The two R2 orphan reconcilers each list at most 1,000 objects in at most 3 `list()` calls a run (`ASSET_LIST_LIMITS` in `cire/api/src/services/asset-reconcile.ts`, `SHEET_LIST_LIMITS` in `cire/api/src/services/sheet-reconcile.ts`), resuming where the last run stopped, and make no D1 call when nothing they listed is old enough to delete. Otherwise `cire-assets` makes one read, of every key its three tables hold, and `cire-sheets` two: one row of `imports`, then one lookup of the keys it listed, sent as one bound parameter of about 65 KB at most. D1 still scans `imports` for that lookup, since no index covers the key columns, and returns one row: the table's row count, for the hold on a halving of rows, and the matching rows' keys as one JSON value, both from that one scan. The run settles no upgrade: the billing Worker's queue does that ([[cire-upgrades#Settling a purchase the billing Worker holds]]).

**The daily run spends at most 30 of the mail service's day on enquiries.** Resend's Free plan, on which every email of ours shares one account, allows 100 emails a day ([[cire-guest-comms]]) and 3,000 a month, and a team 10 requests a second ([[change-notices]]); a paid plan has no daily limit (the provider's account quotas page, `resend.com/docs/knowledge-base/account-quotas-and-limits`). Production's caps are 20 hand-offs and 10 owed emails, each at most one email: 20 + 10 = 30, which is 30% of a day and, over 31 days, 930 of the month's 3,000. The other 70 a day are for sign-in codes, security notices, RSVP digests, owner notices, guest emails, enquiry emails sent as a couple writes, and the operator's reminder. Emails to vendors start at least 200 ms apart (`ENQUIRY_EMAIL_PAUSE_MS` in `cire/api/src/index.ts`), so the run starts at most 5 a second, half of the team's 10. Raise the caps when the plan changes: `perRunCap` takes a whole number from 1 to 100, in digits, and logs a warning and keeps the default for anything else.

**A new vendor enquiry adds one D1 call for its limit.** `POST …/enquiries` (`cire/api/src/routes/organiser-enquiries.ts`) reads the limits, the wedding's and those across the weddings its sender made and still has a seat on, in one statement beside the listing, the wedding and any enquiry already stored, all four at once. The batch that stores the enquiry holds two more statements, one that deletes the wedding's records that limit nothing any more and one that writes the new record, and the batch that stores its chat holds one more, so those add no call. An email the mail service refuses adds one write (`cire/api/src/services/enquiry-limit.ts`).

**One purge writes about 2,100 rows.** Hard-deleting dev's sample wedding — 200 households, 495 guests, 1,136 guest-event rows and 168 replies among 2,096 rows in 22 tables — wrote **2,096 rows**, one for each row the cascade deleted, and read 9,346, in 19 ms of SQL time. The six reads in the same batch (four of R2 keys, two of Stripe account ids) write nothing. That is about 4 rows written per guest. A whole daily run over the same data made **10 queries**, and 11 with the wedding to purge, with no Stripe key, mail or R2 bucket bound; in that run the purge is one query for its candidate reads and one per wedding for its batch. The counts of upgrade refunds waiting for a person and of refunded upgrades that still hold their tier, which that run did not make, add one each, as does the clearing of declined replies' dietary needs (one batch of 3 writes, which scan the replies and write only the rows still to clear). A wedding with a Standard Stripe account to hand back adds one read.

So the purge at its cap of 3 spends at most 1 + 2 × 3 = 7 queries and writes about 3 × 2,100 = 6,300 rows, 6% of dev's 100,000 a day. On dev, which mails guests alone, so no RSVP digest, and has no Zap origin, so no enquiry hand-off, the busiest bounded day is at most the measured 10, 2 for the two counts of upgrades that need a person, 1 for the declined replies, 1 for the realtime budget's old days, the reconcilers' 3, 6 more for the purge, 12 more for the chunked sweeps (below), 8 more for the retention sweep on a day it deletes guest data, 1 for the refund record sweep, 1 for the earlier days' counts of vendor invites, and 1 for the count when ten or more enquiries wait: 46 of the 50. Production's ceiling is 1,000 and it has no daily row cap. The cap stays at 3, which leaves 4 queries of headroom on dev; on rows alone it could be far higher.

*Measured 2026-12-01 — with the dev account's credentials and no wrangler config: `wrangler d1 export cire-db-dev --remote`; then one `wrangler d1 execute cire-db-dev --remote --json --command "…"` that soft-deletes `wed_bootstrap` 8 days back and runs `purgeOne`'s 7-statement batch with its parameters filled in, reading `meta.rows_written`, `rows_read` and `duration` of the DELETE, which `wrangler d1 insights cire-db-dev --time-period=1d --sort-by=writes` lists with the same three figures; then, with no Deploy run in progress, since a restore discards every write made after its bookmark, a deploy's migrations included, `wrangler d1 time-travel restore cire-db-dev --bookmark=<the bookmark from time-travel info before>`, after which a second export matched the first byte for byte. Miniflare's D1, loaded with that export, gave the same 2,096 and 9,346 for the real `maintenanceSweeps.purgeDeletedWeddings`; the query counts are from a throwaway script, not kept, that wrapped the D1 binding in a counter and ran `scheduled` (the `0 4 * * *` branch) on Miniflare over the export, counting each `run`, `all` and `raw` as one query and each `batch` as one.*

**Seven of the daily sweeps delete in chunks.** Six of them (expired guest sessions, expired organiser sessions, expired vendor claims, stale import previews, RSVP change rows past 90 days and earlier days' realtime budget) each go 500 rows a statement, until a chunk comes back short or the run reaches its cap (`sweepInChunks` in `cire/api/src/services/chunked-sweep.ts`, [[retention#Sweeper design contract]]). A usual night is one statement a sweep. The cap for those six is 3 chunks on every tier but production, 1,500 rows a table and 18 statements in all, and 100 on production, 50,000 rows a table and 600 statements. The seventh, finished refund records seven years past their last change, takes one chunk of 500 a run on every tier. A run that ends on a full chunk logs `scheduled sweep hit its per-run cap` with the sweep's name, and the next night takes the rest. D1 counts one row written for each row deleted. `vendor_claims` and `imports` have no index on the date they are swept by, so there each chunk reads from the start of the table to its 500th due row.

With every job at its own cap, the daily run makes at most 46 D1 calls of dev's 50 and 731 of production's 1,000. Production's run also makes about 124 R2 calls, which are subrequests and not D1 queries: 100 deletes of preview sheets, one a chunk, 6 for the purge, 2 checks of `sweep/stop` and 8 for each reconciler, and one more for each 1,000 sheet keys the retention sweep deletes.

*Measured 2026-12-25 — a throwaway test, not kept, that wrapped the D1 binding in a counter and ran `scheduled` (the `0 4 * * *` branch) on Miniflare, a `batch` as one call, with stand-in R2 buckets that counted their calls: 14 D1 calls with nothing due; 37 as `dev` with 1,600 rows due in each of the six tables, one wedding past its guest-data year, four to purge and one old object in each bucket; 619 as `production` with 50,100 rows due in each, 600 of them the sweeps', and 101 R2 deletes.*

*Counted from the code on 2026-12-25, and on 2026-12-30 for the one call each of the refund record sweep and the vendor invite count sweep, which the measured figures above do not include: the rest of the 46 (3 more for retention, 3 for purged weddings with a Stripe account, 1 for the count of enquiries left waiting, 1 for the refund record sweep, 1 for the vendor invite count sweep), the rest of the 731 (the first 6, 98 more for vendor claim hand-offs and emails, 6 for the RSVP digest, 1 for the refund record sweep, 1 for the vendor invite count sweep), and the 124. The 98 are the claim, 2 reads and 2 writes for each of 20 hand-offs, 1 read for each of 10 owed emails, 5 for the emails together (the claim, the clear, the give-up, the move to the back and the refusals), 1 for enquiries left without a sender, and the count. `cire/api/tests/services/chunked-sweep.test.ts` pins the statements each of those six sweeps sends and production's 100 chunks, and `cire/api/tests/index.test.ts` that each of the six gets its tier's cap.*

**The retired-account hand-back runs apart from the daily run.** cire-api's second trigger (`30 * * * *`) at 04:30 UTC runs `maintenanceSweeps.handBackRetiredAccounts`, where Stripe OAuth is set up, where the Musubi AI Worker is expected, `drainAiEndings` ([[ai-worker#The two queues]]), and, where the Musubi support Worker is, `drainSupportForgets` ([[support#The two queues]]). Dev runs all three. This run is counted with every statement of a batch singly, unlike the daily run above. The hand-back: 1 read of the accounts due, then for each of at most `HAND_BACKS_PER_RUN` = 3 a re-check, a deauthorize call and either a 2-statement release batch with a read for a connect that landed meanwhile (and, when one did, an account read and, when Stripe refuses cire the account, another 2-statement clear), or, when Stripe refuses the deauthorize, an account read and either the release or a 1-statement write of `last_hand_back_at`; and at most once a run a control read and its Stripe call. At most 20 D1 statements and 7 Stripe subrequests (`cire/api/src/services/maintenance-sweeps.ts`). The endings: at most 5 passes (`ENDING_PASSES`) of at most 200 rows (`ENDINGS_PER_PASS`). A pass is 1 R2 `head` of `sweep/stop`, 1 read, 1 call to the AI Worker, 2 more when that one fails, and a batch of at most 2 statements. So a run is at most 15 D1 statements and 15 calls. The support forgets: at most 2 passes (`FORGET_PASSES`) of at most 200 rows (`FORGETS_PER_PASS`). A pass is 1 `head` of the same stop, 1 read, at most 6 calls to the support Worker (one for the people and one for the weddings, and two halves of each that fails), and a batch of at most 3 statements: at most 8 statements and 12 calls a run. Together the bound is 20 + 15 + 8 = 43 of the 50 statements, none of them the daily run's; 15 + 12 calls and the run itself, 28 of the 32 Worker invocations; and 41 subrequests with the 7 `head`s, inside Workers Free's 50 external ones an invocation even if all counted there, though only the 7 to Stripe leave Cloudflare.

The costliest run a test builds sends **42 statements** and starts 28 Workers.

*Measured 2026-12-31 — `bun run --cwd cire/api test:d1`: "the whole hand-back run…" in `cire/api/tests/db/support-forgets.test.ts` counts every statement of one run on Miniflare's D1.*

*The endings' 15 statements and 15 calls: counted on 2026-12-24 by `cire/api/tests/services/ai-endings.test.ts` ("a run stops at 5 passes…"), which records every statement on bun:sqlite. Not measured on D1.*

A run that clears 1,000 endings took 7.4 ms of CPU at the median and one that clears 412 took 4.7 ms, SQLite's own work included, against the 10 ms Workers Free allows. A run stopped part way loses nothing: a row stays until its pass has deleted it, and the next run sends it again, as after a failed call.

*Measured 2026-12-24 at commit ab22a0aae — an untracked test under Bun that runs `drainAiEndings` 40 times for each size on bun:sqlite, on a Mac whose load average was about 35. The slowest runs took 14.7 and 17.6 ms. Not measured on workerd or on dev.*

*Counted from the code, every statement singly: the hand-back on 2026-11-27, the endings on 2026-12-24, the support forgets on 2026-12-31 (`cire/api/tests/services/support-forgets.test.ts`, "stops at 2 passes…", holds their 8 and 12).*

**The hourly run of waiting guest emails is small.** At any other hour that trigger runs `savedAddressMail.drain` ([[cire-guest-comms#An email that waits]]). With nothing waiting it makes 2 D1 calls: one that takes the alerts not yet delivered, where the operator's channel is set up, and one batch that drops what went or is too old and reads what is due. Each alert sent again adds 1 call. Each of at most 2 emails adds at most 5 calls (take the row, plan, claim and count, record what came of it, and drop the row or leave it for the next day; one that finds no seat makes 4: take, plan, drop, and a read of whether the row still waits), and 2 more where the day's first alert goes: at most 16 calls, and 1 more for each alert sent again, and 4 Resend subrequests. The due rows are found by an index and all of them are read, so the read grows with what is due and not with the table.

*Counted from the code on 2026-12-25 (`cire/api/src/services/saved-address-mail.ts`, `guest-comms.ts`, `cire/api/src/lib/guest-mail-alert.ts`), a batch as one call. "Q7e" in `cire/api/tests/services/guest-mail-waiting.test.ts` pins the index.*

**The billing Worker's 15-minute cron shares one invocation.** `runCron` (`shared/billing-worker/src/cron.ts`, `CRON_LIMITS`) reconciles at most 2 subscriptions, sweeps at most 3 customers and prunes at most 100 webhook claims, in that order. That is at most 1 + 2 × 9 + 1 + 3 × 4 + 1 = **33 of the 50 queries**, and **49** when both reconciled customers' leases stay busy through all seven polls ([[billing#Cron costs]]), and at most 4 Stripe subrequests (2 for each row reconciled). A webhook write landing on a customer while its row decides adds 5 more; a query past the 50th fails, and that step logs it and leaves the rest to the next run. The prune writes up to 3 rows a claim, so 300 a run at most, and only as many as the webhook events received 30 days before. It runs 96 times a day on dev and on production, which takes the same limits ([[billing-worker#Cron]]).

*Measured 2026-12-05 — `bunx --bun vitest run tests/cron.test.ts` in `shared/billing-worker`, which counts every statement one run makes on bun:sqlite over a database that fills each limit, with no lease busy, one and two.*

**The billing Worker's purchases run is an invocation of its own.** The cron's last step drops a tick on the tick queue, and the Worker's `queue` handler runs `reconcilePurchases` once a batch (`shared/billing-worker/src/purchase-queue.ts`, `PURCHASE_LIMITS`): it checks at most 12 due purchases and sends at most 20 waiting changes again. That is at most 1 + 2 × 12 + 1 = **26 of the 50 queries** (one claim of the due purchases, at most two writes each, one claim of the changes to send again), at most **36 Stripe subrequests** of the 50 external (a refund listing, a refund create and a second listing for each purchase) and at most **13 queue sends** of the 1,000 to Cloudflare's services (one for each checked purchase whose status moves, one batch for the re-send). The cron run gains one queue send and no query. Selling nothing, the run touches no table and sends nothing. The production Worker declares no tick queue until wedding upgrades go live, so it runs no purchases run ([[billing-worker#The tick]]).

*Measured 2026-12-10 — `bunx --bun vitest run tests/purchase-queue.test.ts` in `shared/billing-worker` ("T8"), which counts every statement, Stripe call and queue send of one run over a database holding 13 due refunds, each taking its longest path, and 21 waiting changes.*

The run's CPU time against Free's 10 ms an invocation is not measured: it parses up to 36 Stripe answers, and its claims have already pushed back the next check of every claimed purchase when an overrun stops it. Read the queue invocations' `cpuTime` in Workers Logs after the first dev deploy and record it here; lower `PURCHASE_LIMITS.check` only if it comes near 10 ms.

*Unverified — no tick run has been deployed yet; the figure comes from Workers Logs after the first dev deploy.*

**cire-api's purchase-change run is an invocation of its own.** Its `queue` handler settles at most four messages (`eventsConsumer.batchSize` in `cire/infra/src/declaration.ts`), against two limits: the same 50 queries, and 32 Worker invocations, of which the run is one and each call to the billing Worker another. The table counts every statement a batch holds; D1 counts a batch as one query, so a real run has more room than it shows:

| What the four messages are | Queries | Worker invocations |
|---|---|---|
| Payments that upgrade the wedding | 16 | 9 |
| Payments it cannot grant, claimed for refund | 16 | 13 |
| Refunds that landed, each mailing the wedding's two owners | 28 | 9 |
| Refunds that failed | 12 | 9 |
| Refunds a person made | 16 | 9 |
| Checkouts that expired | 8 | 5 |
| A refund that fails while it is acknowledged, then lands, its email refused | 44 | 17 |
| Every write lost to another settle, three rounds each | **48** | 13 |
| Every acknowledgement overtaken, three rounds each | 36 | **25** |

At worst a message costs 12 queries and 6 calls, so five messages would pass the first limit, and six the second. Workers Paid raises only the first, so there the second sets the batch. Each refund mail is also two external subrequests (osn-api's address lookup and Resend), so eight a batch.

*Measured 2026-12-17 — `bun test tests/index.test.ts -t "purchase-change queue"` in `cire/api`, which counts every statement one batch of four sends to Miniflare's D1 and every call to a stand-in billing Worker, for each row of the table.*

Its CPU time depends most on whether the isolate is new:

| One run | CPU, the first run of a fresh isolate, median (range) | CPU, later runs, median (most) |
|---|---|---|
| One message nobody can read | 5 ms (4 to 6) | 1 ms (1) |
| One upgrade | 10 ms (9 to 12) | 2 ms (5) |
| Two upgrades | 12 ms (11 to 18) | 3 ms (6) |
| Three upgrades | 14 ms (13 to 15) | 4 ms (9) |
| Four upgrades | 16 ms (15 to 18) | 5 ms (8) |

*Measured 2026-12-17 — `bun cire/api/tests/workerd/upgrade-queue.measure.ts`, run twice: the bundle the dev `cire-api` deploys, on workerd over Miniflare's D1, with a stand-in billing Worker that answers `paid` at once (Apple M2 Pro, 7 isolates a row and 15 later runs in each). The method and its limits are those of the guest send's table below: V8's profile of cire-api alone, without D1's SQLite or the billing Worker, and a scale, not a bill.*

Workers Free allows 10 ms, lets an isolate pass it now and then, and ends the runs of a Worker that keeps passing it. The messages an ended run had not acknowledged come back after a minute, up to five times, and settling one again completes what the first run began, all but an owners' email it had already claimed ([[cire-upgrades#Settling a purchase the billing Worker holds]]). Only dev is on Workers Free, and only dev has the queue.

*Unverified — no purchase change has reached a deployed `cire-api`. Its CPU time there is `cloudflare.cpu_time_ms` on the root span of the `queue` run's trace; dev writes no invocation log. A message with an unknown reference costs one read and one call, so it gives the least a run can cost; the figure to record here comes from four paid purchases in one batch, once purchases start through the Worker.*

**An upgrade's start and its return poll each settle inside the request.** A start can settle the wedding's open purchase once before it opens a page, and a poll settles a pending purchase before it answers ([[cire-upgrades#Buying through the billing Worker]]). Each is one invocation, against the same 50 queries and 32 Worker invocations. The most each can send, every statement of a batch counted on its own and the access gate included, is:

| Request | Statements | Calls to the billing Worker |
|---|---|---|
| `POST /upgrade/session` | 17 | 9 |
| `GET /upgrade/purchases/:id` | 15 | 6 |

The two columns peak on different paths. A start sends 17 statements where a reused page is refused, the settle's writes never land and a replacement page opens; it makes 9 calls where the settle's three acknowledgements are all overtaken before the replacement. A poll sends 15 where the settle's third grant lands and the poll reads the row again; it makes 6 calls where the three acknowledgements are overtaken. A start's batch holds at most two statements: the insert, and the close of the row the Worker replaced.

*Measured 2026-12-17 — `bun test tests/routes/upgrade.test.ts -t "32\."` in `cire/api`, which records every statement the app sends to its database and every call to a stand-in billing Worker on each of those paths, and fails above 50 or 32.*

Neither request's CPU time is measured: read the `cpuTime` of `POST /upgrade/session` and `GET /upgrade/purchases/:id` in Workers Logs after the first dev deploy and record it here.

*Unverified — no start through the billing Worker has run on dev yet.*

**One erasure call from osn-api is one cire-api invocation.** `POST /internal/account-deleted` makes at most 1 read of the weddings the person owns, 1 statement ending the person's organiser sessions, 3 statements for each of at most `MAX_OWNED_WEDDINGS_PER_CALL` = 3 of them, and the 22-statement account batch on the call that finishes: 33 of the 50, counting every statement singly (`cire/api/src/services/account-erasure.ts`). Where the Musubi AI Worker is expected, as on dev, each wedding's batch and the account's queue the end of the seats' loans with one statement more, so a call takes at most `MAX_OWNED_WEDDINGS_PER_CALL_WITH_AI` = 2 weddings: 33 again. Where the Musubi support Worker is expected, as on dev, the account's batch queues the person's tickets to be deleted with one statement more: 34, with or without the AI Worker. A wedding whose payout account holder the call takes, with another owner left, adds the owners' email in the same invocation: the owners' read and the email budget's 2-statement batch, and 2 subrequests (osn-api's address lookup and Resend). At the cap that is 42 of the 50 (39 where the AI Worker is expected), one more where the support Worker is (43 and 40), and 6 subrequests, 7 when the isolate has yet to fetch osn-api's ARC key. A person who owns more weddings takes one more call per three (per two where the AI Worker is expected), and one with more than 200 seats below owner one more call per 200 (`MAX_LOWER_SEATS_PER_CALL`), since osn-api calls again on its next pass, six hours later, for as many passes as it takes ([[account-deletion#Fan-out reliability]]). The call's deletion record adds two R2 writes to the bucket bound as `DELETION_RECORDS`, the record before the erasure and its outcome after, and a third when the outcome's write is tried again ([[backup-dr#Deletion records outside the databases]]). Each email to a wedding's remaining owners adds two R2 calls to the same bucket, a read of its mark before the send and a write after, and a second read when the first fails: 6 at the cap, 9 when every first read fails. When the mark already holds every owner, the notice makes only the owners' read, 1 statement, and no lookup, budget or send. R2 calls count against the 1,000 subrequests to Cloudflare services, not the 50 external. Where the support Worker is expected, the call that finishes also asks it once, after the answer, which is one Worker invocation.

*The counts where the AI Worker is expected: the same file, on 2026-12-24; where the support Worker is, on 2026-12-31. Counted by `cire/api/tests/services/account-erasure.test.ts` ("a call at the cap stays inside the 50 D1 queries…"), which records every statement one call runs on bun:sqlite; the 33 and, by the same file's "a call at the cap that mails the owners of each wedding stays inside 42 of the 50 D1 queries", the 42 again on 2026-12-17; the 6 R2 calls and the marked notice's 1 statement read from the code (`cire/api/src/lib/owner-notice-email.ts`, `payoutHolderErased`) on 2026-12-02. Not measured on D1.*

**A host's removal of their Cire data is one cire-api invocation a call.** `DELETE /api/organiser/account` makes the organiser session's read, the read of weddings whose payout account the person holds, and the deletion preview's read (the full list of seats is read only for a refusal, which erases nothing), then one erasure call with the `host` scope: at most 1 read, 3 statements for each of 3 owned weddings and the 19-statement account batch (the account batch less its vendor-listing statement and its two guest-link statements), and 3 statements for each owner notice (the wedding's owners, the budget's two writes), one per owner seat of the account's that goes. Where the AI Worker is expected it is 4 statements for each of 2 weddings and a 20-statement batch. Where the Musubi support Worker is expected the batch has one statement more. A call takes whole weddings, at least one, and stops before the one that would bring it past `MAX_OWNER_SEATS_PER_HOST_REMOVAL` = 6 owner seats, or `MAX_OWNER_SEATS_PER_HOST_REMOVAL_WITH_SUPPORT` = 5 where the support Worker is expected, so it stays at 50 or fewer, counting every statement singly. The most one call sends, for an account whose profiles each own the same one to three weddings:

| Profiles | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Statements | 41 | 50 | 47 | 38 | 41 |
| … where the AI Worker is expected | 38 | 44 | 50 | 40 | 43 |
| … where the support Worker is expected | 42 | 42 | 36 | 39 | 42 |
| … where both are, as on dev | 39 | 45 | 38 | 41 | 44 |

With the cap at 5, three profiles that each own the same two weddings take two calls, not one. The call that finishes also asks the support Worker once, after the answer.

Its outbound calls are osn-api's verify and cire's own account lookup, sent at once, and for each notice the address lookup, the names and the send: at most 11. A person who owns more weddings is answered `not_finished` and the portal calls again with the same confirmation. `cire/api/tests/routes/organiser-account.test.ts` holds every number in the table.

*Read from the code on 2026-11-25 (`cire/api/src/routes/organiser-account.ts`, `services/account-erasure.ts`, `lib/owner-notice-email.ts`); the table counted on 2026-12-24, and its two rows with the support Worker on 2026-12-31, by `cire/api/tests/routes/organiser-account.test.ts`, which records every statement each call sends on bun:sqlite; not measured on D1.*

**A guest's removal of their links is one small invocation.** `DELETE /api/organiser/account/guest-links` makes the organiser session's read, one count of the account's links and, when there are any, one 2-statement batch (the "signed in" mark's clear, then the links' delete), with two R2 writes for its deletion record, one before the batch and one after it with the time it finished, and, on a repeat, one delete for each older record of it the Worker instance wrote, at most 50, and the same two outbound calls as the host removal; the second write deletes the record instead when another request removed the links first. Its preview makes the session's read and one read of the links. Every one of these statements, and the erasure's, reaches the links through the indexes on `osn_account_id` and `osn_profile_id`, so the rows read grow with the person's links, not with every guest's.

*Read from the code on 2026-12-05 (`cire/api/src/routes/organiser-account.ts`, `services/account-link.ts`, `services/account-removal.ts`); the index use checked on 2026-12-05 by `cire/api/tests/db/guest-account-links-index.test.ts`, which reads SQLite's query plan for each statement on bun:sqlite; not measured on D1.*

**An operator's erasure of a payout account's holder is one cire-api invocation a call.** `POST /internal/erase-cire-data` makes 1 read of the weddings the account alone owns (a refusal stops there and erases nothing), then one erasure call in the `all_but_payout` scope: 1 read of the weddings the person owns, 1 statement ending the organiser sessions, 3 statements for each of at most 3 owned weddings and the 22-statement account batch, then the read of the weddings whose seat it kept: 35 of the 50, counting every statement singly, and 35 with 2 weddings where the Musubi AI Worker is expected. Where the Musubi support Worker is expected each is one more, 36. Its outbound calls are one osn-api account lookup per profile named, at most `MAX_OPERATOR_PROFILE_IDS` = 20, four at a time, and one ask to the support Worker on the call that finishes, where it is expected; the deletion record's two R2 writes (three when the outcome's write is tried again) count against the separate limit on calls to Cloudflare's own services. A person who owns more weddings is answered `not_finished` and the operator calls again ([[dsar#Erasing a payout account's holder by email]]).

*Read from the code on 2026-12-08 (`cire/api/src/routes/internal-operator-erasure.ts`, `services/account-erasure.ts`); the call's 35 statements counted on 2026-12-24, and the 36 on 2026-12-31, by `cire/api/tests/routes/internal-operator-erasure.test.ts`, and the erasure's 33 of them by `cire/api/tests/services/account-erasure.test.ts` ("an operator's erasure … a call at the cap stays inside the 50 D1 queries"), which records every statement one call runs on bun:sqlite. Not measured on D1.*

**A guest-comms send to 1,000 addresses fits Workers Paid and not Workers Free.** `guestCommsService.send` ([[cire-guest-comms#Sending]]) is one invocation, whatever its size. It makes 1 read, 1 batch before each 100 messages (settling the batch before, claiming this one's asks, writing its log rows and counting them for the day) and 1 batch at the end: 2 + ⌈messages ÷ 100⌉ D1 calls, so 12 for 1,000 addresses. Each 100 messages is one Resend subrequest, two when it is retried.

| One send | D1 calls | Statements, counted singly | Rows read | Rows written | CPU, median | CPU, most |
|---|---|---|---|---|---|---|
| 100 asked to confirm | 3 | 7 | 7,404 | 1,703 | 10 ms | 25 ms |
| 200 asked to confirm | 4 | 12 | 14,812 | 3,404 | 12 ms | 14 ms |
| 1,000 asked to confirm | 12 | 52 | 74,081 | 17,012 | 51 ms | 59 ms |
| 100 mailed | 3 | 6 | 4,404 | 1,103 | 5 ms | 8 ms |
| 200 mailed | 4 | 10 | 8,810 | 2,204 | 8 ms | 17 ms |
| 1,000 mailed | 12 | 42 | 44,060 | 11,012 | 37 ms | 39 ms |

*Measured 2026-12-25 — `bun cire/api/tests/workerd/guest-comms-send.measure.ts`, on workerd with a stubbed Resend (Apple M2 Pro, 7 runs a row, compatibility date as cire-api's). CPU is the Worker's own, from a V8 profile, without D1's SQLite, which runs in the same process here and not on Cloudflare; a gap between samples is counted as waiting, so a short stall reads as a wait. Cloudflare's machines are not this one: read the figures as a scale, not a bill. The calls for 1,000 are also pinned by "D1 asks 1,000 unsubscribed addresses in 12 D1 calls and 10 keyed batches" in `cire/api/tests/db/d1-integration.test.ts` (`bun run --cwd cire/api test:d1`).*

- **CPU is what stops it on dev.** Workers Free allows 10 ms an invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/), re-verify): a send of 1,000 takes four to five times that, and the first send in a fresh isolate passes it at 100. A caller on dev passes `households` in slices, one request each, of 100 addresses or fewer.
- **Rows written** count each index entry: 11 for an address mailed (a log row, its key and two indexes, the settle, and the day's two counts for the mailbox, each with its key and an index) and 17 for one asked (one log row and the ask's row with its key more). The first notice or email on a later day deletes those counts. With delivery off a send still writes its log, 4 and 8. Dev's 100,000 rows a day, shared by every database on the account, is 5 sends of 1,000 asks, 9 of 1,000 emails, or 12 of asks with delivery off, so a route that calls `send` needs a limiter that counts sends with delivery off too.
- The log grows by one or two rows for each seat a send reaches, so the guest-data sweep and the purge delete that many more for each send a wedding made.

**One replay call after a restore is one invocation.** osn-api's, zap-api's and cire-api's `POST /internal/deletion-records/replay` make at most 40 D1 statements for their steps, counted singly (`REPLAY_STATEMENT_BUDGET`, `ZAP_REPLAY_STATEMENT_BUDGET`, `CIRE_REPLAY_STATEMENT_BUDGET`), and osn-api's and cire-api's at most three more for their holds, the same on both: one placing them, on every live call and on a dry run's first; one reading them, on a live run's first call; and one reading them again, on its last. cire-api's live run also signs everyone out: three statements on its first call, one of them emptying `guest_mail_waiting`, and three on its last, one read on a dry run's first. A call that is both first and last spends all of them, 43 on osn-api and 49 on cire-api, inside the 50 a Free invocation may make, so a dev drill runs. On osn-api a step that writes nothing costs nothing, and a dry run reads every account in one statement, so it ends in one call. There a profile's deletion is the dearest step, 14 statements at most, so one live call deletes at most two profiles; an account's deletion is 12, so it schedules at most three, each with its account's read. It starts an account only while that read and the account's own first step fit what is left. Two profile deletions send cire-api 2 requests, 6 with every retry, of the 50 external ones a call may make. cire-api charges each subject its whole cost before it starts and never splits one across calls: 3 for a wedding, 4 for a guest, 11 for an unsubscribe from an email to an account and 7 for one to an address, 1 for a stopped RSVP digest, 2 for a guest's unlink, 6 for a wedding's new codes, and up to 29 for an account, 30 where the Musubi AI Worker is expected. A dry run charges only its reads, 1 for any subject but an account and at most 7 for an account. Each call reads its window again: at most 700 records (`REPLAY_MAX_RECORDS`; of the records of one subject whose newest alone decides, the newest), with at most 20 listings (`REPLAY_MAX_LISTS`), three operator-list reads or writes and one `head` of the sweep stop, and on cire-api up to two writes of `operator/holds.json`: under 800 of the 1,000 subrequests to Cloudflare's services. osn-api's cron makes one more R2 call a run, the `head` of `sweep/stop`, and so does cire-api's 04:00 UTC run, before the wedding purge, and a second before the RSVP digest ([[backup-dr#Runbook: replay the deletion records after a restore]]).

*Read from the code on 2026-12-09, cire-api's costs again on 2026-12-30 and the window's bounds on 2026-12-23, and osn-api's profile deletion (`REPLAY_STEP_COST`), the requests it sends and an account's 30 on cire-api on 2026-12-29: the budgets and the cap in `osn/api/src/services/deletion-replay.ts`, `zap/api/src/services/deletionReplay.ts`, `cire/api/src/services/deletion-replay.ts` and `shared/db-utils/src/deletion-replay.ts`, and how a call spends its budget in `shared/db-utils/src/replay-engine.ts`. cire-api's bound of 49 is held on Miniflare D1 by `cire/api/tests/db/deletion-replay-entry.test.ts` (`bun run --cwd cire/api test:d1`), which counts every statement of a full first-and-last live call. Not measured on deployed D1.*

*Unverified — figures estimated from reading the code on 2026-10-01, plus both R2 reconcilers on 2026-10-02, counting a batch as one call, as D1 does; neither reconciler's CPU time has been measured.*

**User-visible symptom:** 503 / "service unavailable" across the app until the
daily counter resets at **UTC midnight**, or storage is freed.

**How to detect:** CF dashboard → Workers & Pages → D1 → database → metrics
(rows read/written vs the daily line, storage vs 5 GB); Workers Logs error
lines from the D1 query path.

For per-day, per-database numbers without the dashboard, query the GraphQL
analytics API — `d1AnalyticsAdaptiveGroups`, dimensions `databaseId` and `date`,
sum `rowsRead`/`rowsWritten`/`readQueries`/`writeQueries`. To find *which query*
is spending them:

```bash
bunx wrangler d1 insights <db> --time-period=7d --sort-by=writes --limit=20 --json
bunx wrangler d1 insights <db> --time-period=7d --sort-by=reads  --limit=20 --json
```

**Upgrade path:** **Workers Paid** unlocks the D1 paid tier — 25B rows
read/mo, 50M rows written/mo and the first 5 GB stored included; 10 GB max DB
size, 50K databases, 1 TB storage; overage is cheap ($0.001/M read, $1/M written, $0.75/GB-mo). Re-verify.

---

## Cloudflare Pages (Free)

**Source:** [pages limits](https://developers.cloudflare.com/pages/platform/limits/) — re-verify. Hosts no production site: the projects the sites moved from are deleted, and no workflow deploys to Pages. Every production site serves from a production Worker ([[infrastructure-as-code#Production sites]]); a request a site Worker answers from its static assets does not count against the Workers request limit ([Workers static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) — re-verify). The dev tier's sites are Workers static assets in the dev account, not Pages ([[infrastructure-as-code#Sites]]).

| Limit | Free value (re-verify) |
|---|---|
| Builds | **500 / month** |
| Concurrent builds | **1** |
| Bandwidth | **Unmetered** (static asset serving is free/unlimited) |
| Custom domains | **100 / project** |
| Files per site | **20,000** |
| Max file size | **25 MiB** |

**Low risk.** Unmetered bandwidth is the main point — the guest site can take a
large traffic spike without a bandwidth bill. The realistic ceiling is **500 builds/month**
(a busy CI day with many pushes) and **20,000 files** (large asset bundles).
Symptom of a build cap: new deploys queue/fail until the month resets — the
**already-deployed** site keeps serving. No app-level fail-closed here.

**Upgrade path:** Pages Pro raises builds to 5,000/mo + 5 concurrent. Rarely
needed for our volume.

---

## Cloudflare Email Service

**Source:** [pricing](https://developers.cloudflare.com/email-service/platform/pricing/) — re-verify.

The Musubi support Worker alone sends through it, over a `send_email` binding, on dev alone ([[support#Emails]]).

| Plan | Can send to | Included |
|---|---|---|
| Workers Free (dev) | Addresses verified on the account only | — |
| Workers Paid (production) | Anyone, from a domain set up for sending | 3,000 a month, then US$0.35 for each 1,000 |

A send it refuses is kept and tried again for 72 hours, so running out delays an answer and does not lose it at once. The owner sees each answer's email in the inbox.

---

## Turnstile (Free) — widget live, the cire gate currently inert

**Source:** Cloudflare Turnstile pricing — re-verify when activating (`/turnstile-spin`).

Turnstile is **free with effectively unlimited `siteverify` volume** for the
standard widget — there is no per-verification charge on the free product, so
it is **not a capacity risk** for us. The integration **already shipped** (#154,
`@shared/turnstile` + osn-api register/passkey-login + cire-api claim/RSVP);
full design on [[turnstile]]. It is **key-optional + fail-closed**: with no
secret set the gate is a true no-op (no token expected, the flow runs exactly
as before); with a secret set, every request needs a valid token.

The widget itself is live. `PUBLIC_TURNSTILE_SITEKEY` is a repo Variable and
`deploy.yml` (dev) and `production-release.yml` (production) inject it into the
cire guest-site build and, as `VITE_TURNSTILE_SITEKEY`, the musubi/social build (#160),
so both render a widget. What decides whether the gate bites is
the **Worker secret**.

> **Warning:** once the secret is present, a missing, invalid, duplicate or
> unreachable token rejects the request (400/403). Confirm that the sitekey
> reaching the frontend is the **matching half of the same widget** before you
> set the secret, or every gated form breaks.

**2026-07-20 incident.** A `TURNSTILE_SECRET_KEY` on `cire-api-production` that
did not match the shipped sitekey rejected **every guest claim** with
`403 {"error":"Verification failed. Please try again."}` — guests with a valid
code saw no events. Fix applied:
`bunx wrangler secret delete TURNSTILE_SECRET_KEY --env production`, which
reverts the gate to a no-op; the new Worker version rolled out on its own in
under two minutes, with no redeploy. **The cire gate is inert today because that
secret is absent.** osn-api's secret state is not recorded here — check it with
`bunx wrangler secret list --env production` from `osn/api` before assuming
either way.

To (re-)activate Turnstile:

1. Re-verify that the free tier is still unlimited.
2. Create the managed widget in the CF dashboard, scoped to the hostnames that
   serve the gated forms (`invite.cireweddings.com` for guest claim + RSVP).
3. Set the public sitekey — the repo Variable `PUBLIC_TURNSTILE_SITEKEY` for the
   frontend builds — per the [[production-deploy]] secret checklist.
4. Confirm that sitekey reaches the frontend **and belongs to the same widget as
   the secret you are about to set**.
5. Set `TURNSTILE_SECRET_KEY` (Worker secret) on osn-api and cire-api.
6. Run one real end-to-end claim before trusting the gate.

---

## WAF / Rate Limiting rules (Free)

**Source:** [waf custom-rules](https://developers.cloudflare.com/waf/custom-rules/) · [waf rate-limiting-rules](https://developers.cloudflare.com/waf/rate-limiting-rules/) — re-verify.

| Capability | Free value (re-verify) |
|---|---|
| **Rate Limiting rules** (WAF) | **1 rule**, **10-second window only** |
| **Custom rules** | **5 rules** |
| **Managed ruleset** | **Cloudflare Free Managed Ruleset** (auto-on, no config; subset of the full managed rules) |

**Implication for our design:** with only **1 WAF rate-limiting rule** capped at
a **10-second window**, **we cannot use the WAF for application rate
limiting.** That is why rate limiting lives in the app:

- osn-api → native **Workers** Rate Limiting bindings for its one-minute per-IP
  and per-user limiters, and its coordination store for the rest
  ([[rate-limiting]], [[coordination-store]]).
- cire-api → the native **Workers** Rate Limiting binding `CLAIM_RATE_LIMITER`
  (5 attempts / 60 s) for the pre-auth claim surface — a *Workers* feature,
  distinct from the *WAF* rate-limiting rule counted above.

Reserve the single WAF rate-limit rule + the 5 custom rules for **coarse edge
defence** (e.g. the `/internal/*` block in the hardening TODO below), not for
per-endpoint app limits. Cross-ref [[rate-limiting]] for the full design.

---

## Unavailability response playbook

Per dependency: expected degradation (**verified against code, with file
refs**), the detection signal, and the escalation/upgrade action. **The
fail-open vs fail-closed split is NOT uniform across dependencies — read this
table, don't guess.**

| Dependency down / over-quota | Subsystem | Posture (verified) | Effect | Detect | Action |
|---|---|---|---|---|---|
| **Coordination store** (osn-api's `COORDINATION` Durable Object) failing, or the dev account's Durable Object allowance spent | The auth limiters longer than a minute, the per-account export, deletion and restore limiters, the per-account caps | **fail-CLOSED** — a failed `increment` denies (`createCoordinationRateLimiter`, `shared/coordination/src/client.ts`) | 429 on recovery-code generate and sign-in, emailed-recovery begin, email-change begin, OIDC client registration, account export and deletion | `coordination store call failed` in osn-api's logs; `osn.auth.rate_limited` spike | Wait out a blip; on dev, the 00:00 UTC reset. **Do not** flip to fail-open. |
| ″ | The organisation invite email budget (`orgInviteEmail`) | **fail-CLOSED** — a failed check counts as over budget (`allowedBy`, `osn/api/src/routes/organisation.ts`) | The invite or ownership offer is written and answers 201, and no email goes; the invited person still sees it in the app | `osn.org.invite.email_skipped`; `organisation invite email skipped` at info | Restore the store. A skipped email is never sent later. |
| ″ | Ceremony stores and their guess counts | **fail-CLOSED** — a failed call is a `CoordinationError`, answered with a generic 503 (`osn/api/src/services/auth/store-call.ts`) | Passkey sign-in and registration, step-up, recovery, email change, TOTP enrolment, cross-device sign-in and the `/authorize` hand-off answer 503 | `coordination store call failed`; `GET /health/coordination` answers 503 | The user-facing one: restore it first. |
| ″ | Step-up token guard | **fail-CLOSED** — a failed `claim` refuses the token as "could not be verified" (`osn/api/src/services/auth/step-up.ts`) | Step-up-gated actions refused | `osn.auth.step_up.verified` drop | Same — the posture is intentional. |
| ″ | Lockout counters (recovery code, emailed recovery link, TOTP) | **fail-CLOSED** — `status` and `recordFailure` answer `"unknown"`; the caller refuses (a recovery link's right number with a 503 that keeps the request; the others with their generic error) and writes no security event (`osn/api/src/lib/coordination/durable.ts`) | Recovery-code sign-in, emailed recovery and TOTP checks refused | `osn.auth.recovery.lockout{result="unavailable"}`, `osn.auth.totp.lockout{result="unavailable"}` | Restore promptly — the owner's own recovery is refused. |
| **D1** down / over daily rows quota (a daily quota binds the dev account only) | cire-api + osn-api | **fail-CLOSED** — cire `index.ts` returns **503** on absent/erroring `env.DB`. osn-api's token refresh writes the new session and its rotation record in one batch and reads the record to detect reuse, so a failed write or read fails the grant, keeps the session marker and revokes nothing (`osn/api/src/services/auth/tokens.ts`). Step-up verification reads the token's session family before it claims the token, so a failed read refuses the token unspent and the gate answers 500 (`osn/api/src/services/auth/step-up.ts`) | App-wide 503 on DB routes | CF D1 metrics vs daily line; 503 in Workers Logs | Wait for UTC reset, free storage, or move dev to Workers Paid (D1 paid tier). |
| **A Worker** over daily request quota (dev account only) | osn-api / cire-api | CF edge **429** before handler runs | Site-wide 429 (resets UTC midnight) | account Requests metric vs 100K | Wait for the reset, or move dev to **Workers Paid** ($5/mo). |
| **Pages** build cap | static sites | already-deployed site keeps serving; new deploys queue/fail | stale deploys, build failures | Pages build history | Wait for month reset or Pages Pro. |
| **Durable Objects** over daily quota (dev account only) | realtime push (`@shared/realtime`): cire-api's `REALTIME_HUB` | **fail-SOFT** — `subscribe()` answers 503, `publish()` logs and counts `result="error"` (`shared/realtime/src/server/subscribe.ts`, `publish.ts`) | Tabs stop receiving push and refetch on focus or next request, as before push existed | DO requests/duration vs the daily line in the dashboard; `realtime subscribe failed` and `realtime publish failed` in the product's logs | Wait for the UTC reset, or upgrade to Workers Paid. |

> **Every coordination-store consumer fails closed**, and the rotation records
> in D1 do too. If you change any store's posture, update this table, its file
> ref and [[coordination-store]].

---

## Monitoring

With **Workers observability enabled** on cire-api, cire-invites and osn-api
(the `observability` block of each Worker's Wrangler config, or on dev its
stack declaration), Workers Logs
persist for **3 days** on the Workers Free plan, plus invocation records on
osn-api. Both cire Workers (cire-api in every env, cire-invites) set
`invocation_logs = false`, because an invocation record stores the request URL
and the public cire routes carry the wedding slug. Logs are viewable in the CF
dashboard. The retention and ingestion figures in this section are Workers
Free's, which bind the dev account; production's account is on Workers Paid,
whose allowances are on the same pricing pages.

**Native traces** sample every request on each dev API Worker and the dev
`cire-invites`, and on the production `cire-invites` Worker; Cloudflare keeps
them for **7 days**. The dev static sites and the production API Workers keep
them off ([[tracing]]). osn-api and cire-api add one custom span per Effect span
to each traced invocation, a name and a few small attributes each
([[tracing#Effect spans in Workers traces]]).

**From 2026-12-01 the ceiling changes shape.** The Free plan's 200,000 log
events a day becomes one **0.5 GB a day** ingestion allowance for the whole
account, shared by every Worker's logs and traces, and log retention rises to 7
days. At the limit Cloudflare stops ingesting until 00:00 UTC: Workers keep
serving, but no Worker writes a log line for the rest of that day. Lower
`observability.traces.head_sampling_rate` first. Nothing watches this
allowance yet — englishstreetventures/osn#1505.

*Figures from Cloudflare's [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/),
[Workers traces](https://developers.cloudflare.com/workers/observability/traces/) and
[Observability pricing](https://developers.cloudflare.com/observability/pricing/) pages, read 2026-10-15.*

- **Where to watch:** CF dashboard → **Workers & Pages → cire-api / osn-api →
  Observability / Logs** (and the Query Builder). D1 + Workers request metrics
  live on each resource's **Metrics** tab. The Workers export nothing to
  Grafana Cloud; only a Bun process with the OTEL endpoint set does
  ([[observability-setup]]).
- **What to alert on:**
  - **Workers requests** approaching **100K/day** (account-wide) on dev → find
    the traffic, or move dev to Workers Paid.
  - **D1 rows-read / rows-written** approaching the daily lines (5M / 100K) →
    investigate a hot query path or upgrade.
  - **Durable Object requests** approaching **100K/day** on dev (account-wide),
    from cire-api's realtime hub and osn-api's coordination store → check the
    subscribe limits, the ping cost and the store's calls per request; on
    production, the same chart against the month's included million.
  - **`coordination store call failed`** in osn-api's logs, or
    **`osn.auth.rate_limited`** spiking without a traffic spike → the
    coordination store is failing and its consumers are refusing (see playbook);
    expect sign-in failures.
  - Recurring `exceededResources` / `exceededCpu` invocation statuses → a heavy
    request path (e.g. spreadsheet import) bumping the Free CPU/subrequest caps.

**The first two of those are watched for you, on both accounts; the rest are
read by eye.** `.github/workflows/free-tier-ceiling-alert.yml` runs
`scripts/check-free-tier-ceilings.ts --account <production|dev>` at 22:00 UTC
daily, and on demand through `workflow_dispatch` (with `end` and `days` inputs,
so a past day can be replayed), in one job per account. It reads per-day totals
per database and per Worker script from Cloudflare's GraphQL analytics API and
files one issue per account when any counter reaches **80%** of its line:
"Cloudflare free tier: a daily counter is near its ceiling" for production, and
"Cloudflare free tier on the dev account: a daily counter is near its ceiling"
for dev. It reopens and edits its own account's issue rather than opening
another, so a week near the line is one thread, and the body names the account,
the database and the day.

| Job | Environment | Credentials |
|---|---|---|
| `production` | none, so a nightly run needs no approval | the repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN_READONLY` |
| `dev` | `dev` (no reviewers) | `CLOUDFLARE_DEV_ACCOUNT_ID` and `CLOUDFLARE_DEV_ACCOUNT_API_TOKEN_READONLY`; either empty fails the job, naming both |

Each read-only token holds `Account Settings: Read`, `D1: Read` and
`Account Analytics: Read` on its own account and nothing else.

Five lines: rows written, rows read and Workers requests per day, plus both
storage lines — 5 GB across the account and **500 MB for any one database** on
dev's Free account, **10 GB** on production's Paid one. The per-database line is
checked per database, not summed, because it is the storage failure that arrives
first: on Free, a 480 MB database has stopped taking writes while the account
total is still a tenth of its 5 GB.

What a line means depends on the account's plan (`PLANS` and `linesFor` in the
script):

| Account | Plan | Caps — something stops | Growth signals — nothing stops |
|---|---|---|---|
| dev | Workers Free | all five | none |
| production | Workers Paid | one database's size, at 10 GB (`PAID_DATABASE_BYTES`) | the three daily lines and the 5 GB account storage line, at Free's figures |

So an issue on production means usage grew, not that anything is about to stop,
unless it names a database's size. Its body says which kind each counter is;
the month's included amounts, past which Paid bills, are under each Upgrade path
above.

Two things to know before trusting it. The figures are the `CEILINGS` and
`PAID_DATABASE_BYTES` constants at the top of that script, and they have to move
whenever the tables above do. And it fails loudly: a bad API response exits
non-zero and fails the run, rather than reporting all-clear.

---

## Cloudflare security hardening (free, dashboard) — TODO

These are **manual dashboard steps** the maintainer must do — current tooling
cannot apply them from code or wrangler. All are free on the Cloudflare Free
plan. They add defence in depth on top of the app-level guards (ARC, origin
guard, auth middleware).

1. **Enable the free WAF Managed Ruleset.** Dashboard → the `cireweddings.com`
   zone → **Security → WAF → Managed rules** → confirm **Cloudflare Free Managed
   Ruleset** is deployed/active (it's on by default, but verify per zone).
2. **Add a free custom rule blocking public `/internal/*` and
   `/graph/internal/*`.** Dashboard → zone → **Security → WAF → Custom rules →
   Create rule**. Expression: `(http.request.uri.path contains "/internal/" or
   starts_with(http.request.uri.path, "/graph/internal/"))` → **Action: Block**.
   This is extra cover on top of ARC — those routes are S2S-only and
   should never be reachable from the public internet. (Costs 1 of the 5 free
   custom rules.)
3. **Enable Page Shield (basic)** on the guest Pages site. Dashboard → zone →
   **Security → Page Shield** → turn on script monitoring — catches unexpected
   third-party scripts on `cire/invites` (the guest invite).
4. **Confirm DDoS protection is on.** Dashboard → zone → **Security → DDoS** →
   verify the automatic L7 HTTP DDoS managed ruleset is enabled (on by default;
   confirm it wasn't disabled).

> When these are done, tick them off here and note the date. Until then they are
> open hardening items — file them in `englishstreetventures/osn-tracker` under
> `area:security` if they should be visible there.

## Related

- [[production-deploy]] — first prod cut-over, secret/var checklist
- [[rate-limit-incident]] — rate-limiter false positives, and which backend a limiter runs on
- [[rate-limiting]] / [[coordination-store]] — app rate-limiting design, and osn-api's shared state on a Durable Object
- [[database-environments]] — the four DB environments (D1 in dev/staging/prod)
- [[observability-setup]] — Grafana Cloud + OTEL wiring
- [[cire-auth]] — cire's two-system auth (what degrades when D1 is down)
- [[realtime]] — the realtime hub, cire's Durable Object class
