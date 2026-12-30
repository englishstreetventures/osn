---
title: Dates and times — Temporal from @shared/temporal
aliases:
  - Temporal
  - "@shared/temporal"
  - dates and times
tags:
  - shared
  - temporal
  - dates
status: current
packages:
  - "@shared/temporal"
related:
  - "[[frontend-patterns]]"
  - "[[backend-patterns]]"
  - "[[house-lint-rules]]"
  - "[[infrastructure-as-code]]"
  - "[[testing-patterns]]"
  - "[[monorepo-structure]]"
last-reviewed: 2026-12-30
---

# Dates and times

Code takes its dates and times from `Temporal`, imported from `@shared/temporal`, on every runtime: a Worker, a browser, Bun, Node and every test.

```ts
import { DateTimeFormat, Temporal } from "@shared/temporal";

const now: Temporal.Instant = Temporal.Now.instant();
const label = new DateTimeFormat("en-GB", { dateStyle: "long" }).format(
  Temporal.PlainDate.from("2026-12-17"),
);
```

Never the global `Temporal`, and never `Date` in a path that has moved off it. The global differs by runtime, so code that names it passes every unit test and fails where it ships:

| Runtime                                                                            | `globalThis.Temporal`                                                            |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Bun 1.5 (unit tests: `bun test` and `bunx --bun vitest`)                           | always                                                                           |
| Node 24                                                                            | never                                                                            |
| workerd at our compatibility dates                                                 | only with the `temporal` compatibility flag ([[#Workers and the temporal flag]]) |
| Browsers at the `.browserslistrc` floor ([[frontend-patterns#Supported browsers]]) | none; Chrome 144 and Firefox 139 ship it, Safari does not                        |

The package gives each runtime the same `Temporal`: the runtime's own where it has one, otherwise [temporal-polyfill](https://github.com/fullcalendar/temporal-polyfill)'s side-effect-free build. It writes no global and leaves `Intl` alone. The migration off `Date` runs in phases under englishstreetventures/osn#2889; until a path's phase reaches it, that path's existing `Date` code stays ([[#Lint]]).

## Which type for which value

| Value                                                                  | Type                     | Make it with                                                                                         |
| ---------------------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| A moment: a row's `created_at`, a token's expiry, a log time           | `Temporal.Instant`       | `Temporal.Now.instant()`, `Temporal.Instant.fromEpochMilliseconds(ms)`, `Temporal.Instant.from(iso)` |
| A wall-clock time in a named place: an event's start and its IANA zone | `Temporal.ZonedDateTime` | `Temporal.PlainDateTime.from(wall).toZonedDateTime(zone)`                                            |
| A calendar date with no time or zone: a task's due date, a birthday    | `Temporal.PlainDate`     | `Temporal.PlainDate.from("2026-12-17")`                                                              |
| A time of day with no date                                             | `Temporal.PlainTime`     | `Temporal.PlainTime.from("15:00")`                                                                   |
| A length of time: a TTL, a rate-limit window                           | `Temporal.Duration`      | `Temporal.Duration.from({ minutes: 15 })`                                                            |

Every type is a type member of the export too: `Temporal.Instant`, `Temporal.ZonedDateTimeLike` and the rest of temporal-spec's namespace, so a signature needs no second import. Zones are IANA names (`Australia/Sydney`), never an abbreviation or a fixed offset.

**A month with no day stays text.** A wedding's month (`weddings.wedding_month`) is `YYYY-MM`, or NULL while it is not decided, in the column, in the JSON and in the portal; a CHECK and the request schema hold the form. Text in that form sorts in time order, so SQL compares it with an event's day as text. Code that needs a day from it takes the 1st, `<month>-01`.

**Storage formats do not change.** A database column, a JSON body or a JWT claim keeps what it holds today: epoch seconds or milliseconds as integers, ISO 8601 strings. Code converts at the edge: `Temporal.Instant.fromEpochMilliseconds(row.createdAt)` on the way in, `.epochMilliseconds` or `.toString()` on the way out. `Instant.toString()` drops trailing zeros from the fraction (`2026-01-01T00:00:00Z`, `…00.78Z`); where the bytes must match what `Date.toISOString()` wrote, pass `{ smallestUnit: "millisecond" }` (`…00.000Z`, `…00.780Z`).

### In the identity API

`osn/api` and `osn/db` read time this way throughout. In `osn/api`, every moment is a `Temporal.Instant` and every length a `Temporal.Duration`, and both come from [osn/api/src/lib/clock.ts](../../osn/api/src/lib/clock.ts):

| Helper                                                | Does                                                                                                                                                               |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `now()`                                               | `Temporal.Now.instant()` cut to the whole millisecond, so every value derived from it is the integer `Date.now()` gave                                             |
| `duration({ hours, minutes, seconds, milliseconds })` | the one way the package builds a length; it takes no days, since `Instant.add` refuses days and every longer unit with a `RangeError` (a week is `{ hours: 168 }`) |
| `toEpochSeconds(at)`, `fromEpochSeconds(s)`           | the edge for a seconds column or a JWT `iat` and `exp`; `toEpochSeconds` floors                                                                                    |
| `toDbDate(at)`, `fromDbDate(row)`                     | the edge for a drizzle `mode: "timestamp"` column; `toDbDate` holds the one `house/no-date` directive in the package's source                                      |
| `ttlUntil(at)`                                        | the time left until `at`, never under a millisecond, for a store entry that must live until then                                                                   |

A length's constant drops its unit from the name (`ROTATION_GRACE`, `RECOVERY_COOLDOWN`, `CHALLENGE_TTL`), since the `Duration` carries it. Three things the types do not catch:

- **A `Duration` has no `valueOf`.** `<`, `+` and `*` on one throw `TypeError`; compare with `Temporal.Duration.compare`, and read a number with `.total("milliseconds")` where a shared library takes milliseconds (`windowMs`, a store TTL) or `.total("seconds")` for a JWT or a cookie `Max-Age`.
- **An `Instant` stays out of stored and compared values.** The durable coordination store serialises a value as JSON, where an `Instant` becomes an ISO string; a numeric expiry check against that string is always false, so the entry never expires. Store `.epochMilliseconds` (`osn/api/tests/lib/coordination/durable-ceremony-expiry.test.ts` holds this for a TOTP enrolment and a passkey challenge). A template literal or `===` on an `Instant` compares strings or object identity, not moments; use `.epochMilliseconds` or `Temporal.Instant.compare`.
- **`osn/db` cannot import `osn/api`.** Its seed and its tests build a `Date` for drizzle with the directive (`osn/db/tests/helpers/clock.ts`).

A length read on every request becomes its number once, where it is built, and the `Duration` stays beside it as the source: `MAX_AGE_SEC` next to `MAX_AGE` in `lib/cookie-session.ts`, and the access and step-up token lifetimes in seconds in `createAuthContext`. A timer subtracts two `now().epochMilliseconds` and divides, rather than building a `Duration` to read one number (`measureSeconds` in `metrics.ts`).

### In shared billing

`shared/billing` and `shared/billing-worker` hold every moment as a `Temporal.Instant` and every length as a plain number whose name says its unit (`leaseMs`, `graceDays`), since Effect's timeouts take numbers. The helpers are in [shared/billing/src/clock.ts](../../shared/billing/src/clock.ts): `now()` and `toEpochSeconds` as above, `after(at, ms)` and `msSince(at, from)`, and two that answer `null` for a number that is no moment, `instantOrNull(ms)` and `fromEpochSeconds(s)`.

- **The column does the converting.** The package owns its drizzle schema, so a time column there is a `customType` that holds an `Instant` and stores the integer milliseconds (`instant` in [sqlite-schema.ts](../../shared/billing/src/storage/sqlite-schema.ts)). No query converts by hand and no line needs the `house/no-date` directive. It needs `codec: "integer"`: without it drizzle hands `fromDriver` a `bigint` on `bun:sqlite` and a `number` on D1. The generated DDL is that of `integer(…, { mode: "timestamp_ms" })`. Prefer it to `toDbDate` in a package that owns its schema.
- **A number that is no moment gives no access.** `fromEpochMilliseconds` throws on `NaN`, a fraction or a number out of range, so each edge answers for one. A length from the policy or a time from Stripe becomes `null`, and an access end that is `null` gives no access. A stored value becomes the epoch, a time long past: `null` in `expires_at` is a grant that never expires. A fraction is cut to the millisecond at every edge.

### The shared time column

`cire/db` and `pulse/db` keep whole-second times in one column type, `instant` from `@shared/db-utils/instant`. A schema that is still on `Date` moves to it.

The type is a `customType` in [shared/db-utils/src/instant.ts](../../shared/db-utils/src/instant.ts) that holds an `Instant` and stores whole epoch **seconds**, floored, as `integer(…, { mode: "timestamp" })` does, so a column moves to it with no migration.

- **It reads what that mode reads.** `codec: "integer:timestamp"` keeps drizzle's own decoding of a stored time, date text and a fraction included, and the column turns the `Date` it hands over into an `Instant`. Billing's `codec: "integer"` runs `Number()` first and would lose date text.
- **A stored value that is no moment reads as the epoch, never `null`**, since `null` has a meaning in many of these columns (an unlock code that never expires, a note not hidden). One bad row does not fail the gift export.
- **SQL never sees that epoch.** `WHERE expires_at >= …` compares the stored value, and SQLite ranks any text above every number, so a session with an unreadable expiry is refused by `validate`, which reads the row, and kept by the sweep, which does not.
- **Raw `sql` binds `toEpochSeconds(at)`**, from `@shared/db-utils/instant`: a value in a fragment bypasses the column. `lt`, `gte`, `.set()`, `.values()` and `bound(value, column)` go through it and take the `Instant`.
- **Seconds from outside go through `epochSecondsToInstant`**, such as a Stripe event's `created`: a number that is no moment is the epoch, where `Temporal.Instant.fromEpochMilliseconds` throws and Stripe retries the 500.
- **A value read back has lost its fraction.** `createItem` answers from the row it built, with milliseconds; the next read of that item has whole seconds.
- **No bare `Instant` goes into a response or a CSV.** `Instant.toJSON` drops a `.000` that a `Date` prints. Send `epochMilliseconds`, or text from `epochMillisecondsToIso` in `@shared/temporal/iso`, as the RSVP feed's `at` does.
- **Compare two Instants by `epochMilliseconds`.** `a > b` on the objects throws a `TypeError`, and the type check lets it through.
- **Compare times in a test with `toEqual`.** `toMatchObject` treats any two Instants as equal, as it does any two `Date`s.
- **A helper that casts its rows (`as never`) hides a `Date` from the type check.** The write then throws, since `toEpochSeconds` refuses what is no Instant.

### In Pulse

`pulse/api` holds every moment as a `Temporal.Instant` and `pulse/db`'s time columns are the shared `instant`. The API's helpers are in [pulse/api/src/lib/clock.ts](../../pulse/api/src/lib/clock.ts):

- **Text from a client goes through `parseMoment`**, or `MomentFromString` in an Effect Schema. It reads what `Date.parse` reads (a date alone is midnight UTC, 31 February is 3 March) and refuses text that is no time and any time outside the years 0 to 9999. A time in that range is not enough for a sum on it: code that adds to one checks the result against `LAST_MOMENT`, as `createSeries` does for the last instance its horizon allows and that instance's end.
- **Every time in an answer or an export line goes through `toIso`**, which keeps the `.000` that `Instant.toJSON` drops. A stored time outside those years is written as the nearest one inside them, since the `date-time` format of the answers' schemas takes a four-digit year and one such row would fail the whole list. `pulse/api/tests/routes/wire-times.test.ts` holds the text of each answer that carries a time.
- **"Today" is the server's own day** (`startOfToday`), which is UTC on Workers.
- **A monthly series skips a month that lacks its day**, as RFC 5545 says, and a skipped month uses up none of `COUNT`: a series from 31 January goes on to 31 March (`expandRRule` in [series.ts](../../pulse/api/src/services/series.ts)). A weekly rule that names a day twice has one instance on it.
- **`zapBridge.ts` still hands `zap/db` a `Date`**, one directive a line, because that schema is on `mode: "timestamp"`.

`pulse/web` holds a moment as epoch milliseconds and ships no polyfill, by the same two guards as Cire's apps ([[#In Cire's web apps]]). [local-time.ts](../../pulse/web/src/lib/local-time.ts) gives the reader's day, clock and midnight, and every label it writes is blank for `NaN`. Write a label with its `timeLabel`, never a formatter of your own: it keeps one `Intl.DateTimeFormat` for each locale and set of options, and a kept formatter keeps the zone it was built in, so `timeLabel` reads the reader's clock on each call and writes it with a formatter on UTC. A label drawn after the reader changes zone is then on the new clock. Its API client passes `parseDate: false`: without it Eden turns every string in an answer that looks like a date into a `Date`, an event's title included.

### In Cire's API

An event's start and end, a task's time and an RSVP deadline are stored as text: a wall clock with its offset, or a day with its zone. In `cire/api`, code that needs the moment or the day goes through two modules.

| Function                                                                                                             | Does                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storedInstant(text)` in [event-time.ts](../../cire/api/src/lib/event-time.ts)                                       | the moment a stored time names, or `null`; it never throws. It takes what a row can hold and `Temporal.Instant.from` refuses: no offset and a date alone (both read in UTC), 31 February, a fraction of more than nine digits |
| `zoneOffsetAt(zone, date, time)`, `stampEventOffset(text, zone)`                                                     | the offset a zone is on at a wall clock, and the text stored with it                                                                                                                                                          |
| `restoreEventOffset(text, zone)`                                                                                     | the same for a time read back from a before-image, which keeps the offset it was stored with if the zone was on it                                                                                                            |
| `formatInstantInZone(at, zone)`                                                                                      | a moment as stored text, on the zone's clock                                                                                                                                                                                  |
| `countedDay(text)`, `isCalendarDay(text)`, `utcDay(at)` in [calendar-day.ts](../../cire/api/src/lib/calendar-day.ts) | a `YYYY-MM-DD` day counted on past its month's end as SQLite's `date()` counts it, whether the calendar has that day, and the UTC day of a moment                                                                             |
| `furthestDay(at)` in the same file                                                                                   | the day at UTC+14, `YYYY-MM-DD`, the latest day any place is on: a date on or after it has passed for nobody                                                                                                                  |

**A wall clock in an hour the clocks repeat is the first pass, and one in an hour they skip moves past the gap**, in every zone: Temporal's `compatible`. The host portal's editor gives the same answer without Temporal (`zoneOffset` in [timezones.ts](../../cire/host/src/lib/timezones.ts)), so change the two together.

**Store the offset as the typed clock less the moment, never the `ZonedDateTime`'s own offset.** For a skipped hour, `compatible` has moved the clock as well: 02:30 in New York on 14 March 2027 becomes 03:30 at `-04:00`, and `02:30-04:00` names a moment an hour before it.

**Check a zone name with `canonicalTimeZone`** (in [rsvp-deadline.ts](../../cire/api/src/lib/rsvp-deadline.ts)), or `isKnownTimeZone` where one is checked per row, never with `Intl` alone. A name must resolve in both `Intl` and `Temporal`, and workerd's two lists differ. Bun's `Intl` refuses the names workerd's `Temporal` refuses, so only a test in `cire/api/tests/workerd/` sees the difference.

**Every whole-second time column in `cire/db` is an `instant`** ([[#The shared time column]]). The few columns that count milliseconds, such as `imports.uploaded_at` and `weddings.change_claimed_at`, are plain integers.

**Count calendar years as `yearsFrom` does** in [retention.ts](../../cire/api/src/services/retention.ts). `add({ years: 3 })` turns 29 February into 28 February, a day before the anniversary the privacy notices promise, so the retention sweep takes the start of the next day.

**An HTTP date comes from `httpDate(at)`** in [http-date.ts](../../cire/api/src/lib/http-date.ts): Temporal has no `toUTCString`.

**`cire/api/scripts/d1-latency-probe.ts` imports `@shared/temporal`'s files by path**, not by name. Its workflow installs one other package and runs it with `--no-install` ([[d1-read-replication]]).

### In Cire's web apps

The guest site (`cire/invites`), the vendor portal (`cire/vendor`), the host portal (`cire/host`) and `@cire/ui` hold every moment as a number of epoch milliseconds. They read the clock with `epochMilliseconds()` ([[#Reading the clock in browser code]]), read an API's ISO text with `isoToEpochMilliseconds` ([[#ISO text in browser code]]) and write labels with native `Intl.DateTimeFormat`. Their source never imports the package's main entry, so none of the three apps ships the polyfill: `temporal-polyfill.node.test.ts` in `cire/invites/tests` (which reads `cire/ui/src` too), `cire/vendor/tests` and `cire/host/tests` fails when a file does, and `scripts/guard-no-temporal-polyfill.sh`, at the end of each app's `build`, fails when a package the app bundles brings it into the browser's files. A test may import it.

The host portal also counts calendar days, all of them through [days.ts](../../cire/host/src/lib/days.ts). A day is `YYYY-MM-DD` text, or the epoch milliseconds of its midnight in UTC, where every day is 24 hours long. `localDay` gives the day a moment falls on for the reader, `addDays` counts from one, `realDay` answers null for a day the calendar does not have, and `countedDay` counts 30 February on to 2 March, as the API does.

- **A label for a calendar day takes a formatter with `timeZone: "UTC"`.** Without it a reader west of UTC sees the day before, and tests in Sydney or UTC pass. `cire/host/tests/lib/day-labels.dom.test.tsx` reads each label in Los Angeles.
- **A bare `YYYY-MM-DD` is read as UTC, and a time with no offset as local.** The start of the reader's day is `isoToEpochMilliseconds("2027-01-08T00:00:00")`.
- **Test a moment with `=== null`, not for truth**, unless its reader already turns `0` into null, as `billing-store.ts` does. The epoch is `0`, which is falsy where a `Date` was not.
- **Decide what `NaN` reads as before a value reaches `Intl` or `epochMillisecondsToIso`**, since both throw on it. An event's unreadable end is its start in the calendar menu (`calendar.ts`); a billing date that cannot be read, or that the billing Worker sent as the epoch, is left out of the line (`billing-store.ts`), and a grant that ends on one is over.
- **A signal that holds the clock takes `{ equals: false }`**, so a read of the same millisecond still runs its effect (`createRsvpDeadlineState.ts`).

## Formatting

Format a Temporal value with the package's `DateTimeFormat`, never `Intl.DateTimeFormat`. Where `Temporal` is the polyfill, `DateTimeFormat` is the polyfill's `Intl.DateTimeFormat`; native `Intl.DateTimeFormat` refuses a polyfill object with `TypeError: Cannot use valueOf`. Where `Temporal` is native, `DateTimeFormat` is the runtime's own. Under the `development` entry, `x instanceof DateTimeFormat` holds only for the polyfill's instances; nothing should test it.

**A label made from a number takes native `Intl.DateTimeFormat`.** Browser code that holds epoch milliseconds and only shows them passes the number to `new Intl.DateTimeFormat(…)`. The words are the same and the screen loads no polyfill ([[#What a bundle costs]]). `new Intl.DateTimeFormat(…).format(Number.NaN)` throws a `RangeError` where a `Date` label read "Invalid Date", so a label for a time an API sent checks it first (`osn/auth-ui/src/time-labels.ts`).

Prefer the number even where the code holds an `Instant`: the polyfill formats an `Instant` with `month: "short"` differently from the browser in Japanese and Chinese ("2023/11/15", not "2023年11月15日").

_Measured 2026-12-22 — Bun 1.4 (native) and Node 24 (polyfill), 32 locales, 7 option sets and 4 moments: the number matched `Date`'s text in 896 of 896 cases on both; the `Instant` in 896 on Bun and 884 on Node, the 12 misses in `ja`, `zh-CN` and `zh-TW`._

## The reader's zone

`localTimeZone()` from `@shared/temporal` names the reader's zone for `toZonedDateTimeISO` and `Temporal.Now.plainDateISO`. A browser that cannot tell its zone calls it `Etc/Unknown`, and the polyfill throws a `RangeError` on that name, so a bare `Temporal.Now.plainDateISO()` can stop a screen from drawing. `localTimeZone()` answers `UTC` there, the zone `Date` falls back to.

`Temporal.Instant.fromEpochMilliseconds` also throws on a fraction, where `new Date` cut it: `Math.trunc` a value that was multiplied up from seconds.

## Values that cross a `structuredClone` boundary

Pass a Temporal value as its ISO string across `postMessage`, `history.state` and IndexedDB, and parse it on the other side. A native Temporal object refuses to clone; a polyfill object clones to `{}` without an error and arrives empty.

A call over a service binding clones its arguments and its answer too. The billing Worker's `status` therefore sends each time as ISO text with milliseconds, the bytes a `Date` in the same place became in cire-api's JSON ([[billing-worker#The calls]]).

## How the package picks an implementation

`@shared/temporal` has three entries: the main one, `src/index.ts`; `@shared/temporal/now`, which reads the clock and nothing else ([[#Reading the clock in browser code]]); and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back ([[#ISO text in browser code]]). The main entry imports `#implementation`, and the package's `imports` field routes that by export condition, in this order (`tests/index.test.ts` holds the order):

| Condition     | Who resolves it                                       | Module                              | Behaviour                                                                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workerd`     | Alchemy's rolldown bundles, `@cloudflare/vite-plugin` | `src/implementation/workerd.ts`     | workerd's own `Temporal` and `Intl.DateTimeFormat`; imports no polyfill. Throws while the module loads when `globalThis.Temporal` is missing, so Cloudflare refuses the upload of a Worker without the flag instead of its first request failing |
| `development` | Vitest, Vite's dev server                             | `src/implementation/development.ts` | reads `globalThis.Temporal` on every access, else the polyfill, so Vitest's fake timers are followed ([[#Fake timers]])                                                                                                                          |
| `default`     | browser builds, Bun, Node, `tsc` and `bun check`      | `src/implementation/default.ts`     | the global when the module loads, else the polyfill, exported as plain values with no lookup per access; that choice is kept for the life of the module                                                                                          |

The main entry's conditions sit in `imports`, not `exports`, because the type namespace (`export declare namespace Temporal`) merges with the value only inside one module. Three `exports` entries would need three copies of every type alias. `./now` exports one function and no types, so its two conditions sit in `exports`. `./iso` is one module for every runtime.

The package takes `globalThis.Temporal` only when its `Now.instant` is a function; any other value gets the polyfill. A page script that defines a partial `globalThis.Temporal` with a callable `Now.instant` before `@shared/temporal` loads would be used. That is accepted.

Vitest caches transformed modules on disk (`node_modules/.vitest-cache`). After a change to the `imports` field alone, run `vitest run --no-fsModuleCache` to see it; CI starts with no cache.

### What a bundle costs

An app that imports `@shared/temporal`'s main entry ships the polyfill, also to browsers that have Temporal natively. A Worker bundle carries none of it.

| Bundle                                             | Minified | gzip     |
| -------------------------------------------------- | -------- | -------- |
| Browser (`browser`, `production` conditions)       | 58,612 B | 20,262 B |
| Worker (`workerd`, `worker`, `browser` conditions) | 358 B    | 273 B    |

_Measured 2026-12-17 — `Bun.build` with `target: "browser"`, `minify: true` and the conditions shown, over a two-line entry that imports `Temporal` and `DateTimeFormat` from `@shared/temporal` and calls each once; gzip at level 9._

Import it only in code that uses Temporal, so a bundle grows only when it holds Temporal code.

Four apps read the clock through `@shared/rp-auth` and, in `cire/host`, `@shared/realtime`'s client; the three Cire apps read it in their own source and `@cire/ui`'s too ([[#In Cire's web apps]]), and `pulse/web` in its own ([[#In Pulse]]). All read it through `@shared/temporal/now`, so none of the four ships the polyfill:

| App            | Measured                                                | Before    | After     | Growth |
| -------------- | ------------------------------------------------------- | --------- | --------- | ------ |
| `cire/host`    | `dist/_astro/*.js` and `*.css`, the bundle-size guard's | 579,865 B | 579,938 B | 73 B   |
| `cire/vendor`  | `dist/_astro/*.js` and `*.css`, the bundle-size guard's | 191,295 B | 191,363 B | 68 B   |
| `cire/invites` | `dist/client/**/*.js`, which the guard does not measure | 308,500 B | 308,689 B | 189 B  |
| `cire/invites` | `dist/server`, the guard's; the Worker takes `workerd`  | 244,705 B | 244,859 B | 154 B  |
| `pulse/web`    | `dist/**/*.js`; no size guard                           | 256,823 B | 256,823 B | 0 B    |

_Measured 2026-12-18 — `bun run build` in each app, then the sum of `gzip -nc <file> | wc -c` over the files named; before is `shared/` at `33cb7706a`, before either package read Temporal, after is both packages on `@shared/temporal/now`. The same builds with the two packages on the main entry grew each browser total by 19,229–19,625 B, the polyfill._

`musubi/social` uses Temporal itself, for calendar days. Its polyfill is one lazy chunk, and only the code that counts days loads it: the sign-up form (`Register`'s date-picker bounds and age check), which `src/lib/sign-up.ts` keeps in a chunk apart from sign-in, the security settings ("3 days ago") and the account deletion window. `musubi/social/tests/temporal-chunks.node.test.ts` fails when sign-in, another page or the shell imports the main entry.

| `musubi/social`, gzip                                 | Before    | After     |
| ----------------------------------------------------- | --------- | --------- |
| every `dist/**/*.js`                                  | 332,159 B | 356,904 B |
| the polyfill's chunk                                  | none      | 19,355 B  |
| `ShellDialogSet` and all it imports (signed-out home) | 183,627 B | 176,251 B |
| `AuthorizeSignIn` and all it imports (`/authorize`)   | 183,263 B | 175,884 B |
| `Register` and all it imports (sign-up)               | none      | 191,087 B |
| `ConnectionsPage` and all it imports                  | 160,705 B | 161,920 B |

_Measured 2026-12-22 — `bun run build` in `musubi/social` at `c9feaecbb` and with its three packages on Temporal; gzip at level 6 over each chunk, summed over a chunk's static imports for the last four rows._

Sign-up is a second dynamic import beside the shell's dialogs, which [[frontend-patterns]] otherwise groups into one. It costs a page that signs nobody up about 1 KB, and saves sign-in the polyfill and the form.

The budgets in `scripts/bundle-size-budgets.txt` record the other apps' builds ([[bundle-size-guards]]).

### Reading the clock in browser code

Browser code that needs only the current time as epoch milliseconds — a cooldown, a "remember until" time — imports `epochMilliseconds` from `@shared/temporal/now`, never `Temporal` from the main entry:

```ts
import { epochMilliseconds } from "@shared/temporal/now";

const until = epochMilliseconds() + 60_000;
```

The main entry's `default` module imports temporal-polyfill whole, so one `Temporal.Now.instant()` in a browser package costs every app that bundles it about 19 KB gzip, Chrome and Firefox users included, for the integer `Date.now()` already gives. `epochMilliseconds()` returns the runtime's own `Temporal.Now.instant().epochMilliseconds` where there is a Temporal namespace, and `Date.now()` elsewhere, the clock the polyfill reads too. It imports no polyfill under any condition, and it looks the global up on every call, so Vitest's fake timers are followed whether they are installed before it loads or after. Workers take its `workerd` module, which loads the main entry's `workerd` check first, so a Worker without the flag still fails to load. `tests/now.test.ts` holds each of these. Playwright's `page.clock` replaces the global too, and is followed the same way ([[#Fake timers]]).

| Bundle of one `epochMilliseconds()` call           | Minified | gzip  |
| -------------------------------------------------- | -------- | ----- |
| Browser (`browser`, `production` conditions)       | 172 B    | 156 B |
| Worker (`workerd`, `worker`, `browser` conditions) | 415 B    | 291 B |

_Measured 2026-12-18 — `Bun.build` with `target: "browser"`, `minify: true` and the conditions shown, over an entry that imports `epochMilliseconds` from `@shared/temporal/now` and logs one call; gzip at level 9._

Code that does Temporal arithmetic or formats a Temporal value takes the main entry, and its bundle carries the polyfill.

### ISO text in browser code

A screen that shows or compares a time an API sent as ISO text, and does no other date work, reads it with `isoToEpochMilliseconds` from `@shared/temporal/iso`; `epochMillisecondsToIso` writes a `<time datetime>` from a number, and `epochMillisecondsToLocalIso` writes the reader's own clock with no offset, whose first ten characters are the reader's day. All three call `Date` inside and load no polyfill, so the calling package needs no `house/no-date` directive. `isoToEpochMilliseconds` answers `NaN` for text that names no time. A Worker, and browser code that already uses Temporal, takes `Temporal.Instant.from`.

## Types

No `tsconfig.json` may add `ESNext`, `ESNext.Date`, `ESNext.Intl` or `ESNext.Temporal` to `lib`. With no global `Temporal` type, `let at: Temporal.Instant` without the import fails type-check with `TS2503: Cannot find namespace 'Temporal'`, which is the type half of the global ban in [[#Lint]]. `bun-types`, `@types/node` and `@cloudflare/workers-types` declare no global `Temporal` today.

## Workers and the temporal flag

workerd turns `Temporal` on by default only from compatibility date 2026-12-01. Every Worker that runs code carries the `temporal` compatibility flag instead of a later date:

| Worker           | Declared in                                                         | Local config                                      |
| ---------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| osn-api          | `musubi/infra/src/declaration.ts`                                   | `osn/api/wrangler.toml`                           |
| cire-api         | `cire/infra/src/declaration.ts`                                     | `cire/api/wrangler.toml`                          |
| cire-invites     | `cire/infra/src/declaration.ts`                                     | `cire/invites/wrangler.jsonc`                     |
| billing-api-cire | `cire/infra/src/billing-worker.ts` (`BILLING_WORKER_COMPATIBILITY`) | none                                              |
| zap-api          | `zap/infra/src/declaration.ts`                                      | `zap/api/wrangler.toml`                           |
| pulse-landing    | `pulse/infra/src/declaration.ts`                                    | none                                              |
| pulse-api        | no stack deploys it                                                 | `pulse/api/wrangler.toml`; no test holds its flag |

Workers that serve assets alone run no code and carry no flag. The D1 tiers that boot Workers in Miniflare (`osn/api`, `shared/coordination`, `shared/realtime`) pass the flag too.

**Drop the flag from a Worker when its compatibility date reaches 2026-12-01.** The locked workerd, 1.20261117.1, supports dates up to 2026-11-17, so moving a date past that needs a workerd upgrade first.

What holds it, in each infra package's `bun run test:d1` (`pulse/infra` included):

- **KT1** (`tests/workerd/temporal.test.ts`) evaluates the stack's dev and production props whole (pulse: dev), takes each Worker's compatibility as Alchemy uploads it, boots each as a named Worker with that date and those flags, all in one Miniflare per stage, and expects `typeof Temporal` to be `"object"`.
- **KT2**, beside it, boots the same Workers without the flag and expects `"undefined"`, so KT1 can fail.
- **KT3** (`cire/infra/tests/workerd/shared-temporal.test.ts`) bundles a Worker that imports `@shared/temporal` through Alchemy's `WorkerBundle`, under cire-api's compatibility and the stacks' `WORKER_BUNDLE_EXTERNAL`, checks the bundle took the `workerd` module and holds no polyfill, runs it under the flag and checks it refuses to load without it.

The helpers they share are in `shared/infra/tests/support/worker-compatibility.ts`.

### The clock in a Worker

workerd's `Temporal.Now` reads the same clock as `Date.now()`, to the millisecond and no finer, so it gives a Worker no sharper timer than `Date` does and stands still between I/O wherever `Date.now()` does. Miniflare moves both clocks during CPU work, so the freeze itself cannot be seen locally; that the two clocks are one can.

_Measured 2026-12-18 — a Worker in Miniflare 4.20260730.0 on workerd 1.20261117.1, at osn-api's compatibility date and flags, reading `Date.now()`, `Temporal.Now.instant()`, `Date.now()` in a loop for 300 ms: 854,765 reads, every Temporal read between the two `Date` reads around it, none with a nanosecond part (`epochNanoseconds % 1_000_000n === 0n`)._

### The workerd override

The root `package.json` `overrides` pins `workerd` to 1.20261117.1, which knows the `temporal` flag, so Miniflare 4 (which asks for 1.20260730.1) and `@alchemy.run/cloudflare-runtime` (1.20261026.1) boot the same binary. Remove the override once both ask for 1.20261117.1 or later themselves, then check that `bun.lock` names one `workerd`.

## Fake timers

Vitest fakes `Temporal` beside `Date`. A `toFake` list that names `"Date"` names `"Temporal"` too, or `Temporal.Now` keeps reading the real clock:

```ts
vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: 1_767_225_600_000 });
```

`vi.setSystemTime` called without `vi.useFakeTimers` fakes both, frozen, and `vi.useRealTimers` restores both. It is what replaces a spy on `Date.now`: `vi.spyOn(Date, "now")` leaves `Temporal.Now` on the real clock, so shared code that reads `Temporal` stays on the real clock while the test moves `Date`. It installs no fake timers, so `vi.waitFor` does not move the clock before each look, as it does under `vi.useFakeTimers` ([[testing-patterns#Rules]]). `bun:test`'s `setSystemTime` moves `Temporal.Now` too.

**Two reads, two times.** A frozen clock gives every read the same moment, so it cannot model the clock crossing a deadline between two reads in one call. Spy on `Temporal.Now.instant` (from `@shared/temporal`) and queue the values: `mockReturnValueOnce(before)`, then `mockReturnValue(after)` ("the TOCTOU floor" in `osn/api/tests/services/recovery-session.test.ts`).

**In a browser.** Playwright's `page.clock` moves native `Temporal.Now` and the polyfill's alike: after `pauseAt`, `runFor` and `fastForward`, both equal `Date.now()` to the millisecond. The `development` entry follows it whenever it is installed. The `default` entry follows it only when `page.clock.install` runs before the page loads `@shared/temporal`, since it keeps the `Temporal` it found at load; the E2E fixtures install the clock before they navigate (`tools/e2e/tests/support/fixtures.ts`). `@shared/temporal/now` looks the global up on every call, as the `development` entry does, so it follows the clock in either order, with native `Temporal` and without.

_Measured 2026-12-18 — Playwright 1.64.1 and Chromium 156.0.8078.4: `page.clock.install({ time })`, then `pauseAt`, `runFor(60_000)` and `fastForward("02:00:00")`, reading `Date.now()` and `Now.instant()` and `Now.zonedDateTimeISO("UTC")` from native `Temporal`, from browser bundles of the `development` and `default` modules and from `temporal-polyfill/implementation`, with the clock installed before the bundles loaded and after. 2026-12-22 — the same versions and calls over a browser bundle of `@shared/temporal/now`, clock installed before the bundle and after, native `Temporal` kept and deleted: equal to `Date.now()` in all 12 reads._

**In the E2E suite's servers.** `tools/e2e/src/clock.mjs` shifts `Temporal.Now` beside `Date` in Bun, whose `Temporal` is native: it replaces `Now.instant`, `zonedDateTimeISO`, `plainDateISO`, `plainDateTimeISO` and `plainTimeISO` in place with ones read off the shifted `Date.now()`, and leaves `timeZoneId` and the classes alone. Node 24 has no `Temporal`, and the polyfill reads `Date.now()` on every call, so it follows the shifted `Date` with no help. The launcher checks both runtimes before a run ([[testing-patterns#What one run does]]).

**A sandboxed run may not be on Bun.** In Claude Code's macOS sandbox, `bunx --bun vitest` falls back to Node 24, which has no `Temporal`. The suites that run each case on native Temporal and on the polyfill then fail with "this runtime has no Temporal of its own". Run them with `bun --bun node_modules/.bin/vitest run` from the package's folder, which stays on Bun ([[agent-tooling#The sandbox]]); a pass on the polyfill alone says nothing about the native half.

## Comparing Instants in a test

**`toMatchObject` calls any two Instants equal**, nested or not, in Vitest and in `bun:test`: it compares an object's own properties, and an `Instant` has none. `bun:test` does the same with two `Date`s, or an `Instant` and a `Date`, so a line that held no time before a column moves holds none after. Put a time in `toEqual`, which compares the moment, as `toStrictEqual`, `toContainEqual`, `toHaveBeenCalledWith`, `expect.objectContaining` and `expect.arrayContaining` do.

_Measured 2026-12-23 — Vitest 5.1.2 through `bunx --bun` and `bun:test` 1.4.5: each matcher given two Instants a millisecond apart (`bun:test`: `toEqual`, `toStrictEqual` and `toMatchObject` alone); the `Date` pairs on `bun:test` 1.5.0._

## Lint

Three rules hold this, all at `error` ([[house-lint-rules]]):

| Rule                                                | Refuses                                                                                                                                                                                                    | Where                                                                                                                                                                                            |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `no-restricted-globals`, `no-restricted-properties` | `Temporal`, `globalThis.Temporal`, `window.Temporal` and `self.Temporal`                                                                                                                                   | everywhere but `shared/temporal/src/**`, the E2E suite clock (`tools/e2e/src/clock.mjs`) and the module its test hides `Temporal.Now` with (`tools/e2e/tests/support/temporal-out-of-reach.mjs`) |
| `house/no-date`                                     | `new Date(…)`, `Date(…)`, `Date.now`, `Date.parse`, `Date.UTC`, also through `globalThis`, `window` and `self`, destructured (`const { now } = Date`), or passed to `Reflect.construct` or `Reflect.apply` | every path not on the off-list                                                                                                                                                                   |
| `house/fake-temporal-with-date`                     | a `toFake` list holding `"Date"` without `"Temporal"`                                                                                                                                                      | everywhere                                                                                                                                                                                       |

The off-list is one `overrides` entry in `oxlintrc.json` that turns `house/no-date` off for every path still calling `Date`: each package not yet moved, `scripts/` and `.claude/mods/branch-gates/`. A path leaves the list when its code moves to Temporal; none joins it, so a new package gets the rule from its first commit. `house/fake-temporal-with-date` holds everywhere, moved or not: a test of an unmoved package still runs shared code that reads `Temporal.Now`. The `Date` type, `instanceof Date` and a `Date`'s own methods stay allowed: a value from a library is still a `Date`.

**A library that takes a `Date`.** Where a moved path must hand a library a real `Date` — a drizzle column in `mode: "timestamp"`, Alchemy's `prettyLine({ date })` — that one line carries this directive, and no other form:

```ts
// oxlint-disable-next-line house/no-date -- drizzle takes a Date
const now = new Date();
```

A `Date` a library hands back and code reads only for its time is typed `Pick<Date, "getTime">`, so a stand-in needs no `Date`: `DeletionRecordBucket.head` in `@shared/db-utils` answers R2's `uploaded` that way, and its memory bucket answers `{ getTime: () => ms }`. `ReconcilableBucket` in cire-api does the same.

A test that shows a column refusing a `Date` takes one from a file's stat, through `realDate()` in `cire/api/tests/test-helpers/library-dates.ts`, so it needs no directive.

`.astro` files are outside oxlint (`ignorePatterns`), so no rule sees a `Date` call in one; none has one today.
