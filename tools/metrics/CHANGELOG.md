# @tools/metrics

## 0.3.21

### Patch Changes

- Updated dependencies [54917ce]
  - @shared/ui@0.31.11

## 0.3.20

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @shared/ui@0.31.10

## 0.3.19

### Patch Changes

- Updated dependencies [803c518]
  - @shared/ui@0.31.9

## 0.3.18

### Patch Changes

- Updated dependencies [b27eb5c]
  - @shared/ui@0.31.8

## 0.3.17

### Patch Changes

- Updated dependencies [e6d806f]
  - @shared/ui@0.31.7

## 0.3.16

### Patch Changes

- Updated dependencies [26a64c5]
  - @shared/ui@0.31.6

## 0.3.15

### Patch Changes

- Updated dependencies [c0655ac]
  - @shared/ui@0.31.5

## 0.3.14

### Patch Changes

- Updated dependencies [ddb81e3]
  - @shared/ui@0.31.4

## 0.3.13

### Patch Changes

- 341325e: Run the unit tests of these packages with `bun test` instead of Vitest. A lint rule reports a test file or a `describe` that holds no test, which `bun test` passes.
- @shared/ui@0.31.3

## 0.3.12

### Patch Changes

- Updated dependencies [6a0b785]
  - @shared/ui@0.31.3

## 0.3.11

### Patch Changes

- Updated dependencies [7722c87]
  - @shared/ui@0.31.2

## 0.3.10

### Patch Changes

- Updated dependencies [771bcbd]
- Updated dependencies [9e24c6c]
  - @shared/ui@0.31.1

## 0.3.9

### Patch Changes

- Updated dependencies [8a3ddd1]
  - @shared/ui@0.31.0

## 0.3.8

### Patch Changes

- Updated dependencies [97ef377]
  - @shared/ui@0.30.0

## 0.3.7

### Patch Changes

- Updated dependencies [76d47c6]
  - @shared/ui@0.29.2

## 0.3.6

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @shared/ui@0.29.1

## 0.3.5

### Patch Changes

- Updated dependencies [7205ea7]
- Updated dependencies [2349974]
  - @shared/ui@0.29.0

## 0.3.4

### Patch Changes

- Updated dependencies [be37fc2]
- Updated dependencies [be37fc2]
- Updated dependencies [d9cd22e]
  - @shared/ui@0.28.0

## 0.3.3

### Patch Changes

- Updated dependencies [841861e]
- Updated dependencies [e45c9b2]
  - @shared/ui@0.27.0

## 0.3.2

### Patch Changes

- Updated dependencies [3caca19]
  - @shared/ui@0.26.0

## 0.3.1

### Patch Changes

- Updated dependencies [973346b]
  - @shared/ui@0.25.1

## 0.3.0

### Minor Changes

- d2a9e58: On Solid 2, with the same markup and motion. `@pulse/landing`'s background field finds its dots on the first frame after it redraws them, since Solid 2 draws a write on its next flush. In `@tools/lab`, a canvas story's `setup` runs under the canvas component, so the effects it makes follow the story's args and stop when it unmounts, and the stories that press a button on mount press it a microtask later. `@tools/metrics` charts redraw when their width changes, as before.

### Patch Changes

- Updated dependencies [d2a9e58]
- Updated dependencies [d2a9e58]
  - @shared/ui@0.25.0

## 0.2.72

### Patch Changes

- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.
- Updated dependencies [b7848e3]
  - @shared/ui@0.24.3

## 0.2.71

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.
- Updated dependencies [bd38f01]
  - @shared/ui@0.24.2

## 0.2.70

### Patch Changes

- 632d717: Dependency bumps past their waiting period: `effect` and the `@effect/*`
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

  `cross-spawn` moves to 7.1.0 in the lockfile, which fixes a critical command
  injection advisory on Windows. It is reached only through Stryker (`execa`),
  and `execa`'s `^7.0.6` range already admits 7.1.0.

- Updated dependencies [632d717]
  - @shared/ui@0.24.1

## 0.2.69

### Patch Changes

- Updated dependencies [943535d]
  - @shared/ui@0.24.0

## 0.2.68

### Patch Changes

- Updated dependencies [bbff448]
  - @shared/ui@0.23.0

## 0.2.67

### Patch Changes

- Updated dependencies [7bf6464]
- Updated dependencies [9abc079]
  - @shared/ui@0.22.0

## 0.2.66

### Patch Changes

- Updated dependencies [db00a32]
  - @shared/ui@0.21.0

## 0.2.65

### Patch Changes

- Updated dependencies [b378067]
  - @shared/ui@0.20.2

## 0.2.64

### Patch Changes

- Updated dependencies [9aab460]
  - @shared/ui@0.20.1

## 0.2.63

### Patch Changes

- Updated dependencies [ca94e62]
  - @shared/ui@0.20.0

## 0.2.62

### Patch Changes

- Updated dependencies [c4bd23e]
  - @shared/ui@0.19.1

## 0.2.61

### Patch Changes

- Updated dependencies [057f124]
  - @shared/ui@0.19.0

## 0.2.60

### Patch Changes

- 26d9daa: The dashboard's note on the complexity chart, and the comments beside it, say a `complexity:unconfirmed` rating is one made by backfill or after the work began, as the rating skills now define it.

## 0.2.59

### Patch Changes

- Updated dependencies [db8c428]
- Updated dependencies [db8c428]
  - @shared/ui@0.18.0

## 0.2.58

### Patch Changes

- Updated dependencies [7b90b0c]
  - @shared/ui@0.17.1

## 0.2.57

### Patch Changes

- Updated dependencies [da04fab]
  - @shared/ui@0.17.0

## 0.2.56

### Patch Changes

- Updated dependencies [ed7813d]
  - @shared/ui@0.16.0

## 0.2.55

### Patch Changes

- Updated dependencies [90c891b]
  - @shared/ui@0.15.3

## 0.2.54

### Patch Changes

- Updated dependencies [6dd5ff4]
  - @shared/ui@0.15.2

## 0.2.53

### Patch Changes

- Updated dependencies [2035748]
  - @shared/ui@0.15.1

## 0.2.52

### Patch Changes

- Updated dependencies [9a86d64]
- Updated dependencies [e275448]
  - @shared/ui@0.15.0

## 0.2.51

### Patch Changes

- Updated dependencies [5bc7db4]
- Updated dependencies [5684587]
  - @shared/ui@0.14.0

## 0.2.50

### Patch Changes

- Updated dependencies [2c2906f]
- Updated dependencies [3424e05]
- Updated dependencies [ae53236]
  - @shared/ui@0.13.0

## 0.2.49

### Patch Changes

- Updated dependencies [3abdb2b]
- Updated dependencies [bceeafe]
- Updated dependencies [4ce452e]
  - @shared/ui@0.12.0

## 0.2.48

### Patch Changes

- Updated dependencies [f2c7a76]
  - @shared/ui@0.11.1

## 0.2.47

### Patch Changes

- Updated dependencies [d3fe597]
  - @shared/ui@0.11.0

## 0.2.46

### Patch Changes

- Updated dependencies [6c81633]
  - @shared/ui@0.10.3

## 0.2.45

### Patch Changes

- Updated dependencies [6dbdb99]
  - @shared/ui@0.10.2

## 0.2.44

### Patch Changes

- Updated dependencies [5be7d49]
  - @shared/ui@0.10.1

## 0.2.43

### Patch Changes

- Updated dependencies [770d7c8]
- Updated dependencies [3507ec6]
  - @shared/ui@0.10.0

## 0.2.42

### Patch Changes

- Updated dependencies [d158559]
  - @shared/ui@0.9.0

## 0.2.41

### Patch Changes

- Updated dependencies [7dc0fd8]
- Updated dependencies [db781eb]
- Updated dependencies [f6a7516]
  - @shared/ui@0.8.0

## 0.2.40

### Patch Changes

- Updated dependencies [94a7824]
  - @shared/ui@0.7.5

## 0.2.39

### Patch Changes

- Updated dependencies [cca20c1]
  - @shared/ui@0.7.4

## 0.2.38

### Patch Changes

- a471666: Move `solid-js` from 1.9.15 to 1.9.18. In 1.9.18 a module-level `lazy()`
  keeps its loaded component across an unmount, so a remounted lazy panel
  renders at once instead of a microtask later. The Settings tab test now waits
  for the router to write the fragment, which lands when the navigation's
  transition settles rather than with the panel. `@solidjs/router` stays at
  1.0.0: 1.0.1 is newer than the install's minimum release age.
- Updated dependencies [a471666]
  - @shared/ui@0.7.3

## 0.2.37

### Patch Changes

- ef3d36d: Dependency bumps within the caution window: `effect`, `@effect/platform-bun`,
  `@effect/platform-node`, `@effect/sql-d1` and `@effect/opentelemetry` 4.0.7
  (with the matching root overrides for `@effect/platform-node-shared`,
  `@effect/sql-d1` and `@effect/sql-sqlite-do`), `jose` 6.2.14, `astro` 7.4.4,
  `@astrojs/solid-js` 7.1.0, `@opentelemetry/*` 0.223.0 and 2.12.0,
  `@growthbook/growthbook` 1.8.0, `@solidjs/start` 2.0.6, `cropperjs` 2.3.1,
  `lucide-solid` 1.59.0, `motion` 13.5.1, `vitest` and the `@vitest/*` packages
  5.0.5 (which clears the moderate dev-server file-read advisory). The root
  overrides for `@opentelemetry/core` (`^2.12.0`) and `seroval` (`~1.6.11`, which
  clears two moderate serialisation advisories) rise with them. `wrangler` stays on 4.149.0, which
  `@cloudflare/vite-plugin` pins exactly. `solid-js` stays on 1.9.15 (see the cire
  changeset for why).
- Updated dependencies [ef3d36d]
  - @shared/ui@0.7.2

## 0.2.36

### Patch Changes

- Updated dependencies [1b2c026]
  - @shared/ui@0.7.1

## 0.2.35

### Patch Changes

- Updated dependencies [f8b31e1]
  - @shared/ui@0.7.0

## 0.2.34

### Patch Changes

- af52e22: The corrective-turn chart reads only cards from schema version 4 on, where the count is the prompts sent while the agent was still working. An older card counted every turn after the first tool call, so its rate is left out as unknown and counted in the chart's note.

## 0.2.33

### Patch Changes

- 9e9801c: Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The Astro landing sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which checks every `.astro` page and component; `astro` moves to 7.4.2.

## 0.2.32

### Patch Changes

- 355b956: Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. Packages that still need `astro check` keep it. No source changes.
- Updated dependencies [355b956]
  - @shared/ui@0.6.2

## 0.2.31

### Patch Changes

- Updated dependencies [18b1291]
  - @shared/ui@0.6.1

## 0.2.30

### Patch Changes

- f7b62e4: The spend-against-complexity chart widens its axis to the largest declared value and labels every value plotted, since a card that closes several issues declares the sum of their ratings.

## 0.2.29

### Patch Changes

- Updated dependencies [5c0c03e]
  - @shared/ui@0.6.0

## 0.2.28

### Patch Changes

- 5ab88f0: Build with vite 8.3.3 (range `^8.3.3`), which clears the advisory on vite 8.2.0
  through 8.2.3.
- Updated dependencies [5ab88f0]
  - @shared/ui@0.5.1

## 0.2.27

### Patch Changes

- Updated dependencies [745c4ea]
  - @shared/ui@0.5.0

## 0.2.26

### Patch Changes

- fa0f54a: Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

- Updated dependencies [fa0f54a]
  - @shared/ui@0.4.4

## 0.2.25

### Patch Changes

- Updated dependencies [ddece0f]
  - @shared/ui@0.4.3

## 0.2.24

### Patch Changes

- 6b5f538: Refresh the eligible Effect libraries to 4.0.3 and align the Vitest family at
  5.0.3. Update the affected schema, tracing, and test integrations for the stable
  Effect API; refresh the eligible WebAuthn, Three.js, and Nitro consumers.
- Updated dependencies [6b5f538]
  - @shared/ui@0.4.2

## 0.2.23

### Patch Changes

- Updated dependencies [4aaec17]
  - @shared/ui@0.4.1

## 0.2.22

### Patch Changes

- Updated dependencies [e3a0858]
- Updated dependencies [891cf37]
  - @shared/ui@0.4.0

## 0.2.21

### Patch Changes

- Updated dependencies [6ae0a17]
  - @shared/ui@0.3.2

## 0.2.20

### Patch Changes

- 7f0b645: Set package author to English Street Ventures Pty Ltd, license to UNLICENSED, and repository URL.
- Updated dependencies [7f0b645]
  - @shared/ui@0.3.1

## 0.2.19

### Patch Changes

- Updated dependencies [14b3f56]
  - @shared/ui@0.3.0

## 0.2.18

### Patch Changes

- Updated dependencies [b229bf5]
  - @shared/ui@0.2.4

## 0.2.17

### Patch Changes

- 76aa4f6: Point code comments at the wiki's new layout. The wiki now has one folder per
  product (`osn/`, `musubi/`, `pulse/`, `cire/`, `zap/`) and `shared/` for what
  applies to all of them, so references such as `wiki/systems/rate-limiting.md`
  now read `wiki/shared/rate-limiting.md`. Comments only; no behaviour changes.
- Updated dependencies [76aa4f6]
  - @shared/ui@0.2.3

## 0.2.16

### Patch Changes

- Updated dependencies [82a106a]
  - @shared/ui@0.2.2

## 0.2.15

### Patch Changes

- Updated dependencies [f3b4cd1]
  - @shared/ui@0.2.1

## 0.2.14

### Patch Changes

- 21f3cff: First pass of the `@shadcn/lint` migration: 183 of 530 call sites cleared.

  `no-arbitrary-values` sites move onto the contract's scales, and `no-restyle`
  sites either drop a class the component already applies or switch to a variant
  that already exists. Neither rule is at `error` yet — the remaining 347 sites
  are in a second pass, and a rule goes to `error` only when its count is zero.

  Where a `no-restyle` site genuinely needs a variant that does not exist, the
  call site is left alone and the proposal recorded rather than guessed at. Those
  land with the variant, not before.

  One test changed. `ResponsiveDialogContent` was overriding `DialogContent`'s
  radius with `rounded-card`, and `musubi/social/src/App.css` maps
  `--ui-radius-lg: var(--radius-card)` — so the component's own default already
  resolved to musubi's 16px and the override restated it. The wrapper drops it and
  the test now asserts `rounded-ui-lg`, which is the class that has to keep
  resolving to 16px for the two to stay equivalent.

- 21f3cff: Split `@osn/ui` into `@shared/ui` and `@osn/auth-ui`, and re-key the design-token
  contract from `--osn-*` to `--ui-*`.

  `wiki/architecture/osn-and-musubi.md` states the discriminator: if an independent
  implementation must use the same string to interoperate, it is OSN; otherwise it
  is not. A `Button` fails that test — nobody has to spell it the way we do — so
  the primitives were never OSN's, and the old page carved them out by hand
  ("it keeps its name because `@pulse/web` and `tools/lab` consume it as well")
  rather than applying the rule. The carve-out is gone.

  | Was                                 | Is                                        | Holds                                                                   |
  | ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
  | `@osn/ui/ui/*`, `@osn/ui/lib/utils` | `@shared/ui/ui/*`, `@shared/ui/lib/utils` | The primitives: `Button`, `Card`, `Modal`, `Field`, `Table`, `cn()`     |
  | `@osn/ui/auth`, `@osn/ui/auth/*`    | `@osn/auth-ui`, `@osn/auth-ui/*`          | The auth views: `SignIn`, `Register`, `PasskeysView`, `StepUpDialog`, … |

  `@osn/auth-ui` stays under `osn/` because every view in it is the client half of
  a named ceremony in the spec — its shape is fixed by the protocol, not by our
  styling — and it now depends on `@shared/ui` like any other consumer. Its
  subpaths flatten (`@osn/ui/auth/SignIn` → `@osn/auth-ui/SignIn`), and the
  package's bare specifier is the barrel that `@osn/ui/auth` used to be.

  The token prefix moves with it. `--ui-surface` becomes `--ui-surface`,
  `bg-ui-ground` becomes `bg-ui-ground`, `.ui-toast` becomes `.ui-toast`, and
  `--ui-modal-enter` becomes `--ui-modal-enter`. A prefix naming the system a
  component is _not_ part of was the last thing asserting the old shape. Apps map
  the new names in exactly one place each, the contract block in their global
  stylesheet.

  The rename was driven by an explicit allowlist of the contract's own token
  suffixes rather than a blanket `osn-` → `ui-` substitution, because the same
  compound shape carries protocol identifiers that must not move: `osn-access`,
  `osn-step-up`, `osn-kid`, `osn-pairwise-salt`, the `osn-api`/`osn-social`
  Cloudflare project names. A missed token fails safe by staying `osn-`; a
  mangled audience string would not.

  One string is deliberately left spelled the old way: `ProfileOnboarding`'s
  `localStorage` key. Every browser that has already dismissed that prompt holds
  it under `@osn/ui:profile_onboarding_dismissed`, and renaming the key would show
  the prompt again to exactly the people who said no.

- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
- Updated dependencies [21f3cff]
  - @shared/ui@0.2.0

## 0.2.13

### Patch Changes

- Updated dependencies [d326ae3]
  - @shared/ui@0.1.1

## 0.2.12

### Patch Changes

- ac41e37: Split `@osn/ui` into `@shared/ui` and `@osn/auth-ui`, and re-key the design-token
  contract from `--osn-*` to `--ui-*`.

  `wiki/architecture/osn-and-musubi.md` states the discriminator: if an independent
  implementation must use the same string to interoperate, it is OSN; otherwise it
  is not. A `Button` fails that test — nobody has to spell it the way we do — so
  the primitives were never OSN's, and the old page carved them out by hand
  ("it keeps its name because `@pulse/web` and `tools/lab` consume it as well")
  rather than applying the rule. The carve-out is gone.

  | Was                                 | Is                                        | Holds                                                                   |
  | ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
  | `@osn/ui/ui/*`, `@osn/ui/lib/utils` | `@shared/ui/ui/*`, `@shared/ui/lib/utils` | The primitives: `Button`, `Card`, `Modal`, `Field`, `Table`, `cn()`     |
  | `@osn/ui/auth`, `@osn/ui/auth/*`    | `@osn/auth-ui`, `@osn/auth-ui/*`          | The auth views: `SignIn`, `Register`, `PasskeysView`, `StepUpDialog`, … |

  `@osn/auth-ui` stays under `osn/` because every view in it is the client half of
  a named ceremony in the spec — its shape is fixed by the protocol, not by our
  styling — and it now depends on `@shared/ui` like any other consumer. Its
  subpaths flatten (`@osn/ui/auth/SignIn` → `@osn/auth-ui/SignIn`), and the
  package's bare specifier is the barrel that `@osn/ui/auth` used to be.

  The token prefix moves with it. `--osn-surface` becomes `--ui-surface`,
  `bg-osn-ground` becomes `bg-ui-ground`, `.osn-toast` becomes `.ui-toast`, and
  `--osn-modal-enter` becomes `--ui-modal-enter`. A prefix naming the system a
  component is _not_ part of was the last thing asserting the old shape. Apps map
  the new names in exactly one place each, the contract block in their global
  stylesheet.

  The rename was driven by an explicit allowlist of the contract's own token
  suffixes rather than a blanket `osn-` → `ui-` substitution, because the same
  compound shape carries protocol identifiers that must not move: `osn-access`,
  `osn-step-up`, `osn-kid`, `osn-pairwise-salt`, the `osn-api`/`osn-social`
  Cloudflare project names. A missed token fails safe by staying `osn-`; a
  mangled audience string would not.

  One string is deliberately left spelled the old way: `ProfileOnboarding`'s
  `localStorage` key. Every browser that has already dismissed that prompt holds
  it under `@osn/ui:profile_onboarding_dismissed`, and renaming the key would show
  the prompt again to exactly the people who said no.

- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
- Updated dependencies [ac41e37]
  - @shared/ui@0.1.0

## 0.2.11

### Patch Changes

- Updated dependencies [894a26f]
  - @osn/ui@1.13.0

## 0.2.10

### Patch Changes

- Updated dependencies [a12d743]
  - @osn/ui@1.12.0

## 0.2.9

### Patch Changes

- Updated dependencies [2c2f120]
  - @osn/ui@1.11.4

## 0.2.8

### Patch Changes

- Updated dependencies [98fd9ee]
  - @osn/ui@1.11.3

## 0.2.7

### Patch Changes

- Updated dependencies [f9cffd9]
  - @osn/ui@1.11.2

## 0.2.6

### Patch Changes

- @osn/ui@1.11.1

## 0.2.5

### Patch Changes

- Updated dependencies [4b73ff4]
  - @osn/ui@1.11.0

## 0.2.4

### Patch Changes

- @osn/ui@1.10.12

## 0.2.3

### Patch Changes

- @osn/ui@1.10.11

## 0.2.2

### Patch Changes

- 13d8ee3: Separate OSN, the system, from Musubi, our implementation of it.

  OSN is now the headless core — identity, the social graph, authorisation and
  the OpenID Connect issuer — with no user interface, runnable by anyone for
  their own private social graph. Musubi is our implementation and the product
  built on it: the social app, its marketing site, the brand, and the
  `musubi.social` instance we host.

  `@osn/social` becomes `@musubi/social` and `@osn/landing` becomes
  `@musubi/landing`, both moving to a new top-level `musubi/` workspace
  directory. The backend packages, `@osn/ui`, the shared packages and every
  wire-level identifier — the `osn-access` and `osn-step-up` token audiences,
  `/.well-known/jwks.json`, claim names, the pairwise subject derivation and the
  ARC token format — keep the OSN name, because an independent implementation has
  to match them to interoperate. That is the rule the split now runs on: if
  another implementation must use the same string, it is OSN; otherwise it is
  Musubi.

  The remaining packages change only in the references they carry. Two of them
  were resolving the moved package by filesystem path rather than by package name
  — `tools/lab/src/lab.css` and `tools/metrics/src/metrics.css` both `@import`
  the social app's stylesheet — and would have failed to build without the
  update.

  Two repository guards learned about the new directory: `fmt` and `fmt:check`
  hardcode the list of workspace directories oxfmt walks, and
  `scripts/validate-changesets.sh` builds its known-workspace-name set from a
  hardcoded `find`. Neither would have reported anything unusual; the format
  check would simply have stopped covering two packages.

  Cloudflare Pages project names (`osn-social`, `osn-social-dev`, `osn-landing`)
  are deliberately unchanged — renaming a Pages project attached to a live apex
  is a deploy operation, not a rename.

- Updated dependencies [13d8ee3]
  - @osn/ui@1.10.10

## 0.2.1

### Patch Changes

- aa46757: Fix the blank dashboard. `Dashboard.tsx` value-imported `compactTokens` from
  `tools/pr-metrics/index.ts`, which reads `node:fs` at module scope; Vite's
  browser stub throws on first property access, so the app died during module
  evaluation and left an empty page with nothing but a console error. It now
  imports from the new `tools/pr-metrics/format.ts`, and a test guards both the
  import and that file's no-imports contract.

## 0.2.0

### Minor Changes

- beb75ec: New `@tools/metrics`: a local-only Vite + SolidJS dashboard over the
  session-metrics cards in `.claude/metrics/`. `bun run dev:metrics` serves it at
  `https://metrics.localhost`. It leads with a coverage banner (cards, confirmed
  complexity ratings, `at-open` share), then charts API-equivalent spend and
  tokens per month as box plots with one dot per pull request, spend against
  declared complexity (with an explicit empty state while nothing is rated),
  sessions per pull request against spend, the corrective-turn rate, exploration
  share, and the model and effort mix. Every distribution is a median, `null`
  ratios are excluded and counted rather than zeroed, and `toRow` and `median`
  are reused from `@tools/pr-metrics` so the dashboard and the CLI report cannot
  disagree about a ratio.

  `@shared/dev-urls` registers the app as `metrics` on fallback port 4401.
