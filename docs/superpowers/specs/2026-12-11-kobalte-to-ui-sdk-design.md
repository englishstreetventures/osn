# Kobalte to UI SDK — design

Date: 2026-12-11. The owner approved the approach and the phase order on 2026-12-11 (§Decisions). Five phases, one session each.

## Intent

Remove Kobalte (`@kobalte/core`) from the monorepo and build every overlay, menu, tab set and tooltip on UI SDK (`@ui-sdk/solid` and `@ui-sdk/core`). The owner's words, 2026-12-11: "we're moving off of kobalte anyway". This replaces the advice in `wiki/decisions/ui-sdk-pilot.md` to keep `@shared/ui` on Kobalte until UI SDK is stable.

Why UI SDK: the pilot (PR #2799) showed it fixes two defects Kobalte has here (a popup inside a `showModal()` drawer is inert under Kobalte's `<body>` portal; Escape on a dialog with no trigger drops the focus to `<body>`), and it covers parts Kobalte lacks, so fewer widgets are hand-written. Shipping both libraries costs bytes in every app until Kobalte is gone, so the move runs as one project to its end.

## Goals

1. No `@kobalte/*` import and no `@kobalte/core` dependency in any workspace package; `@solid-primitives/*`, `@floating-ui/*` and `@internationalized/number` leave the lockfile too, unless something else pulls them in. Three files name Kobalte as text, not as an import: a lint fixture (`tools/oxlint/house/tests/no-base-variant-at-call-site.test.ts:61`), a script test (`scripts/tests/version-commits.ts:28,133`) and `.hallmark/preflight.json:11`. Phase 5 changes each to name a package that still exists, or says in its pull request why it keeps the string.
2. `@shared/ui` keeps house components — `Dialog`, `Popover`, `InfoPopover`, `Tooltip`, `DropdownMenu`, `Tabs` — built on UI SDK. They hold the house classes, motion, accessibility defaults and UI SDK setup quirks, so a UI SDK beta break is fixed in one place.
3. Every app that renders one of them keeps its behaviour and look; each phase's pull requests show it with the app's own tests, and with screenshots where a look changed.
4. At the end, `cire/host` is measured the same way as the Kobalte baseline below, and the result goes into `wiki/decisions/`.

## Non-goals

- No redesign and no copy change. A look may move by a pixel where UI SDK places a popup differently; a change a user would notice needs the owner's word.
- No move of `@shared/ui`'s `Modal` off the platform `<dialog>` (`wiki/decisions/native-dialog-over-kobalte.md`): it has no Kobalte in it.
- No use of UI SDK parts that replace nothing on Kobalte today, except where a phase's plan shows one removes hand-written code it touches anyway (for example `@ui-sdk/solid/date-picker` for `DatePicker.tsx`).

## Anti-goals (a failure even if it builds)

- A Kobalte popup that renders inside a UI SDK `Dialog`. UI SDK's modal makes everything outside the dialog inert (`applyInert` and `inertOutside` in `@ui-sdk/core`'s `foundation/popups/modal.js`), and Kobalte portals its popups to `<body>`, so such a popup cannot be used. This is why the popover family moves before `Dialog`, and why the `Dialog` phase moves any Kobalte `DropdownMenu` that renders inside a house `Dialog` (Kobalte `Tabs` render in place and are not affected). The reverse is safe: a UI SDK popup renders in place in the top layer, so it works inside a Kobalte dialog.
- A popup that opens inside a `showModal()` dialog and cannot be used there, on any browser the floor supports. Where the Popover API is missing (Chrome 111–113, Firefox 114–124, Safari 16.4–16.x), UI SDK portals to `<body>` unless `container` is set; each house component takes a `container` and callers inside a modal dialog pass it.
- Focus lost to `<body>` when any popup closes.
- An app over its bundle budget with nothing trimmed first. While both libraries ship (phases 2 to 5), a budget may rise to its measured total with the owner's word; phase 5 brings each one back down. `musubi/social`, `pulse/web` and `tools/lab` have no line in `scripts/bundle-size-budgets.txt`, and none is added (owner, 2026-12-11): each pull request that changes what one of them ships quotes its JavaScript total before and after, and phase 5 measures all of them against the start.
- A component exported from `@shared/ui` that still imports Kobalte after its phase merges, or a caller left on a removed prop.

## Constraints

- **Versions.** `@ui-sdk/solid` and `@ui-sdk/core` pinned exact. Phase 1 moves both to `0.1.0-beta.25` (published 2026-12-10T10:23Z) before the three-day soak ends, through a `minimumReleaseAgeExcludes` entry in `bunfig.toml` with its `# DROP AFTER <package> <date>` marker, as that file's comment requires (owner's instruction, 2026-12-11). Each later beta follows the soak as normal.
- **UI SDK setup in each app that renders a UI SDK part:** `@import "@ui-sdk/core/layer.css";` above `@import "tailwindcss";`, never `web.css`, and `optimizeDeps.exclude: ["@ui-sdk/core"]` in the Vite (or Astro `vite`) config. Only `cire/host` has it today.
- **Motion.** A closing UI SDK popup stays mounted while the animations its exit starts run (beta.25). Enter runs on `[data-open]`, exit on `[data-ending-style]`. `cire/host/DESIGN.md` §4 governs cire/host's motion; each app's DESIGN.md or wiki page governs its own.
- **Solid 2.** A write shows only after `flush()`; a write in a cleanup or computation throws `REACTIVE_WRITE_IN_OWNED_SCOPE`.
- **Stacks.** At most three pull requests per phase, stacked, per `wiki/conventions/stacked-prs.md` §Frontend. Each `@shared/ui` or `@cire/ui` component other apps use gets its own pull request. The owner approves a stack by marking its top pull request ready.
- **Comments.** `landmines-style/no-comments` is at `error`.
- Repo rules apply as `AGENTS.md` states them: changesets, `bun install --frozen-lockfile`, `bun add --cwd`, tests under `tests/`, E2E preferred, cire mutation testing on changed lines, one phase per session.

## What is on Kobalte (origin/main `9d55da1fd`, 2026-12-11)

Dependencies: `cire/host`, `cire/ui`, `shared/ui`.

| File | Kobalte modules |
|---|---|
| `cire/host/src/components/ActionTip.tsx` | `popper` |
| `cire/host/src/components/DatePicker.tsx` | `popover` |
| `cire/host/src/components/ModuleSidebar.tsx` | `popover`, `tooltip` |
| `cire/host/src/components/RsvpView.tsx` | `popover` |
| `cire/host/src/components/RunTimeEditor.tsx` | `popover` |
| `cire/host/src/components/TaskHolders.tsx` | `popover` |
| `cire/ui/src/message-info-menu.tsx` | `dropdown-menu`, `separator` |
| `shared/ui/src/ui/dialog.tsx` (789 lines) | `dialog`, `polymorphic` |
| `shared/ui/src/ui/dropdown-menu.tsx` (501) | `dropdown-menu`, `polymorphic` |
| `shared/ui/src/ui/popover.tsx` | `popover` |
| `shared/ui/src/ui/info-popover.tsx` | `popover` (types) |
| `shared/ui/src/ui/tabs.tsx` | `tabs` |
| `shared/ui/src/ui/tooltip.tsx` | `tooltip` |

Callers of the `@shared/ui` components, by package (`git grep -l '@shared/ui/ui/<name>"'`, files in `src/` and `tests/`):

| Component | Callers |
|---|---|
| `dialog` | `musubi/social` (13), `osn/auth-ui` (10), `pulse/web` (4), `tools/lab` (4), `cire/host` (2), `tools/oxlint/house` (1) |
| `dropdown-menu` | `cire/host` (6), `musubi/social` (2), `pulse/web` (2), `tools/lab` (2), `cire/vendor` (1) |
| `popover` | `cire/host` (2), `cire/ui` (1), `pulse/web` (1), `tools/lab` (2) |
| `info-popover` | `osn/auth-ui` (1), `pulse/web` (1), `tools/lab` (1) |
| `tabs` | `pulse/web` (1), `tools/lab` (2) |
| `tooltip` | `cire/host` (3), `tools/lab` (2) |

`osn/auth-ui`'s dialogs render in `musubi/social` and `tools/lab`, its two consumers.

Helpers built for Kobalte 2.1 that go once nothing uses them: `@shared/ui` `createExitHold` (`src/ui/exit-hold.ts`; used by `dialog.tsx`, `dropdown-menu.tsx`, `popover.tsx`, and cire/host's `RunTimeEditor`, `TaskHolders`); cire/host `createPanelFocus` (`src/lib/popover-open.ts`; used by `ModuleSidebar`, `RsvpView`, `RunTimeEditor`, `TaskHolders`, and by `GuestsEditor.tsx` with `@shared/ui`'s `Popover`, so the helper itself goes in phase 3, not phase 2); the `menu-pop` and droplet exit rules in `cire/host/src/styles/global.css`.

## Approaches

| Approach | What it is | Outcome |
|---|---|---|
| A. House wrappers | `@shared/ui` components built on UI SDK; apps import them | **Chosen.** One place for look, motion, defaults and beta breaks |
| B. Thin layer | Apps import UI SDK directly; `@shared/ui` ships class helpers and CSS | Every app repeats the house classes and absorbs each beta break |
| C. Mixed | Wrappers for Dialog and Menu, raw UI SDK for the rest | Two patterns for callers to learn |

The `@shared/ui` API is free to change (owner, 2026-12-11): a wrapper follows UI SDK's model where that is simpler, and the same pull request updates every caller. Kobalte-only shapes such as polymorphic `as` props and Kobalte part names go.

Order: cire/host's own files first (owner's choice), then the popover family, then the `@shared/ui` dialog, then menus and tabs with Kobalte's removal. The owner first moved the dialog ahead of the popover family; a builder check then found that a UI SDK dialog makes any Kobalte popup inside it unusable, and the owner chose to move the inner parts first (§Anti-goals).

## Phases

Epic #2800; phase issues #2801 to #2805, in order. Plans: `docs/superpowers/plans/2026-12-11-kobalte-to-ui-sdk-phase-<n>-*.md`.

Each phase is one session and at most three stacked pull requests. A phase's plan names its pull requests, and its session runs `stress-plan` on that plan against `main` as earlier phases left it.

1. **beta.25 and the pilot follow-ups** — one pull request, `cire/host` and `bunfig.toml`.
   - Both UI SDK packages to `0.1.0-beta.25` exact, through a dated release-age exclude.
   - `container` on the colour picker's popover, set to the drawer's dialog element.
   - The palette closes on the first Escape through `Command`'s `onQueryChange` with reason `"escape-key"`, replacing the capture-phase listener.
   - Drop the `[data-ending-style] * { transition: none }` rule if `cire/host/tests/components/ColorPicker.browser.test.tsx` and `CommandPalette.browser.test.tsx` stay green.
   - Update `wiki/decisions/ui-sdk-pilot.md`: the owner's decision to move off Kobalte, and the baseline below.
2. **cire/host's own popovers** — a stack of up to three, all in `cire/host`: `ActionTip` (`popper`), `DatePicker`, `RunTimeEditor`, `TaskHolders`, `ModuleSidebar` (popover and tooltip), `RsvpView`. Each popover is built so phase 3 can lift it into `@shared/ui`'s `Popover`. `cire/host` keeps `@kobalte/core` until nothing in it imports Kobalte directly; its `createPanelFocus` calls go from these files.
3. **`@shared/ui` Popover, InfoPopover, Tooltip** — a stack of three, one per component, each with its callers.
   - The first pull request also adds UI SDK setup (dependency, `layer.css`, `optimizeDeps`) to every app that renders one of the three: `pulse/web`, `tools/lab`, and `musubi/social` (through `osn/auth-ui`'s `InfoPopover` in `Register.tsx`), with `osn/auth-ui`'s dependency.
   - `cire/host`'s phase-2 popovers move onto `Popover` where they fit; `createPanelFocus` and `popover-open.ts` go.
4. **`@shared/ui` Dialog** — a stack of up to two.
   - `Dialog` on `@ui-sdk/solid/dialog`, every caller updated, `createExitHold` gone from `dialog.tsx`.
   - Before building, the plan lists every Kobalte `DropdownMenu` that renders inside a house `Dialog` (§Anti-goals), and the phase moves each one, in a second pull request if needed.
   - Whether some `Dialog` callers move to the native `Modal` instead is the phase's plan to propose and the owner's to decide.
5. **Menus, tabs, and Kobalte out** — a stack of three: `@shared/ui` `DropdownMenu`, with UI SDK setup in `cire/vendor` (`ProfileMenu.tsx` renders it); `@cire/ui` `message-info-menu` (`menu`, `separator`; `cire/vendor` renders it through `VendorEnquiryThread.tsx` and `@cire/ui/message-thread`); `@shared/ui` `Tabs`. The top pull request removes `@kobalte/core` from every `package.json`, deletes `exit-hold.ts` and the Kobalte-era CSS, brings each bundle budget to its measured total, and records the cire/host measurement against the baseline in `wiki/decisions/`.

## Baseline to compare against

Measured on `cire/host` at `e5878065a` (Kobalte only, no UI SDK). JavaScript only, gzip level 9, each output byte assigned to its source package through the sourcemap and each chunk's gzip size scaled by that share.

| | gzip, estimated |
|---|---:|
| Kobalte and its dependencies: `@kobalte/core` 31423, `@solid-primitives/*` 11640, `@floating-ui/*` 6875, `@kobalte/utils` 658, `@internationalized/number` 450 | about 51 KB of 489 KB |
| of that, in the first load | about 37 KB of 281 KB |

About 70 KB gzip could not be traced to a source (bundler glue), so these are lower bounds. Only Kobalte pulls in `@solid-primitives/*`, `@floating-ui/*` and `@internationalized/number`. After the pilot, the `cire/host` total is 595498 B (`scripts/bundle-size-budgets.txt`). Phase 5 measures the same way on its build.

## UI SDK facts the phases rely on

From the pilot (beta.24 unless noted):

- The shared popup engine is about 49 KB gzip, paid once per app, and cannot be split. beta.25 adds about 7 KB for dialog, command, colour picker and popover; its smaller-bundles change covers tabs, tooltip, select and combobox.
- The `sheet-presentation` chunk (13.5 KB gzip) loads only for `presentation="sheet"`, or `"auto"` on a coarse pointer. The build emits it and the size guard counts it.
- `Command` in a `Dialog`: Escape clears the query first; `onQueryChange` with reason `"escape-key"` closes on the first press.
- No 1.0 date. Releases come about weekly. Command and Popover are `@stable`, Dialog nearly all, ColorPicker `@experimental`.
- The `RUN_WITH_ANCESTOR_OWNER` dev warning is fixed in beta.25 (UI SDK #2008).

## Decisions

Owner, 2026-12-11, through `AskUserQuestion`:

- Move off Kobalte to UI SDK.
- Order: cire/host first.
- Pull requests: stacked, up to three per phase.
- beta.25: "you can manual override to install beta 25 now".
- `@shared/ui` API: free to change.
- Shape: house wrappers in `@shared/ui` (approach A).
- Dialog earlier than first proposed; then, once the inert-outside problem was found, the inner parts first: popover family in phase 3, dialog in phase 4.
- No new bundle budget lines for `musubi/social`, `pulse/web` or `tools/lab`; measure them in each pull request instead.

Standing: bundle budgets trim first, then rise to the measured total with the owner's word; class-name-only mutation survivors are accepted (2026-12-09).

## Left to each phase's plan

Which UI SDK part each house component wraps (for example `menu` or `trigger-menu` for `DropdownMenu`), the props each keeps or drops, how callers inside a modal dialog pass `container`, the tests that hold each behaviour, and which E2E flow gains a section (organiser sign-ins are at the cap, so a section joins an existing flow).
