---
title: Cire envelope opening
description: The wax-sealed envelope a guest opens before the invite — who sees it, how the card becomes the live hero, the boot and failure rules, its look, and how it is tested
tags: [systems, web, cire]
related:
  - "[[cire-invite-designs]]"
  - "[[cire-invite-builder]]"
  - "[[cire-entitlements]]"
  - "[[cire-consent]]"
  - "[[eprivacy]]"
  - "[[frontend-patterns]]"
  - "[[testing-patterns]]"
last-reviewed: 2026-12-24
---

# Envelope opening

A couple on Crimson (or holding `premium_templates`) can put an envelope in
front of their invite ([[cire-invite-builder#Organiser UI]]). On a guest's
first visit the page opens behind it: a paper envelope sealed with wax, in a
Three.js scene. It sails in and floats until the guest taps. Then the phone
buzzes, the seal breaks one of three ways, the flap springs open, and the card
flies out of the pocket, swoops round and settles on the screen. The card is the
invite's own hero, drawn live into the scene with the HTML-in-Canvas API, so
when it lands it is the page underneath pixel for pixel, and the overlay steps
aside over an identical picture.

The envelope is its own axis, above the design pack: the scene knows nothing
of the pack beneath it, and clones whichever hero the pack rendered
([[cire-invite-designs#The envelope above the pack]]).

## Pieces

| Where                                         | What                                                                                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@cire/envelope` `.`                          | The catalog (`ENVELOPES`, `isEnvelopeId`), `BREAK_STYLES` and `pickBreak`. No DOM: cire-api imports it                                                                                            |
| `@cire/envelope/boot`                         | The head boot script, the head stylesheet, the `<html>` attribute names, the seen flag's reads and writes, and `envelopeKey` (the server's SHA-256). No `three`                                   |
| `@cire/envelope/hero`                         | `prepareCard`: the hero's backdrop waited on (at most `BACKDROP_WAIT_MS`), its image copied to a `blob:` URL, the display font loaded. No `three`, so the mount runs it while the scene downloads |
| `@cire/envelope/scene`                        | `createEnvelopeScene`: the overlay, the card's clone and texture, the paper envelope, the seal, the timeline. Loaded on demand; the only module with `three`                                      |
| `@cire/envelope` `src/seal/`                  | `buildSeal`: the wax seal and its three breaks, behind one interface                                                                                                                              |
| `cire/invites` `components/envelope-key.ts`   | The key a pack's `Document.astro` renders, or none                                                                                                                                                |
| `cire/invites` `components/envelope-mount.ts` | `startEnvelope()`: loads the scene, the consent store and the card's inputs together for a sealed page, owns the `<html>` states, consent order, seen flag, focus and replay button               |
| `cire/invites` `components/HeroCropLayer.tsx` | A hero crop layer in both packs: a CSS background as a rule, an anonymous-CORS `<img>` on a page with a key ([[#The hero image, once]])                                                           |

## Who sees it

The server renders `data-envelope-key` on `<html>` only when the wedding is
served a catalog envelope (cire-api serves `null` to a wedding not entitled,
[[cire-entitlements]]) and the hero is shown (`heroState` says `shown`): an
envelope opens onto the hero. The key is the hex SHA-256 of `slug:envelopeId`,
so storage never holds the couple's names, and choosing another envelope is a
new key that every guest sees once.

Each pack's `Document.astro` writes the head stylesheet, the boot script and the
replay button only for an invite with a key, so an invite without an envelope
carries none of them. The boot script seals the page (`data-envelope="sealed"`)
only when all of these hold:

| Condition                                                                                                 | Why                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `HTMLCanvasElement.prototype.requestPaint`, `WebGL2RenderingContext` and its `texElementSubImage2D` exist | The API. Only the constructors are checked: creating a WebGL context in a blocking head script would start the GPU process before first paint |
| `CSS.supports("interactivity", "inert")`                                                                  | The head stylesheet makes the page under the cover inert with it                                                                              |
| `prefers-reduced-motion` is not `reduce`                                                                  | The opening is motion                                                                                                                         |
| `data-envelope-key` is set                                                                                | This invite has an envelope over a shown hero                                                                                                 |
| No `?code=` in the address                                                                                | That guest is mid-claim, or the organiser is previewing a household                                                                           |
| No seen flag, and reading it did not throw                                                                | Once per browser; without storage it would replay every visit                                                                                 |

`?envelope=1` plays a stored envelope despite `?code=` and the seen flag; the
organiser's **Preview invite** link always carries it. It never overrides the
first five rows. `?envelope-break=split|peel|crumble` names the break;
otherwise `pickBreak` draws one with `crypto.getRandomValues`.

Whenever the first three rows hold, the boot script also sets
`data-envelope-capable`, seen or not. The replay button shows only
under `html[data-envelope-capable][data-envelope-key]`.

**Browsers.** On production and the dev tier, Chrome on Android and desktop
gets the API through an origin trial: every guest-site response carries the
`HTMLInCanvas` tokens for both zones (`@cire/build-tools/origin-trial`; renewal
and expiry in [[cire-development#Chrome origin trials]]). The trial runs to
Chrome 160, and the release that turns the API on without a token is not
confirmed. Chromium 156 has it behind `--enable-blink-features=CanvasDrawElement`
(the E2E flow passes that flag), as does any origin no token covers, such as a
local stack. Safari and Firefox have none, so iPhone guests
get the page as it is. There is no fallback rendering, by the owner's choice.

## States

`<html data-envelope>`, owned by the boot script and the mount script:

```mermaid
stateDiagram-v2
  [*] --> sealed: boot script, before first paint
  sealed --> ready: scene drew its first frame and is revealed
  sealed --> [*]: 3 s watchdog, or the scene failed (flag = failed)
  ready --> open: the card landed (flag = 1)
  ready --> [*]: the opening failed (flag = failed)
  open --> sealed: replay button
```

While `sealed` or `ready`, the head stylesheet covers the page with its own
ground colour (`body::before`, `--color-bg`), locks scrolling with
`scrollbar-gutter: stable` (so the hero keeps its width when scrolling
unlocks), and holds the hero's animations at their start. From that first
painted frame it also makes every child of `<body>` but the overlay inert
(CSS `interactivity: inert`), so Tab and a screen reader cannot reach the page
the guest cannot see. A child holding an open `<dialog>` is left alone, so the
consent prompt, a modal dialog in its own island, works as ever. The `inert`
attribute on `<body>` would make that dialog inert too. With no
`data-envelope`, the overlay is `display: none` and the page is exactly the
page without an envelope.

The overlay (`[data-envelope-overlay]`) carries `data-phase`
(`sealed`, `breaking`, `flap`, `slide`, `fill`, `done`), `data-armed` once taps
count, `data-prompt` once the prompt words show, and `data-envelope-break`
from the first tap: the style the scene handed the seal. Each pack's
`Document.astro` marks `<html>` with `data-frame`.

**Focus.** The overlay's button takes focus at the reveal and when armed; a
`focusin` anywhere outside the overlay and outside an open `<dialog>` returns
to it while sealed. With the page inert, that can only be a control outside
`<body>`'s children, such as a browser extension's. When the cover goes, after
a landing, a replay, or a failure while it was still up, the mount focuses the
hero (`tabindex="-1"`, `preventScroll`), so the next Tab starts at the top of
the page. Once a watchdog has already lifted the cover, focus stays where the
guest put it.

## Consent first

The consent prompt on the invite's pages is a modal dialog in the top layer, so
it sits over the envelope and holds the page until it is answered. The mount
script loads the consent store beside the scene (so a page that never seals
loads it only when the banner does), calls `hydrateConsent()` and arms the
envelope only once `consentRecord()` is not null; until then taps do nothing and the idle timer
has not started. If no answer is on record 8 s after the reveal and no dialog is
open, the prompt never mounted, and the envelope arms anyway rather than strand
the guest. Until it is armed the envelope only arrives: its float dies away and
it is still 4.5 s after the reveal, so nothing moves for long behind the prompt
the guest is reading. Arming it sets it floating again. The watch and its timer are torn down when the opening ends, so a
replay never adds a second one.

## Failure and time limits

No guest is left behind a cover or an overlay:

- **Readiness, 3 s.** The boot script's watchdog removes `sealed` if the scene
  has not drawn its first frame by then, and writes the seen flag as `failed`,
  so the device pays the wait once. A scene that turns up later is thrown away
  unseen: the mount watches the attribute and disposes it, and a scene
  disposed before its first paint ends the opening, so the replay button
  still answers.
- **The hero's backdrop, 1.5 s** (`BACKDROP_WAIT_MS`). Past it the opening goes
  on with a card without the photo. If the photo arrives later the hero fades
  it in, so the hand-over can jump; that is the cost of not leaving the guest
  behind a blank cover. A chosen bound, not a measurement: the 3 s watchdog
  has to cover it, then the scene chunk, WebGL set-up and the first upload.
- **The opening, 6 s from the first tap.** A seal whose break never lets go,
  or frames that never come, end in the page as it is.
- **A lost WebGL context** (Android drops them for backgrounded tabs), a throw
  in the frame loop, or a refused scene module: the attribute goes, the overlay
  goes, the flag says `failed`.
- **The replay** starts its own 3 s readiness watchdog, and stops the one the
  replay before it started, which could otherwise lift the new cover early.

The guest site has no client error reporting, so each of these is silent: the
guest sees the invite without an envelope. If client reporting lands, the mount
script's `catch` is the one place to report from.

## The card is the hero

While the scene chunk downloads, the mount runs `prepareCard`: it waits (at
most 1.5 s) for the hero's backdrop to settle (`data-hero-backdrop` on the hero
section: `loaded`, `error`, or `none` with no image; a script in the page's head
sets `loaded` when the photo arrives before the header island runs) and loads the display
font, together. Then:

1. Unless the hero shows no image, it copies the hero image to a `blob:` URL,
   which the mount owns and revokes when the opening ends. Cross-origin pixels
   never paint into a canvas, and the image is on cire-api's origin; the blob
   is same-origin. The request is served from the cache the page's own `<img>`
   filled ([[#The hero image, once]]). A copy that cannot be fetched fails the
   opening rather than land a card without its photo.
2. The scene clones the hero section into a `<canvas content="drawable">` that
   fills the overlay: `inert`, `aria-hidden`, every `id` and `data-*` removed,
   sized to the viewport and clipped, with every `<img>` (the crop layers among
   them) and any `background-image` pointed at the blob.
3. In the canvas's `paint` event, it allocates an `RGBA8` texture the size of the
   drawing buffer and copies the clone into it with `texElementSubImage2D`
   (rows flipped for three's UVs). three 0.187's own `HTMLTexture` calls only the
   pre-155 `texElementImage2D`, so the scene wraps its own WebGL texture in
   `ExternalTexture`.

The overlay is painted from the moment it is added, looking exactly like the
cover beneath it: a drawable child that is not painted has no paint record, and
the upload throws.

The card is a sheet that bends ([`card-paper.ts`](../../cire/envelope/src/scene/card-paper.ts))
and a window onto that texture: full width, its height growing. Inside the
envelope it shows the hero's middle at a smaller scale; in `fill` the card and
the window grow together until the plane is the viewport at `z = 0`, with the
camera at `fitDistance` (half the viewport height over `tan(fov / 2)`).

The rest of the scene is lit; the card's light is a tint on each of its points,
worked out from the way the paper faces there, and its shadows are a second
sheet laid over it. Both reach zero in `done`, where the bend, the ripple, the
turn and the paper edge are zero too. The texture is already
in screen colour, so the card's material drops three's output conversion
(`colorspace_fragment`), and the texel reaches the screen unchanged. Colours
from the theme are `oklch()`, which three's `Color` cannot read: they are painted
through a 2D canvas.

The clone is made again at the start of `slide` from the live hero, so a title
a returning household's restore changed is on the card when it lands, and again
when the viewport changes size; `done` waits up to 300 ms for the upload in
flight. The clone's animations are held at their
start like the hero's, so the scroll cue matches at the hand-over and begins its
own entrance after it.

_Measured 2 Nov 2026 — spike at Pixel 7 size (412 x 839, DPR 2.625) on Chromium 156 with the flag: 0.023% of pixels differ by more than 2%, all on glyph edges; without the `blob:` rewrite, 17%._

### The hero image, once

cire-api answers images with `Vary: Accept, Origin`, so a no-cors `<img>` and a
CORS fetch of the same URL never share a cached response, and Chromium keeps one
entry per URL, so the two push each other out. On a page with
`data-envelope-key`, the design pack's `Document.astro` therefore loads the hero
in anonymous CORS mode: the `<link rel="preload">` (whose mode must match the
`<img>`'s, or it is wasted), the backdrop `<img>`, and the crop layers, which
render through `HeroCropLayer` as `<img>` elements with `object-fit: cover` and
`object-position` at the crop's `background-position` (a CSS background is
always fetched without CORS). The page also adds an anonymous `preconnect` to
cire-api. The card's fetch matches them: `mode: "cors"`, `credentials: "omit"`,
`cache: "force-cache"`, and Chromium's own image `Accept`, which leads with
`image/jxl`. A page without a key loads its hero as it always has.

On the seeded envelope wedding the hero image is downloaded once, with the
card's fetch served from the disk cache; before, twice. The `<img>` crop layers
draw the same pixels as the CSS ones: no pixel differs by more than 1 of 255.

_Measured 2026-11-02 — Playwright Chromium 156.0.8078.4, CDP `Network.loadingFinished` with `encodedDataLength > 0` for the hero URL on `/cire/invite?slug=envelope-wedding&envelope=1`; the crop-layer comparison swapped each `<img>` layer for its `<div>` and diffed hero screenshots at 412 x 839 (DPR 2.625) and 1440 x 900. The E2E flow checks the download count on every run._

If Chromium changes its image `Accept`, the card costs a second download again,
never the opening, and the flow's count fails on the Playwright bump that
brings it. Chromium 156 also paints a clone's anonymous-CORS `<img>` into the
texture without the `blob:` copy; the copy stays, so the card does not depend
on that.

## Taps, timeline and breaks

One `<button>` covers the overlay and takes every tap, click, Enter and Space.
Its text, "Open your invitation", is its name and is the prompt that fades in
3 s after the envelope is armed. The first tap fires the haptic (`web-haptics`,
the `success` preset, inside the tap's own handler, the only place Chrome allows
a vibration) and starts the opening; each tap after it steps the playback rate
1, 3, 8. At rate 1:

| Phase                                                         | Animation seconds |
| ------------------------------------------------------------- | ----------------- |
| `breaking` (at least; longer only if the seal has not let go) | 0.4               |
| `flap`                                                        | 0.4               |
| `slide`                                                       | 0.45              |
| `fill`                                                        | 1.1               |

Two quick taps, the second at 250 ms, land within 1000 ms. The total of 2.35 s
leaves 50 ms for frames that fall between the taps, about three of them; 2.4 s
leaves two, and the flow can then miss the limit.

Where the envelope and the card are at each moment is worked out in
[`flight.ts`](../../cire/envelope/src/scene/flight.ts), as a place and a turn
from the time alone, so a tap that speeds the opening up changes the pace and
never the path:

- **Waiting** — the envelope takes 2 s to sail in from the upper right, then
  floats: slow waves of different lengths move and turn it by a few pixels and
  degrees. It does this on every frame until the tap. A page can be offered a
  frame every 16 ms while the graphics chip is seconds behind, so each floating
  frame leaves a fence ([`backlog.ts`](../../cire/envelope/src/scene/backlog.ts))
  and none is drawn while two are unfinished. A frame that came more than 70 ms
  after the one before counts one against the float and a quicker one takes a
  tenth back; at four the envelope stops where it is. So a device that cannot
  draw the float smoothly shows a still envelope, and the opening still plays.
- **`breaking` and `flap`** — the snap of the wax knocks the envelope. It sinks
  and tips back as the flap is thrown open, past flat and back again. Within
  0.45 s of the tap the path no longer depends on where it was floating.
- **`slide`** — the card shoots out of the pocket and the envelope kicks down.
  While any of the card is above the fold, the flap is held behind it.
- **`fill`** — the card leaves with the speed it had in the pocket, swoops out to
  the right, banks and ripples, then comes round and settles level on the
  screen, growing all the way. The emptied envelope turns over and sinks out of
  sight.

The seal is `buildSeal({ radius, flap, drop, font })`, returning
`{ group, break(style), update(dt), dispose() }`. `break`
resolves once the seal has released the flap; the scene owns the clock and
calls `update` with animation seconds already scaled by the rate, so a tap
speeds the break too. A piece that rides the flap is attached to `flap`, a point
on the flap under the seal that moves with its bend; a piece that falls is
hidden once it is `drop` below. The three breaks:

- **split** — a crack along the flap's edge; the upper half opens with the flap,
  the lower stays on the pocket.
- **peel** — lifted from its left edge like a sticker, then falls away.
- **crumble** — a shiver, then six jagged crumbs fly off and fall.

## Look

The opening has no design document of its own; these are its settled choices.
The seal is a placeholder until the owner's references for the real one arrive.

| Element            | Choice                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ground             | The invite's `--color-bg`: the cover, the overlay and the canvas's clear colour behind the scene                                                                                                                                                                                                                                                                                                                                                               |
| Envelope           | Warm ivory cotton paper (`#f5f0e6`), portrait on a portrait screen, landscape on a landscape one, a little over half the screen's height, floating near the middle while sealed. Four sheets a few pixels apart, with a V-shaped mouth, rounded folds and a swell while the card is inside. The surface is a 256-texel tile from fixed seeds, a colour map and a normal map: soft unevenness, fibres and grain                                                 |
| Flap               | Lifts from its tip, bends as it is thrown open, swings past flat and flutters as the card goes by                                                                                                                                                                                                                                                                                                                                                              |
| Flight             | A letter in the air, not one on a table: it floats, and the card flies out of it (the owner, 2026-12-24: "Almost like the floating letters in Harry Potter and for the invite to sort of fly out of it")                                                                                                                                                                                                                                                       |
| Liner              | The open flap's inside and the pocket's back: `--color-surface-raised` with a diagonal hatch in `--color-gold` that shines like foil, inside a margin of bare paper, so it follows the couple's palette                                                                                                                                                                                                                                                        |
| Light              | One key light high and a little to the left, whose shadows fall on every sheet and the card; one soft painted shadow behind the envelope, low and to the right, which fades as it sinks; a soft fill from the sky; a weak, warm light low on the right, which foil and lifted paper catch                                                                                                                                                                      |
| Leaving            | No paper fades: the envelope tumbles away below the card, and falling wax leaves by the bottom of the screen                                                                                                                                                                                                                                                                                                                                                   |
| Seal (placeholder) | Crimson wax (`#7d1622`), an irregular poured rim, a pressed ring and a raised "C" in `--font-display`. A domed solid, cut so the pieces of a break fill the whole seal, glossy where the die pressed and dull where it broke; its light is a painted matcap. The guest site's link-preview card (`cire/invites/public/link-preview.png`, drawn by `cire/invites/scripts/link-preview.ts`) draws its own flat seal in the same colours: change the two together |
| Card               | The hero, with a 5 px paper edge (`#fbf8f1`) that shrinks to nothing as it fills                                                                                                                                                                                                                                                                                                                                                                               |
| Prompt             | "Open your invitation", `--font-body`, 0.8125 rem, 0.2 em tracking, upper case, `--color-text-muted`, near the bottom edge, fading in over 0.6 s                                                                                                                                                                                                                                                                                                               |
| Focus              | A 2 px `--color-gold-ink` ring inset on the overlay's button whenever it has keyboard focus, in every phase (Enter and Space speed the opening up); the hero, focused once the cover goes, draws none                                                                                                                                                                                                                                                          |
| Replay             | "Open the envelope again", a quiet underlined text button above the footer in the footer's type and colour                                                                                                                                                                                                                                                                                                                                                     |
| Layer              | `Z_LAYER.ENVELOPE` (160): above menus and toasts, below `CONSENT`; the consent dialog is in the top layer above it                                                                                                                                                                                                                                                                                                                                             |

## Storage

The seen flag is `localStorage` key `cire:envelope:<key>`, value `1` once the
opening has played and `failed` once it could not, kept until the guest clears
the site's data. It is rated strictly necessary, with the reason in its
[[eprivacy]] register row, and listed in the guest notice as "Your opened
envelope" (`cire/ui/src/consent-vendors.ts`) and in [[cire-consent]].
Every read and write is in a `try`; a throwing read means no envelope.

## Build output

The scene is a client chunk in `dist/client/_astro/`. The mount script loads it
only for a sealed page, so no other guest downloads `three`. `cire/invites`'s
`build` runs `scripts/guard-no-scene-in-server.sh` after the bundle-size guard
and fails if `WebGLRenderer` appears anywhere in `dist/server`.

The scene chunk is **144,690 bytes** gzip (568,443 raw). What the Worker weighs,
and its budget, are in [[bundle-size-guards]].

_Measured 2026-12-24 — `bun run --cwd cire/invites build`, then `bun run scripts/guard-first-load.ts cire/invites`, which prints the chunk's gzip size; `wc -c` on `dist/client/_astro/scene.*.js` for the raw one_

`astro dev`'s toolbar audits every `<img>` by fetching its `src`, the card's
`blob:` included, which logs a report-only `connect-src` line in development
only.

## Testing

- **Isolated** (`cire/envelope/tests/`): the boot script run as a string against
  stubbed globals, one test per condition above (CSS `interactivity` included),
  the watchdog, a throw; the
  seen-flag writes swallowing a throwing storage; the rate steps; the fit
  distance projecting a viewport-sized plane onto the viewport exactly.
  `cire/invites/tests/components/envelope-key.node.test.ts` holds the key to a shown
  hero and a catalog id, and `hero-backdrop.test.ts` a hero image that failed
  before hydration to `error`.
- **E2E** (`tools/e2e/tests/flows/cire-invite-envelope.flow.ts`): Pixel 7 profile,
  Chromium with `CanvasDrawElement`. Sealed behind consent with the hero image
  downloaded once, Tab kept off the page and stray focus returned, the prompt,
  a viewport change while sealed with the redrawn wax and paper checked, the split with one haptic, two taps landing
  within 1000 ms of page time on a frame that matches the hero at the new size
  and focus on the hero, the seen reload, peel by tap and crumble by Enter (its
  ring showing) from the replay button, each break read off
  `data-envelope-break` and photographed in its `flap`, `slide` and `fill`, with
  named points of each photograph checked for lit paper and the lining, so an
  opening with a part missing or unlit fails, the last
  frame of every break matched to the hero (pixels that differ, and the mean
  difference, so a card left a shade dark fails), a replay with no reload on a
  desk whose seal is seen to move while it floats and to stop after a run of slow
  frames, with the flap's shadow checked, landed by three taps, one turned from desk to phone while the card rises
  and landed at the new size, a hero with no image in the gala pack, reduced motion
  and no API getting the page as it is, a refused scene module, no WebGL context, a scene module
  and a first paint that come after the watchdog (the page inert meanwhile, and
  a replay's watchdog, which the replay after it stops), the 6 s deadline, a lost WebGL context, a consent prompt
  that never mounts (the envelope at rest until it is armed, and floating after), a hero image that fails and one that never arrives, and a
  shown hero with no envelope. Every other flow takes the API
  away by default (`NO_HTML_IN_CANVAS`, the fixture's `envelope` option); see
  [[testing-patterns#The end-to-end suite]].

To try it on a phone, run cire-api and `astro dev` for `cire/invites` on the
LAN address (`--host 0.0.0.0`), with `CIRE_E2E_ORGANISER=1` for the seeded
weddings, and open `/cire/invite?slug=envelope-wedding&envelope=1` in Chrome with the
`CanvasDrawElement` flag on (`chrome://flags`).
