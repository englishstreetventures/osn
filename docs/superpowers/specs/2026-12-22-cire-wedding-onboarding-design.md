# Cire: setting up a new wedding — design

Epic: englishstreetventures/osn#1294. Issues: #1305, #1306, #2972, #1289, #1309, #1307, #1311, #1310; the invite's setup is #2973. Status: approved by the owner, 2026-12-22. Code facts read on `origin/main` at 3750fda9e.

## Goal

A couple who starts a new wedding answers six short pages and may choose a paid plan. The last button sends a full-page wave across the screen, which lifts the setup pages away and leaves their dashboard.

The bigger jobs come later, each when the couple first opens that part of the dashboard: events, guests, and the invite. Each has its own short setup that they can cancel if they are not ready.

The main setup replaces `cire/host/src/components/CreateWeddingForm.tsx`, one form that asks for a name and a code style.

## Part 1: the main setup

| | Page | What it asks | Skip? | What it changes |
|---|---|---|---|---|
| 1 | Whose wedding is it? | Two names | No | The wedding's title and link |
| 2 | Planning together? | The partner's Musubi handle | Yes | The partner is an equal owner, and can finish the setup too |
| 3 | Where are you based? | One country | Yes | The currency; the colours of the desk and the months |
| 4 | When is it? | Month and year, or "We haven't decided" | "We haven't decided" is an answer | "June 2027" on Overview, once there is an event or a household; checklist due dates |
| 5 | How big, and how much? | Guests expected; budget and its currency | Yes | The plan page's advice; Overview; the budget |
| 6 | Which plan suits you? | Ivory, Gold or Crimson; "Have a code?" | Ivory is free, first and chosen by default | The wedding's tier |
| | The wave | | | The dashboard |

"Step 2 of 6" is plain text. The count leaves out page 6 where nothing is for sale.

Through every page the couple's own invitation is made in front of them, on a linen cloth: their names, the stamp of where they are based, the light and colours of the month, the size of the pile, the envelope of their plan. The last press seals it. Once a country is known, the cloth and the months take the colours of that country's season, from a table of country by month. The owner approved this look on 2026-12-23.

### 1. Names

Two fields, both required. The first is filled from the Musubi profile name. The title is "Mia & Sam", shown as they type. The landing page's `?name=Mia%20%26%20Sam` link still works: a value with one " & " fills both fields.

Submitting creates the wedding, because the next page needs one to add the partner to. The code style is not asked: it is `secure`, and Settings changes it.

Only the title is stored, in `weddings.display_name`. Going back to this page splits the title at its one " & "; a title with none or several shows as a single field. No new personal data is held.

### 2. Partner

The handle field from the Hosts panel, adding them with the role `owner`, under their name from page 1: "Add Sam". The page says plainly that Sam needs a Musubi account, and can be added later from Settings. Adding them asks first, as the Hosts panel does, because an owner can do everything the couple can.

Once added, the partner sees the same unfinished setup and may carry it on. If one of them finishes while the other still has it open, the other's next press takes them to the dashboard.

### 3. Country

One country, chosen from a list that narrows as they type. It is guessed from the browser's time zone, then its language, and the page says it is a guess and where it came from. It is never taken from the IP address.

It is where the couple live, not where the wedding is: an event can be anywhere. It sets the currency, and the page says so. A budget already saved, or a currency picked by hand, is not changed by it. Skipping saves no country and keeps the guessed currency. Settings shows the country and can change or clear it.

### 4. Month

A wedding has a **month**, not a day. The owner's reason: "more often people have multiple events so it doesn't mean too much." The events carry the real dates.

This holds across Cire, not only in setup:

- Settings asks for a month and year in place of a date.
- Overview's countdown counts days to the first event that has not yet passed. With no such event it shows the month and no number.
- Checklist due dates count from the first event in or after the month. Until there is one they count from the 1st. With no month chosen they count from the first event of all.
- The month is when the wedding starts. An event before it, such as an engagement party, is a pre-wedding event, and nothing marks it.
- The settings export writes the month.
- A month that has passed cannot be chosen, in setup or in Settings. A saved month that has since passed stays.

Guests never see the wedding's date today, so nothing changes for them.

### 5. Guests and budget

Two optional number fields and a currency. The currency is a list of real currencies, filled in from the country, or from the browser's guess where they skipped it. All three save through `PUT …/settings`, which already accepts a budget on every tier.

### 6. Plan

Three cards with prices from the billing catalogue, never written in code. Ivory is first and chosen: "Start with Ivory for free". When the guest estimate is above a plan's cap, that card says so: "You expect 140 guests. Ivory holds 100." "Have a code?" sits below (`UnlockCodeDialog`).

- **Ivory** finishes setup and starts the wave.
- **Gold or Crimson** goes to Stripe. The couple returns to this page, which confirms the payment and then shows one button, "Open your dashboard". That press starts the wave.
- **Cancelled or failed payment** returns to the cards with a sentence saying nothing was charged.
- **Payment still being confirmed** after the usual polls: the page says so and shows "Open your dashboard". The tier rises on its own later, as it does today.

Production does not sell plans yet (`WEDDING_UPGRADES_ENABLED` is on in dev only). Where the catalogue lists nothing, or cannot be read, this page does not show and page 5's button finishes setup.

### The wave

`GildedWave` from `cire/waves`, which the invite preview uses now. Setup is a full-window frame with the real dashboard already loaded and inert beneath it. Finishing runs the wave in its existing "give the page back" direction, outward from the button pressed. Focus then moves to the dashboard's heading.

- With reduced motion, or a browser without View Transitions, the wave is its existing short fade.
- If the wave's code fails to load, setup closes at once.
- Saving comes first: a failed save keeps the couple on the page with an error, and no wave runs.
- After the wave, the browser's Back goes to where they were before setup.
- The wave has only run at phone and tablet widths. Phase 2 measures it across a full desktop window before it ships.

### Leaving and coming back

- Each page saves when submitted. The server keeps the furthest page reached, so setup resumes there on any device, for either owner.
- Someone with no weddings lands in setup. Someone with weddings sees the list, with "Plan another wedding" in it.
- Opening an unfinished wedding from the list resumes setup. A link straight to a module opens that module, with a "Finish setting up" link. Setup never blocks the dashboard.
- A quiet button leaves setup at any page: "Not now" on the names page goes to the list, and "Finish later" after that goes to Overview.
- Only owners see setup. Weddings that exist today never see it.

Every page has its own address, so the browser's Back button works: `#/weddings/new` for the names, then `#/w/<id>/setup/<page>`. `parseRoute` reads `#/weddings/<id>` as an old-style link, so `new` is matched first. On each page change focus moves to the question, which is the page's `<h1>`, and the document title follows.

## Part 2: a first-time setup for each module

One pattern, used by Events, Guests and later the Invite.

- **When it opens.** By itself, each time an owner or editor opens a module that has nothing in it.
- **Where.** Inside the module's own panel, with the rail still there. It is not full-window and has no wave: the couple is already in their dashboard.
- **Cancel.** "Not now" is on every page and closes it at once. Nothing typed is kept, and nothing half-made is saved.
- **After that.** Cancelling shows the module's empty state, whose button opens the setup again. The next visit to the module opens it by itself, until the module has something in it. Nothing is stored about it: whether the module is empty is the only test.
- **Saving.** Nothing is written until the last page's button.
- Viewers and helpers never see it, nor does anyone in a module the plan locks.

### Events

1. **Which events are you having?** Ceremony, Reception, Rehearsal dinner, Welcome drinks, Farewell brunch, or their own. Or *I have a spreadsheet*, which takes a Cire events sheet and goes to page 3.
2. **When and where?** For each event, a date, a start time and an optional venue. The date picker opens on the wedding's month, and the time zone is the browser's.
3. **Does this look right?** What will be added, then the button that adds it.

An event needs a start time, so one left without a date is not added, and page 3 says so.

### Guests

1. **Do you have a list already?** *A WithJoy file* (template or "Export All Guests"), *a spreadsheet* (Cire's guests sheet), or *I'll add them myself*, which opens the guest editor.
2. **Match the events.** Shown only when the file names events the wedding does not have. For each: choose one of the wedding's events, add it with a date and time, or leave it out. WithJoy's main event has no name in the file, only `RSVP`, so the page calls it "the main event".
3. **Does this look right?** Households, guests, the columns ignored and why, then the button that adds them.

The existing preview and apply calls do the work, and one call can already carry new events and guests together.

**A list bigger than the plan** is refused on apply today. The preview knows the count, so page 3 says it first, "Your list has 140 guests. Ivory holds 100.", with the upgrade dialog where a plan is for sale. A list is never cut to fit.

### Invite

Same pattern, its own spec. The owner named the RSVP deadline as one of its questions.

## Data and API

New columns on `weddings`:

| Column | Type | Rule |
|---|---|---|
| `wedding_month` | text, nullable | `YYYY-MM`, held by a CHECK. Filled from `wedding_date` by the migration |
| `country` | text, nullable | Where the couple are based, a two-letter ISO code held by a CHECK. Phase 2 |
| `onboarding_step` | text, nullable | The furthest page reached: `partner`, `country`, `month`, `size`, `plan`. Empty for a wedding not made through setup |
| `onboarding_completed_at` | timestamp, nullable | Set once |
| `getting_started_dismissed_at` | timestamp, nullable | Replaces a `localStorage` key, so both owners see the same list (phase 6) |

A wedding is in setup when `onboarding_step` is set and `onboarding_completed_at` is not. Existing weddings have neither, so the migration has nothing to fill in for them.

The migration also moves the due dates of open starter tasks to count from the first event or the 1st, so they change once, at the release, and not at the couple's next Settings save. A due date the couple set themselves is never touched.

The module setups store nothing.

`wedding_date` stays in the table, unread, until a later migration drops it. That keeps the running Worker working during a deploy, and keeps the exact days existing weddings entered until the owner agrees to lose them.

`planning_stage`, in #1305, is not added: the owner left that question out.

- `POST /weddings` is unchanged; it already takes a title and defaults the code style.
- `PUT …/settings` takes `weddingMonth` in place of `weddingDate`. For one release it takes and answers both, so the API and the portal can ship together.
- `PUT …/settings` (phase 2) takes `country`, and refuses a new currency that is not a real one and a new month that has passed. A value the wedding already holds always saves.
- `PUT …/onboarding`, owners only, takes a page reached or `completed`. A page only moves forward, a finished setup never reopens, and both rules sit in the `WHERE` of the write. Repeating a call changes nothing.
- `GET /weddings` returns the onboarding fields.
- `POST …/upgrade/session` (phase 2) accepts `setup` as the place to return to, beside the modules it accepts now.

Everything else uses routes that exist: settings, hosts, import and upgrades.

## Approaches considered

1. **A full-window setup over the live dashboard, saved page by page, with the bigger jobs in their own modules** (chosen). The wave needs a full-window layer with a ready page beneath it. Adding the partner and checkout both need a wedding to exist midway, which saving page by page gives.
2. **One long setup that also imports events and guests.** The earlier draft. Seven pages before the dashboard, and an import that Ivory refuses above 100 guests before the couple has met the plans.
3. **Hold every answer in the browser and create the wedding at the end.** Leaves no half-made weddings, but the partner and Stripe pages have no wedding to act on.
4. **Setup pages inside the ordinary portal, with its rail and top bar.** The couple sees the dashboard's frame throughout, so the wave has nothing to unveil.

## Out of scope

- What the invite's first-time setup asks (its own spec).
- "Where are you up to?", which the owner left out.
- Inviting a partner by email or link. Neither exists for hosts.
- Zola files, until there is a real export to read.
- Turning on plan sales in production.
- Dropping `wedding_date` (#2979).

## Phases

One pull request and one session each.

1. **Month and setup state** (#1305). The `weddings` migration, its routes, and the month in Settings, Overview, the checklist and the export.
2. **The main setup and the wave** (#1306). Before code, the owner sees the pages and the full-window wave as a rendered prototype.
3. **Events setup** (#2972), with the shared pattern.
4. **WithJoy files** (#1289), in the Guests import that exists today.
5. **Guests setup** (#1309, rewritten from "import step").
6. **After setup** (#1307, #1311). The getting-started list follows the tier, opens each module's setup, and is stored on the server. Counters record each page seen, finished and skipped, and the time to the first invite code shared.
7. **Your plan in Settings** (#1310). The tier, what is used of its limits, and the plans above it. There is no move to a cheaper one.

4 depends on nothing here and can run beside any phase. The invite's setup (#2973) is designed after this work.

The host rail pull request (#2968) changes `DESIGN.md`, `Overview.tsx` and `api.ts`, which phase 1 also changes, so phase 1 starts once #2968 merges.

## Testing

- **End to end:** one flow runs from the landing link to the dashboard: names, partner skipped, country, month, sizes, Ivory, the wave, then cancels the events setup, sees it open again on the next visit, and finishes it. It reloads midway to prove resuming, and ends with screenshots of each page and the dashboard. It joins `cire-checklist-starter`'s sign-in, because the suite allows seven organiser sign-ins and is at its limit; that flow already opens the form this replaces.
- **In isolation, listed in each plan before its code:** the month's CHECK and the migration's fill; only owners write setup state; a page never moves back; a finished setup never reopens; a viewer never sees a module setup; a list over the cap is refused; reduced motion gives the fade.
- **In a real browser:** focus on each page change, Back, and the wave's frame times at desktop size.

## Decided

- The partner comes early. Owner, 2026-12-22: "Your partner should probably be one of the first things in the main onboarding".
- Separate, cancellable first-time setups. Owner, 2026-12-22: "we can do separate first time onboardings for things like your events, guests, invites for example. Those onboardings can be cancellable if you're not ready for them at that moment."
- A cancelled setup comes back on the next visit until the module has something in it. Owner, 2026-12-22, choosing "Next visit, until done".
- The invite's own setup is designed after this work, with an issue opened now. Owner, 2026-12-22, choosing "After this work".
- Event and guest import are part of onboarding. Owner, 2026-12-22: "we should probably have guest import and event import as well". They now sit in the Events and Guests setups.
- Plans come last in the main setup. Owner, 2026-12-22: "Last, as in the epic".
- The month in place of the date. Owner, 2026-12-22: "for wedding we'll just do month instead of exact date because more often people have multiple events so it doesn't mean too much."
- "We haven't decided" is allowed. Owner, 2026-12-22, choosing "Exact, month or undecided"; the exact day was then dropped, as above.
- Ends with a full-page wave that unveils the dashboard. Owner, 2026-12-22.

- Due dates count from the first event in or after the wedding's month once there is one. Owner, 2026-12-22, choosing "Count from the first event now", then "First event in or after the wedding's month"; with no month, "Count from the first event anyway".
- One month and no period, and no mark on a pre-wedding event. Owner, 2026-12-22, choosing "One month, the start" and "By the month". Their own invite and reply-by date are #2980.
- A new wedding's Overview keeps Getting started alone until there is an event or a household. Owner, 2026-12-22, choosing "Only once they add events or guests".
- Phase 1 ships in one release that carries both the date and the month. Owner, 2026-12-22, choosing "One release, both shapes".

- "Where are you based?" comes before the month: one country, saved, setting the currency. Owner, 2026-12-23: "something like "where are you based?" is what i was thinking of asking and we could explain that we want the reference currency"; "is it worth having two countries? we can stick to one for now."
- The months and the desk take the colours of the season, from a table of country by month. Owner, 2026-12-23: "We could honestly do a quick lookup table of like country by month and designate a season to everything".
- A month that has passed cannot be chosen. Owner, 2026-12-23: "currently you can choose a month thats already passed which shouldnt be possible."
- The invitation made on a desk is the look. Owner, 2026-12-23: "love this new version and the additions at each step"; "This looks SICK."
- The wave leaves from behind the button, with a pulse round it, as one slow fold and no ring. Owner, 2026-12-24. `cire/host/DESIGN.md` §4, Setup's motion, holds it and wins over Part 1.

This spec's calls, approved with it on 2026-12-22:

- The month replaces the date in Settings and Overview too, so a wedding never has both.
- `GildedWave`, not the other wave (`DistortionWave`): it is the default today and already runs in the direction needed.
- Every couple ends on Overview. #1306 chose the first screen from "Where are you up to?", which is gone.
- WithJoy support is included, because a couple who has just signed up will not have a file in Cire's own format.
