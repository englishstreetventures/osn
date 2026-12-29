# @cire/envelope

## 0.2.0

### Minor Changes

- 9e00f84: The envelope a guest opens before a wedding invite is now drawn as real paper under one light, and it floats. It sails in and hangs in the air until the guest taps. Then the wax snaps, the flap springs open, and the invite comes straight out of the pocket and sticks to the screen from the top down, like a peel run backwards, while the empty envelope sinks away. The envelope is an ordinary one, wider than it is tall, on every screen. Shadows follow every part, and the wax is domed and breaks to a rough edge. The three breaks, the taps that speed the opening up and the hand-over to the invite are the same. On a device too slow to draw the float, the envelope hangs still. Replaying the envelope twice within three seconds no longer cuts the second replay short.

## 0.1.10

### Patch Changes

- c19c5a2: A shared invitation link unfurls as a preview card in messaging apps: the page head carries Open Graph and Twitter tags, with the couple's hero photo as the image, or a fixed wax-seal card when there is none. The tab and preview titles use a middle dot in place of the em-dash, and so does the gift page title. The `cire-invite-edges` E2E flow fetches the page as four link-preview crawlers and checks the tags, the image and that no guest data is in the head.

  The gift-list page carries the same preview tags, and every preview image has alt text. `@cire/envelope` exports the placeholder seal's wax colours from `@cire/envelope/seal-colours`, which the preview card's script draws with. The hosts' privacy notice says that a messaging app keeps its own copy of a shared link's preview card, which deleting the wedding in Cire does not remove.

## 0.1.9

### Patch Changes

- 7434743: Delete prose comments, as `landmines-style/no-comments` requires. One-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and the `@license` header stay. No code changes.

## 0.1.8

### Patch Changes

- bd38f01: Bump dependencies past their waiting period: vitest 5.1.2, wrangler 4.164.0 with @cloudflare/vite-plugin 1.70.1, jose 6.2.19, @growthbook/growthbook 2.2.0, @tanstack/solid-virtual 3.13.59, lucide-solid 1.77.0, and the OpenTelemetry exporters and sdk-logs 0.223.2.

## 0.1.7

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.1.6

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

## 0.1.5

### Patch Changes

- Tests only: 20 test cases that another test in the repository already checks are gone from seven small cire packages. Each remaining cover was seen failing with the deleted case's behaviour broken. `@cire/landing`'s mutation run now completes: its Stryker-only Vitest config lets the sandbox read `@cire/ui`.

## 0.1.4

### Patch Changes

- Dependency bumps that cleared the waiting rules on 2026-11-15: `effect` and the
  `@effect/*` packages 4.1.4 (with the root overrides for `@effect/sql-d1` and
  `@effect/platform-node-shared`), `astro` 7.4.11, `@astrojs/solid-js` 7.1.5,
  `@astrojs/cloudflare` 14.4.7, `@elysiajs/openapi` 1.4.17 (escapes OpenAPI
  values in the Swagger UI and Scalar pages), `@opentelemetry/*` 2.12.1 and
  0.223.1, `jose` 6.2.17, `turbo` 2.11.11, `portless` 0.15.13, `nitro`
  3.0.261103-rc, `@solidjs/start` 2.1.0, `wrangler` 4.156.1 (with the root override of `@cloudflare/vite-plugin` raised to 1.67.0, the release that pins that Wrangler, so the tree carries one Wrangler), `oxlint` and
  `@oxlint/plugins` 1.90.0, `lucide-solid` 1.66.0, `@shadcn/lint` 0.2.3, and
  `three` and `@types/three` 0.187.0.

  Effect's tracers now leave a successful span's status Unset rather than Ok.

  `mime` stays on 4.0.7 in `@shared/infra`: Wrangler 4.156.1 still bundles 4.0.7,
  and the asset upload types every file the way that copy does.

## 0.1.3

### Patch Changes

- Chrome origin-trial tokens for `cireweddings.com`. Every server-rendered
  guest-site response carries the `HTMLInCanvas` token, so the invite envelope
  runs in stable Chrome without a flag; the organiser portal carries the `WebMCP`
  token on every path. `@cire/build-tools/origin-trial` holds the tokens and a
  decoder, and its tests fail within 14 days of a token's expiry. The notes that
  said Chrome 157 turns HTML-in-Canvas on now say the date is not confirmed.

## 0.1.2

### Patch Changes

- New rule `house/no-literal-motion`, at `error` in product `src/`: a written duration, delay or easing in a `transition` or `animation` (class strings, style objects, injected stylesheets, vendor-prefixed properties included), Tailwind's `duration-*`, `delay-*` and `ease-linear` and their arbitrary forms, Tailwind's `ease-in`, `ease-out` and `ease-in-out` wherever they read Tailwind's own curve rather than an app's theme token (everywhere but cire, and `ease-in` in cire too), and `transition-all` are reported, so a motion reads the token for its job. Its matcher, `scripts/lib/motion-literals.ts`, also runs over `.css` and `.astro` files through `scripts/check-motion-literals.ts`, which CI runs. In cire, the hero fades, the scroll cue, the closing band, the marketing site's reveal, fan and cross-fades and the envelope's prompt now scale their durations by `--motion-scale` like every other cire duration, which changes nothing on screen; the envelope's prompt fades in on cire's `--ease-out`. The RSVP fill's sweep and the envelope's cover keep their written times, each with its reason: both are timed with script. The `cire-invite-envelope` flow now checks that a phone lays out only the hero's narrow crop layer and a desk only the wide one, each fading on 0.7s.

## 0.1.1

### Patch Changes

- Stop exporting symbols used only inside their own file, and delete declarations nothing reads. No behaviour changes.

## 0.1.0

### Minor Changes

- A guest whose couple chose an envelope opens the invite from it. On a first
  visit in a browser with HTML-in-Canvas (Chrome, on production through an
  origin trial), the page waits
  behind a Three.js envelope sealed with wax; a tap fires a haptic, breaks the
  seal one of three ways (split, peel, crumble), and the card, drawn live from the
  invite's own hero, slides out and grows until it is the hero, where the page
  takes over. Further taps speed it up. A second visit goes straight to the hero,
  and "Open the envelope again" above the footer plays it again. Other browsers,
  reduced motion, a `?code=` link and any failure show the invite as it is.

  - `@cire/envelope` gains `./boot` (the head boot script and stylesheet, the seen
    flag, the server's key), `./hero` (the card's inputs, readied while the scene
    downloads: the hero image as a `blob:` copy and the display font) and
    `./scene` (the scene, the card texture, the tap timeline and a placeholder
    wax seal behind `buildSeal`), with `three` and `web-haptics`. While the page
    is covered, everything under it is inert to the keyboard; when the cover
    goes, focus moves to the hero.
  - `@cire/invites` renders the key and boot script in both design packs, loads
    the scene and the consent store only for a sealed page, waits for the
    consent answer, bounds readiness (3 s), the hero's backdrop (1.5 s) and the
    opening (6 s), and fails the build if the scene reaches `dist/server`. On a
    page with an envelope the hero image loads in anonymous CORS mode, crop
    layers included, so it is downloaded once. On every invite, a hero image
    that fails before the page hydrates now drops to the gradient instead of
    leaving a hidden image over it.
  - `@cire/ui` lists the seen flag in the guest notice as strictly necessary
    storage ("Your opened envelope"), and the notice's date moves to
    2 November 2026.
  - `@cire/host`: the envelope picker's note says who sees the envelope.
  - `@cire/api`: the E2E seed gives the envelope wedding a hero image with both
    crops, and adds a plain-hero envelope wedding in the gala pack and a wedding
    with none.
  - `@tools/e2e`: the `cire-invite-envelope` flow, and an `envelope` fixture
    option, off by default, that takes HTML-in-Canvas away from every other flow.

## 0.0.1

### Patch Changes

- A wedding can now store an envelope for its guests to open before the invite. `@cire/envelope` is a new package holding the envelope catalog (one envelope, the premium "Wax seal") and how its seal breaks. Migration `20261102053336_add_envelope_id` adds a nullable `envelope_id` to the invite customisation; none is every wedding's default. Organisers save it with `PUT /api/organiser/weddings/:weddingId/invite/envelope`, as owners and editors only: an id outside the catalog is refused with a 422, and a wedding without Crimson or the `premium_templates` entitlement with a 403. Choosing none always saves. Both invite reads carry `envelopeId`. Guests are served none once a wedding loses premium templates, and the organiser read keeps the stored choice and says whether it is allowed (`envelopeEntitled`). The design save and these reads share one premium rule. The E2E stack seeds a Crimson wedding whose guests open the envelope. cire/infra's tests rerun when `@cire/envelope` changes. Nothing shows the envelope to guests yet.
