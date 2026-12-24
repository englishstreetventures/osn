# @cire/theme

## 0.3.20

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.

## 0.3.19

### Patch Changes

- 8bdc74e: Remove `isVisibilitySection` and `fontChoiceHasStack`, which only tests called.
- 8bdc74e: Move the OKLCH round-trip tests from `@cire/theme` to `@shared/color`, which holds the code they test.
- Updated dependencies [8bdc74e]
  - @shared/color@0.3.12

## 0.3.18

### Patch Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

## 0.3.17

### Patch Changes

- ac4c88f: A wedding invite's hero photo fades in as soon as it has downloaded, whether or not the page's scripts are running yet. The invite fetches its later parts only once the page has loaded, in every browser. The couple's colours are worked out once per scheme in the browser, and a cache may keep the redirect from the guest site's bare address for five minutes. The panel behind the couple's title follows one shared set of limits in every frame. `toneScheme` in `@cire/theme` takes the derived tokens instead of the seeds and preset.

## 0.3.16

### Patch Changes

- Updated dependencies [341325e]
  - @shared/color@0.3.11

## 0.3.15

### Patch Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.3.14

### Patch Changes

- a79ea92: A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.

## 0.3.13

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/color@0.3.10

## 0.3.12

### Patch Changes

- 5d337e7: Delete prose comments under landmines-style/no-comments; test environments come from file names.

## 0.3.11

### Patch Changes

- Updated dependencies [bd38f01]
  - @shared/color@0.3.9

## 0.3.10

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.3.9

### Patch Changes

- The invite claim form's Turnstile challenge draws in the invite's own scheme, light or dark from the welcome section's surface, instead of the device's. `@cire/theme` adds `toneScheme`; a theme that arrives after the challenge is drawn draws it again unless it is solved.

## 0.3.8

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.3.7

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.3.6

### Patch Changes

- The event details sheet leads with its key facts

  On the guest invite, the details panel now opens on what a guest came for.
  Under the heading comes a short list: when, where and, for a household not all
  of whom are invited, who is. One hairline, then the occasion: about, dress code
  and the moodboard.

  - **When** names both days for an event that ends on a later day ("Fri 6:00 pm
    – Sun 11:00 am"), spells the timezone out ("AEDT (Sydney time)"), and adds the
    guest's own time when their clock reads differently. Add to calendar is a
    text action on that row, underlined so it reads as one on a phone. Its menu
    now answers the arrow keys, Home and End, has 44px items, opens upward when
    there is no room below, and hands focus back to "Add to calendar" when a
    calendar is chosen.
  - **Where** shows only when something can open a map. It holds the address, a
    compact map card drawn in the invite's own colours (or the Google map once
    the guest allows it), and "Open in maps".
  - **The closed notice** uses the same closed style as the rest of the invite.
    It tells the household to contact the couple directly, and it is announced
    if the deadline passes while the sheet is open.
  - **Swatches** sit in a grid, each named as the organiser wrote it, with a ring
    that stays visible on every scheme.
  - **Inspiration** is one block: "Open on Pinterest" and "Show it here". The
    block says what showing it switches on, and nothing loads from Pinterest
    before the guest says yes. Once it is on, "Stop showing moodboards" under the
    board switches it off again from the sheet, so taking it back is as quick as
    giving it.
  - **Fixes:** the consent placeholder now reads as a sentence, every control in
    the panel is at least 44px tall, the timezone text meets 4.5:1, and pressing
    "Show it here" leaves focus inside the sheet.

  `@cire/theme` now derives `--color-border-strong` (the boundary of an unfilled
  control) per scheme. It is solid, and held to 3:1 against the card, raised and
  ground surfaces. On the fog, chapel and garden presets it used to keep
  evergreen's cream, at about 1:1. A new residual warning, `border-strong-on-surface`,
  tells the organiser about any scheme where the derivation cannot reach 3:1.
  `@cire/landing` takes the same evergreen value, keeping its brand tokens equal
  to the guest site's.

## 0.3.5

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.3.4

### Patch Changes

- An answered event's button reads "RSVP given" and stays usable after the RSVP
  deadline, opening the reply read-only; an event nobody answered loses its
  button, and every card carries an "RSVPs closed" badge.

  `@cire/invites`: the card shows "RSVP given" (bloom fill and tick once every
  invited member has answered; plain gold for a part reply after the deadline)
  and no answer button once closed with no reply. The details panel offers "View
  your RSVP" to a household with a reply after the deadline. The read-only sheet
  is titled "Your RSVP", writes each member's answer on file as words
  ("Attending", "Not attending", "Not decided", "No reply") in place of the
  answer buttons, shows the dietary choices on file for every reply but a
  decline, and replaces the consent boxes with one line saying dietary
  requirements on file are shared with the caterers. It reads the replies on
  file alone, so edits left unsaved when the deadline passes are dropped. Focus moves to Event
  Details when the answer button unmounts under it. Every gold button's label
  uses the new `--color-on-gold` ink, and the RSVP button's hover underlines
  rather than easing the gold.

  `@cire/theme`: `derivePalette` emits `--color-on-gold`, held to 4.5:1 on the
  gold by walking toward whichever of black or white contrasts more, and kept
  inside sRGB; bloom is held to 4.5:1 against the page; garden's bloom seed is
  `oklch(50% 0.068 128)`; `RESIDUAL_PAIRS` gains `label-on-bloom` and
  `label-on-gold`.

  `@cire/host`: the palette and invite previews paint their sample gold button's
  label in `--color-on-gold`.

  `@cire/api`: the local server sets the sample wedding's RSVP deadline from
  `CIRE_E2E_RSVP_DEADLINE` (`applyE2eRsvpDeadline`), refusing a malformed date.

  `@tools/e2e`: the stack sets that deadline to 2099-01-01, and two new flows,
  `cire-rsvp-after-deadline` and `cire-rsvp-partial-after-deadline`, move the
  browser past it.

## 0.3.3

### Patch Changes

- Delete low-signal unit tests: constants asserted against themselves, mock echoes, valid-object schema acceptances with no edge, static render checks and duplicates. Tests only; no runtime change.

## 0.3.2

### Patch Changes

- Add Stryker mutation testing: a `test:mutation` script and a `stryker/` directory (its `config.mjs`, and for vitest packages a `vitest.config.ts`) in every cire package with tests, run from the repo root through `tools/stryker` so the sandbox keeps every relative path a test or config reaches outside the package.

## 0.3.1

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

## 0.3.0

### Minor Changes

- The guest invite gains an optional FAQ section under the events: questions the
  couple answers for their guests, each answer opening from its question.

  Migration 0064 adds the `wedding_faqs` table (question, answer, `sort_order`,
  indexed on `(wedding_id, sort_order, id)`) and the section's switch,
  `faq_visible` on `wedding_invite_customisations` (NOT NULL, default on, no
  backfill). A wedding holds at most 30 entries; a question is at most 200
  characters and an answer at most 1000, both required. The organiser writes them
  through `POST /invite/faqs`, `PUT /invite/faqs/:faqId`,
  `PUT /invite/faqs/order` and `DELETE /invite/faqs/:faqId` (owner and editors),
  and reads them with `GET /invite?include=faqs`. `PUT /invite/visibility` takes
  `faq`. The claim response carries `faq: { visible, entries }`, with no entries
  while the section is switched off; the public invite read never carries them.
  `VISIBILITY_SECTIONS` in `@cire/theme` gains `faq`.

  The builder gets a FAQ tab between Events and Closing with add, edit, delete and
  drag-to-reorder; entries apply at once, and the switch saves with the others.
  Both design packs render the section on the events section's surface. The dev
  seed carries three entries.

## 0.2.0

### Minor Changes

- The invite's hero, Our Story and closing section each get a visibility switch,
  so an organiser can hide a filled-in section and bring it back with its content
  intact. A section renders on the guest invite only when it is switched on and
  has content; switched on but empty still renders nothing, and the builder says
  why.

  Migration 0063 adds `hero_visible`, `story_visible` and `footer_visible` to
  `wedding_invite_customisations` (NOT NULL, default on) and sets each existing
  row's switches to what the emptiness check gave before it: content ⇒ on, no
  content ⇒ off. `PUT /api/organiser/weddings/:weddingId/invite/visibility` takes
  a partial `{ hero?, story?, footer? }` of booleans (owner and editors). The
  organiser read returns `visibility` for all three; the public read returns the
  hero and story switches and leaves out a switched-off story's content, a
  switched-off hero's subtitle and the organiser-only `inviteMessage`; the claim response's `closing` gains `visible`
  and carries no content when it is off. `@cire/theme` exports
  `VISIBILITY_SECTIONS`, `SectionState` and `sectionState`. The builder shows a
  "Show on the invite" switch, a three-state badge and a reason line on each of
  the three sections, and saves the switches with the rest of the draft.

## 0.1.17

### Patch Changes

- The claim and welcome panel is one component in every invite design, and it
  holds the household's controls.

  - `@cire/invites`: `LoginSection` takes a `layout` (`band` for classic, `panel`
    for gala) and draws the panel for both packs; gala no longer keeps its own
    copy. The Pulse account link moves from the bottom of the events section into
    the welcome panel, above "Not {name}? Sign out", and stays lazy: its chunks
    start downloading when a claim or session restore begins, never at idle for
    every visitor. The panel now sends the sign-out revoke (and, outside host
    preview, ends the account link's OSN sign-in) and records the restore hint
    itself.
    Classic's claim headings follow the organiser's heading typography, as gala's
    already did.
  - `@cire/theme`: the typography fallback guard also scans
    `cire/invites/src/components`, where the claim headings now live.
  - `@cire/host`: comment only — `design-layout.ts` names the shared panel.

## 0.1.16

### Patch Changes

- `@cire/theme` now re-exports the colour maths from `@shared/color` instead of
  owning it. `export * from "@shared/color"` replaces `export * from "./color"`
  in `src/index.ts`, and `src/palette.ts` imports the same names from there.

  No consumer changes: all 24 importers — `@cire/api`'s invite schema and
  service, the guest site's `dress-code-render` and `invite-theme`, the
  organiser's `ColorPicker` and `PaletteField`, and both `tokens.test.ts`
  copies — keep importing from `@cire/theme` and see an identical surface.
  `tests/index.test.ts`, which asserts that surface, passes unchanged.

  Split from the `@shared/color` changeset because `@cire/*` packages are
  version-less and must never share one with a versioned package.

## 0.1.15

### Patch Changes

- cire's two portals join the token contract, and it finds three contrast defects

  `cire/host` and `cire/vendor` now import `@shared/design-tokens` and map their
  ramp onto the `--ui-*` roles. The accent is **gold, not the brand green**:
  counted across both portals' components, gold appears in 422 colour utilities
  and the green in 8, so gold is what a shared component means by "accent".

  The eighteen shadcn semantic aliases each portal carried are gone. They were
  mapped against the day a shared component layer arrived; it arrived reading
  `--ui-*` instead, so they had become aliases nothing read — and a misleading
  set, sending `primary` to the green and `accent` to a neutral surface.

  **The conformance harness found three defects the hand-written pair table
  could not**, because it checks every ink against every ground rather than the
  subset somebody thought to list:

  - the primary button's label — `text-bg` on a gold fill — at **2.42:1** in
    light, against a 4.5:1 floor;
  - that button's hover, `bg-gold-dim` composited over the page, at **1.80:1** in
    dark, which is the most-pressed control in the portal going illegible the
    moment a pointer touches it;
  - `success` and `warn` on `bg-deep` and `surface-sunk`, two grounds the old
    table never paired them with, at 4.20–4.39:1.

  Two new ramp tokens fix the first two. `--on-gold` is the ink for a gold fill —
  dark in both themes, because gold is mid-lightness in both. `--gold-hi` is the
  emphatic step, and it goes _lighter_ in both themes where `--brand-hi` goes
  lighter in dark and darker in light: a brand fill carries a near-white so
  darkening adds contrast, and a gold fill carries `on-gold` so lightening does.
  Light `--success` and `--warn` drop 3% lightness.

  Both `tests/styles/tokens.test.ts` copies lose their pair tables and their
  alpha-compositing machinery to one `checkContractConformance` call. What is left
  is what the contract has no name for — the brand green's own pairs — and the
  ramp's shape. The stylesheet-parsing helpers they had each copied, and already
  diverged on, move to `@cire/theme` as `cssRamp`/`cssBlockBody`.

## 0.1.14

### Patch Changes

- Clean up the `house/no-tracker-ref-in-comment` mechanical majority (englishstreetventures/osn#924).

  Every finding-tag, phase-code, and narrative-phrase reference flagged by the rule in a short comment block is now gone from these packages: a bare parenthetical tag deleted, a leading label stripped and the remainder capitalized into its own sentence, or a "used to be" narration rewritten forward to state the current, still-true fact. No behavior changes anywhere — every edit is comment text.

  A handful of leftover `osn-tracker#N` citations that predated both this batch and the separate tracker-number-refs cleanup (englishstreetventures/osn#930) are also gone from `@cire/host` and `@cire/vendor`, using the same treatment established there.

## 0.1.13

### Patch Changes

- Move cire's tests out of `src/` and into each package's `tests/` tree, mirroring
  the `src/` layout — the convention `wiki/conventions/testing-patterns.md` already
  described and cire alone had never followed.

  Test-only support code moves with them: `cire/host/src/test-support/` and
  `cire/invites/src/test-support/` become `tests/test-support/`, and
  `cire/api/src/test-helpers{.ts,/}` becomes `cire/api/tests/test-helpers{.ts,/}`,
  so nothing test-shaped is left in the shipped source tree. `cire/db`'s seed test
  moves from `seed/` to `tests/seed/`, and `cire/api`'s D1 suite from
  `src/db/d1-integration.test.ts` to `tests/db/d1-integration.test.ts`.

  The vitest `include`/`exclude` globs in `cire/host`, `cire/invites`,
  `cire/vendor` and `cire/invite-designs` follow the move, as does the
  `test-support/browser-commands.ts` import in the two browser-tier configs. Each
  package's `tsconfig.json` gains `tests/**/*` so the suites stay type-checked.

  No test bodies changed; only their location and the relative paths inside them.

## 0.1.12

### Patch Changes

- Derive contrast-corrected toast tokens from an invite's palette.

  `--color-error` and `--color-success` are walked against `card`
  (`--color-surface`), but a toast paints on `--color-surface-raised`, which is
  derived as `card ± 0.05` lightness and sits outside that walk. Re-using the page
  tokens on a toast therefore had no contrast guarantee — and on the built-in
  **jewel** preset `--color-success` measures **4.29:1** against the raised surface,
  under the 4.5 WCAG text minimum. Every jewel invite that raised an RSVP
  confirmation was rendering a sub-threshold green.

  `derivePalette` now also emits `--toast-surface`, `--toast-ink`, `--toast-border`,
  `--toast-error` and `--toast-success`, identical in hue and chroma to the page's
  pair but walked against the surface the toast actually sits on. A scheme that
  already works gets its colours back untouched. The tokens ride the existing
  allow-list, so they reach the guest document through the same injection gate as
  every other palette variable.

## 0.1.11

### Patch Changes

- Add `check` scripts to the cire packages that had none, and fix what they
  caught.

  `@cire/db`, `@cire/theme` and `@cire/landing` shipped with no type-check gate,
  so nothing in CI read their types — `astro build` and the drizzle tooling both
  strip types without checking them. All three now run `tsc --noEmit` (or
  `astro check` for the Astro package) and all three pass.

  `@cire/landing` caught a real bug on the way in.
  `src/components/demo/Modal.motion.ts` passed `easing:` to all four of its
  animations. That is the Motion **v10** key; the package is on `motion@^12.42.2`,
  where it is `ease:`. Every animation had been silently running with default
  easing. All four call sites now use `ease:` with v12 value names. Same v10 → v12
  drift class as the invite-reveal fix in #296.

  Two `TS2769`s in `@cire/theme` tests fixed without assertions: one `toEqual`
  receiver flipped, one `readonly string[]` annotation added.

  `cire/api/tsconfig.json` is fixed here too — it overrode the shared base's
  `lib`/`types` with ES2022 and workers-types only, which made `bun:test` and
  `bun:sqlite` unresolvable and `toSorted` undefined, on its own about 150 errors.
  It now extends `@shared/typescript-config/node.json` and keeps `bun-types`
  alongside the workers types. The `check` script itself is not added yet: the
  package still has 608 errors behind an Elysia `.guard()` inference collapse,
  tracked in #707. `@cire/invites` is deferred the same way with 103 errors, in
  #708.

  Part of #705.

## 0.1.10

### Patch Changes

- Two follow-ups to the RSVP confirmation's `bloom` accent (#395).

  `fog`'s bloom seed only just cleared the `bloom-on-raised` 3:1 floor
  (3.24:1) — barely legible, not comfortably so. `chapel` had the same thin
  margin (3.18:1). Both moved from 60% to 50% lightness, landing at ~4.92:1
  and ~4.83:1.

  The confirmation's fill no longer fades back out after the hold. It used to
  sweep from gold to `bg-bloom`, hold, then sweep back out, leaving only a
  bare tick behind — now the fill and tick both stay once the sweep-in has
  played, for every event the household has answered (including a fresh page
  load, not just the one just confirmed), matching the settled state a
  returning guest already saw from the tick alone. `EventCard`'s `filled`
  signal is now a one-way latch — it starts at whatever `responded` was when
  the card mounted, and is otherwise only ever set by the celebration, never
  reset — deliberately not kept in live sync with `responded` after mount, so
  the button doesn't fill silently behind the RSVP sheet before the sweep-in
  guests actually watch.

## 0.1.9

### Patch Changes

- Swap the RSVP confirmation button's sweep fill and tick from a fixed green
  (`--color-success`) to the `bloom` accent — the second chromatic colour every
  invite's palette already derives, previously unused on the guest site. Reusing
  `gold` (the button's base colour) would have made the "before" and "after"
  states the same colour family, so this gives the confirmation its own accent
  instead.

  Giving `bloom` a real render site (the fill + permanent tick, both painted on
  `--color-surface-raised`) meant closing the gap `@cire/theme`'s contrast system
  had deliberately left open for it: added a `bloom-on-raised` residual pair,
  mirroring the existing `gilt-on-raised` one, so a straddling palette warns the
  organiser instead of shipping an unreadable tick. That pair caught a real
  failure in the built-in `fog` preset (2.88:1 against the raised surface,
  requires 3:1) — `fog`'s `bloom` seed moved from 63% to 60% lightness to clear
  it; all five curated presets stay clean.

## 0.1.8

### Patch Changes

- RSVP confirmation: darken the success green and move the tick after the
  "Respond" label.

  `--color-success` on the dark built-in scheme moved from `oklch(72% 0.1421
  146.94)` to `oklch(64% 0.1421 146.94)` — same hue and chroma, just a deeper,
  less neon green for the RSVP button's fill sweep and the permanent tick.
  `semantic()` in `@cire/theme` gained an optional `darkStart` override (default
  unchanged at 0.72, still walked through `ensureContrast` so every scheme stays
  legible) so only success shifted, not error. `cire/invites/src/styles/global.css`'s
  static fallback was updated to match, keeping the lockstep test (T-S1) green.

  On the event card, the tick in the "Respond" button now renders after the
  label instead of before it.

## 0.1.7

### Patch Changes

- Housekeeping behind the host-portal redesign: dependency overrides, a type-check
  gate for `@cire/host`, and a Content-Security-Policy for both portals.

  **Dependency overrides.** `bun audit` reported 7 vulnerabilities (2 high, 5
  moderate) against transitive `undici`, `fast-uri` and `postcss`. All three are
  pinned by root `overrides`; bumping them within their current majors
  (`undici ^7.28.0 → ^7.29.0`, `fast-uri ^3.1.4 → ^3.1.5`,
  `postcss ^8.5.18 → ^8.5.25`) clears the report to `No vulnerabilities found`.

  **`astro check` for `@cire/host`.** The portal had no type-check script, so
  its 167 files sat outside CI's `bun run check` — and had accumulated 163 errors.
  All fixed, none by loosening a type:

  - 135 of them were the jest-dom matchers. Vitest 4 ships `toBeInTheDocument`
    and friends at runtime but not their types, so every assertion using one was
    an error. A six-line types-only `.d.ts` pulls in
    `@testing-library/jest-dom/vitest`; no test behaviour changes.
  - 15 more were `Array.prototype.toSorted` under `lib: ES2022` (plus the
    implicit-any cascade onto the comparators). Bumped to `ES2023`.
  - The rest were real: `vi.fn()` mocks needing an explicit `Mock` annotation,
    two `WeddingList` fixtures carrying an invalid `role: "host"` and missing
    `entitlements`/`guestCap`, and a `resolveSeeds` signature in `@cire/theme`
    that declared `Partial<PaletteSeeds>` while its own `??` chain had always
    accepted a per-role `null` — widened at the definition instead of cast at the
    one real caller.

  **CSP on the organiser and vendor portals** (CHR-S-L3 / VP-S-L3). Both shipped
  `frame-ancestors 'none'` and nothing else. They now carry an enforced line with
  only the directives that cannot break a working page (`frame-ancestors`,
  `object-src 'none'`, `base-uri 'self'`) plus the real lock-down in
  `Content-Security-Policy-Report-Only`, reporting to cire-api's existing
  first-party collector — the same staging `cire/invites` used. Source lists were
  audited from the code rather than guessed: cire-api is the only `connect-src`
  origin (sign-in is a top-level redirect, which no `connect-src` governs), the
  organiser needs `data:`/`blob:` images for the crop editor and CSV export, and
  it needs no Google Font origins because the redesign self-hosts its faces. A
  `_headers` unit test in each package pins the directive set against drift.

## 0.1.6

### Patch Changes

- Fix the RSVP-by line failing WCAG AA contrast on a pale palette.

  Reported from a live invite: "Kindly respond by …" measured **3.35:1** against
  its section background (WCAG 1.4.3 asks 4.5:1 for 0.85rem text). Nothing was
  broken in the organiser's palette — `--color-gold` is the _metal_, and
  `derivePalette` deliberately holds it only to the 3:1 UI floor so a genuinely
  gold gold isn't bleached into a cream. Painting a sentence with it was the bug.

  `@cire/theme` now derives **`--color-gold-ink`**: the same hue walked to the
  text minimum against all three surfaces (`ground`, `card`, `raised`), since a
  section's tone is the organiser's pick and any of them can be the backdrop.
  `--color-gold` is untouched, so rules, borders, buttons and display headings
  keep the colour that was chosen. `--color-text-muted` — which paints the same
  line once RSVPs close, and every venue/description on the page — moves from the
  3:1 UI floor to the same three-surface text minimum; it is a derived grey nobody
  picks, so nothing of the scheme is spent enforcing it (the same live palette had
  it at 4.36:1).

  On the guest site the RSVP-by line (both design packs) and the event-card date
  switch to `text-gold-ink`. The date closes **C-M2**, which had the `chapel` and
  `garden` presets shipping it at 3.58:1 and 3.91:1. All five curated presets are
  unchanged on `evergreen`/`jewel`/`fog` and clear 4.5:1 everywhere.

## 0.1.5

### Patch Changes

- Close the gaps a mutation-tested review found in the contrast work.

  **A missing residual pair.** The prose walk runs `[card, raised, ground]`, so
  only the last surface is guaranteed on exit — a later step can push a colour
  back off `card`. `--color-surface` is the modal shell, and the sweep had just
  moved six RSVP-sheet sites onto `--color-gold-ink` there. A brute-force sweep
  put roughly 1 in 100 random schemes below 4.5:1 on that surface with no warning
  firing, on _coherent_ palettes, not the acknowledged straddling case. Both prose
  tokens now have an on-surface pair.

  **`global.css` had drifted from the derivation.** Widening the lockstep test
  from four spot-checked tokens to all of them found five: `--color-text-muted`
  (an alpha form composited to 4.24:1 on raised), `--color-surface-raised`,
  `--color-border`, `--color-error`, `--color-success` and `--invite-hero-grad-1`.
  This is not cosmetic — `/privacy` and `/terms` never receive a derived palette,
  so they paint these literals verbatim, which is why the sweep across
  `LegalLayout.astro` had been a no-op.

  **The guard could be bypassed three ways**, each mutation-proved: a Tailwind
  arbitrary value (`text-[var(--color-gold)]`), the JSX style-object form this
  codebase already uses (`style={{ color: "var(--color-gold)" }}`), and a class
  string in a plain `.ts` module, which the walk never opened. It now scans `.ts`
  and matches both variable spellings.

  **Comment stripping could erase real code.** A `/*` inside a string literal — a
  CSP source list, a path glob — opened a fake comment that swallowed everything
  to the next `*/`. Block stripping is anchored now; the first attempt at that
  anchoring was itself too loose and ate an entire Astro file (`interface Props {`
  followed by a JSDoc line looks like a JSX comment opener), which the count-based
  allow-list caught.

  Also restores coverage for `muted-on-ground`, whose only two assertions were
  rewritten away, via a scheme that fires every pair.

## 0.1.4

### Patch Changes

- Centre the RSVP-by line, lift desktop type, warn about the contrast the palette
  can't fix, and stop the hex field completing colours by itself.

  The RSVP-by line shipped left-aligned so it sat with the cards it labels. One
  line governs every card, though, and running it along their left edge makes it
  read as a note on the first one — it is now centred in both design packs, on the
  section's own axis.

  Desktop type steps up one notch: the guest site's root goes 16px → 17px at
  `min-width: 1024px`. The invite's whole scale is written in rem — every
  `text-[0.82rem]` and every heading `clamp()` curve — so the root size is the one
  lever that lifts all of it at once, and the rem-based spacing riding along is
  what keeps the lift from crowding the text. Breakpoints are unaffected: `rem`
  inside a media query resolves against the root's initial size, not the declared
  one.

  A contrast warning is back in the scheme editor, as the complement to
  enforcement rather than a return of the old advisory. `derivePalette` holds each
  token to WCAG against ONE backdrop, because a token nudged to clear every
  surface it might ever touch gets dragged to an extreme by the hardest pair and
  stops looking like the organiser's colour. The surface it never walks is
  `raised`, derived as `card` ± 0.05 lightness — so a pair can clear against the
  card and miss against `raised` by a hair. New `paletteContrastWarnings(tokens)`
  in `@cire/theme` measures the residue on the derived token map, never on the
  seeds, so the ratio it quotes is the one a guest gets; `PaletteField` lists each
  with its measured ratio and the bar it missed.

  Every pair names the surface it measures, which is the easy thing to get wrong:
  `EventCard` is `bg-surface-raised` while the modal shell is `bg-surface`, and
  everything on the modal shell is already enforced. So the pairs are event
  titles, venue and description text, and the date line — all on `raised` — plus
  muted text on the page. Secondary text is held to 4.5:1 rather than the
  derivation's 3:1 UI floor, since every muted site on the invite is 0.74–0.92rem
  text; all five presets clear that anyway. `--color-bloom` gets no pair at all,
  because it currently has no render site on the guest site.

  All five curated presets are clean, which is what makes a non-empty list worth
  reading, and it warns rather than blocks — the fix, usually moving `card` back
  toward `ground`, is a design decision the builder cannot make for anyone. The
  two notices answer different questions and both can be true at once: a white
  page with a white card has its `ink` rescued and still leaves four pairs short.

  Finally, the colour picker's hex field no longer completes a half-typed code.
  Guarding our own commit path was never enough. Kobalte's `ColorField` runs its
  own blur handler that parses whatever is in the field and writes the expansion
  back, and Kobalte composes handlers with `composeEventHandlers`, which calls
  every one unconditionally and ignores `preventDefault` — so that handler could
  not be pre-empted from outside. Three digits into `#d4af37`, the partial `#d4a`
  is valid shorthand: it became `#DD44AA` and committed the moment focus left the
  field, which is any click on the colour area, the next picker, or outside the
  popover. The field is now a plain `<input>` we own. Leaving it re-prints a
  committed hex in canonical form and restores the last committed colour for
  anything incomplete, so an abandoned edit never invents a colour, and a
  keystroke that can't belong to a hex code is refused outright. Three-digit
  shorthand no longer expands on blur — the deliberate trade, since every full hex
  passes through its own three-digit prefix on the way in. A discard now says so
  (`aria-invalid` plus a described-by "Needs 6 digits — kept #D4AF37"), since
  snapping the field back is visible to anyone watching it and invisible to
  everyone else.

## 0.1.3

### Patch Changes

- Fix: the host dashboard's live previews now reflect the typography settings.

  The invite builder's "Look" card holds the five typography options (heading
  size / weight / style, body weight / style) and, directly above them, the
  colour-scheme **Live preview**. That preview already received the shared token
  map — typography variables included — but its sample heading pinned
  `font-light italic` at a literal `1.5rem` in Tailwind classes, so it rendered
  identically whatever the organiser picked, an inch below the controls. It now
  follows `--invite-heading-scale` / `-weight` / `-style` with the guest packs'
  literals as fallbacks (`300` / `normal` / ×1), exactly as `HeroSample` and
  `SectionSample` do, so a "Default" scheme still renders unchanged.

  The body pair moved up a level at the same time. `--invite-body-weight` /
  `-style` were declared on the one muted body line in each section sample, so a
  "Body weight: Bold" pick moved that single span and left the eyebrow and the
  mini event card behind. They now ride the section wrapper — beside the body
  face, and inheriting to every line under it — which is how `global.css` applies
  them to the guest invite's `<body>`. Headings keep pinning their own weight and
  style, so an italic body still never drags them along. The pair is written as
  Tailwind arbitrary properties, matching the guest packs' existing
  `[font-weight:var(--invite-heading-weight,300)]` idiom.

  No wire, schema or storage change: the same closed enum keys resolve through
  the same `typographyVars` map in `@cire/theme`.

  Also closes the drift underneath it. `@cire/theme` has always been the single
  source of truth for what a SET option resolves to, but the UN-set state — the
  pack's base look, written as the `var()` fallback — was a literal repeated at
  every call site, ~30 references with nothing checking they agreed. A pack that
  changed its base heading weight would have left every organiser preview quietly
  misrepresenting "Default": this same bug, one level down.

  `TYPOGRAPHY_FALLBACKS`, `typographyVar()` and `headingSizeCss()` now name those
  values once. The organiser's preview samples call them and hold no literal at
  all. The guest packs cannot — their declarations are Tailwind arbitrary-property
  classes, and Tailwind generates CSS by scanning source text, so an interpolated
  class name emits no rule — so those stay literal and are held to the canonical
  values by a lockstep test that scans both packages, failing on a value that
  disagrees or a reference that omits its fallback.

## 0.1.2

### Patch Changes

- Global invite typography options: heading size / weight / style + body
  weight / style, with italics.

  Five new **closed-enum** theme fields (migration `0048_invite_typography.sql`,
  nullable columns on `wedding_invite_customisations`): `headingSize`
  (`small | large`, a multiplier on each design pack's existing `clamp(...)`
  curves), `headingWeight` + `bodyWeight` (`light | regular | bold` →
  300/400/700 — the faces Cormorant Garamond and Lato actually ship, so no
  faux-bold), and `headingStyle` + `bodyStyle` (`normal | italic`). `null` ⇒ the
  pack's built-in look, so an un-configured invite renders pixel-identical.

  The vocabulary and value maps live in `@cire/theme` (`typography.ts` —
  `HEADING_SIZE_CHOICES` / `FONT_WEIGHT_CHOICES` / `FONT_STYLE_CHOICES` +
  `typographyVars`), the single copy the API's `Schema.Literal` enums, the guest
  root variables and the organiser preview all import. Only the KEY crosses the
  wire; each resolves to a fixed CSS value, so nothing new crosses the
  CSS-injection gate (an unknown key emits nothing and degrades to the default
  look).

  Guest render: `paletteRootVars` emits `--invite-heading-scale/-weight/-style`
  - `--invite-body-weight/-style`; the classic + gala packs' hero-title and
    section-heading elements consume the heading vars with their former literals
    as fallbacks, and `global.css`'s `body` rule applies the body pair by
    inheritance (headings pin their own weight/style, so an italic body never
    drags headings along). Font links now load the true 700s + italics for both
    faces.

  Organiser: five new selects in the Look fieldset (Default/…, `normal | italic`
  style selects), riding the existing single-save dirty check and total theme
  PUT; the section previews and the hero WYSIWYG title follow the same variables
  so a pick is visible before saving. Copy/typography saves never bump
  `images_updated_at` (guest image caches stay warm).

## 0.1.1

### Patch Changes

- Render a chosen colour scheme rather than the built-in one when the organiser
  edited no individual seed.

  Picking a preset saves the KEY with five null seeds — by design, so a later
  change to a preset's palette reaches every invite that chose it. But a null seed
  resolved to the DEFAULT preset, so every scheme rendered as the built-in
  evergreen to guests while previewing correctly in the builder. `derivePalette`
  now takes the preset and resolves each null seed against it; an unrecognised key
  still degrades to the built-in scheme. `resolveSeeds` is now the single
  definition of what a half-filled scheme means, shared by the guest render and
  the builder preview.

  Caught on the live preview tier, which is the only place the whole chain —
  organiser save → API → guest render — is visible at once.

## 0.1.0

### Minor Changes

- Replace the invite's eight per-section theme colours with a five-colour scheme.

  The builder used to ask an organiser for an accent and a surface for each of
  hero / story / welcome / events. That is eight independent colours to make hang
  together, and they still only reached five of the guest site's thirteen design
  tokens — the page background, borders, text, muted text and the hero gradient
  were locked, hero and story applied the raw `--invite-*` variables instead of
  the token bridge (so their `text-gold` / `border-border` utilities ignored the
  chosen accent), and the footer sat outside every themed wrapper.

  **Now:** the organiser names five colours by their role — `ground` (the page),
  `card` (raised paper), `ink` (everything written), `gilt` (the metal) and
  `bloom` (the festive counter-colour) — or picks one of five curated schemes.
  `derivePalette` in `@cire/theme` turns those seeds into the whole token set and
  the guest site applies it at the **document root**, so the scheme reaches every
  section, both modals, the footer and the hero gradient. Per-section colour
  pickers became a single per-section `tone` (`ground` | `card` | `raised`).

  - **Contrast is enforced, not advised.** Derived text and accent tokens are
    nudged until they clear WCAG (4.5:1 text, 3:1 UI/focus) against the surfaces
    they sit on; a well-chosen seed is returned untouched, and the builder reports
    what it had to move. The old advisory warned and shipped an unreadable invite
    anyway.
  - **One copy of the colour maths.** The organiser preview now imports the guest
    site's own derivation, so `invite-theme-preview.ts` and `lib/contrast.ts` are
    deleted along with the font-stack + default-token triplication they carried.
    The picker also reads `oklch()` now (via the shared parser), which is what
    every preset and derived token uses.
  - **Same security boundary.** Seeds pass the same `isSafeCssColor` allow-list on
    write and are re-validated before derivation on render; a rejected seed
    degrades to the default preset instead of breaking the page. Derived values
    are emitted as `oklch(...)`, so they clear the same gate. Tones and preset
    keys are closed enums.

  Migration `0044_invite_palette.sql` adds the seed / preset / tone columns,
  back-fills the hero accent and surface onto `gilt` and `card`, preserves the
  story band as `story_tone = 'card'`, and drops the eight old colour columns. A
  wedding that set a divergent story/details/welcome accent loses that
  divergence — the intended product change.

## 0.0.1

### Patch Changes

- Code-quality sweep (cire side).

  - IB-S-L1 (#152): the CSS-colour allow-list (CSS-injection gate) now has a
    single source of truth in the new zero-dependency `@cire/theme` package;
    `@cire/api` (write-time validation) and `@cire/invites` (render-time check)
    both import it, so the two sides can no longer drift.
  - Organiser a11y: import-summary table gains an accessible header for the
    row-label column; sheet-picker tablist made programmatically focusable.
  - Dead exports removed: `VARIANT_NAMES`, `isFontChoice` (@cire/api).
  - `TurnstileWidget` script-load flow restructured to async/await (guest web).
  - Retention sweep: documented-deliberate sequential fallback annotated for
    the linter instead of tripping `no-await-in-loop`.
