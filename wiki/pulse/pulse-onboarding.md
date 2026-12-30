---
title: Pulse Onboarding
tags: [systems, pulse, onboarding]
related:
  - "[[pulse]]"
  - "[[identity-model]]"
  - "[[arc-tokens]]"
  - "[[component-library]]"
last-reviewed: 2026-12-30
---

# Pulse Onboarding

Pulse shows this first-run flow when a user opens the app on an account that has not completed onboarding. It is a six-step linear stepper with themed illustrations that match `pulse/DESIGN.md`.

## State machine

| Step | Screen | Captures |
|------|--------|----------|
| 1 | Welcome | — |
| 2 | What Pulse is | — |
| 3 | Pick interests (≤ 8) | `interests` |
| 4 | Location permission | `locationPerm` |
| 5 | Notifications permission + reminders opt-in | `notificationsPerm`, `notificationsOptIn`, `eventRemindersOptIn` |
| 6 | Finish (POST /complete) | — (writes captured state) |

## Identity keying — account, not profile

Onboarding state is keyed by **OSN accountId**, not by the JWT-asserted profileId. A user with two profiles on the same account onboards once.

The `accountId` privacy invariant in `[[identity-model]]` rules out putting accountId on the access token (see `osn/api/tests/privacy.test.ts` — explicitly tests that JWTs and API responses never carry it). So Pulse resolves it server-side via ARC:

```
JWT.profileId
  → pulse_profile_accounts cache
  → (cache miss) → ARC GET /graph/internal/profile-account?profileId= → osn/api
  → upsert mapping → return accountId
```

The mapping is immutable from Pulse's perspective (OSN does not move profiles between accounts), so a cache hit is authoritative — no staleness handling needed.

A leave also writes the leaving profile's mapping, from the account osn-api's step-up answer names, unless Pulse has erased that account. A mapped profile with no leave job counts as one that *uses Pulse*: a leave asks osn-api to close the account's enrolment only when no other profile of the account uses Pulse, and a profile's hard delete keeps `pulse_account_onboarding` while another profile of the account is mapped or has a leave job ([[pulse#Enrolment notices]]). A cache miss that writes the mapping while the account's last ask is `left`, and the profile has no leave job, asks osn-api to reopen the enrolment. The mapping goes at the profile's hard delete or the account's erasure.

## Schema (Pulse)

Both tables are additive, defined in `pulse/db/src/schema/onboarding.ts`:

```sql
pulse_account_onboarding (
  account_id TEXT PRIMARY KEY,
  completed_at INTEGER NOT NULL,
  interests TEXT NOT NULL DEFAULT '[]',  -- JSON-encoded string[]
  notifications_opt_in INTEGER NOT NULL DEFAULT 0,
  event_reminders_opt_in INTEGER NOT NULL DEFAULT 0,
  notifications_perm TEXT NOT NULL DEFAULT 'prompt',  -- granted|denied|prompt|unsupported
  location_perm TEXT NOT NULL DEFAULT 'prompt'
);

pulse_profile_accounts (
  profile_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  INDEX (account_id)
);
```

Migration: `pulse/db/drizzle/0004_pulse_onboarding.sql`.

**Why a JSON column for interests**: cheapest path for SQLite under the current load. If interests grow into joined queries (e.g. "show me events in categories my friends like"), migrate to a `pulse_user_interests(account_id, category)` join table.

## OSN endpoint

`GET /graph/internal/profile-account?profileId=` → `{ accountId }` or 404.

ARC-protected with the **dedicated `graph:resolve-account` scope** (audience `osn-api`) — NOT the generic `graph:read` used by the sibling internal-graph endpoints. A leak of the profileId → accountId mapping breaks the multi-account privacy invariant, so only services that key state by account get the scope: pulse-api (this onboarding flow — the bridge registers `graph:read,graph:resolve-account` at boot and requests the resolve scope per call) and cire-api (account linking). A `graph:read`-only token gets 401. Defined in `osn/api/src/routes/graph-internal.ts`.

## Pulse endpoints

| Method | Path | Auth | Rate limit | Notes |
|--------|------|------|------------|-------|
| GET | `/me/onboarding` | Bearer (user access token) | 60 / min per IP, fail-closed | Returns `{ completedAt, interests, *_opt_in, *_perm }`. Sets `Cache-Control: private, max-age=30`. Defaults when no row exists. |
| POST | `/me/onboarding/complete` | Bearer | 10 / 5 min per IP, fail-closed | Idempotent — re-reads the row after `onConflictDoNothing` so the response always matches durable state (closes the race-loser TOCTOU). Validates payload with Effect Schema (≤ 8 interests, closed-set categories + perm outcomes). A first completion by a profile with no leave job asks osn-api to open the account's Pulse enrolment ([[pulse#Enrolment notices]]). An account Pulse has erased (`pulse_account_purges`) stores nothing and gets 401. |

**Privacy**: response shapes never carry accountId. Tested explicitly in `pulse/api/tests/routes/onboarding.test.ts`.

## Frontend

- Route: `/welcome` (`pulse/web/src/routes/welcome.tsx`), lazy-loaded.
- Stepper: `pulse/web/src/components/onboarding/OnboardingStepper.tsx` — owns step index + captured state, calls `/complete` on finish.
- Step components: `Step1Welcome` … `Step6Finish` — one file per step, each composes the shared `StepShell`.
- First-run gate: `OnboardingGate` in `pulse/web/src/components/OnboardingGate.tsx` — fetches status while a session exists; if `completedAt === null` and the user isn't on `/welcome` and the session isn't already resolved, redirects to `/welcome`. **Fetch source is keyed only on the signed-in profile id** (`session()?.osnProfileId`, not the pathname): signing in as someone else checks again, and moving between routes never re-fetches, where a pathname key would fetch on every move to and from `/welcome`. The pathname check lives in the redirect effect, which also reads `isOnboardingResolvedThisSession(profileId)` itself, since nothing tracks `sessionStorage`.
- Resolved-this-session: `markOnboardingResolvedThisSession(profileId)` / `isOnboardingResolvedThisSession(profileId)` in `pulse/web/src/lib/onboarding.ts`, backed by `sessionStorage` (key `pulse:onboarding-resolved`, holding the profile id it was set for). Another profile signed in on the same tab is not covered, so the gate fetches its status, which writes that profile's mapping. Set on BOTH skip and completion — the gate's read (`createRead`, `pulse/web/src/lib/read.ts`) is keyed on the profile and keeps the pre-complete status, so without this flag a successful `POST /me/onboarding/complete` followed by `navigate("/")` would bounce the user back to `/welcome` (the redirect-loop fix). Server-side state stays authoritative — next session boot fetches fresh and sees `completedAt` set.
- End to end: `pulse-event-rsvp` ([[testing-patterns#The end-to-end suite]]) has the host press "Skip for now" and the guest walk all six steps with location and notifications granted, then reads the guest's `pulse_account_onboarding` row (interests, both opt-ins, both permission outcomes) and checks the host has none. Back, the step-2 skip, denied or unsupported permissions, the eight-interest cap and the failure toast stay with the web unit tests.

## Themed illustrations

Six SVGs in `pulse/web/src/assets/onboarding/`:

| File | Step | Token usage |
|------|------|-------------|
| `welcome-pulse.svg` | 1 | `--pulse-accent`, `--pulse-accent-soft`, `--pulse-accent-strong` (concentric pulse rings, CSS-animated) |
| `value-map.svg` | 2 | `--pulse-accent`, `--pulse-accent-strong`, `--card`, `currentColor` (city blocks, river, heat blob, three coloured pins) |
| `interests-glyphs.svg` | 3 | `--pulse-accent`, `--pulse-accent-strong`, `--pulse-accent-soft` (Instrument Serif glyph constellation; chips render their own glyphs via `CategoryGlyph.tsx`) |
| `location-pin.svg` | 4 | `--pulse-accent`, `--pulse-accent-strong`, `--pulse-accent-fg`, `currentColor` (map vignette, animated pin drop + ring) |
| `notifications-ember.svg` | 5 | `--pulse-accent`, `--pulse-accent-soft`, `--pulse-accent-strong`, `--pulse-accent-fg` (folded coral envelope + radiating rings) |
| Finish date stamp | 6 | Inline JSX in `Step6Finish.tsx` (today's date on the reader's clock) — same vocabulary as the Event Card date stamp in `pulse/DESIGN.md` |

Per-category glyphs live as inline JSX paths in `CategoryGlyph.tsx` — single import, recolour via `currentColor` from the chip's `aria-pressed` state.

**Motion budget**: CSS keyframes only (no Lottie/Rive). Pulse rings, ember rings, pin drop, step transitions. Honours `prefers-reduced-motion` — infinite ring animations collapse to a still frame.

## Observability

| Metric | Type | Attributes |
|--------|------|-----------|
| `pulse.onboarding.status.fetched` | counter | `completed: "true" \| "false"` |
| `pulse.onboarding.completed` | counter | `result`, `notifications_opt_in`, `event_reminders_opt_in`, `notifications_perm`, `location_perm`, `interests_bucket` (`"0" \| "1-3" \| "4-6" \| "7-8"`) |
| `pulse.onboarding.interests.selected` | histogram | (none — bucket 0…8) |
| `pulse.onboarding.profile_account.resolved` | counter | `source: "cache" \| "bridge"`, `result` |

All attribute types are bounded string-literal unions (no profileId / accountId / requestId — those go on spans).

| Span | Function |
|------|----------|
| `pulse.onboarding.profile_account.resolve` | `resolveAccountId` |
| `pulse.onboarding.status.get` | `getOnboardingStatus` |
| `pulse.onboarding.complete` | `completeOnboarding` |

`Effect.logError` on database failures in `completeOnboarding`. No `console.*` calls. No new redaction fields needed (payload contains no PII / secrets).

## Future extensions

- `@pulse/web` uses the standard browser geolocation/notification APIs; the native iOS app is a separate Swift target with its own permission prompts and does not load this bundle.
- Settings page surface for revisiting captured prefs (interests, reminder opt-in). The service already has the `updateOnboardingPrefs` shape sketched out; it needs a route + UI.
- Friend-suggestion step (post-step-3) once OSN exposes a "people on Pulse you may know" recommendation feed.
