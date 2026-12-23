---
title: Cire organiser overview
tags: [systems, cire, organiser]
related:
  - "[[cire]]"
  - "[[cire-checklist-tasks]]"
  - "[[cire-budget]]"
  - "[[cire-platform-plan]]"
  - "[[cire-landing]]"
  - "[[cire-auth]]"
last-reviewed: 2026-12-24
---
# Organiser Overview

The Overview (`cire/host/src/components/Overview.tsx`) is the module shell's
landing view: "how's the wedding tracking?" at a glance. For a brand-new wedding
(no events, no households) it shows `GettingStarted` instead.

## The first load

`Portal` in [OrganiserApp.tsx](../../cire/host/src/components/OrganiserApp.tsx)
sends the session read and `GET /api/organiser/weddings` together, and the
dashboard takes that first weddings answer once.

- A first weddings read that failed is not used: the dashboard reads again.
- A session check that failed aborts it, so its late 401 cannot sign out the
  person who presses "Try again".
- A signed-out visitor costs one extra weddings request, answered 401.
- "Checking session…" and "Loading weddings…" stay hidden for the first two
  seconds (`late-line` in `global.css`). `GET /api/auth/session` can wait
  a second for the identity API, so a shorter hold would still flash.
- Nothing about the session or the weddings is kept in browser storage: signing
  out must leave no account data behind.

`tests/components/OrganiserApp.first-load.browser.test.tsx` covers each of
these.

## Widgets

- **What's next** (the first card under the briefing) — one agenda merging upcoming
  schedule events, unpaid budget payments with a due date, and open checklist
  tasks with a due date. Built by the pure `lib/overview-agenda.ts`
  (`buildAgenda`) and split by `groupAgenda` into Overdue, This week (the seven
  days from today) and Later; an empty group is not drawn. The agenda drops past
  events. Horizon 90 days, ≤ 6 upcoming items + all overdue. Each row links to
  its module (event → Schedule, payment → Budget, task → Checklist).
- **Countdown** — days to the first event of any kind that has not passed, an
  engagement party included, with the event's name; on the last two days
  "Tomorrow!" and "Today!" stand in place of the figure. With no such event, the
  wedding's month and no number, under the head "Wedding month". With neither,
  "No month yet" and, for an owner, a button to Settings. `weddingCountdown` (`src/lib/wedding-month.ts`) is the one rule, and
  the rail's wedding card counts by it too
  ([[cire-host-portal-layout#Layout switches worth knowing]]).
- **RSVPs** — rolled-up totals + a responded/invited progress bar + a per-event
  attending breakdown (first 5 events). Data from `/rsvps` (already per-event).
- **Guests & schedule** — household + event counts, guest estimate.
- **Checklist** — open-task count + an N-of-M completion bar (`taskCounts`).
- **Budget** — spend vs cap with a bar (red when over) + the next payment.

## Data

No dedicated Overview endpoint. The Overview reads everything from the shared
weddingId-keyed stores (events, guests, tasks, budget, vendors, settings,
replies and their changes), each filled by its `ensure…Loaded` call, all fired
in parallel by one `Promise.allSettled` as the view mounts
(`cire/host/src/components/Overview.tsx`). Any source that fails to load
contributes nothing to its widget (soft-fail) — the page never blanks. Events
that fail leave the countdown on the month, as having none does. Settings that
fail while no event is coming make the countdown say it could not load, since
only settings that were read can say there is no month.

## Agenda merge rules (`overview-agenda.ts`)

Pure + unit-tested. `now` is injected. All dates normalised to a local
`YYYY-MM-DD` key via `toLocalDateKey` (accepts ISO datetime / date string /
ms-epoch). The Countdown takes an event's day through the same function, the day
it falls on where the reader is, so the two never disagree across timezones.
Excludes: past events, paid payments, done tasks, undated payments/tasks.
Deterministic tie-break: same date → event < payment < task → label.

## The wedding list

Before a wedding is open, the portal shows `WeddingList`
(`cire/host/src/components/WeddingList.tsx`): the organiser's weddings to open,
the ones they deleted and can still restore, and the create form. With no
weddings the form shows at once; otherwise it opens behind "+ Create a wedding".

### Setup state

cire-api can record how far a couple is through setting a wedding up. The portal
has no setup pages yet and calls none of this, and nothing starts setup:
`POST /api/organiser/weddings` leaves the step NULL.

| Column (`weddings`) | Holds |
|---|---|
| `onboarding_step` | The page setup has reached: `partner`, `month`, `size` or `plan`, in that order. NULL on a wedding that never began setup. A trigger pair refuses any other value |
| `onboarding_completed_at` | When setup finished; a CHECK refuses it without a step |

A wedding is in setup while it has a step and no completion time.

`PUT /api/organiser/weddings/:weddingId/onboarding` saves it, for an owner only
(`weddingOwner()`, [[cire-auth]]). The body is `{ "step": … }` or
`{ "completed": true }`; both, neither, or any other key is a 400, and a body over
1 KB a 413. It answers
`{ "setup": { "step": … } }`, or `{ "setup": null }` for a wedding not in setup.

- **A step only moves forward.** An earlier page than the stored one changes
  nothing and answers the stored one, so of two owners saving at once the
  further page wins.
- **Finished stays finished.** A later save changes nothing, the completion time
  included, and answers null; so does any save on a wedding that never began.
- Both rules sit in the write's own `WHERE` (`cire/api/src/services/onboarding.ts`).
  A save records progress, not an edit, so it stamps neither `updated_at` nor
  `updated_by_osn_profile_id`.

`GET /api/organiser/weddings` carries `setup: { step }` on a wedding in setup, to
its owners alone. A save counts on `cire.onboarding.state_saved`
(`result: ok | error`, `kind: step | completed`) under the span
`cire.onboarding.save`. Tests: `cire/api/tests/routes/onboarding.test.ts`.

### Arriving from the marketing site

cireweddings.com's closing field links here as `/?name=<the couple's names>`
([[cire-landing#The claim field]]). `WeddingList` opens the create form with the
names in its field, even for an organiser who already has weddings, and drops
`name` from the address at once, so a reload or a second wedding starts empty.
The value comes from a link anyone can write, so `lib/name-prefill.ts`:

- strips the control characters other than whitespace, the characters that
  reorder text around them (U+202A–202E, U+2066–2069, U+200E, U+200F, U+061C)
  and the ones that draw nothing (U+00AD, U+180E, U+200B, U+2060–2064, U+FEFF,
  U+FFF9–FFFB, the tag characters U+E0000–E007F). The zero-width joiner and
  non-joiner stay, for emoji sequences and Persian and Indic names; a
  subdivision flag such as England's, built from tag characters, arrives as a
  plain black flag;
- turns each run of whitespace, line breaks and Unicode spaces included, into
  one space, so padding cannot push text past the field's edge, then trims;
- cuts it to 120 UTF-16 units, the length cire-api's `MAX_DISPLAY_NAME` check
  counts, never splitting a character;
- only fills the field. Nothing submits until the organiser presses "Create
  wedding", and the name is shown nowhere else.

Letters that draw as blank space, such as the Hangul filler (U+3164), pass: no
character class removes them without refusing real names. The organiser
reading the field before pressing "Create wedding" is what catches a name that
is not theirs.

A signed-out visitor keeps the parameter through sign-in: `RequireAuth` sends
them to `/login/?returnTo=/?name=…`, and `SignInPanel` returns them to that path,
as it does any same-origin path. Tests: `WeddingList.prefill.dom.test.tsx` and
`SignInPanel.test.tsx` in `cire/host/tests/components/`, and the
`cire-checklist-starter` E2E flow, which arrives at `/?name=Amara%20%26%20Sam`
signed out, signs in from the `/login/?returnTo=` it is sent to, finds the names
in the form and gone from the address, and cancels with nothing sent. The
marketing site's half, the link itself, is `cire-landing-home`'s
([[cire-landing#Tests]]).
