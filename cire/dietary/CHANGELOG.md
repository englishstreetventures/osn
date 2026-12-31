# @cire/dietary

## 0.3.2

### Patch Changes

- e4a2fc0: RSVPs take dietary needs only under the consent wording the invite and the portal show now. `POST /api/rsvp` answers 422 to dietary needs sent with an older `consentVersion`, or none, and with an older attestation for a plus-one; the organiser's save answers 422 `dietary_attestation_outdated`. A yes or a no with no dietary needs still needs no version. Replies already stored under an older wording keep it, and their dietary needs still show.

  - `@cire/api`: `dietary_consent_outdated` and the `consent_outdated` reason of `cire.rsvp.blocked` are gone. A member's dietary needs under an older version answer `consent_required`, and under none `plus_one_dietary_unavailable`, the code whose words on an older page ask for a reload.
  - `@cire/api`: a consent record goes with the last thing it covers. A yes or a maybe that leaves no dietary need, and no answer the record covers, clears it, as a no does, on the guest's save and the organiser's.
  - `@cire/invites`: a save refused with `consent_required` says "Your reply couldn't be saved. Please reload the page and try again."
  - `@cire/dietary`: the four dietary-only wordings are gone. What each one said is kept in the data map.
  - `@cire/db`: the dev seed's organiser reply names the current attestation.

## 0.3.1

### Patch Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

## 0.3.0

### Minor Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

## 0.2.1

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.

## 0.2.0

### Minor Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.

## 0.1.8

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.1.7

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.1.6

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.1.5

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.1.4

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.1.3

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.1.2

### Patch Changes

- Type-check the packages the guest invite site imports at its browser floor.
  `@cire/dietary`, `@cire/invite-designs` and `@cire/theme` state `lib` ES2022
  in their own `tsconfig.json` and load no ambient types; `@cire/dietary` and
  `@cire/theme` move their tests to `tests/tsconfig.json` (ES2023 and
  `bun-types`), and `check` runs both. `@cire/invites` adds
  `tests/browser-floor.test.ts`, which pins the site's own `lib`, walks its
  workspace dependencies and fails when one states no `lib` of its own, type-checks
  with a library above the site's `lib` or with Bun globals, has a `check` that
  does not cover what it exports, or imports a workspace package the walk misses.
  No runtime change.

## 0.1.1

### Patch Changes

- An organiser's status change keeps every guest's dietary answer, and an organiser can record a plus-one's dietary requirements under an attestation of its own.

  - `@cire/dietary`: adds `ORGANISER_PLUS_ONE_DIETARY_ATTESTATION` (version `organiser-plus-one-2026-10-01`), the organiser's wording for a plus-one.
  - `@cire/api`: `PUT …/guests/:guestId/rsvps/:eventId` treats a body with neither `dietary` nor `dietaryPresets` as status-only for every guest, keeping the stored dietary answer, its consent record and `consent_source`. A plus-one's dietary data is stored under the new attestation version and the plus-one's current name (`dietaryAttestedName`); the guest wording on a plus-one gets 422 `plus_one_dietary_unavailable`, the plus-one wording on anyone else 422 `dietary_attestation_mismatch`, a stale name 409 `plus_one_changed`.
  - `@cire/host`: the RSVP editor opens the attestation box unticked, shows it only once the dietary answer is edited, and sends `{ status }` when it is not. A plus-one's reply offers the dietary fields under the plus-one wording.
  - `@cire/db`: the `consent_source` column comment.

## 0.1.0

### Minor Changes

- Let a guest name, rename or remove their plus-one on the cire invite. A member
  the couple lets bring a guest names them in the claim and welcome panel, in
  both design packs, until the RSVP deadline; the guest then appears in the
  Respond dialog. The household can give a plus-one's dietary requirements only
  by ticking a separate box confirming the plus-one agreed. That wording and its
  version live together in `@cire/dietary` (`PLUS_ONE_DIETARY_ATTESTATION`); the
  API stores a plus-one's dietary data only when the reply names that version,
  and stamps it on the row. A household rename clears the plus-one's dietary
  answers. A consent box now opens ticked only from a record its own writer made
  against the current words. The privacy notice gains a section for the person a
  guest brings.

## 0.0.2

### Patch Changes

- Show dietary requirements the page build does not know yet. The vocabulary grows on the server first, and an open page keeps the build it loaded with, so a saved answer can carry a key that build lacks. `presetLabel(key)` in `@cire/dietary` labels such a key from its own words (`no_pork` reads "No pork"), and `presetLabels` and `formatDietaryCell` now list it after the known ones instead of dropping it. The organiser's RSVP table, search and picker summary show it, so a row whose only answer is such a key no longer reads "--". The guest sheet shows it as a checked pill the guest can untick.

  The privacy-choices dialog's withdrawal sentence now reads "Turning something off takes effect at once; the page may reload. Data already sent can't be recalled."

## 0.0.1

### Patch Changes

- Store dietary requirements as structured presets alongside the free text.

  A new `@cire/dietary` package holds the closed vocabulary — sixteen keys in two
  bands, diet and allergies — and the serialise/parse helpers every surface shares.
  Migration `0059` adds `rsvps.dietary_presets`, a canonically-ordered comma-separated
  key list; `rsvps.dietary` now carries only what a guest typed under "Other".

  The Art. 9(2)(a) consent gate widens to cover presets, because a preset is no less
  special-category than the sentence it replaces: `halal` and `kosher` reveal
  religious belief, `nuts` and `shellfish` reveal health. Both the guest and the
  organiser-attested paths reject (422) a reply carrying either kind of dietary data
  without consent, and `DIETARY_CONSENT_VERSION` moves to `2026-09-17` for the new
  copy. The caterer CSV keeps its existing per-event column — presets and the "Other"
  text render into it as one list — so saved spreadsheet formulas still work.
