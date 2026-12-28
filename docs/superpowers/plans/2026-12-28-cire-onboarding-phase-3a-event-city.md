# Cire onboarding, phase 3a: a city on each event

**Goal:** a host picks an event's city from a search, the event stores the city and its country, and a new event takes that city's time zone.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md`, Part 2, Events. **Issue:** #2473; its two comments (26 and 28 December 2026) hold the owner's decisions and win over its body, which still describes a country select. **Branch:** `feat/cire-event-city`, base `origin/main` ca065292e or later. **After this:** phase 3b, the Events setup (#2972), uses `CityField` on its second page.

## Global Constraints

- One choice gives both values. An event has a city and a country, or neither. No path stores one alone.
- The city comes from a list Cire hosts. No outside service is called, and what a host types never leaves the page: the browser asks its own origin for a file named by its first letters, two in most cases.
- The city is optional everywhere. No save, preview or import is refused because an event has none.
- Absent is not empty, as for every optional event field: a body or a sheet that does not mention the place leaves the stored one alone.
- Picking a city sets the time zone of an event that is not saved yet, and keeps the clock time: 4 pm stays 4 pm. Clearing it puts the browser's zone back. It never changes the zone of a saved event.
- A town is never taken unless the host chose its row or typed the whole name of the only town called that. A wrong town moves the clock.
- Guests do not see the city. `cire/api/src/schemas/claim.ts` and the guest event built in `services/claim.ts:446-476` do not change.
- No new API route, no change to the content security policy or to `_headers`, no new outside party.
- The migration adds two columns and rebuilds nothing. No production database is read.
- No new organiser sign-in in the E2E suite: it is at its limit of seven.

## Decided

By the owner:

- 2026-12-26: "Maybe city instead of country?", then "City picked from a search": one field that gives both.
- 2026-12-28: "The city's zone (Recommended)". A new event takes the picked city's zone; with no city, the browser's.
- 2026-12-28: "City first, then setup (Recommended)". This is its own pull request.
- 2026-12-28: "Inside the city pull request (Recommended)". Task 3's setting on the shared `Combobox` ships here, an exception for this change only to the rule that gives a changed shared component its own pull request (#2473, issuecomment-8141992860).

By this plan; each can be undone:

1. **The list is GeoNames `cities1000`**, places of 1,000 people or more, under CC BY 4.0. Parts of a town are kept: GeoNames marks Australian suburbs that way, 2,817 of them, and Manly, Mosman, Toorak and Richmond, Victoria are where people marry. `cities5000` is a third of the size and leaves out Daylesford, Positano, Ravello and Berry, where people marry.
2. **A short list of our own goes in front of it**, `cire/places/data/more-cities.tsv`. GeoNames has one name for each town and no islands or regions, so on its own "Bali" finds Cameroon and China, "Goa" finds the Philippines, and "Bombay", "Bangalore" and "Santorini" find nothing (checked on 2026-12-28). Its first rows are in Task 1. Adding a place later is adding a line.
3. **The list is a committed file, gzipped, and the portal's build cuts it into small ones.** A build that downloads it would fail when GeoNames is down and could change under us. It is 170,173 rows, 6.9 MB as text and 1.9 MB gzipped, in 647 served files. No file served is over 40 KB gzip: a two-letter file above that ("sa", "ma", "ba", "ca") is cut again by its next letter.
4. **The portal's code holds the list of file names** (about 2 KB). So a name no town starts with needs no request, and any answer that is not a good file is a failure, never "no such town". The host's server answers an unknown path with the dashboard page and a 200, so the answer alone cannot tell the two apart.
5. **The files get no cache rule.** They are `no-store` like every other path, and the page keeps what it has fetched. A rule would let a browser hold a wrong answer for a day.
6. **On the wire the pair is one value**, `place: { city, country } | null`, so half a pair cannot be sent. In the table it is two columns, with a CHECK that both are set or neither is.
7. **The region is shown in the list and not stored.** A row says "Richmond, Victoria, Australia". The event keeps "Richmond" and `AU`. Nothing reads a region, and storing one would ask what to do when it is wrong.
8. **The API checks the country against its list and the city only for shape**: one line, not blank, at most 120 characters. It does not hold the city list, so a hand-written body can store a city that is not on it. That harms nobody but its own wedding.
9. **The events sheet gets `City` and `Country`**, after `Address`. A download writes the country's name; a before-image writes its code, since names change between releases of the runtime (Turkey became Türkiye) and a before-image must still read back months later. The parser takes either, and the other names the portal knows ("UK").
10. **The sheet's place is read only when both columns are there.** A sheet with one of them has a notes column of the host's own, which is ignored today and stays ignored. With both, half a pair or an unknown country is refused with its row and column: dropping it in silence would look like a save that worked.
11. **A sheet already stored is read without refusing.** A revert to an import from before before-images, and an apply of a sheet previewed before the deploy, read a bad or half pair as absent. The host cannot edit those files.
12. **A saved event's zone stays when its city changes.** Moving it would move the hour guests were told.
13. **Text left in the field that means no town stops the form's Done button** and says "Choose the town from the list, or clear the field.", or "Try again, or clear the field." while the list did not load. Closing the form another way drops the text.
14. **The credit is in the field's hint**: "The nearest town will do. City names from GeoNames." The licence asks for one where the names are used.
15. **The field stands beside Address**, where #3121's form expects it, and a line under it says which clock the event is on: "This event is now in India time (GMT+5:30), set under Timezone." for a new one, and "This event stays in Sydney time (GMT+11). Change it under Timezone." for a saved one whose city keeps another hour.

## What the code says today

Checked on `origin/main` ca065292e.

| Claim | Where |
|---|---|
| A column CHECK can name another column on `ALTER TABLE … ADD` | `cire/db/migrations/20261222215205_wedding_month_and_setup.sql`, `weddings_onboarding_completed_ck` |
| One insert and one update write an event's text columns | `cire/api/src/services/import.ts:1547` and `:1595`; `services/event-image.ts` writes only the image columns, and every seed and E2E insert names its columns |
| A revert without a before-image reads the earlier upload with the live parser | `services/revert.ts:103`; apply does the same with the previewed file, `routes/organiser-changes.ts:215` |
| Unknown headers in an events sheet are ignored | `services/spreadsheet.ts:539-567` |
| Optional event fields: absent keeps, null clears | `cire/api/src/schemas/import.ts` (`venueName`), `import.ts:1589` |
| A before-image holds an event only as sheet cells | `services/checkpoint.ts:43`, read back at `services/revert.ts:346` |
| The organiser's event rows are built field by field | `services/claim.ts` `listEvents` |
| An unknown path in the portal answers 200 with the dashboard page | `cire/infra/src/declaration.ts:329`, `notFoundHandling: "single-page-application"` |
| `connect-src 'self'` already allows a fetch from the portal's own origin | `cire/host/public/_headers:7` |
| Every path is `no-store` unless a rule drops it first; a test pins the whole list | `cire/host/public/_headers:8`, `cire/host/tests/lib/headers.node.test.ts:172` |
| The E2E stack serves the portal with `astro dev`, where an endpoint with no `content-type` is `text/html` | `tools/e2e/src/stack.ts` (`cireHost`), `astro/dist/core/routing/handler.js:77` |
| `cire/host` is at its exact bundle budget | `scripts/bundle-size-budgets.txt:370`, 798,695 B |
| `Combobox` asks `search` again when a signal it reads changes | `cire/ui/src/combobox.tsx`, `items={[...props.search(typed())]}` |
| `Combobox` takes a single row left when the field is left, and `meantBy` cannot stop it | the same file, `meant` |
| It settles once, as the list closes, and never again when rows arrive | the same file, `settle`, called from `onOpenChange` |
| `Combobox` drops unmatched text when it unmounts | the same file, `tell(null)` in the `onSettled` cleanup |
| All 392 GeoNames zones resolve in Node and Bun. An older browser may not know a new one | run on 2026-12-28 |
| A zone the browser cannot resolve keeps the old offset under the new name | `EventsEditor.tsx`, `stamped`: `zoneOffset(…) ?? parts.offset` |
| The zone select offers the zone an event holds, listed or not | `cire/host/src/lib/timezones.ts:256`, `timeZoneGroups(current)` |

## Files

| File | What it is for |
|---|---|
| `cire/places/src/names.ts` (new) | Country names and other names, moved from the portal so the API reads them too |
| `cire/places/src/cities.ts` (new) | Folding a name to its key, cutting the list into files, searching one |
| `cire/places/data/cities.tsv.gz` (new) | The list: name, country, region, zone. Our own rows first, then most people first |
| `cire/places/data/more-cities.tsv` (new) | Our own rows, read by `make-cities.ts` |
| `cire/places/src/city-keys.ts` (new, written by the script) | The names of the files, read by `cityKey` |
| `cire/places/data/README.md` (new) | Source, licence, date, what was left out, how to make it again |
| `cire/places/scripts/make-cities.ts` (new) | Makes the list and `city-keys.ts` from a folder holding `cities1000.txt` and `admin1CodesASCII.txt` |
| `cire/db/src/schema.ts`, `cire/db/migrations/<stamp>_event_city.sql`, `cire/api/src/db/setup.ts` | The two columns and their CHECKs |
| `cire/api/src/schemas/import.ts`, `services/{import,changes,guest-event-validation,spreadsheet,state-export,table-export,settings-export,claim}.ts`, `lib/sheet-headers.ts` | The place through every door |
| `cire/host/src/pages/cities/[key].json.ts` (new) | The files, made at build and answered in dev |
| `cire/host/scripts/check-cities.ts` (new) | Run by the portal's `build`: reads every built file back |
| `cire/ui/src/combobox.tsx` | One new prop, off for the fields that use it today |
| `cire/host/src/lib/city-search.ts` (new) | Fetches and keeps the files, and searches them |
| `cire/host/src/lib/event-place.ts` (new) | What picking a city does to an event |
| `cire/host/src/components/CityField.tsx` (new) | The field |
| `cire/host/src/components/EventsEditor.tsx`, `EventTable.tsx`, `ImportPanel.tsx`; `lib/{events-store,guest-event-draft,import-templates,import-errors,place-words,place-names}.ts` | Where it shows |
| `tools/e2e/tests/flows/cire-event-details.flow.ts` | The proof |

**Another session is replacing the Events page** (#3121, branch `feat/cire-host-events-one-page-by-date`). It deletes `EventsEditor.tsx` and `EventTable.tsx` for `EventsView.tsx`, `EventCard.tsx` and `EventForm.tsx`, rewrites `cire-event-details.flow.ts`, and also edits `guest-event-draft.ts`, `services/import.ts`, `services/claim.ts`, `services/state-export.ts` and `ImportPanel.tsx`. Its form takes a `DraftEvent` and an `onPatch` as today's drawer does. So:

- Tasks 1 to 3 touch nothing it deletes, and everything the field does lives in its own files.
- Task 4 starts by fetching `main`. If `EventForm.tsx` is there, merge `main` into this branch (no pull request is open yet) and put the field in that form and that flow. If not, put it in today's drawer and flow.
- Whoever merges second carries the block across. If that is #3121, tell its session after the merge. If its `loses` answer is on `main`, clearing a stored city counts as a loss, as clearing any stored text does.

## Not covered by the spec

Each has a test in the task that owns the code.

- Two cities of one name in one country: both are offered, told apart by region, for eyes and for a screen reader.
- The file does not arrive, or something else answers in its place: the field says so and offers to try again; the event still saves without a city.
- The file arrives after more letters are typed, after the host has moved to the next field, or after the field has gone.
- A town typed with its country the way people write it: "London, UK", "Boston, USA", "Paris, France".
- The browser does not know the town's zone: the event keeps its own zone, and no line says it changed. A zone an earlier city gave goes, and the browser's comes back.
- The browser lists the town's zone by its other name, `Asia/Calcutta` for `Asia/Kolkata`: the two are one zone, so nothing says that the clock moved.
- A zone picked by hand after the town's: the line about the town's clock goes.
- A file that failed is asked for again at the next letter, once for each text.
- A sheet with a City and no Country, or a Country and no City, or a country nobody knows: the portal says how to put it right, in the API's own reasons.
- Letters that do not fold on their own: Łódź, Tromsø, Đà Nẵng, İzmir, 's-Hertogenbosch, ‘Alīābād.
- An API older than the portal: no `place` key in its rows, so the portal hides the field and sends none.
- A before-image from before this change has no `City` column: a revert leaves the city that is there.

## Tasks

The five run in order in one worktree, one builder at a time: Tasks 1 and 2 by an `implementer`, Tasks 3 to 5 by a `designer`. For each entry under **Tests**: write it, see it fail, commit it, then write the code. The entries are the full list; write no unit test beyond them.

### Task 1: the names and the list, in `@cire/places`

**Consumes** `COUNTRY_CODES`, `isCountryCode`. **Produces**, from `@cire/places`:

```ts
countryName(code: string): string                 // "United Kingdom"; the code when unknown
countryCalled(text: string): string | null        // a code in any case, a name, or another name ("UK"); null for none or two
plainPlace(text: string): string                  // today's `plain` in place-words.ts
```

and from a second entry, `@cire/places/cities`, so the API and the portal's first load never carry it:

```ts
interface City { name: string; country: string; region: string; zone: string }
foldCity(text: string): string                    // lower case, ASCII only; the word "saint" → "st" and "sainte" → "ste"; ł→l ø→o đ→d ı→i æ→ae œ→oe ß→ss þ→th ð→d ə→e ħ→h; quotes and full stops dropped
cityKey(folded: string): string | null            // the longest name in CITY_KEYS it starts with; a space or a missing letter counts as "_"; null when there is none
cityFiles(tsv: string): Map<string, string>       // key → JSON { z: zones, r: regions, c: [name, country, r index, z index][] }, order kept; two letters, or more where two would be over 40 KB gzip
readCityFile(json: unknown): City[] | null        // null for anything that is not that shape
searchCities(cities: readonly City[], typed: string, limit?: number): City[]   // default 50
```

`searchCities` matches names that start with the text before the first comma. Each part after a comma must start the region's or the country's name, or be the country by `countryCalled`: "paris, fr", "richmond, vic", "london, uk". Order: whole-name matches first, then the file's order.

`countryName` and `countryCalled` build their table on first use, not when the module loads, so the Worker's start-up pays nothing. `OTHER_NAMES` gains Hong Kong, Macao, Myanmar and Burma: the runtime calls them "Hong Kong SAR China", "Macao SAR China" and "Myanmar (Burma)", and `countryCalled` matches whole names.

`cire/host/src/lib/place-names.ts` and `place-words.ts` import the moved functions and keep their exports; `cire/api/src/services/settings-export.ts:21` drops its own `Intl.DisplayNames` for `countryName`.

`make-cities.ts` keeps feature classes other than `PPLW`, `PPLQ`, `PPLH` and `PPLCH`, keeps countries in `COUNTRY_CODES`, drops names that fold to nothing, puts `more-cities.tsv` first, removes rows equal in all four fields, sorts the rest by population then name, and writes no population. It writes the gzip with no time in it, so the same input gives the same bytes. `cire/places/package.json` exports `./cities` and `./data/cities.tsv.gz`; `tsconfig.json` checks `scripts/` through a config of its own, as `tests/` has. The source files are at `https://download.geonames.org/export/dump/`.

`more-cities.tsv` starts with these, each with its country, region and zone:

- Other names: Bangalore, Bombay, Calcutta, Madras, Mysore, Pondicherry, Cochin, Trivandrum, Benares, Gurgaon; Firenze, Venezia, Roma, Napoli, Milano, Torino; München, Cologne (DE), Wien, Praha, Lisboa, Seville (ES), Genève, Lucerne (CH), Saigon, Kiev.
- Places GeoNames does not list: Goa (IN); Bali, Seminyak, Canggu and Uluwatu (ID, `Asia/Makassar`); Santorini (GR); Pokolbin and Kangaroo Valley (AU, New South Wales); Yarra Glen (AU, Victoria); Denarau Island (FJ).

A row whose region is its own name shows it once: "Bali, Indonesia".

**Tests** (`cire/places/tests/`), each a way it can fail:

- `countryCalled(countryName(code)) === code` for every code, and for every code in lower case. This is what lets a download come back.
- "UK", "Holland", "Ivory Coast", "Myanmar" and "Burma" are read; "Congo", which no country on the list goes by alone, "Atlantis" and "" are null. "Hong Kong" and "Macao", which some runtimes give longer names, are asked for on the Worker's runtime.
- The seven spellings under §Not covered by the spec each find their city when typed as a person without that keyboard would: "lodz", "tromso", "da nang", "izmir", "s-hertogenbosch", "aliabad".
- Every row of `cities.tsv` has a country on the list, a zone `Intl` resolves, a name of 1 to 120 characters on one line, and a key.
- `cityFiles` then `readCityFile` gives back every row, no file is over 40 KB gzip, and its keys are exactly `CITY_KEYS`.
- `readCityFile` is null for HTML text, `null`, and a row whose index is out of range.
- "richmond, vic" gives Victoria's first; "richmond" gives more than one; "paris, france" gives France's; "london, uk" gives England's and "boston, usa" gives Massachusetts's.
- "bali", "goa", "bombay" and "santorini" each give our own row first; no row of `more-cities.tsv` has the name and country of a GeoNames row.
- Suburbs are there: "manly", "bondi beach", "toorak", "richmond, vic". "st kilda", "saint kilda" and "st. kilda" find the same one, and "st petersburg" finds Russia's first.
- Byron Bay, Daylesford, Positano, Ubud, Udaipur and Queenstown are on the list.

The tests that read the whole list go in `cire/places/tests/data/`, and `stryker/config.mjs` runs only the others for each mutant.

**Check:** `bun run --cwd cire/places test:run`, `bun run --cwd cire/places test:mutation --changed`, `bun run --cwd cire/host test:run -- place-words`, typecheck in `cire/places`, `cire/host` and `cire/api`.

### Task 2: the table and the API

**Produces** `EventPlace` in `schemas/import.ts`, and `place` on `ParsedEvent` and on every `GET …/events` row.

```ts
export const MAX_CITY_LENGTH = 120;
export const EventPlace = Schema.Struct({ city: …, country: … });   // city: non-blank, one line, ≤ 120; country: isCountryCode
place: Schema.optional(Schema.NullOr(EventPlace)),                   // absent keeps, null clears
```

- **Migration**, by `bun run --cwd cire/db db:generate --name event_city`: `ADD city text`, then `ADD country text` with two named CHECKs, `events_country_ck` (`country IS NULL OR country GLOB '[A-Z][A-Z]'`) and `events_city_country_ck` (`(city IS NULL) = (country IS NULL) AND trim(city) <> ''`). If drizzle-kit wants a rebuild, write it by hand with `--custom`. `schema.ts` and `setup.ts` hold the same text; `ddl-lockstep.test.ts` compares them.
- **`import.ts`**: insert writes both or null; update sets both in one statement when `place !== undefined`. `hasPlace` joins `ExistingEvent`, its select and `clearWarning`, whose word is "city".
- **`changes.ts`**: `currentEventsAsParsed` leaves the place out, and its comment lists it with the others left out.
- **`tidyEditorEvent`** trims the city.
- **Sheet**: `City` and `Country` go after `Address` in `EVENT_SHEET_OPTIONAL_HEADERS`. With only one of the two headers the place is absent, whatever the cells hold. With both, in `sheetDetails`: a city with a blank or missing country gives `City needs a Country beside it` at the city; a country with no city gives `Country needs a City beside it` at the country; a country nobody knows gives `Country must be a country's name or two-letter code`; a city over the limit, over one line, or with a hidden character or nothing to see gives `City must be one line of at most 120 characters, none of them hidden`. Both cells blank clears. For a snapshot, anything that is not a good pair reads as null. `parseEventsCsv` gains an option for a stored sheet, passed at `revert.ts:103` and `organiser-changes.ts:215`: anything that is not a good pair, and not two blanks, reads as absent.
- **Exports**: `state-export.ts` writes both cells, the country as its name, and as its code for a snapshot. `table-export.ts` adds `City` and `Country` after `Address`, as names.
- **`listEvents`** returns `place`, null unless both columns are set.

**Tests** (`cire/api/tests/`):

- Migration, in the shape of `migration-wedding-country.test.ts`: existing events keep both NULL; the CHECKs refuse a city alone, a country alone and `au`; an insert that names neither column still works, since the running Worker makes those during a deploy.
- Route: a save with `{ city: "Jaipur", country: "IN" }` reads back; `null` clears; a body with no `place` keeps the stored one; `ZZ`, `in`, a blank city, a two-line city, 121 characters, and a pair missing either half are each 400 and store nothing.
- A preview whose save clears a city warns that the event would lose its city.
- Sheet: the four refusals, each with its row and column; "UK", "gb" and "United Kingdom" all store `GB`; a sheet without the columns keeps; one with a `Country` column of the host's own notes and no `City` imports as today and stores nothing; blank cells clear.
- A revert to an import with no before-image, whose sheet holds `Bali, Indonesia` under `Country` beside a `City` column, succeeds and leaves the city that is there.
- In `tests/workerd/`: `countryCalled(countryName(code)) === code` for every code, on the runtime production uses.
- A download re-imports with no change for an event in Türkiye, in Côte d'Ivoire, and in 's-Hertogenbosch.
- Revert: after a save changes Jaipur to Udaipur, the revert puts Jaipur back; a before-image with no `City` column leaves the city; one with `Turkey` as text, not a code, still reads.
- The guest's claim answer for an event with a city holds neither `place`, `city` nor `country`.
- These exact-header tests change with the headers: `state-export.test.ts:38`, `table-export.test.ts:256` and `:464`, `organiser-weddings.test.ts:2340`, `spreadsheet.test.ts:341`, and in the portal `import-templates.test.ts:17` and `:22-29` (both sample rows) and `ImportPanel.dom.test.tsx:815`.

**Check:** `bun run --cwd cire/api test`, `bun run --cwd cire/db test`, `bun run --cwd cire/api test:mutation --changed`.

### Task 3: the search box and the field

**The shared `Combobox`** (`cire/ui/src/combobox.tsx`) gains one prop, `chosenOnly?: boolean`. With it, a single row left is not taken when the field is left: only what `meantBy` returns is. And when `search` gives new rows while the list is closed over unmatched text, the text is settled again. Without it nothing changes for the country and currency fields. Its lab story shows both.

**Produces** for phase 3b and for #3121:

```tsx
interface PickedCity { city: string; country: string; zone: string }
<CityField label value={EventPlace | null} onChange={(picked: PickedCity | null) => void}
  onUnmatched? refused? describedBy? disabled? />       // the props CountryField takes
placePatch(event: Pick<DraftEvent, "id" | "startAt" | "endAt" | "timezone" | "cityZone">, picked: PickedCity | null): EventPatch
cityWords(place: EventPlace): string                    // "Jaipur, India"; in a file that does not import the search
```

- **`[key].json.ts`** gives one path per file through `getStaticPaths`, sets `content-type: application/json`, and writes into `dist/cities/`, which is served publicly and holds only the list. It finds the data with `createRequire(import.meta.url).resolve("@cire/places/data/cities.tsv.gz")`, since a path relative to the source is wrong once the build has bundled the route, and it reads the file once per process: in dev `getStaticPaths` runs on every request. Prove it with a build, not with dev.
- **`check-cities.ts`** joins the portal's `build` script after `check-astro-fonts.ts`: every key in `CITY_KEYS` has a file in `dist/cities`, there is no other, and `readCityFile` reads each. See it fail once, with a file removed.
- **`city-search.ts`** asks for a file as soon as `cityKey` names one, once for each key while the page lives. The key is worked out again at every letter, since it can change under a longer name: "sain" reads one file and "saint k" another. A name with no key is "no such town" and asks for nothing. An answer that `readCityFile` cannot read is a failure, whatever its status. A failure is not kept, and "Try again" asks with `cache: "reload"`.
- **`CityField`** is `CountryField`'s shape over the `Combobox` with `chosenOnly`. A row's value holds the country, the region, the name and the zone, so two Richmonds are two values. In 33 pairs two towns of one name share a region and differ only in zone (Mount Vernon, Indiana): both rows then add the zone's words, "Mount Vernon, Indiana, United States (Chicago time)"; the event's own value has no region, and the field keeps the picked row's value while the event still holds that place, so the row reads as chosen. `labelOf` is always "Richmond, Australia". `meantBy` returns a town only when it is the one town whose whole name was typed, compared as `foldCity` gives both, so "st kilda" is Saint Kilda. The list's words, when it has no rows: "Type the first letters of a town." under two letters and while a file is on its way; "No town of that name. Try the nearest one." when there is none. No file: a line under the field, "Could not load the list of towns.", with a "Try again" button. The hint is Decided 14.
- **`placePatch`** sets `place`. For an event with no `id`, a picked city whose zone passes the portal's `isKnownTimeZone` also sets `timezone` and restamps `startAt` and `endAt` as the drawer's `setTimezone` does, so that restamping moves here and the drawer calls it. It keeps the zone it set in `cityZone`, a field of the draft that is never sent. Clearing the city of an event whose `timezone` is still `cityZone` puts `browserTimeZone()` back, restamped. A zone the browser does not know changes nothing but the place, unless the zone is still an earlier city's, which goes as it does for a clear.

**Tests:**

- `Combobox`, in a browser: with `chosenOnly`, leaving over one prefix row takes nothing and tells the text; rows that arrive after leaving are settled by `meantBy`; without it, both existing behaviours hold (their tests are there already and do not change).
- `event-place`: a new event at 16:00 in Sydney's zone, given Jaipur, reads 16:00 with `+05:30`; a saved one keeps its zone and its stamps; clearing puts the browser's zone back, and leaves a zone the host then picked by hand; an event with no date yet takes the zone; an unknown zone changes neither the zone nor the stamps.
- `CityField`, in a browser: type "jai", rows arrive late, Enter takes Jaipur; type "jaipur" and leave before the rows, and Jaipur is taken when they land; a slow "ja" that lands after "me" is typed shows no Jaipur; "raipu" and leave takes nothing; two Richmonds, and two Mount Vernons in Indiana, have different accessible names, and the picked one reads as chosen; the dashboard's HTML with a 200, and a 503, each show the failure line, and "Try again" then finds the city; "zx" asks for no file; Escape puts the old city back.
- One row in `cire/places/tests/cities.test.ts`: "ste maxime" finds Sainte-Maxime. Nothing tests "sainte" today.
- Pictures of the field alone with the list open, in both themes, at 390px and 1280px.

**Check:** `bun run --cwd cire/ui test:run`, the new browser files alone, `bun run --cwd cire/host build`, `test:mutation --changed` in `cire/ui` and `cire/host`. If the portal grew, raise its row in `scripts/bundle-size-budgets.txt` and the one in `wiki/conventions/bundle-size-guards.md` to the measured size.

### Task 4: the field in the event form

First fetch `main` and choose the form, as §Files says.

- **The form** shows the field beside Address, only when the API's rows carry `place`, as `eventDetails` gates its fields (`EventsEditor.tsx:929`). Export `EventPatch`. The line of Decided 15 shows after a pick, in a polite live region. Done, with unmatched text, does not close: it marks the field and puts the focus in it.
- **The draft**: `place` joins `DraftEvent`, `EventPatch`, `buildDraft`, `EVENT_FIELDS` and the new event's defaults, and is optional on `EventRow`. `toDesiredState` sends it outside a guests save, and only when every loaded row had the key. A wedding with no events yet sends it, as for the run of show.
- **The events list** shows `cityWords` as "City" above the address. **`ImportPanel`**'s help and **`import-templates.ts`** gain the two columns, with Sydney and Australia in both sample rows; the "Leaving a column out" text names them and says both are needed.

**Tests** (`cire/host/tests/`):

- The form: Done with unmatched text stays open, with the focus in the field; closing by Escape drops the text; rows without `place` show no field.
- The draft: rows without `place` send none; `cityZone` is never sent; a kept edit survives a co-host's change (`rebase`).
- Pictures of the form with the list open, in both themes, at 390px and 1280px.

**Check:** `bun run --cwd cire/host test:run`, the changed browser files, `bun run --cwd cire/host build`.

### Task 5: the proof, the pages and the changeset

- **E2E**, inside `cire-event-details.flow.ts` and its one sign-in, using the seeded Kitchen Tea:
  1. Pick a city for it in the drawer; its zone does not change. Save, and check `city` and `country` in the row.
  2. Its download and re-import, already in the flow, keeps both.
  3. The events list shows the city.
  4. Back in the form, "Add event", pick Jaipur: the zone reads Asia/Kolkata. Discard.
  5. The guest's page, already opened in the flow, does not hold the city's name. Pick one in step 1 that is in no address, venue or zone the flow uses.

  Pictures: the drawer with the list open, and the list card. The flow took 27 s and 35 s in two traces of 25 December; it must stay under its two minutes.
- **Wiki** (`write-wiki` first): `wiki/cire/cire-guest-event-editor.md` (the sheet's columns, the optional-field rule, the draft), `wiki/compliance/data-map.md` (the `events` text row gains the two columns; its row on `location_lat` and the geocoding row describe columns migration 0036 dropped, so check them against `schema.ts` and correct them), `wiki/cire/cire-invite-builder.md:466-482` (the sheet's columns), the retired geocoding in `wiki/compliance/retention.md:95`, `wiki/compliance/subprocessors.md:50` and `wiki/shared/production-deploy.md:631` if `schema.ts` shows it gone, `wiki/shared/component-library.md` for `chosenOnly`, `wiki/shared/monorepo-structure.md` if it describes `@cire/places`, and `cire/host/DESIGN.md` §Components, a short "A city: `CityField`" beside `MonthField`.
- **Changeset**: `@cire/places`, `@cire/db`, `@cire/api`, `@cire/host`, `@cire/ui` minor; `@tools/e2e` patch; `@tools/lab` patch in one of its own.

**Check:** `bun run typecheck`, `bun run lint`, `bun run fmt:check`, `bun run test:scripts` in the background (it holds the wikilink and changeset checks), and `bun run test:e2e` for that one flow.

## Observability

No new route or service. A refused sheet cell goes through `parseErrorBody` and the existing `metricImportParseRejected`; a refused body through the existing 400. No log line, span or metric carries a city or a country. The portal's failed file is shown to the host and counted nowhere, as for its other static files.

## Rolling out

The migration runs before the Worker. The old Worker writes neither column, which the CHECK allows, and drops `place` from a body as an unknown key. A portal ahead of its API sees rows with no `place` and sends none. Going back to the old Worker keeps the two columns, unread.

After the merge deploys the dev tier, ask the dev portal for one real file and one made-up name: the first must answer JSON and the second the dashboard page. No test covers the deployed server.

## Plan review

An attacker read this plan on 2026-12-28 against ca065292e and returned 13 numbered findings, a list of low ones and four costs. All stood; none was rejected.

- **Fixed above:** the box taking a town nobody chose, and refusing one whose rows came late (Task 3); failures read as "no such town" and kept for a day (Decided 4 and 5); "London, UK" and "Hong Kong" (Task 1); sheets and reverts that work today and would have failed (Decided 10 and 11); the size of the overlap with #3121 (§Files, Task 4); an unknown zone; a field shown to an API that cannot store it; clearing a wrong pick; tests, wiki pages and checks that were not listed; how the build finds its data; files no test read; the country names on the production runtime; the size of the list in the repository and of its largest file.
- **Found while closing them:** "Bali", "Goa" and "Bombay" (Decided 2).
- **Found while building Task 1:** leaving out parts of a town had dropped every Australian suburb (Decided 1).
- **The owner's answer:** the `Combobox` change ships here.
