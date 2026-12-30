---
title: Pulse
description: Pulse events app overview
tags: [app, events]
status: active
packages:
  - "@pulse/web"
  - "@pulse/api"
  - "@pulse/db"
dev-host: https://pulse.localhost
related:
  - "[[pulse-landing]]"
  - "[[pulse-close-friends]]"
  - "[[pulse-onboarding]]"
  - "[[venues]]"
  - "[[event-access]]"
  - "[[devloop-urls]]"
  - "[[account-deletion]]"
last-reviewed: 2026-12-30
---

# Pulse

Pulse is OSN's event management app. Users create, discover, and RSVP to events with visibility controls driven by the OSN social graph.

## Architecture

```
@pulse/web (Solid 2, @solidjs/vite-plugin start mode, client-rendered)
  ├── SolidJS frontend (src/)
  └── Consumes @osn/client, @shared/ui, @pulse/api

@pulse/api (Elysia + Eden, binary, port 3001)
  ├── Events CRUD + lifecycle
  ├── RSVP system with visibility filtering
  ├── iCal export
  ├── Communications
  ├── Eden treaty client (@pulse/api/client)
  ├── graphBridge → @osn/api (HTTP + ARC)
  └── @pulse/db (Drizzle + SQLite)
```

### `@pulse/api` and `@osn/api`

`@pulse/api` runs its own Elysia process on port 3001 and exposes `@pulse/api/client` (an Eden treaty wrapper) for the Pulse frontend. It imports `@pulse/db` and reaches OSN identity / graph data only through the bridge in `services/graphBridge.ts` (HTTP + ARC → `@osn/api` on port 4000). See [[s2s-patterns]].

### `@pulse/web`

The web app is client-rendered: `@solidjs/vite-plugin` runs in start mode with no `ssr` option (`solid({ start: true })` in `pulse/web/vite.config.ts`), so every path serves the HTML shell in `src/Document.tsx` with an empty `<body>`, and the client renders the app into it. The routes are an explicit table in `src/app.tsx`, one `createRouter` with intent preloading, each page loaded with `lazy()` inside its own `<Loading>`; nothing finds routes by their file names. `authFetch` renews the session from an HttpOnly cookie on `id.musubi.social`, which a server-side fetch does not carry, so a server render would draw every signed-in page signed out.

The RSVP, series, venue, calendar and close-friends calls in `pulse/web/src/lib/` use plain `fetch` through `authFetch` and `publicFetch`, not the Eden treaty client: Elysia infers a route chain's types left to right, and adding routes in separate pull requests kept breaking it.

### The OpenAPI document

pulse-api serves its OpenAPI document on local and dev only. It decides per request from the Worker's `env` (`OSN_ENV`), never from `process.env`, which workerd leaves empty while modules load; an unknown tier serves none. The document is OpenAPI 3.1. `swift-openapi-generator`, which builds the iOS client, refuses any operation with no responses, and `@elysia/openapi` drops `detail.responses` once a route declares `response:`, so the auth routes (`routes/auth.ts`) write their responses by hand. A type array is the only nullable spelling the generator keeps. `Event` and `Rsvp` are named models under `components/schemas` that every route `$ref`s, so a generated client gets one type each; `routes/series.ts` registers them too, so its document resolves on its own.

## Key Features

### Event CRUD

Full event lifecycle management:

- Create events with title, description, start/end time, location, visibility
- Update events (organiser only)
- Delete events (organiser only), answered or not
- List events with filtering (default filters out past events)

### Lifecycle Transitions

Events move through statuses: `upcoming` → `ongoing` → `finished`. Events can also be `cancelled`.

`cancelled` and `finished` are terminal for automatic transitions: `applyTransition` writes a derived status only onto a row that still has the status the read loaded and times that still support the new one, so a read that loaded the row before a cancel, an early close or a new start time cannot overwrite it.

A cancelled event records who cancelled it in `cancellationReason`, with `cancelledAt` beside it:

| Reason | Written by | Organiser can undo |
|---|---|---|
| `organiser` | `PATCH /events/:id { status: "cancelled" }`, `createEvent` with that status, or `cancelSeries` for every future instance | Yes, unless the event has a `hardDeleteAt` |
| `host_left` | `requestErasure` when the host leaves Pulse; `cancelErasure` restores it | No |

`PATCH /events/:id` refuses (422, `metricEventValidationFailure("update", "system_cancelled")`) any change to an event that is `host_left` or has a `hardDeleteAt`. Create and update both refuse `status: "maybe_finished"` (`status_not_settable`), and an end that is not after its start in the whole seconds the columns store (`end_not_after_start`); an update checks the pair only when it changes a time. An update that names one of the two times writes only while the other is still the one it was checked against, and answers 422 (`changed_meanwhile`) otherwise. Setting any other status clears `cancelledAt` and `cancellationReason`.

`DELETE /events/:id` removes the event with its replies, messages and lineup in one batch. It refuses (422, operation `delete`) an event that is `host_left` or has a `hardDeleteAt`: those stay for their guests until the leave's sweep takes them.

`createSeries` works out every instance first, then stores the series and its instances as one batch on D1; on `bun:sqlite`, where a batch is separate statements, it deletes the series again when the instances fail. A rule that reaches no date stores the series alone. A start so late that an instance could pass the year 9999 is refused (422).

`updateSeries` refuses a cancelled series (422), including one cancelled after the request read it: the template write matches only an open series, and its result is what the request returns. The instance write skips every instance that is cancelled, `host_left` or has a `hardDeleteAt`, as well as those the organiser edited on their own. A `this_and_following` edit takes its cutoff from the `from` instance only when that instance belongs to the series; any other `from` is refused (422) before anything is written.

`cancelSeries` cancels the future instances, then closes the series, in one batch on D1. Each statement decides from the rows as it runs, not from the series the request read: while the series is open it takes every future instance, and on a cancelled one only those a leave cancelled, so a leave or a restore that lands in between never parts the series from its instances. A repeat writes nothing.

When the host leaves, one UPDATE cancels their events that are neither finished nor cancelled (`host_left`) and gives them, and every one the host had already cancelled, the same 14-day `hardDeleteAt`. The same batch cancels each active series it cancelled an event of. The hard delete seven days on cancels the events made while the leave was pending, whose 14 days run from then, and every series still active. `cancelErasure` clears `hardDeleteAt` from every hosted event that has one, whatever its status, since that is the column the sweeper deletes by. A series cancel takes over a future `host_left` instance (reason becomes `organiser`, `cancelledAt` and `hardDeleteAt` kept), so cancelling the erasure leaves it cancelled.

`cancelErasure` opens a series again only when it brings back an event of it that the leave cancelled in the second of the series' own last write (`closedByLeave`). A series the host cancelled stays cancelled: a cancel that takes over a leave's series writes a time past the leave's second, and a leave writes one past its own second on a series the host cancelled within it. A series with no event to bring back, whose nights had all finished or been called off one by one, stays open through the leave, so a restore finds it as it was. Nothing else may write `event_series.updated_at` on a cancelled series, since a restore knows it by that time. A series row goes with its last event: `runEventCancellationSweep` deletes each series of the events it deleted that no event points to, and the hard delete deletes the profile's series that have no event. A series with a finished event stays, as that event does.

`pulse.events.host_cancelled` and `pulse.events.host_cancelled.hard_delete` count events, not requests or passes.

Transitions are derived when an event is read and written back by `applyTransition` (one event) or `applyTransitions` (a list page, one `UPDATE` for each pair of stored and derived status). A row a write did not match was changed since the read, so the answer is that row read again, and only the request whose write matched counts the transition. When that row has turned private, the answer is the copy the list read, since the list's visibility check passed the copy. The event keeps its place in the list.

Discovery does not write transitions back. A discovery page may show an `ongoing` label a little late, which costs less than one `UPDATE` per row on every page. Direct-fetch routes write them.

Events created **without an explicit `endTime`** follow a tighter ladder so they do not stay `ongoing` for ever:

1. At `MAYBE_FINISHED_AFTER_HOURS` (8h) past `startTime`, `deriveStatus` projects them as **`maybe_finished`** — a display-only status shown to guests as "maybe finished". This projection is **not persisted**; `applyTransition` skips the DB write for this transition, so no-endTime events still only produce one stored write over their lifetime.
2. At `AUTO_CLOSE_NO_END_TIME_HOURS` (12h) past `startTime`, the event auto-transitions to `finished` and the transition is persisted.
3. The organiser can manually `PATCH /events/:id { status: "finished" }` at any time to close the event early.

Events **with** an explicit `endTime` keep the original single-transition behaviour at `endTime`. Both `POST /events` and `PATCH /events/:id` enforce a defence-in-depth cap of `MAX_EVENT_DURATION_HOURS` (48h) — a longer duration returns 422 with `metricEventValidationFailure(op, "duration_exceeds_max")`.

### RSVP System

Users can RSVP to events with one of four statuses:

- **going** -- confirmed attendance
- **maybe** -- tentative (refused when the event sets `allowInterested: false`)
- **not_going** -- declined
- **invited** -- added by organiser, not yet responded

RSVPs close when the event is `cancelled`: `upsertRsvp` refuses a new reply or a change (422), and the event page shows no RSVP buttons. Replies given before the cancel are kept, so an event the organiser un-cancels still has its guest list. On a guest-list event the invite check runs first, so a caller with no invite gets `403 Invitation required` whatever the event's state. An invite is an RSVP row too: `POST /events/:id/invite` is refused (422) on a cancelled event or one with a `hardDeleteAt`. Each write checks the event again as it runs, so one cancelled since the read takes no reply and no invite. The invite's answer counts the rows it wrote: a repeated id, or a guest who already has a row, is skipped.

Two concurrent replies for the same person are safe: a first RSVP that loses the race to insert becomes an update of the winner's row, and first-touch attribution (`shareSourceFirst`) is decided against the row at write time. A first reply stores the person's `pulse_users` row, with the default settings, in the same batch when they have none.

The social graph filters RSVP visibility. The system serves counts, latest RSVPs, and attendee lists with close-friend indicators.

### Visibility Filtering

Events can be **public** or **private**:

- **Public events**: visible to everyone, including unauthenticated users
- **Private events**: visible only to the organiser or users with an RSVP row

Non-authorised viewers get `null` from `loadVisibleEvent` and the route returns **404** (not 403, to avoid disclosing existence). See [[event-access]] for the full visibility gate.

Every direct-fetch route (`GET /events/:id`, `/ics`, `/comms`, `/rsvps`, `/rsvps/counts`, `/rsvps/latest`) MUST use `loadVisibleEvent`. List / discovery surfaces (`listEvents`, `discoverEvents`) use the shared `buildVisibilityFilter` helper from `services/eventVisibility.ts` — the single source of truth for the SQL predicate equivalent to `canViewEvent`.

### Discovery

`GET /events/discover` is the unified "What's on" feed. Powers the Explore page default view; filter chips and the More filters drawer translate into query params:

- **`category`** — first-class filter, indexed (`events_category_idx`).
- **`from` / `to`** — startTime window. Default `from = now` so past events never surface.
- **`lat` / `lng` / `radiusKm`** — bbox range-scan (`events_lat_lng_idx`) plus a JS haversine pass to convert the bounding square into a circle. Max 500 km.
- **`priceMin` / `priceMax` / `currency`** — price in minor units under the given currency. Events in other currencies drop out. `priceMax=0` keeps null-priced rows (`null` ≡ free); `priceMin > 0` excludes them.
- **`friendsOnly=true`** — union of events hosted by a connection OR RSVPed by a connection. RSVPs are restricted to **positive engagement only** (`going`, `interested`); `invited` (organiser-only pre-RSVP marker) and `not_going` (explicit decline) never surface. The RSVP branch LEFT-JOINs `pulse_users` and respects `attendance_visibility = 'no_one'` (the viewer's own RSVP is excluded — it isn't a *friend* signal). When the viewer has zero connections, the predicate uses a sentinel ID so the SQL still runs and timing matches the populated case.

Per-IP rate limited (60 req/min, `PULSE_IP_LIMITS.discovery`), in memory: each process or Worker isolate counts on its own. Visibility predicate consumed via `buildVisibilityFilter` in `services/eventVisibility.ts` — single source of truth shared with `listEvents`.

Pagination is cursor-based on `(startTime, id)` — stable under concurrent inserts, same shape on web + mobile. Finished / cancelled events are excluded.

Response shape includes a `series: Record<seriesId, { id, title }>` map so event cards can render a "Part of …" banner above each card without inlining the title on every row — the banner links through to the event detail page, where the series link lives.

Observability: `pulse.discovery.search` span wraps the whole query with a nested `pulse.discovery.friends_lookup` around the graph call. Metrics in `pulse/api/src/metrics.ts`: `pulse.discovery.searched` counter (scope / friends_only / has_location_filter / has_price_filter / result_empty), `pulse.discovery.search.duration` histogram, and `pulse.discovery.filters.applied` counter per engaged dimension (`category | datetime | location | friends | price`). All attributes are bounded string-literal unions; no userId / eventId on metrics.

### iCal Export

Events export in iCal format for calendar apps (`GET /events/:id/ics`, `services/calendar.ts`).

- **Caching.** The answer carries `Cache-Control: private, no-cache` and a weak `ETag` built from `updatedAt`, never a `max-age`. A browser's private cache keys on the URL alone, so any freshness window would replay a 200 after a sign-out or a profile switch without running the visibility gate again.
- **RFC 5545.** Lines fold at 75 octets, so the writer counts each character's UTF-8 bytes (an emoji is four) and never splits a code point. TEXT values escape only backslash, semicolon, comma and newline, and drop a lone CR. `GEO` is not escaped: its semicolon separates the pair.

### Pricing

Events can optionally carry a price. Two columns on `events`:

- `price_amount` — `integer`, nullable. Stored in **minor units** (cents/pence/yen) so `$18.50 = 1850`. Never a float.
- `price_currency` — `text`, nullable. ISO 4217 code from a curated allowlist: `USD, EUR, GBP, CAD, AUD, JPY`.

Invariant: both columns set, or both null. Enforced in the Effect Schema `priceInvariant` filter in `pulse/api/src/services/events.ts` — the HTTP boundary also validates via TypeBox, but the service-layer filter is the authoritative check.

Display rule: `price_amount` null **or** `0` → render `"Free"`. Otherwise format via `Intl.NumberFormat` using the stored currency. The `formatPrice` helper in `pulse/web/src/lib/formatPrice.ts` caches formatters so long feeds don't pay per-render allocation.

Max price: `99999.99` in major units (= `9_999_999` minor for 2dp currencies; = `99999` for JPY after the cap-before-conversion check). Over that → HTTP 422.

Currency allowlist and caps live in `pulse/api/src/lib/currency.ts` — see `SUPPORTED_CURRENCIES`, `MAX_PRICE_MAJOR`, and `toMinorUnits` / `fromMinorUnits`.

The route schemas in `routes/events.ts` spell the currencies and the interest categories as static unions of literals, so the Eden client can narrow the body type. Keep them in step with `SUPPORTED_CURRENCIES` and with `INTEREST_CATEGORIES` in `services/onboarding.ts`.

### Venues & Lineups

Org-scoped venue pages (`/venues/:orgHandle/:venueHandle`) with a lineup timeline, event carousel, timezone-aware open/closed badge, and a clickable venue pin layer on the Explore map. Backed by the `venues` + `event_lineup` tables and the public `/venues` route group. See [[venues]] for the full contract.

### Communications

Event organisers can send communications to attendees. `services/comms.ts` logs nothing about a blast: bodies often hold venue codes and addresses.

### Event Chat (Placeholder)

Event group chats are planned on the Zap messaging backend. Users will not need a Zap install to join event group chats -- the messaging backend is a shared service. `events.chat_id` names a `@zap/db` chat by id alone. It is not a foreign key, since the chat lives in another database.

## Cross-Service Integration

### Graph Bridge

Pulse's reads of OSN identity and graph data go through one file, `pulse/api/src/services/graphBridge.ts`; the leave-Pulse calls (step-up verify) and the enrolment calls (app-enrollment join and leave, [[#Enrolment notices]]) go through [`lib/osn-bridge.ts`](../../pulse/api/src/lib/osn-bridge.ts). Every call is HTTP + [[arc-tokens|ARC token]].

Exports:

```typescript
getConnectionIds(profileId)                   // accepted connections set
getProfileDisplays(profileIds[])              // handle, display name, avatar per profile
getAccountIdForProfile(profileId)             // the owning account, for onboarding
startKeyRotation()                            // the ARC key's registration (Bun server)
registerNewGraphKey()                         // a new ARC key's registration (Worker)
```

The Worker keeps both of pulse-api's ARC keys, the bridge's and the leave-app key, registered from the requests each isolate serves ([`lib/worker-arc-keys.ts`](../../pulse/api/src/lib/worker-arc-keys.ts)): a new isolate holds each request until both register or 3 s pass. See [[s2s-patterns#The Worker]].

On the Bun host the leave-app key ([`lib/outbound-arc.ts`](../../pulse/api/src/lib/outbound-arc.ts)) retries a failed registration with backoff. Each try registers a fresh key, so a retry never sends a key an outage has aged, and a registration with no answer in 10 seconds counts as failed. On the Worker, whose timers do not outlive a request, the requests drive registration instead.

Pulse does not check step-up tokens itself: `lib/osn-bridge.ts` sends them to osn-api's `/internal/step-up/verify`, which spends each token's id and applies the rules on how the person signed in. A leave takes the account id from that answer's verified `sub`, never from the request body ([`routes/account.ts`](../../pulse/api/src/routes/account.ts)), and no response carries it, so nobody outside can tie two profiles to one account.

Close-friend lookups are no longer routed through the bridge — they live in the Pulse-local table (see [[pulse-close-friends]]).

Benefits:

- One file owns auth, URL construction, and retry logic for every cross-boundary call
- `grep 'osnFetch\|graphBridge' pulse/api/src` shows every cross-boundary call site
- Bridge maps OSN errors onto `GraphBridgeError` so callers catch one tag

See [[s2s-patterns]] for the full cross-service architecture.

osn-api's origin is `OSN_API_URL`, read at each call by `osnFetch()` ([`lib/osn-api-url.ts`](../../pulse/api/src/lib/osn-api-url.ts)), the one function in pulse-api that calls osn-api, never while a module loads: workerd fills `process.env` only inside a handler. An origin that is not `https:` fails the call, except `http:` to `localhost`, `127.0.0.1` or `[::1]` in local development: `OSN_ENV` unset or `local`, the test `worker-app.ts` applies to the JWKS and issuer URLs, and `NODE_ENV` not `production`. The Worker is bundled through Alchemy's bundler (the shared bundle helper), which compiles `NODE_ENV` in as `production`; a Worker with no `OSN_ENV` and another `NODE_ENV` would read as local, and the loopback rule is what keeps its secret off plain http. The Bun host is local unless `OSN_ENV` names another tier or `NODE_ENV` is `production`. `osnFetch()` sets `redirect: "manual"` over whatever its caller passes, so every call goes to that origin alone, and a 3xx answer fails it. `pulse/api/wrangler.toml` sets `nodejs_compat_populate_process_env`, since its compatibility date (2025-03-01) predates the date that flag became the default, but not `OSN_API_URL`. The Worker declaration that deploys pulse-api (englishstreetventures/osn#2084) sets its own flags, so it must set that flag, `OSN_API_URL`, `OSN_ENV` and the `INTERNAL_SERVICE_SECRET` secret.

### Names from OSN

Where Pulse records or shows a profile's handle and display name, it asks osn-api through `getProfileDisplays`, which drops any entry of the answer that is not a string id and handle with an optional name and avatar:

- **Creating an event or series** records the creator's display name, else `@handle`, as osn-api has it at that moment (`creatorFor`, [`lib/creator.ts`](../../pulse/api/src/lib/creator.ts)). The lookup waits 1 s; past that, or on an error, the name falls back to the bearer token's own claim (five minutes old at most), then `@handle`, and never to any part of the email address. Each name passes the display-name rule before it is stored (`displayNameRefusal` and `trimDisplayName` from [`@osn/db/display-name`](../../osn/db/src/display-name.ts), the rule osn-api applies to its own column, [[identity-model]]): a refused name, or one of spaces alone, gives way to the next, and the stored one is trimmed. When none is left, the row holds no name.
- **The web session cookie** resolves to claims with no display name ([`lib/caller.ts`](../../pulse/api/src/lib/caller.ts)), so no route can record the session row's copy.
- **The web session row** (`pulse_web_sessions`) keeps the handle, display name and avatar for the header, with `profile_checked_at`, when osn-api last gave them. `GET /api/auth/session` asks osn-api again once they are five minutes old (`webSessionService.refreshProfile`, [`services/webSession.ts`](../../pulse/api/src/services/webSession.ts)), so a rename on musubi shows on the next page load after that. When osn-api does not answer, the stored values are served and the next try is five minutes on. cire's organiser session works the same way ([[cire-auth#The profile columns]]).

### Web sign-in

The web app signs in through the OSN issuer as an OIDC relying party ([`routes/auth.ts`](../../pulse/api/src/routes/auth.ts), [`lib/oidc.ts`](../../pulse/api/src/lib/oidc.ts)), and pulse-api keeps the session in `__Host-pulse_web_session` on HTTPS tiers (`pulse_web_session` on plain HTTP) ([`lib/cookie.ts`](../../pulse/api/src/lib/cookie.ts)).

- **Token checks.** On a deployed tier pulse-api refuses to start without an `https` `OSN_JWKS_URL` and an `OSN_ISSUER_URL`. The issuer must equal osn-api's own `OSN_ISSUER_URL` byte for byte, so change both in one deploy. `index.ts` reads it with `||`, so an empty var counts as unset and never reaches the verifier.
- **The caller's id** ([`lib/caller.ts`](../../pulse/api/src/lib/caller.ts)) is the token's `osn_profile_id`, not its pairwise `sub`: the graph is keyed on the profile, and the two values differ by design ([[oidc-provider]]).
- **The cookie** is host-only, `SameSite=Lax`, and `__Host-`-prefixed + `Secure` on HTTPS tiers, so the Pulse API host and the web origin must share a registrable domain; a web origin on another domain never receives it. Never add `Domain=`. HTTPS readers accept only `__Host-pulse_web_session` and `__Host-pulse_oidc_tx`; setting or clearing on HTTPS also clears any unprefixed cookie. Completing `/api/auth/oidc/callback` revokes any pre-existing web session cookie (best-effort) after the new session is created.
- **A session lasts seven days**, as cire's does. While the person's 30-day OSN session lives, the OIDC round trip renews it with no prompt. The cached profile columns refresh after an access token's life, so a bearer caller and a cookie caller see a rename in the same window.
- **OSN ends the sessions.** Signing out everywhere else, completing an email change, disowning an account recovery and asking for the account's deletion each end every Pulse web session of all the account's profiles, through `POST /internal/account-sessions/revoke` ([[sessions#Which requests end an app's sessions over ARC]]). Sign-out with `?all=1` does it for one profile.
- **A sign-in under way when that happens is refused.** Ending a profile's sessions leaves a mark: a row in `pulse_web_sessions` with id `pwr_<profile id>`, the time and no session. The callback notes when it began, before it exchanges the code, and the batch that writes its session deletes it again if a mark is at or after that moment; the person lands on `sign_in_failed` and signs in again. A mark counts for an hour, longer than any sign-in it could refuse can still finish. Never count rows in that table as sessions without leaving out `pwr_`.
- **Expired sessions and marks are deleted by `runLeaveSweeps`**, which only the long-lived `local` host runs. A Worker needs a schedule for it before it serves people (englishstreetventures/osn#644).
- **The transaction cookie** (`__Host-pulse_oidc_tx` on HTTPS, `pulse_oidc_tx` on plain HTTP) is HMAC-signed with a key derived under a Pulse-only HKDF `info`, `pulse-oidc-tx-hmac-v1`. Two relying parties that ever shared an OSN client secret therefore cannot verify each other's transaction cookies and plant a sign-in across products. Changing the value breaks only sign-ins in flight, which last ten minutes.
- **`/api/auth/oidc/start`** forwards `prompt=create` and `prompt=select_account` and drops any other `prompt`, so a link cannot turn a sign-in into `prompt=none`. The issuer's error text is never echoed, and a failed sign-in goes back to an allowlisted page. Sign-out answers 200 whether or not the session was live, so it tells no caller which tokens are live. After a sign-out, the web app sends `prompt=select_account` on the next sign-in from that browser, in any tab, so the person chooses the account.
- **The CSRF origin guard** ([`lib/origin-guard.ts`](../../pulse/api/src/lib/origin-guard.ts)) refuses a state-changing request with a missing or unlisted `Origin` only when it carries the tier's Pulse session cookie (`__Host-pulse_web_session` on HTTPS, `pulse_web_session` on HTTP). cire-api and osn-api guard every write; Pulse cannot, since the iOS app sends no `Origin` and the share and exposure pings come with no session. A request with an `Authorization` header is not a simple request, so CORS preflight already stops a cross-site page sending one.

### Account deletion

pulse-api takes ARC calls from osn-api only, verified against the keys osn-api publishes ([[arc-tokens#osn-api as issuer — published outbound keys]]); it keeps no key registry and has no `register-service` route. For an OSN account deletion ([[account-deletion#The app contract]]):

| Route | Scope | What it does |
|---|---|---|
| `POST /internal/account-deletion-preview` | `account:deletion-preview` | `{ profileIds, deletesAt }`: the upcoming events the person hosts, grouped in one read of at most 101 rows: one action per series and per other event, soonest first, or one `pulse:events:all` past 100. Choices `cancel` (default: cancelled, `host_left`, and kept 14 days for its guests) and `delete`. |
| `POST /internal/account-sessions/revoke` | `account:sessions-revoke` | `{ profileIds }`: ends the profiles' web sessions and leaves each a mark ([[#Web sign-in]]). Called when the deletion is asked for, and on three requests that are no deletion ([[sessions#Which requests end an app's sessions over ARC]]). |
| `POST /internal/account-deleted` | `account:erase` | At the end of the window, with the answers ([`services/accountErasure.ts`](../../pulse/api/src/services/accountErasure.ts), `purgeAccount`): each upcoming hosted event takes its own answer, else its series', else `pulse:events:all`'s, else `cancel`, and every one is deleted under `deleteEverything`; a kept event leaves its series. Finished and cancelled events, the person's series, RSVPs, close friends, messages sent, Pulse profile, onboarding, the enrolment notice and web sessions go. Each write checks the event when it runs: one a guest's visit marked finished since the read is deleted, one cancelled since keeps that cancellation. Answers one kept item, read back from the events as written: how many events stay and the date the last is deleted. A repeat, or a second call that overlaps the first, writes nothing more and answers the same. The body carries no email address. |

A leave-Pulse cancel unschedules the host's events only while its leave job still stands, before it deletes that job; the account erasure deletes the job in the batch that keeps events for their guests, so a cancel never puts those back.

`purgeAccount` writes its replay ledger row as the last statement of its batch, so a run that stops part way never marks an account done. D1 has no interactive transaction, so each write checks again what the read found, and every id list binds as one JSON parameter ([[d1-limits]]). SQLite reads a `SET` expression against the row as it was, so its `CASE`s see the old status. `cancelErasure` deletes the leave job last and reads the result back: it restored only if it deleted the job, which the hard delete or the deadline may have taken since its read. A profile's hard delete deletes its own `pulse_profile_accounts` row, and the account erasure deletes every row naming the account, with the account's onboarding row, even when it names no profile ([[pulse-onboarding]]).

### Enrolment notices

osn-api keeps an `app_enrollments` row for each app an account uses: an OSN account deletion closes them and its cancel reopens them, while the deletion's fan-out reaches every app whatever they say ([[account-deletion]]). An account holds at most one open row per app: a partial unique index refuses a second, and a join opens a row only when the account has no open one in that app, checked in the insert's own statement, so two joins at once open one; a leave closes every open row of the account in that app, and one made while an OSN deletion is pending keeps the row closed through a cancel ([`osn/api/src/services/app-enrollments.ts`](../../osn/api/src/services/app-enrollments.ts)). Pulse tells it the account joined (the first onboarding completion, a restore, a profile Pulse maps while the last ask is `left`) or left (the leave of the account's last profile that uses Pulse), from one row per account in `pulse_enrollment_notices` ([`services/enrollmentNotices.ts`](../../pulse/api/src/services/enrollmentNotices.ts)):

| Column | Holds |
|---|---|
| `account_id` | The OSN account; server-side only, never in a response |
| `state` | `joined` or `left`: the enrolment osn-api should hold |
| `requested_at` | When the ask was written, unix seconds; each ask for the account writes a greater value than the last |
| `sent_at` | When osn-api answered a call that settles the ask; NULL until then |

- **Asking.** Each ask is written in the batch of the change it reports and replaces the row's last ask, so a leave sent late cannot undo a later restore. A profile *uses Pulse* when `pulse_profile_accounts` maps it to the account and it has no leave job. A leave writes its job and its mapping (from the account osn-api's step-up answer names, unless Pulse has erased that account) before its ask, in the same batch, and asks `left` only when no other profile of the account uses Pulse; of two leaves at once, the one that writes last sees the other's job and asks. A leave that reaches an account Pulse has erased deletes the job it wrote and asks nothing. Onboarding asks only when it stores the account's first onboarding row, the completing profile has no leave job and Pulse has not erased the account (`pulse_account_purges`). A profile Pulse first maps (`resolveAccountId`) asks `joined` when the row holds `left`, that profile has no leave job and Pulse has not erased the account; Pulse maps no profile of an erased account. A restore asks only while its leave job stands before its hard-delete date, and answers `cancelled: true` only when it deleted that job.
- **Sending.** The route (only for a leave that wrote an ask), onboarding or a first mapping sends the ask at once in the background; the hard delete sends the joins it wrote once its pass ends, four at a time. Every send reads the row just before it calls osn-api and gives up after 10 seconds, aborting the request.
- **Settling.** osn-api records whichever call reaches it last, and a call Pulse gave up on can still land. So an ask is settled only by a 2xx to a call that started at least 15 minutes after it (`ENROLLMENT_NOTICE_SETTLE_SECONDS`); the immediate send delivers the state but does not settle it. A settling call lands after every older call unless osn-api takes about 14 minutes to finish one it has received.
- **A turn during a call.** When osn-api answers and the row now holds the other state, asked before the answer, Pulse sends the row's ask once more, after that ask's own call has had its 10 seconds, so the two are never in flight together.
- **The sweep.** `runLeaveSweeps` first sends up to 100 unsettled asks at least 15 minutes old, oldest first, four at a time; a refused ask is sent again on each pass. Then it deletes expired web sessions and marks, and then the hard delete runs, even when the asks could not be read or the sessions not deleted, each of which is logged.
- **Retention and access.** A `left` row goes with the account's last leave job, settled or not; when another profile of the account uses Pulse at that hard delete, the row becomes an unsettled `joined` ask instead, which is logged. The hard delete counts a job on `pulse.account.deletion.completed` only when it deleted that job, not one a restore took first. A `joined` row stays while the account uses Pulse, like its onboarding row, which goes only with the account's last profile in Pulse: the hard delete keeps it while another profile of the account is mapped or has a leave job. The account erasure (`purgeAccount`) deletes the row ([[retention]]). The account's export carries it as `pulse.enrolment`, without the id ([[dsar]]).
- **Signals.** `pulse.enrollment.notice.outcome` counts each call by `state` and `result` (`ok`, `error`, `timeout`), and each `left` row the hard delete's own statement removed before it settled (`abandoned`). Warnings name the state, never an id.

Limits:

- Only the Bun host runs the sweep, every six hours by default and not at boot, skipping a turn while the last pass still runs; the Worker runs none (englishstreetventures/osn#644). A host restarted more often than that settles nothing, and its leaves reach the hard delete unsettled and count as `abandoned` though osn-api may have them.
- osn-api answers a join for an account whose OSN deletion is pending with 2xx and `enrolled: false`, and Pulse settles it. A cancel of that deletion reopens only the enrolments the deletion closed.
- Pulse hears of no OSN profile deletion, so a mapped profile counts as one that uses Pulse until its own leave's hard delete or the account's erasure (englishstreetventures/osn#2768). Pulse maps a profile on its first onboarding read or completion, or on its leave; a profile that has done none of these does not count.
- Only the Bun host runs the hard delete, so only there does a standing `left` turn into a `joined` when another profile uses Pulse. The joins written with the change itself (a first mapping, onboarding, a restore) run on every host.
- On bun:sqlite a batch runs one statement at a time, so a crash between a leave job's write and its ask can leave them apart; a D1 batch is atomic.

The Bun host (`src/local.ts`) runs the sweepers in one process. Their writes are per row and idempotent, so one host is safe; several would need a lock between them. The E2E stack binds the host to a loopback address, since the secrets it hands it are committed placeholders.

### Close Friends UI

Close-friend indicators use shared UI tokens from `pulse/web/src/lib/ui.ts`:

```typescript
CLOSE_FRIEND_RING_CLASS  // green outline on avatars
avatarClasses(base, isCloseFriend)  // helper
```

The `RsvpAvatar` component reads the constant, and both `RsvpSection` and `RsvpModal` use `RsvpAvatar`. See [[pulse-close-friends]] for the full close-friends contract.

## Platform Limits

`pulse/api/src/lib/limits.ts` defines the limits. Schemas, route bodies, and documentation reference the named constant -- never inline the number.

| Constant | Value | Notes |
|----------|-------|-------|
| `MAX_EVENT_GUESTS` | 1000 | Bulk-invite batch size; graph membership sets in graphBridge.ts |

Beyond 1000 guests, events belong to a future verified-organisation tier (Pulse phase 2). Do not bump this number without a team discussion. See [[platform-limits]] for more.

## Testing

```bash
bun run --cwd pulse/api test:run   # Run Pulse API tests once
bun run --cwd pulse/db test:run    # Run Pulse DB tests once
bun run --cwd pulse/api test       # Watch mode
bun run --cwd pulse/web test:run   # Pulse web unit tier
bun run --cwd pulse/web test:browser  # Pulse web real-Chromium tier
bun run --cwd tools/e2e e2e pulse-event-rsvp  # The Pulse end-to-end flow
```

Route tests use `createEventsRoutes(createTestLayer())` in `beforeEach` for full isolation.

The web app's screens are proved end to end by `pulse-event-rsvp` ([[testing-patterns#The end-to-end suite]]), on its host's and guest's sign-ins: onboarding (the host skips, the guest walks all six steps, and osn-api then holds the account's Pulse enrolment), the explore page's layout, search, chips and More filters, creating events through the form (open, guest-list and private), an RSVP from a shared link with its counts and guest list, the calendar, a refused RSVP on a guest-list event, a private event hidden from a stranger, cancelling events and a series, a restore that reopens the guest's enrolment at osn-api, and the attendance setting; each write is read back from pulse-api's database. A web unit test stays only for what that flow cannot reach: refusals and role gates, error and denied-permission paths, the venue pages (no production code writes a venue, so the suite seeds none), close friends and the map.

## Related

- [[event-access]] -- visibility gate and access control
- [[venues]] -- org-scoped venues, event lineups, venue detail page
- [[pulse-close-friends]] -- Pulse-scoped close-friends list
- [[s2s-patterns]] -- cross-service communication architecture
- [[platform-limits]] -- MAX_EVENT_GUESTS and future caps
