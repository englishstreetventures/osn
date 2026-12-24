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
only settings that were read can say there is no month. A budget that fails
makes its card say so, and caches nothing, since My vendors and the inbox share
that cache.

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
the ones they deleted and can still restore, and a button that opens setup for a
new one, "Plan your wedding" or "Plan another wedding". With no weddings, live or
restorable, the first load of the list address opens setup itself, once per page
load, so "Not now" leaves the person on the list.

### Setup

A new wedding goes through setup before its dashboard: names, partner, country,
month, size and, when an upgrade is for sale, plan. Each page saves before the
next one shows. The code is in `cire/host/src/components/setup/`.

| Address | Shows |
|---|---|
| `#/weddings/new` | The names page, over the list. Its first press creates the wedding |
| `#/w/<id>/setup/<page>` | That page, over the wedding's Overview |

| Page | Asks | Saves |
|---|---|---|
| `names` | The two names, or one wedding name | The wedding, titled "A & B"; later, a new title. The invite link never changes |
| `partner` | The partner's Musubi handle | A seat as owner, once a dialog has asked |
| `country` | Where they are based | `country`, and the currency that goes with it |
| `month` | The month and year, or "We haven’t decided" | `weddingMonth` |
| `size` | About how many guests, the budget and its currency | `guestCountEstimate`, `budgetTotalMinor`, `currency` |
| `plan` | Ivory, Gold or Crimson | Nothing for Ivory; for the others a checkout, or a code |

**The country gives the budget its currency.** `guessPlace` (`lib/place-words.ts`)
offers a first guess from the browser's time zone, or else its languages, and the
line under the field says it is one. The currency follows the country only while
nobody has chosen another. Where this browser cannot show the country's own money
the budget starts in US dollars, and the line says so. Text that names no country
is refused at the field. If money gifts are already on, the currency stays as it
is and the page says why. The page sends that currency as
`startingCurrency: { from, to }`, and `PUT …/settings` writes `to` only while the
wedding still holds `from` and has no budget, saving the country either way, so a
currency or a budget somebody else saved meanwhile stands. The size page sends a
budget and the currency it was typed in together. The lists are `@cire/places`, which the portal reads only
in lazy chunks and cire-api checks each save against. Both answers are changed
later in Settings › Profile, where neither moves the other.

A page past the one reached shows the one reached. A wedding that is not in
setup, or whose caller is not an owner, has its address replaced by `#/w/<id>`.

- **Setup owns its frame.** `createSetupSession` (`setup-session.ts`) holds it as
  `open`, `sealing`, `leaving` or `closed`. The list of weddings is read again on
  its own, so a frame worked out from that list could close mid-word; an open one
  closes only when the address leaves setup, the wedding is gone, or this person
  is no longer an owner of it. The last goes to the dashboard, with a toast that
  says only owners can finish setting up.
- **`setup-host.tsx` is the part in the first load.** It decides when an address
  opens setup, and draws `Setup.tsx`, a lazy chunk. An address, a return from Stripe
  or a `?name=` that leads to setup starts to fetch it at boot (`warmSetupAt`). So
  does a pointer or focus on a button that opens setup, or on the tile of a wedding
  still in it, and opening the switcher or ⌘K where such a wedding is listed
  (`warmSetupIn`). If the chunk does not load, a toast says
  so and the dashboard or the list shows. It mounts setup afresh for each wedding
  the address opens it at.
- **What is beneath is `inert`** and does not scroll, and ⌘K does nothing; a
  palette that is open closes. The scroll is held by `data-setup-open` on
  `<html>` (`styles/global.css`), never by writing `overflow` there: the palette
  and the dialogs write it too, and each puts back what it found. The Overview
  mounts beneath on the last page, once the page has finished moving in and the
  browser is idle, and the wave is made ready after it; the last press mounts it at
  once if it is not there yet. `release()` takes `inert` off, flushes,
  then focuses the heading beneath, or `<main>` where none takes focus, as on a
  helper's run sheet: focus on an element still `inert` is lost.
- **Setup's history entries carry `setupDepth`** (`lib/entry-state.ts`), how many
  of its own lie below. Finishing and "Finish later" both go back over them and
  put `#/w/<id>` in place of the first, so Back from the dashboard leads to the
  list.
- **A press acts on the page it was made on.** `goOn` notes the page before it
  waits for anything, so what a press waits for goes in the work it is given. An
  answer that comes after they have left the page moves nothing.
- **A finishing save has 15 s**, since the frame is `sealing` while it runs.
  After that it is a failed save: the browser drops the request, and the next
  press sends it again. One already on the server cannot be stopped, so it may
  still land. When they leave after a finish whose answer was lost, the list is
  read again, so a wedding that did finish does not ask to be finished.
- **Saves of a wedding's settings take turns**, from setup and from Settings
  (`inSettingsTurn` in `lib/settings-saved.ts`), so the last one pressed is the last
  one written. Each has 15 s, and one called off before its turn is never sent.
  `PUT …/settings` takes a body of 4 KB at most and 60 saves a minute from one
  person.
- **A retry after a lost answer to the create** reads the list first, and takes
  up a wedding of that name only if it was not there before, this person owns it,
  its setup is at `partner`, and its hosts, read then, are this person alone. A name
  proves nothing: anybody can be seated on somebody else's wedding. If the hosts
  cannot be read, it takes up nothing and makes nothing, and the page asks for
  another press.
- **A page sends only what changed on it**, so two owners do not put back each
  other's answers. It also sends each answer it has already tried to save, since
  a save may have landed where the step after it failed. What is typed and not
  saved stays while the frame is up.
- **Skip puts back what the page was drawn with**, where a save landed and the
  step after it failed. It reads the settings again first and changes only an
  answer that is still one this page sent, so a co-owner's newer one stands. If
  that read fails it puts nothing back.
- **The last press ends in a wave.** The envelope shuts while the save is out, is
  sealed once it lands, and the Gilded wave (`@cire/waves`) uncovers the Overview:
  `last-wave.ts` loads and runs it, and `beat.ts` keeps the time. The page beneath
  is given back in the turn the frame hides, and the address becomes `#/w/<id>`
  only when the dashboard has taken over, about 1.7 s after the wave leaves. Without
  the wave's code, or under `prefers-reduced-motion`, the frame closes or fades
  and the rest is the same. How it looks: `cire/host/DESIGN.md` §4, Setup's motion.
- **The scene is a picture** (`setup/scene/`): hidden from assistive technology, its
  files read as they are needed, and nothing waits for them. The season table
  (`scene/calendar.ts`) and the pictures come from `cire/host/scripts/setup-scene/`.
- **"Finish later"** goes to the Overview; from the names page, "Not now" goes to
  the list. `FinishSetupLink` then stands over every module,
  for an owner, until setup is finished.

A payment made on the plan page comes back to it: [[cire-upgrades#The portal]].
Tests: `cire/host/tests/components/setup/` and `OrganiserApp.setup.dom.test.tsx`
beside it, over the fake API in `tests/test-support/setup-api.ts`.

### Setup state

cire-api records how far a couple is through setup. `POST /api/organiser/weddings`
puts a new wedding at `partner` and answers `setup: { step: "partner" }`.

| Column (`weddings`) | Holds |
|---|---|
| `onboarding_step` | The page setup has reached: `partner`, `country`, `month`, `size` or `plan`, in that order. NULL on a wedding that never began setup. A trigger pair refuses any other value |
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
`cire.onboarding.save`. Tests: `onboarding.test.ts` and
`onboarding-country.test.ts` in `cire/api/tests/routes/`.

### Arriving from the marketing site

cireweddings.com's closing field links here as `/?name=<the couple's names>`
([[cire-landing#The claim field]]). The portal opens setup's names page, even for
an organiser who already has weddings. Two names joined by one " & " fill its two
fields; anything else fills a single "Wedding name" field. `name` leaves the
address at once, so a reload or a second wedding starts without it.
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
- only fills the fields. Nothing is sent until the organiser presses "Continue",
  and the name is shown nowhere else.

Letters that draw as blank space, such as the Hangul filler (U+3164), pass: no
character class removes them without refusing real names. The organiser
reading the field before pressing "Continue" is what catches a name that
is not theirs.

A signed-out visitor keeps the parameter through sign-in: `RequireAuth` sends
them to `/login/?returnTo=/?name=…`, and `SignInPanel` returns them to that path,
as it does any same-origin path. Tests: `setup/NamesPage.prefill.dom.test.tsx`
and `SignInPanel.test.tsx` in `cire/host/tests/components/`, and the
`cire-checklist-starter` E2E flow, which arrives at `/?name=Amara%20%26%20Sam`
signed out and signs in from the `/login/?returnTo=` it is sent to. It
then goes through setup to the dashboard. The marketing site's half, the link itself, is `cire-landing-home`'s
([[cire-landing#Tests]]).
