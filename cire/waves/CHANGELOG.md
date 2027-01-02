# @cire/waves

## 0.3.2

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.

## 0.3.1

### Patch Changes

- c209887: A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.

## 0.3.0

### Minor Changes

- c9d6fcc: `GildedWave` can leave from behind the button that was pressed, as one slow fold of gold cloth (`fromBehind`, given `CLOTH` from `@cire/waves/cloth`), be made ready ahead of time (`prepare`), and say when its frame shows or hides (`onSwap`).

### Patch Changes

- c9d6fcc: The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.

## 0.2.3

### Patch Changes

- Updated dependencies [8bdc74e]
  - @shared/color@0.3.12

## 0.2.2

### Patch Changes

- Updated dependencies [341325e]
  - @shared/color@0.3.11

## 0.2.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.

## 0.2.0

### Minor Changes

- d2a9e58: On Solid 2 and Kobalte 2.1, with the same props and markup. `@shared/ui`'s `Dialog` and `Popover` are components rather than Kobalte's namespaces, and they, `DropdownMenu` and their panels keep their exit animations through the new `ui/exit-hold` module, which waits on the panels' own animations, not on one running inside them such as a countdown, and keeps a closed panel that still holds focus on the page until Kobalte gives focus back, so it never falls to `<body>`. `@osn/auth-ui`'s step-up sheet gives focus back to a button its host disabled while the sheet was open, once the host enables it again. `@shared/rp-auth`'s `session` is an accessor, not a resource: `undefined` until the probe answers, and it never suspends. `@cire/ui`'s sign-in press flushes its pending state before it starts the sign-in leg, so the button and its status line say "Connecting to musubi…" before the page leaves.

### Patch Changes

- @shared/color@0.3.10

## 0.1.6

### Patch Changes

- Updated dependencies [b7848e3]
  - @shared/color@0.3.10

## 0.1.5

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.1.4

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/color@0.3.9

## 0.1.3

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.1.2

### Patch Changes

- Dependency bumps past their waiting period: `effect` and the `@effect/*`
  packages 4.1.7, `astro` 7.4.12, `@astrojs/cloudflare` 14.4.9,
  `@astrojs/solid-js` 7.1.6, `vite` 8.3.8, `vitest` and the `@vitest/*` packages 5.1.0, `wrangler` 4.160.0,
  `@cloudflare/vite-plugin` 1.69.1, `@cloudflare/workers-types` 5.20261128.1,
  `oxlint` and `@oxlint/plugins` 1.94.0, `@growthbook/growthbook` 2.0.0,
  `@shadcn/lint` 0.2.5, `lefthook` 2.2.4, `turbo` 2.11.13, `lucide-solid` 1.73.0, `portless` 0.18.0 and `jose` 6.2.18.

  `vite`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types`,
  `@effect/platform-node-shared` and `@effect/sql-d1` are now declared by the
  workspaces that use them, not pinned by root `overrides`. Each still resolves
  to a single copy.

  `@solidjs/start` stays on 2.1.0. 2.2 depends on `seroval ^1.8.0`, while
  `solid-js` 1.9 depends on `~1.6.11`, so the root `seroval` override still keeps
  one copy.

  `astro` stops at 7.4.12: 7.4.13's dev toolbar calls
  `performance.addEventListener` as it loads, which throws under Playwright's
  fake clock in the E2E flows. `playwright` and `@playwright/test` stay on
  1.64.1: the Chromium 159 that 1.65 drives loses the page in the `cire/host`
  profile-menu cross-fade browser test.

  `mime` stays on 4.0.7 in `@shared/infra`: the asset-upload patch must type
  files exactly as the `mime` 4.0.7 bundled into Wrangler does.

  `cire/api`'s boot test stubs the `Span`, `Tracing` and `ExecutionContext` members that the new `@cloudflare/workers-types` require.

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

## 0.1.1

### Patch Changes

- Tests that polled a spy or a recorder now await the event itself: `claim-code` and `BudgetView`'s per-head mount await a promise their mock resolves when called, then check the call count once; the Gilded wave's deadline test awaits the frame request and moves fake time 50 ms on, as before; the cire nav flow arms `page.waitForEvent("dialog")` before the click that prompts. No shipped code changes.

## 0.1.0

### Minor Changes

- The invite builder's Preview, below its wide layout, opens the composed invite preview with a wave instead of a modal. The default, the Gilded wave, hands a full-height frame over to the page through a View Transition cut by a feathered circle that grows from the Preview button, with the couple's gold drawn over the front, the frame's edges and a little dust; "Back to editing" runs it out again. `?preview-wave=distortion` swaps in Jakub Antalik's Distortion Waves (MIT, vendored in `@cire/waves`, its notice shipped in the bundle), which bends the form column into the preview. Both fade under reduced motion and where the browser lacks what they need; Escape goes back, and focus moves to the preview and back to the button.
