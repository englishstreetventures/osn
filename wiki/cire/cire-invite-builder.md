---
title: Cire invite builder
tags: [architecture, api, web, db, cire]
related:
  - "[[cire-envelope]]"
  - "[[index]]"
  - "[[monorepo-structure]]"
  - "[[cire-invite-designs]]"
  - "[[closing-band-width-bound-over-height-clip]]"
  - "[[cire-development]]"
  - "[[drag-and-drop]]"
  - "[[cire-host-portal-layout]]"
  - "[[cire-entitlements]]"
last-reviewed: 2026-12-30
---
# Cire invite builder

Lets an organiser customise the **presentation** of the guest invite — swap a
couple of images, rewrite a few copy blocks, and apply a per-section **theme**
(fonts + a five-colour scheme) — on top of the existing animated invite. It is deliberately
additive: the event + guest **source of truth stays in the CSV import**
(`events` / `families` / `guests`), and this feature only layers per-wedding
image + text + theme overrides on top of the wedding root.

## Slots (closed set)

The customisable surface is a fixed, closed union — not a generic page builder.
Single source of truth: `cire/api/src/schemas/invite.ts`.

| Section              | Image slot | Text fields                                  |
| -------------------- | ---------- | -------------------------------------------- |
| Hero                 | `hero`     | `heroTitle`, `heroSubtitle`                   |
| Our Story            | `story`    | `storyEyebrow`, `storyHeading`, `storyBody`  |
| Code Entry & Welcome | —          | `welcomeMessage` (post-claim greeting line)   |
| Events ("details")   | —          | `detailsEyebrow`, `detailsHeading`            |
| FAQ (`faq`)          | —          | none — its content is the `wedding_faqs` entries |
|   ↳ post-claim only, fixed header copy, and reuses the events tone | | |
| Closing (`footer`)   | `footer`   | `footerMessage` (closing note, **no default**) |
|   ↳ post-claim only, and reuses the welcome tone | | |

The `details`/`welcome` copy fields landed in migration
`0028_details_welcome_copy.sql` — they closed the last hardcoded guest-facing
copy (the "Celebrate With Us" / "Your Events" events header and the
"We are delighted to invite you…" greeting).

### The closing section

The invite's last section — the couple's own sign-off — built over three
migrations: `0049_invite_footer_message.sql` (the note),
`0050_invite_footer_image.sql` (`footer_image_key` + `footer_image_crop`, the
image above it). Note and image are INDEPENDENT: either alone renders.

**The image is a closing hero — edge to edge, capped at the events column.** A
monogram-sized square is what a 200px thumbnail suits; couples reach for a
photograph here, and at that size the sign-off read like a stray avatar rather
than the invite's closing image.

| | The band today |
|---|---|
| Box | `w-full`, square corners, viewport edge to edge below 1536px |
| Cap | at 1536px and above, the pack's events-column token — `classic` `column-xl` (640px), `gala` `column-2xl` (960px) — centred in both, with a `max-width` transition across the boundary |
| Height | the crop's pixel aspect (**16∶9** fallback), or the source's natural ratio when uncropped; bounded at `85dvh` |
| Crop | exact region (`cropBackgroundStyle`) |
| Variants | `card` 800w / `hero` 1600w, `sizes="(min-width: 96rem) <cap>, 100vw"` |

**The crop decides the shape, and that is the point.** The band takes the crop's
own aspect, so a 3∶1 panorama publishes as a 3∶1 panorama and a 4∶3 scene as a
4∶3 scene — the organiser frames what guests get. This is deliberately NOT the
hero backdrop's treatment, which pins a viewport-shaped box and demotes the crop
to a focal point (`heroCropBackgroundStyle`): the hero's box is dictated by the
screen it fills, while this band has no shape of its own to defend. A fixed band
height was tried first and rejected for exactly that reason — it silently
overrode the framing an organiser had just chosen. With no crop saved the image
keeps its natural aspect (nothing chosen ⇒ nothing cut).

The one bound is `85dvh` — a 4∶5 portrait at 1440px wide would otherwise want
1800px of band and bury the note under several screens of image — and on the
cropped path it is applied to the box's **width** (`width: 100%` plus
`max-width: 85dvh × aspect`, i.e. `min(100%, cap × aspect)`, centred), never as
a `max-height` clip. Measured in Chromium: a `max-height`-clipped band shows a
top-anchored crop's TOP STRIP ONLY, because the background layer sits at the
crop's own offset and has no idea the box got shorter — silently cutting the
framing this whole path exists to honour. Bounding the width instead means an
extreme portrait crop stops being edge-to-edge (it becomes a centred column at
the widest size that fits a screen) but is still shown WHOLE and exact. A wide
crop is unaffected: a 2∶1 band still measures 1440×720 on a laptop, 390×195 on
a phone. The uncropped `<img>` keeps `max-h` + `object-cover`, which genuinely
does crop centred, and applies only to an image nobody framed.

Two properties exist purely to keep the band from moving the page under the
guest, both of which the 200px square didn't need. The `<img>` carries
`aspect-ratio: auto 16/9` — the *fallback* form, so a box is reserved before a
lazy, `content-visibility`-deferred image decodes, and the source's own ratio
still wins afterwards; without it the note and the site footer jumped down by up
to a screen height on decode. And `contain-intrinsic-size` is computed
(`auto calc(var(--invite-band-width) / aspect + 24rem)`) rather than a flat
guess, because the band is exactly that property wide at a known aspect — a
placeholder 2–3× short of the rendered height moves the scrollbar at the moment
the guest scrolls in. The property is the same one the band's own box reads as
its `max-width`, which is what keeps the reserve right on both sides of the
1536px cap. See [[closing-band-width-bound-over-height-clip]].

The `sizes` attribute writes the cap in rem, as every `sizes` on the guest site does: a media query's `rem` ignores the page's own root size and counts the browser's text size, so `96rem` always switches where Tailwind's `2xl` does. A failed image load is handled in `InviteClosing.tsx`, not in `footerState`: the organiser builder mirrors `footerState` for its badge and cannot see a load fail.

That contract is only honest if the builder shows it, so `SectionSample` — the
markup behind BOTH the inline per-section preview and the composed `PreviewPane`
— renders the band edge-to-edge and **crop-aware**, using the same exact-region
technique at the same crop-driven aspect (`imageCrop` threaded through
`PreviewPaneProps["closing"]` and the builder's inline preview). `ImageField`'s
WYSIWYG thumbnail already showed the exact rectangle, so all three surfaces now
agree with the invite — including the width bound, which matters more in the
preview than on the guest page because that frame is short, so the cap fires far
more often. **The wiring is a silent-degradation seam:** `SectionSample` falls
through to the uncropped `<img>` when no crop reaches it and still renders
something plausible, so a dropped prop reinstates the old lie with a green
suite. It happened once during review — `SectionPreview` (the inline wrapper)
didn't forward `imageCrop`, so the inline preview showed the uncropped image
while the composed pane showed the crop. Both paths are now pinned by builder
tests that drive real draft state rather than passing the prop directly.

Two knock-ons: the section's horizontal padding moved off the `<section>` onto
the note's own block (the band has to reach past it), and `CROP_ASPECT.footer`
went 1∶1 → 16∶9 so the editor opens on the shape most couples want here — the
same value `LEGACY_CROP_ASPECT` falls back to in both packages when a saved crop
carries no captured source dims (three hand-kept copies; the two inside
`@cire/host` are pinned to each other by a drift guard, the cross-package
pair by convention). `cropAspectRatio` also gained a `[0.05, 20]` clamp in both
mirrors: `natW`/`natH` are validated only as positive and finite, and a ratio
that stringifies to exponential notation is a value CSS drops outright, which
would render the band as a zero-height box.

**It is behind the claim gate — enforced at the API, not in the render tree.**
The first cut gated it only with `<Show when={claimResult()}>`, which controls
rendering, not delivery: the note still shipped in the unauthenticated
`GET /api/invite/:slug` body and in the SSR'd island props, so it was one `curl`
away. The gate is now real:

- `inviteService.getForSlug` **redacts** `footer` from the public payload. Every
  other field there (hero, story, events header, welcome greeting, theme) is
  public by design — it paints the shell anyone opening the link sees.
- `claimService.lookup` returns the closing content in the **claim response**,
  beside the events list, to a session that proved household membership.
- `GET /api/invite/:slug/image/footer` requires a valid `cire_session` **whose
  family belongs to this wedding** (`inviteService.sessionOwnsWedding` — a bare
  session only proves the holder claimed *some* household's code), and responds
  `Cache-Control: private, max-age=3600` with a weak `ETag`: the browser asks
  again after an hour, and the gate runs before the 304, so a deactivated code
  stops showing the image. It 404s rather than 401/403, so an unclaimed visitor
  cannot learn whether a closing image exists. Which slots it gates is
  `slotRequiresSession` in `cire/api/src/schemas/invite.ts`.
- The **organiser portal** cannot use that route: it holds a `cire_org_session`,
  not a household session. So every organiser-facing customisation (the
  `GET /invite` read and the write answers) links the closing
  image at `GET /api/organiser/weddings/:weddingId/invite/image/footer` instead
  (`organiserImagePath` in `cire/api/src/services/invite.ts`). That route sits
  behind `osnAuth()` and `weddingMember()`, the gate of the organiser read that
  already returns the closing note, so the people who can read the note are
  exactly the people who can load the image: owners, editors and viewers. No
  organiser credential is a 401; another wedding's organiser or a `helper` is a
  403. It answers `private, max-age=3600` too, so a removed seat or a sign-out
  reaches the browser's copy within the hour. The public read never carries
  this link, because `publicView` drops the whole closing section.

Who can load the closing image:

| Caller | `GET /api/invite/:slug/image/footer` | `GET /api/organiser/weddings/:weddingId/invite/image/footer` |
|---|---|---|
| Household that claimed a code at this wedding | 200 | 401 |
| Owner, editor or viewer of this wedding | 404, unless the browser also holds the preview household's session from **Preview invite** | 200 |
| `helper`, or an organiser of another wedding | 404 | 403 |
| Nobody signed in | 404 | 401 |

`hero` and `story` stay public and publicly cacheable, and the builder links
them at the public route; only `footer` is gated. It is deliberately NOT given the events section's
`opacity-0` class: the unlock choreography animates the events, and a section
that needs the reveal's chunk to become visible is a section that can stay
invisible when that chunk fails to load (the failure each pack's `InvitePage`
catches by revealing the events without the animation). It sits below every
event card, so it is off-screen while the reveal plays.

**It has no tone setting of its own.** It paints the WELCOME section's surface
(`sectionVars(theme, "welcome")`, passed in as `themeVars`). The welcome
greeting and the closing note are the couple's two direct addresses to their
guests, so they read as a matched pair — and the builder gains no extra knob for
a section whose whole job is a sentence and an image. `THEME_SECTIONS` holds four
lanes, none of them the closing section's.

**It is NOT part of the footer.** Two different things live at the bottom of
an invite and the distinction is load-bearing:

| | `InviteClosing.tsx` | `GuestFooter.astro` (`@cire/ui`'s `site-footer.astro`) |
|---|---|---|
| What | Invite content — the couple's closing image + note | Site chrome — the couple's names over "Wedding stamped with Cire", then Privacy notice / Terms / Privacy choices and the build's version ([[#The footer's version]]) |
| Where | Only the invite, immediately above the footer | Every document (invite, gift page, `/privacy`, `/terms`, 404) |
| When | Conditional — nothing set ⇒ **renders nothing at all** | Always (a compliance requirement) |
| Themed | Yes — reuses the **welcome** tone, no setting of its own | No — inherits the root palette |
| Gated | Yes — only after the guest claims their code | No — always |

The note and image never go *inside* the footer: that would render invite
content on the legal pages, strand the couple's words in a legal-links block
instead of a section of their own, and — because the footer is outside the
island — expose the note to anyone with the URL, before any code is entered.

**Naming.** Storage and the wire say `footer_*` / `footer` (the image slot's R2
namespace and public URL segment too); the builder says "Closing Section". The
data-layer name is accurate — it IS the invite's footer section — but showing an
organiser "footer" beside a page that also has a legal footer would be ambiguous
about which one they're editing. Deliberate mapping, not drift.

On the note specifically: It is the one
copy field with **no built-in default**: it exists so a couple can add a closing
line of their own ("Looking forward to celebrating with you", "No boxed gifts
please"), and there is no sensible neutral sentence to invent on their behalf.
So it behaves like the conditional segments below rather than like the fields
above — blank means the line is simply not rendered. Cap 300 chars, same as the
welcome greeting.

Image slots: `INVITE_IMAGE_SLOTS = ["hero", "story", "footer"]`. The same union
bounds the `:slot` route param, the R2 key namespace, and the observability
span/log attributes (no free-form strings). Adding a slot is a conscious schema
change — and a wider one than it looks:

- **`SLOT_COLUMNS` in `cire/api/src/services/invite.ts`** is the one place the
  union maps onto storage (key column, crop column, and the hero-only mobile
  crop column). Every write to a slot's columns, and every lookup of one slot's
  image key, indexes it. Before `footer` landed the service branched
  `slot === "hero" ? … : …` in five places, each of which would have silently
  treated a third slot as the story slot; the map exists so that class of bug
  can't recur.
- **The compiler checks the map against the table.** `SlotColumns<S>` lets a
  slot name only its own `<slot>ImageKey`, `<slot>ImageCrop` and
  `<slot>ImageCropMobile` columns, and only ones `wedding_invite_customisations`
  has. A misspelt column, another slot's column or a missing one fails
  `bun run --cwd cire/api typecheck`, so a new slot does not compile until its
  migration adds the columns and its entry names them. This matters because
  Drizzle drops an unknown key from `.values()` and `.set()` without an error.
  The service builds its slot writes by assignment, never with a computed key,
  because a computed key of union type type-checks whatever the name.
  [`tests/services/invite.test.ts`](../../cire/api/tests/services/invite.test.ts)
  holds the refusals.
- **The asset reconciler and the wedding purge read every slot's key column
  from `SLOT_COLUMNS`** (`loadReferencedKeys` in `asset-reconcile.ts`,
  `purgeOne` in `maintenance-sweeps.ts`), so a new slot needs no edit there. A
  slot missing from the reconciler's read would not be a no-op: that read marks
  an object LIVE, so the slot's images would read as orphans and be swept after
  the grace window. The read selects only columns that hold an R2 key, and
  reads them by slot name. Tests pin it: one compares the columns the read
  names with every column in the schema whose name ends in `image_key`; one
  uploads an image to every slot and checks the sweep keeps them all; the D1
  tier runs the same read on D1. The purge test's fixture seeds every slot and
  fills the crop columns and the story heading too, so a purge that read a
  column other than a key would reap a value that is not a key and fail.
- `CROP_ASPECT` in `cire/host/src/lib/image-crop.ts` needs the slot's
  default editor shape (`footer` is 16∶9 — it renders as a full-bleed closing
  hero band, so it opens on the same wide frame the hero does).

A `null` text field (or an all-whitespace value, which the service normalises to
`null`) means **use the built-in default** — so a partially-filled section still
renders the original hard-coded copy for the fields the organiser left blank.

### The FAQ section

Questions the couple answers for their guests — parking, the dress code in more
detail, children, timing — shown **under the events**, once a household has
entered its code. Migration `0064_invite_faq.sql` added the `wedding_faqs` table
and the section's `faq_visible` switch together.

| | |
|---|---|
| Content | Ordered entries, each a question and an answer (`wedding_faqs`) |
| Limits | 30 entries per wedding; question ≤ 200 characters, answer ≤ 1000; both required and not blank; stored trimmed. `FAQ_LIMITS` in `cire/api/src/schemas/invite-faq.ts`, mirrored as `FAQ_CAPS` in the builder's `model.ts` |
| Delivered | In the claim response (`faq: { visible, entries }`), never the public invite read — it is written for invited households. Unlike the events, it is not filtered per household: every household that enters its code sees every entry, and the builder's card says so, so an organiser does not mention an event only some guests are invited to |
| Header | Fixed copy in both packs: eyebrow "Good to Know", heading "Questions & Answers" (an `<h2>`, sibling of the events heading). Not an organiser field |
| Surface | The events section's tone — the two read as one block |
| Guest markup | One native `<details>` per entry: the question is the `<summary>`, the answer opens under it. Keyboard-operable with no script. The question is not a heading, since a heading inside a `<summary>` loses its role in several screen readers |
| Builder | Entries apply at once (like images); the switch waits for Save (like the other switches) |

**Why 30.** Every entry rides the claim response a household loads on each
visit, and an invite FAQ past a couple of dozen questions stops being read. The
cap is enforced inside the INSERT itself (`INSERT … SELECT … WHERE (count) <
30`), so two co-hosts adding at the same moment cannot pass it together, and the
reorder body is bounded by the same number, so a full list always fits.

**The text is the organiser's, rendered as text.** Both packs render question and
answer as text nodes (Solid escapes them); nothing parses markup or makes links.
The answer keeps its line breaks (`whitespace-pre-line`). The guest page keeps
only well-formed entries (`faqEntries` in
`cire/invites/src/components/faq-entries.ts`), because the claim guard does not
check the FAQ — a malformed entry is dropped rather than signing the household
out. The claim carries each entry's question and answer only; the id is the
builder's, and the guest page keys nothing on it.

**Each pack draws its own section around one shared list.** `FaqList` is the
disclosure list; `classic` centres its header on the events column, `gala` puts
it on its leading-edge column and closes it with the same hairline rule as its
events header. Each pack's section (`frames/<pack>/FaqSection.tsx`) is loaded
with `lazy()`, like the event cards, and is not warmed at idle: an invite with
no FAQ never downloads it, and one with a FAQ asks for it only once the claim
says there is something to show. The entry guard and the state check stay in
the first-load chunk, since they decide whether to ask. The page memoises the
claim's `faq` on its own before mapping it, so an RSVP save — which replaces
the claim result but keeps `faq` at the same reference — leaves the list's rows
in place and an open answer open.

## Conditional segments and visibility switches

A section that has **no content at all** is not shown on the guest invite — we
never paint an empty full-screen hero or an empty "Our Story" surface. "Absent"
means null, empty-string, **or whitespace-only** (typing only spaces does not
fill a field). The single source of truth for these predicates is
`cire/invites/src/components/invite-emptiness.ts` (`hasText`, `isHeroEmpty`,
`isStoryEmpty`, `hasFooterMessage`, `isFooterEmpty`, `isFaqEmpty`, `hasVenue`,
`hasPinterest`, `hasDressCode`, and the switch-aware `heroState`, `storyState`,
`faqState`, `footerState`).

The hero, Our Story, the FAQ and the closing section also carry a **visibility switch**
("Show on the invite" in the builder), so an organiser can hide a filled-in
section and bring it back with its content intact. Such a section renders only
when it is switched on **and** has content:

| Switch | Content | State (`SectionState`) | Guest sees |
| --- | --- | --- | --- |
| on | yes | `shown` | the section |
| on | none | `empty` | nothing — the builder says why and what to add |
| off | either | `off` | nothing — the content is kept |

| Segment                       | Rendered when…                                            | Where                                   |
| ----------------------------- | --------------------------------------------------------- | --------------------------------------- |
| **Hero** (full-screen)        | switched on, and it has an image **OR** a title **OR** a subtitle | `InviteHeader.tsx` (`showHero`, `heroState`) |
| **Our Story**                 | switched on, and it has a heading **OR** a body **OR** a story image | `InviteHeader.tsx` (`showStory`, `storyState`) |
| **FAQ**                       | switched on, and at least one entry has a question **AND** an answer, post-claim | each pack's `InvitePage.tsx` (`faqState`) |
| **Event → Where**             | the event has an address **OR** an http(s) `mapsUrl` — whatever can open a map (`resolveMapsUrl`) | `DetailsPanel.tsx` (`hasVenue`) |
| **Event → About**             | the event has a description                                | `DetailsPanel.tsx` (`hasText`)          |
| **Event → Inspiration**       | the event has a `pinterestUrl` that is a safe https Pinterest link | `DetailsPanel.tsx` (`hasPinterest`) |
| **Event → Dress Code**        | the event has a dress-code description **OR** a palette swatch whose colour passes the CSS-colour check | `DetailsPanel.tsx` (`hasDressCode`) |
| **Closing section**           | switched on, and it has a note **OR** an image (whole section), post-claim | `InviteClosing.tsx` (`footerState`) |

Welcome (the code entry) and Events have no switch: a guest needs both to reach
their invitation. The per-event segments and the gift registry have none either;
the registry's own publish state decides whether its section appears.

**One vocabulary, in `@cire/theme`.** `VISIBILITY_SECTIONS = ["hero", "story",
"faq", "footer"]`, `SectionState` and `sectionState(visible, empty)` live in
[`cire/theme/src/sections.ts`](../../cire/theme/src/sections.ts), which the API,
the builder and the guest site all import. `footer` is the data-layer name of
the closing section, as on its image slot.

**An absent switch reads as on.** A payload from an API older than the switches
carries none, and it has to render as it did then, when every section with
content showed. This is the opposite of the "fail closed" default in
[[cire-development#Adding a column]]: there, closed is the safe side; here,
closed would hide every hero on the invite for the deploy window.

**What the switch does not hide.** Switching the hero off hides the hero
*section*. The couple title still names the page (the tab title, the link-preview
card's title and the site footer read `hero.title`), and the hero photo still
heads the gift-list page. A shared link's preview card shows the seal card in
place of a switched-off hero photo.
The builder's switched-off line for the hero says so.

**Payloads carry no more than a guest will see.** A switched-off section's own
words stay out of the guest payloads, so they are not in the page source (island
props are serialised into the SSR HTML):

- `GET /api/invite/:slug`: story off ⇒ every story field is null; hero off ⇒ the
  subtitle is null (title and image stay, for the reasons above). It sends
  `visibility: { hero, story }`, never the closing section's or the FAQ's switch.
- The claim response: `closing.visible`, and when it is false the note, image URL
  and crop are null; `faq.visible`, and when it is false `faq.entries` is empty.
  The FAQ read checks the switch inside its one statement, so a switched-off
  FAQ reads no entry rows.

This keeps the payload tidy; it is not access control. The story image keeps
serving at its public URL, which the builder's own thumbnail loads, so the
builder's switched-off line says that switching off hides the section but does
not make its photo private.

**Existing weddings.** A switch reads off only when an organiser switched it off.
Migration `0063_invite_section_visibility.sql` fills the hero, story and closing
switches from each section's emptiness check, which leaves a blank section
switched off; `0065_invite_sections_switched_on.sql` then turns every one of
those switches on. So a blank section on an existing wedding reads "Hidden —
empty" in the builder, renders nothing for guests, and shows as soon as the
couple fills it in, with no second step. The FAQ's switch (`0064`) has no
backfill and defaults on: no wedding had entries when it landed, so a couple's
first question shows the same way. New rows, a wedding with no customisation
row, and the dev seed start with every switch on (the column default).

**Adding a switchable section** (the FAQ followed these steps):

1. Add it to `VISIBILITY_SECTIONS` in `cire/theme/src/sections.ts`.
2. Add a `<section>_visible integer NOT NULL DEFAULT 1` column on all three DDL
   surfaces ([[cire-development#Adding a column]]), and decide in the migration
   what existing rows get.
3. Add it to `SECTION_VISIBILITY_COLUMNS` and `InviteVisibilityBody` in the API,
   and decide whether the public read or the claim payload carries it.
4. Every `Record<VisibilitySection, …>` then fails to compile until it covers the
   section: the builder's draft and `visibilityFrom`, the API's `EMPTY`.
5. Give the builder card a `visibility` prop and the guest render a state check.

The write body is partial, so a portal build that predates the new section keeps
saving the switches it knows.

Image-only or title-only heroes are valid (the neutral "You're Invited" fallback
title only renders **inside** an otherwise-shown hero, and reads "Welcome back to
your invite" for a household that has replied before, see
[[cire-invite-designs#Returning households]]). All built-in fallback
copy is deliberately NEUTRAL: the original bespoke defaults (the "V & R"
monogram and the couple's personal story text) were replaced 2026-07-10 — a
multi-tenant product must never default to one couple's content. A deployed
wedding that silently relied on those defaults must save its own copy via the
builder (the old values live in the PR #248 description). The Our-Story eyebrow is a
label, not content — it does not keep the section alive on its own.

**Builder reflection (no surprises):** `InviteBuilder.tsx` gives the Hero, Our
Story, FAQ and Closing Section fieldsets a "Show on the invite" switch, and under
it a line saying why a hidden section is hidden. The section's tab and phone menu
row name its state — "(hidden — empty)" or "(hidden — switched off)" — with the
eye-off icon; the card itself shows no state pill, since the switch already says
whether it is on. A visually hidden `<output>` (role `status`) in each card reads the
state's words out to a screen reader as an edit changes it (WCAG 2.1 SC 4.1.3). The state is driven by the **same** logic as the guest render:
the content predicates are mirrored in `cire/host/src/lib/invite-emptiness.ts`
(a hand-kept copy; keep the two in lockstep) and `sectionState` comes from
`@cire/theme`. It updates **live** as the organiser types or flips the switch, so
they know exactly what a guest will see before saving. The switches save with the
copy and theme (`PUT /invite/visibility`), and "Reset section" switches the
section back on. The FAQ's state reads its switch from the draft and its content
from the live entry list, since entries save as they are made; `faqState` and `isFaqEmpty` are
mirrored in the host module like the other predicates.

## Required event fields (Name + Start + Timezone)

The event/guest source of truth is the CSV import, not the builder. The required
set (`REQUIRED_EVENT_COLUMNS` in `cire/api/src/services/spreadsheet.ts`,
`parseEventsCsv`) is the minimum to render and order an event on the invite:
**Event Name, Start, Timezone**.

- The **header row** must contain every required column ⇒ otherwise
  `MissingRequiredColumn`; each **data row** must have a non-empty
  (non-whitespace) value for them ⇒ otherwise `MalformedSpreadsheet` with a
  specific reason + 1-indexed row/column (e.g. _"Start is required"_), shown in
  `ImportPanel.tsx` rather than a generic failure.
- **Start/End are LOCAL wall clocks** (`2026-11-14T15:00`) and **Timezone must be
  a real IANA zone** — the two together are the whole of an event's time. Any
  offset left in a Start/End cell is discarded, and the offset the stored
  timestamp carries is derived from the zone for that event's own date
  (`cire/api/src/lib/event-time.ts`). That is the same thing an event's form on
  the Events page asks for, so a sheet and the editor describe an event identically; see
  `[[cire-guest-event-editor]]` E9 for why asking for both was a bug factory.

**End, Location and Description are optional:**

- A blank/absent **End** stores the `""` no-stated-end sentinel in
  `events.end_at` (column stays `NOT NULL`, no rebuild). Consumers handle it:
  the invite's time range shows just the start (`formatTimeRange`), the
  portal's Events page shows the start alone, calendar links fall back to
  a zero-duration entry (`calendar.ts` `effectiveEnd`), and the **retention
  sweep** compares `max(max(end_at, start_at))` so an all-open-ended wedding
  is aged by its start dates, never by `max("")`.
- **Location** is the venue's name and fills `events.venue_name`, which the
  invite shows above the address and calendar entries put before it. A blank
  **Address** stays blank: Location never stands in for it.
- **City** and **Country** fill `events.city` and `events.country`, which guests
  are not shown. They are read only when the sheet has both columns, and a row
  fills both or neither. The country is its name or its two-letter code; the
  event's Timezone stays the sheet's own.
- **Description** fills `events.description`, the event's About text.
- **Run of Show** holds the event's timed list, one item per line in the cell,
  each a 24-hour time and a name (`16:00 Tea is poured`); the lines' order is
  the stored order. A line without a time, a time with no name after it, or a
  12-hour time (`4:00 pm`, which would otherwise be read twelve hours early) is
  refused with the row named. It fills `run_of_show_items`, a table of its own,
  not a column on `events`.
- **Getting There** fills `events.getting_there`; **Children** and
  **Plus-Ones** take the preset words the event's form shows (`Adults only`,
  `Children welcome`; `By invitation`, `Welcome`; blank or `Not stated` for
  none), and **Guest Policy Note** fills `events.guest_policy_note`.
- A sheet **without** one of these columns leaves what each event already has;
  one that has the column but a blank cell clears it
  ([[cire-guest-event-editor#3.3 A column a change leaves out says nothing]]).

The organiser-facing template mirror (`cire/host/src/lib/import-templates.ts`,
`EVENT_REQUIRED_HEADERS` / `EVENT_OPTIONAL_HEADERS`) lists every optional
column, from End to Guest Policy Note, under the **optional** chips, kept in
lockstep with the parser by `import-templates.test.ts`.

## Theme (fonts + a five-colour scheme)

A second bounded surface on the same row: two global fonts (`headingFont`,
`bodyFont`), a **five-seed colour scheme**, and a per-section **tone**. Single
source of truth for the vocabulary: `@cire/theme` (`PALETTE_SEED_KEYS`,
`PALETTE_PRESETS`, `SECTION_TONES`, `FONT_CHOICES`), re-exported by
`cire/api/src/schemas/invite.ts` (`InviteThemeBody`).

### Why a scheme, not per-section colours

Until migration `0044` the builder asked for **eight** colours — an accent and a
surface for each of hero / story / details / welcome. That is eight chances to
pick a set that does not hang together, and it still only reached **five of the
guest site's thirteen design tokens**: the page background, borders, text, muted
text and the hero gradient were hard-locked, and hero + story applied only the
raw `--invite-*` variables (not the token bridge), so their `text-gold` /
`border-border` utilities silently ignored the organiser's accent entirely.

Now the organiser names five colours by their ROLE and `derivePalette` in
`@cire/theme` produces every other token from them, applied once at the document
root — so the scheme reaches every section, both modals, the footer and the hero
gradient.

| Seed    | Role on the invite | Drives                                                        |
| ------- | ------------------ | ------------------------------------------------------------- |
| `ground` | The page           | body background, hero base gradient, scrims                   |
| `card`   | Raised paper       | event cards, modals, panels, the code-entry box               |
| `ink`    | Everything written | headings, body, muted text, hairlines                         |
| `gilt`   | The metal          | rules, eyebrows, buttons, links, focus ring                   |
| `bloom`  | Festive counter    | dots, ornament, motifs, ambient accents, the answered RSVP button's fill |

The builder labels each picker with the **seed name** from that first column —
Ground, Card, Ink, Gilt, Bloom — and prints the "Drives" line beneath it. The
names mean nothing on their own, so the description is not decoration; but one
vocabulary across the UI, this page, `@cire/theme` and the API beats two.

`palettePreset` records which curated scheme (`evergreen` — today's look —
`jewel`, `fog`, `chapel`, `garden`) the organiser started from. It is
presentation only: the five seed columns are what render, and a `null` seed
falls back to that role's value in the preset, so picking a preset and nudging
one colour keeps the rest coherent.

### Tones replace per-section colour

Each section carries a `tone` — `ground` | `card` | `raised`, i.e. which derived
surface it sits on (`hero_tone`, `story_tone`, `details_tone`, `welcome_tone`;
`null` ⇒ `ground`). The closing section reuses the welcome tone rather than
adding a fifth — see above. Alternating surfaces down the page is what made sections read
as distinct; eight free colours were never what did that work. There is
deliberately no "sit on the accent" tone — that needs the text tokens to flip
too, and a half-flipped section is the unreadable output the derivation exists to
prevent.

### Contrast is enforced first, and warned about where it can't be

`derivePalette` moves a derived text or accent token's lightness until it clears
WCAG on the surface it actually sits on (4.5:1 for text, 3:1 for UI + focus), and
returns a well-chosen seed untouched. The builder reports what it moved
(`paletteAdjustments`) rather than warning and shipping an unreadable invite,
which is what the old `ContrastAdvisory` did. Derivation is direction-aware — it
pushes surfaces AWAY from `ground` — so one function produces a coherent dark
invite and a coherent light one with no `isDark` flag threaded through
components.

How far a token is walked depends on **whether the organiser chose it.** `ink`
and the metal `gilt` are their seeds, so each clears one backdrop only — ink
against card and ground, gilt against ground — because a chosen colour nudged
until it clears every surface it might ever touch gets dragged to an extreme by
the hardest pair and stops looking like theirs. The two **prose** tokens are not
chosen by anyone; they are variants we compute, so both are walked against all
three surfaces at the text minimum, where moving them costs subtlety and not
identity:

| Token | What it paints | Walked against |
|---|---|---|
| `--color-text-muted` | venue lines, descriptions, the closed RSVP-by line | card, raised, ground @ 4.5:1 |
| `--color-gold-ink` | the open RSVP-by line, the event-card date | card, raised, ground @ 4.5:1 |

One boundary token is walked the same way, to the 3:1 a control's edge needs:

| Token | What it paints | Walked against |
|---|---|---|
| `--color-border-strong` | the ring round a dress-code swatch in the event details, and `--ui-hairline-strong` for any shared control | card, raised, ground @ 3:1 |

It starts as the ink 55% of the way over the card and is solid, not
translucent, because no contrast check sees an alpha. The residual pair
`border-strong-on-surface` warns where a scheme defeats the walk.

| Preset | `--color-border-strong` | On card / raised / ground |
|---|---|---|
| evergreen | `oklch(62.26% 0.0185 118.1)` | 4.71 / 4.07 / 5.02 |
| jewel | `oklch(64% 0.0311 19.75)` | 4.69 / 3.99 / 5.41 |
| fog | `oklch(60.59% 0.0097 252.75)` | 3.76 / 3.25 / 3.48 |
| chapel | `oklch(59.73% 0.0135 76.75)` | 3.83 / 3.30 / 3.40 |
| garden | `oklch(60.96% 0.0313 5.75)` | 3.72 / 3.21 / 3.16 |

*Measured 2026-10-20 — `derivePalette(PALETTE_PRESETS[key])` from `@cire/theme`, `contrastRatio` of `--color-border-strong` against `--color-surface`, `--color-surface-raised` and `--color-bg`*

Two more tokens carry a label rather than sit under one, and are held to the
text minimum against the fill the label is written on:

| Token | What it paints | Walked against |
|---|---|---|
| `--color-bloom` | the answered RSVP button's fill, under a `--color-bg` label and tick ("RSVP given") | ground @ 4.5:1 |
| `--color-on-gold` | the label on every gold fill — the open RSVP button, `@cire/ui` primary and cta hover (`--ui-on-accent`), the hand-written gold hovers | gold @ 4.5:1 |

`--color-on-gold` is derived, never picked: the page colour when it reads on
the gold, else the ink, else whichever of the two is nearer the stronger pole,
walked toward it only until it clears — so the label keeps the scheme's own
tint rather than becoming bare black or white. The pole is chosen by
measuring both against the gold, not by the gold's lightness — garden's rose
gold sits just past the midpoint, where `ensureContrast`'s "dark on light"
rule reaches pure black at 4.47:1 while white gives 4.70. The stronger pole
always clears at least 4.58:1 against any colour, so the walk always lands.
Each step keeps the starting colour's chroma where that lightness can hold it
inside sRGB and lowers it where it cannot, so a walked label is a colour the
browser paints as named; `palette.test.ts` checks that across 500 seeded
schemes. The organiser's gold is never moved to make room:

| Preset | `--color-on-gold` | On gold |
|---|---|---|
| evergreen, jewel | the page colour | 8.04, 9.17 |
| fog | the page colour | 4.96 |
| chapel | near-black, `oklch(14% 0.018 70)` | 4.60 |
| garden | near-white, `oklch(99.5% 0.0023 25)` | 4.63 |

*Measured 2026-10-20 — `derivePalette(PALETTE_PRESETS[key])` from `@cire/theme`, `contrastOklch` of `--color-on-gold` against `--color-gold`*

Holding bloom to 4.5:1 rather than the UI floor is what lets the answered
button's label be the page colour on every scheme. Garden's bloom seed sits at
`oklch(50% 0.068 128)` (4.81:1 on its blush ground) so the preset paints
exactly the swatch the builder shows; `paletteAdjustments` reports a moved
bloom as "Adjusted so the RSVP button's label stays readable."

`--color-gold-ink` exists because **`--color-gold` is the metal, not a text
colour.** Holding it to 3:1 is right for a rule, a border or a display heading
and wrong for a sentence, and holding *it* to 4.5 would drag every rule and
button along. So gold-as-prose is split off: the organiser's hue walked far
enough to be read, while `--color-gold` still paints their metal exactly as
picked. The live failure that prompted the split was an RSVP-by line at 3.35:1
— over the UI floor, under WCAG 1.4.3's 4.5:1 for 0.85rem text, so nothing had
moved it.

Two ways to still arrive at a residue, then. **`raised`** is outside ink's and
gilt's walks and is derived as `card ± 0.05` lightness, so either can clear
against `card` and miss against `raised` by a hair. And a scheme that
**straddles** the lightness midpoint (near-black page under near-white cards)
defeats even a three-surface walk: the step that rescues a token on one surface
pushes it the wrong way for the other. `paletteContrastWarnings(tokens)`
measures both on the **derived** token map (never on the seeds, so the ratio
quoted is the one a guest gets) and the builder shows it under the scheme editor
with the measured ratio and the bar each pair missed.

**Each pair names the surface it measures**, and getting that wrong is the easy
mistake — the first cut had it crossed in both directions (measuring
`--color-surface` while the copy said "event cards", measuring `raised` while
saying "pop-ups"). On the guest site it is the other way round:

| Token | Where it is actually painted |
|---|---|
| `--color-surface` | the modal shell (`AnimatedModal`) and the RSVP sheet's sticky footer — everything on it is already enforced |
| `--color-surface-raised` | every `EventCard` and the RSVP sheet's notice block — carries the card title (`--color-text`), venue + description (`--color-text-muted`) and the date (`--color-gold-ink`) |
| `--color-bg` | section backgrounds — muted section copy, the RSVP-by line. A section's tone is the organiser's pick, so that line can land on any of the three surfaces — which is why both prose tokens are walked against all three rather than against this one |

Two deliberate calls in that table. **The two muted pairs are backstops, not the
primary mechanism** — muted is now walked against all three surfaces at 4.5:1,
so `muted-on-raised` / `muted-on-ground` can only fire on a straddling scheme.
They stay because that case is real. And **`gilt-on-raised` is held to 3:1**,
which is now correct rather than a compromise: `--color-gold` no longer paints
any normal-size text on that surface. The event-card date — the 0.92rem line
that made it a text pair wearing a UI bar, and the reason `chapel` (3.58:1) and
`garden` (3.91:1) would have warned out of the box at 4.5 — moved to
`--color-gold-ink`. What is left on that pair is genuinely UI:
the card's outlined buttons, the hairlines and the lit card edge.
**`--color-bloom` gets `bloom-on-raised`, held to 3:1 like `gilt-on-raised`
above it** — the answered RSVP button's fill is the shape of a control on
`EventCard`, painted on `raised`. Like `gilt`, `bloom` is walked against
`ground` only, so the same straddling-scheme failure mode applies, and this
pair is what catches it. `fog` and `chapel` carry their bloom seeds at 50%
lightness for headroom against their near-white `raised` (~4.92:1 and
~4.83:1).

**Two pairs measure a label on its own fill**, both at 4.5:1:
`label-on-bloom` (`--color-bg` on `--color-bloom`, "The “RSVP given” label is
hard to read on its button") and `label-on-gold` (`--color-on-gold` on
`--color-gold`, "Labels on gold buttons are hard to read"). `label-on-bloom`
fires where bloom's walk against the page runs out of range: a ground just
past the lightness midpoint, which sends the walk toward black where black
tops out under 4.5. `label-on-gold` is a backstop: the on-gold walk always
lands, so no derived palette fires it, and `palette.test.ts` pins that with a
seeded sweep of 500 random schemes.

The confirmation fill and tick are also no longer transient — and getting
that right took three passes, all of them shipping green, which is the part
worth remembering. The original choreography swept the fill back OUT after
the hold, leaving only a bare tick. The next pass removed that sweep-out but
kept the tick gated on `responded || celebrating`, so on any path where no
row is ever written — host preview, most visibly — the tick still vanished
the instant the timer expired.

`EventCard` now holds the mark in ONE monotone signal (`confirmed`) that
covers both the fill and the tick and that no code path sets back to false.
It is seeded from `hasHouseholdResponded` at mount, so a reload paints the
settled state on its first frame, and re-synced whenever a reply lands — but
never while `covered` is true, i.e. never while that event's sheet is still
over the button, on either of its panels, because the reply is recorded a
full `SAVED_DWELL_MS` before the sheet closes and a fill that went up then would be over before
the guest could see it. A second signal (`drawing`) owns the tick's stroke
keyframe and nothing else; the rule the two earlier attempts broke is that a
self-cancelling animation must never decide whether a permanent mark exists.

So `bloom`'s only render site is the fill itself and the tick sitting on top
of it, never a tick alone on the plain gold button — which is why comfortable
headroom on `bloom-on-raised` matters more than it did when the accent was
only ever seen for a few hundred milliseconds.

Neither earlier regression was catchable by the tests that existed: every
assertion about this button was class-presence in happy-dom, which parses no
stylesheet. `EventCard.browser.test.tsx` and
`rsvp-confirmation.browser.test.tsx` measure the painted `scale` and
background of the fill seconds after every timer has expired, which is the
property a guest actually reports. See `[[browser-tests]]`.

The fill layer also takes **both** its `scale-x-0` and `scale-x-100` from
one `class` object, so exactly one is ever present. Carrying `scale-x-0` as a static
class and layering `scale-x-100` on top worked only because Tailwind happened
to emit them in that order; two conflicting utilities on one element resolve
by stylesheet order, not class-attribute order, so that arrangement was one
version bump from a fill that never appeared at all.

**Partial saves.** A household no longer has to answer for everybody in one
sitting: `RsvpPanel` sends whichever members have an answer and leaves the
rest untouched (the API accepts any subset and returns the whole family's
rows). Every successful save raises a toast, and the toast says only that a
response was captured — it is the same message for a partial save, a completing
save and a later edit.

The sweep is much narrower: it marks the **crossing** into a complete response,
so it plays at most once per household per event. `RsvpPanel.handleSubmit`
compares `nowComplete` (every member the couple invited answered in the form —
a plus-one's answer is not waited for, as `hasHouseholdResponded` does not wait
for it; see [[cire-plus-ones#On the invite]]) against
`wasComplete` (`hasHouseholdResponded` over the rows as they stood when the
sheet opened) and cues `onConfirmed` only when the two differ. An edit to an
already-complete reply therefore gets the toast alone — animating a transition
into a state the button is already in reads as the reply being re-earned. Host
preview is unaffected because its synthetic `kind: "host"` family is barred from
RSVP and so has no rows for `wasComplete` to be true from.

A partial save shows no mark on the button at all, which is deliberate:
`hasHouseholdResponded` is all-or-nothing, and a half-filled button would claim
more than the household has actually said.

**The `<Toaster>` lives at the page root**, not in the events section. Inside
that section it was broken two ways at once: the section is
`<Show when={!preview}>`, so host preview had no toaster mounted and every
`toast.success` was silently dropped; and the unlock reveal moves the section
with a `transform`, which makes it the containing block AND a stacking context
for the `position: fixed` toaster inside it — so the toast
was positioned against the section rather than the viewport and painted below
the `z-100` RSVP sheet it fires underneath. It now sits beside the modals on
its own `Z_LAYER.TOAST` (150), above `MODAL`/`MODAL_POPOVER` and below
`CONSENT`.

The warning panel is a **permanently-mounted** `role="status"` with its contents
conditional, not a `<Show>` wrapping the region: a live region inserted together
with its content announces unreliably, and this one's trigger is a pointer drag,
so wrapping it would mount/unmount the region and reflow the sidebar at frame
rate. Rows use `<For keyed={false}>`, which keeps rows by index — a keyed `For` reconciles by item reference and
`paletteContrastWarnings` allocates fresh objects from a token map whose
identity changes every frame, so every row would be torn down and rebuilt per
pointermove. The ratios themselves are `aria-hidden`, since `role="status"` is
implicitly atomic and the numbers are the one part that moves continuously.

So the two notices answer different questions and neither stands in for the
other: `paletteAdjustments` says _what we changed for you_,
`paletteContrastWarnings` says _what we couldn't_. Both can be true at once — a
white page with a white card has its `ink` rescued AND still leaves modal text
just under 4.5:1 on `raised`. All five curated presets are clean, which is what
makes a non-empty warning worth reading. It warns rather than blocks: the fix
(usually moving `card` back toward `ground`) is a design decision the builder
cannot make for the organiser.

Two failures worth remembering, both caught only by screenshotting a light
scheme (regression-tested in `cire/theme/tests/palette.test.ts`):

- a near-white card on a cream page **clipped** at white, so the `raised` tone
  rendered identically to `card`; the step now reverses when it would clip.
- the hero scrim was fixed-dark, which turned a cream invite muddy grey; it now
  tracks the page (dark page scrims dark, light page veils light).

### Typography options (heading size / weight / style + body weight / style)

Migration `0048` adds five **global** typography options alongside the two font
faces: `headingSize` (`small | large` — a multiplier on each pack's existing
`clamp(...)` curves), `headingWeight` + `bodyWeight` (`light | regular | bold`
→ 300/400/700), and `headingStyle` + `bodyStyle` (`normal | italic`). All are
**closed enum keys** (`HEADING_SIZE_CHOICES` / `FONT_WEIGHT_CHOICES` /
`FONT_STYLE_CHOICES` in `@cire/theme`), NULL ⇒ the design pack's built-in look.

`typographyVars` in `@cire/theme` — shared by the guest root vars and the
organiser preview — resolves each key to a fixed CSS value and emits
`--invite-heading-scale/-weight/-style` + `--invite-body-weight/-style` only
when set, so nothing new crosses the CSS-injection gate (the payload never
reaches a style; only the closed map's values do). Consumption: the packs'
hero-title + section-heading elements take their size, weight and slant from one
class, `invite-heading-[clamp(…)]` (`global.css`): the clamp, or 15% of the
screen's width where that is less, times `var(--invite-heading-scale,1)`, with
the packs' own weight and style as the fallbacks; the body pair is applied by
`global.css`'s `body` rule and cascades by inheritance, with headings pinning
their own weight/style so an italic body never drags the headings along. Modal
titles and event-card names deliberately keep the pack look. The weight
vocabulary stops at 300/400/700 because those are the faces Cormorant Garamond
AND Lato actually ship (no 500/600 in Lato — a `medium` step would faux-bold);
the guest + organiser font links load the 700s and true italics.

### Still bounded

- **Fonts** are a **closed enum** (`FONT_CHOICES`: `default`, `cormorant`,
  `lato`, `georgia`, `system-sans`, `system-mono`) — never a free-text font
  name / URL. `@cire/theme` owns the concrete `font-family` stack
  (`FONT_STACKS`); every key resolves to an **already-loaded** font (Cormorant
  Garamond / Lato) or a pure **system stack** — no new web-font / CDN
  dependency, no `@font-face`/SSRF surface, no render-block cost. This map used
  to exist in three hand-maintained copies (guest render, API enum, organiser
  preview); one copy is the point.
- **Typography options** are closed enums too (see above) — the persisted key
  is looked up in `@cire/theme`'s value maps on every side; an unknown key
  emits nothing and degrades to the built-in look.
- **Colours** pass a strict server-side allow-list (`isThemeColor`) — only
  `#hex` / `rgb(a)` / `hsl(a)` / `oklch(...)` with a restricted inner-character
  class (no `url()`, `expression()`, `var()`, named colours, or attribute
  breakouts), length-capped at 64. This is the **CSS-injection gate**: a bad
  seed ⇒ 400, never persisted. The guest site **re-validates** the same
  allow-list before deriving (`safeSeeds` in `invite-theme.ts`) — defence in
  depth, and a rejected seed degrades to the default preset rather than breaking
  the page. Every DERIVED value is emitted as `oklch(...)`, so it clears the same
  gate as a hand-picked one.
- **Tones and preset keys** are closed enums too, so neither can carry free text
  into rendered CSS or the builder's UI.

The **dress-code palette** on an event is deliberately NOT scheme-driven: those
swatches say what guests should wear, and recolouring them would be a lie.

## Storage

`wedding_invite_customisations` (`cire/db/src/schema.ts`, migrations
`0009_invite_customisations.sql` + `0014_invite_theme.sql` +
`0017_hero_display_options.sql`) — one row per wedding (`wedding_id` PK + cascade
FK ⇒ 1:1). Nullable text columns + nullable `hero_image_key` / `story_image_key` +
nullable theme columns (`theme_heading_font`, `theme_body_font`, the five
typography-option columns `theme_heading_size` / `theme_heading_weight` /
`theme_heading_style` / `theme_body_weight` / `theme_body_style` from
`0048_invite_typography.sql`, the five
`palette_{ground,card,ink,gilt,bloom}` seeds + `palette_preset`, and the four
`{hero,story,details,welcome}_tone` columns — all from
`0044_invite_palette.sql`, which dropped the eight
`{hero,story,details,welcome}_{accent,surface}_color` columns added by `0014` +
`0027`, back-filling the hero accent → `palette_gilt` and the hero surface →
`palette_card`) + the nullable copy columns
`details_eyebrow` / `details_heading` / `welcome_message`
(`0028_details_welcome_copy.sql`) + `footer_message`
(`0049_invite_footer_message.sql` — the footer's closing note, which unlike its
neighbours has no built-in default: NULL ⇒ nothing rendered) +
`footer_image_key` / `footer_image_crop` (`0050_invite_footer_image.sql` — the
closing section's optional full-bleed image, same R2-key + crop-JSON storage as the other
slots) + the three **hero display** columns
`hero_blur` (0–40, **NOT NULL DEFAULT 28**), `hero_title_backdrop_opacity`
(0–100, **NOT NULL DEFAULT 0**) and `hero_title_backdrop_blur` (0–20, **NOT NULL
DEFAULT 0**) — sliders since `0018_hero_display_sliders.sql`, which replaced
0017's coarse `blurred | regular` and `none | solid` enums. The
hero-display columns are NOT NULL with defaults that reproduce today's look, so a
forward-only `ADD COLUMN` needs no backfill and an un-customised wedding renders
unchanged. The three visibility switches `hero_visible`, `story_visible` and
`footer_visible` (`0063_invite_section_visibility.sql`) are **NOT NULL DEFAULT 1**
booleans; 0063 also back-fills each existing row from its emptiness check, and
`0065_invite_sections_switched_on.sql` then sets all three to 1 on every row
that has one off (see [[#Conditional segments and visibility switches]]). The FAQ's switch
`faq_visible` (`0064_invite_faq.sql`) is the same kind of column, with no
backfill. `envelope_id` (`20261102053336_add_envelope_id.sql`) is the envelope
guests open before the invite, an id from the `@cire/envelope` catalog;
nullable with no default, NULL meaning none. Image columns store **R2
object keys**, not URLs (mirrors how `imports` stores its CSV keys). The theme + hero-display ride the **same row + same read
query** — no extra table, no extra round-trip. LOCKSTEP DDL mirror lives in
`cire/api/src/db/setup.ts` (kept in sync with the migration + schema).

The FAQ entries are their own table, `wedding_faqs` (`0064_invite_faq.sql`):
`id` (`faq_<uuid>`), `wedding_id` (cascade FK), `question`, `answer`,
`sort_order`, `created_at`, `updated_at`. It follows `registry_items`: the same
`sort_order` convention, and a `(wedding_id, sort_order, id)` index, so every
read — `WHERE wedding_id = ? ORDER BY sort_order, id` — walks the index without
a sort. A delete leaves a gap in `sort_order`; the next reorder writes it dense
again. Mirrored in `cire/api/src/db/setup.ts`; the dev seed carries three entries.

Images live in a dedicated **`cire-assets`** R2 bucket (binding `ASSETS`),
separate from the text-only CSV-import `SHEETS` bucket — different lifecycle
(binary, served publicly). Key namespace: `assets/<weddingId>/<slot>-<uuid>`.
The uuid suffix means a re-upload never collides and the superseded object is
deleted independently (best-effort; an orphan is recoverable, a failed upload is
not).

> The `cire-assets` bucket was created 2026-06-15 and is live. Recreating the
> account from scratch would need `bunx wrangler r2 bucket create cire-assets`.

## API surface

Service: `cire/api/src/services/invite.ts` (`inviteService`, Effect). Binary R2
access: `cire/api/src/services/invite-assets.ts` (`AssetsR2Service` Tag — the
CSV-import `R2Bucket` is text-only and is **not** widened in place). Routes:
`cire/api/src/routes/invite.ts`, four sibling Elysia instances (the resolve lookup has its own, listed under Public):

- **Public (no auth)** — under `/api/invite`:
  - `GET /api/invite/:slug` → text + image URL paths for the guest site, plus the
    hero and story switches; a switched-off section's own words are left out,
    and so is the organiser-only `inviteMessage` (`publicView` in
    `cire/api/src/services/invite.ts`). `envelopeId` is the stored envelope, or
    `null` when there is none, when the id is not in the `@cire/envelope`
    catalog, or when the wedding may not use premium templates (every envelope
    is premium; [[cire-entitlements]]). That check is inside the read's one
    statement. Of the gift section's copy it holds the eyebrow and heading; the
    intro travels only in the signed-in gift reads ([[cire-registry#Guest surface (`@cire/invites`)]]).
  - `POST /api/invite/resolve` with `{ "slug": "…" }` → the same payload, for the
    guest site's fixed-path pages, so the outbound URL names no wedding. Its own
    instance (`createInviteResolveRoutes`), mounted before the CSRF origin guard
    because a Worker's server-side fetch sends no `Origin` ([[cire-auth]]). A
    body that is not JSON or fails `InviteResolveBody` (a 1–128 character slug)
    gets the unknown-slug 404, never a 500.
  - `GET /api/invite/:slug/image/:slot` → image bytes from R2 (`Cache-Control:
    immutable` for the hero and story, an hour for the gated closing image; the
    URL is cache-busted by `?v=`, a digest of the slot's R2 key —
    `versionFromKey` in `cire/api/src/services/event-image.ts`; the hero's has
    a dash and its blur after the digest).
  - Kept off the `osnAuth` gate (same sibling-instance split as `/api/rsvp`) so
    a guest with no OSN token can render the invite.
- **Organiser (authed)** — under `/api/organiser/weddings/:weddingId/invite`,
  behind `osnAuth()`; the read behind `weddingMember()` (every role but helper),
  the writes behind `weddingEditor()` (owner or editor co-host; a viewer gets 403
  `read_only_role`). A JSON body is read to 64 KB at most, here and on
  `POST /api/invite/resolve`, and one past that is a 413 `Payload too large`:
  - `GET /invite` → current customisation (text + image URLs + theme +
    `heroDisplay` + the stored `envelopeId`, `null` for an id the catalog does
    not hold), plus `envelopeEntitled`: whether the wedding may use premium
    envelopes now, read in the same statement. A stored envelope with
    `envelopeEntitled: false` is one guests are no longer shown. With
    `?include=faqs` it also carries `faqs`, the FAQ entries
    in order, read concurrently with the customisation. Only the builder's first
    load asks; the getting-started checklist and the guest table leave it out.
  - `PUT /invite/text` → upsert the copy fields (total body — the builder always
    submits every key). Empty/whitespace ⇒ `null`, which means "use the built-in
    default" for every field except `footerMessage`, where it means "render
    nothing".
  - `PUT /invite/visibility` → set the section switches the body names
    (`{ hero?, story?, faq?, footer? }`, booleans). **Partial**, unlike `/text` and
    `/theme`: a key left out keeps its stored switch, and a body naming no known
    section is a 400. Bumps `updatedAt` only, never `images_updated_at`.
    Switching off never touches the section's content.
  - `PUT /invite/theme` → upsert the theme (fonts + the five-seed colour scheme
    + a per-section `tone`) **plus the
    two hero display options** (`heroImageStyle ∈ {blurred,regular}`,
    `heroTitleBackdrop ∈ {none,solid}` — both required, total body). A bad colour,
    unknown font, or unknown hero-display literal ⇒ 400 (whole body rejected,
    nothing persisted).
  - `PUT /invite/envelope` → `{ envelopeId }`, a catalog id or `null` for none
    (the key is required; a missing key or a non-string is a 400). `null`
    always saves and reads no entitlement. An id outside `@cire/envelope` is a
    422 `Unknown envelope`; an envelope on a wedding without Crimson or the
    `premium_templates` row is a 403 `premium_envelope`. Writes `envelope_id`
    and `updatedAt` only, never `images_updated_at`.
  - `POST /invite/faqs` → add an entry at the end (`{ question, answer }`,
    both required). The 31st is a 409 `faq_limit_reached`, decided inside the
    INSERT. Returns `{ faq }`.
  - `PUT /invite/faqs/:faqId` → replace an entry's question and answer (total
    body). Another wedding's id, or an unknown one, is a 404 `faq_not_found`.
  - `PUT /invite/faqs/order` → `{ orderedIds }`, the new order (at most 30 ids);
    each id gets its index as `sort_order`, scoped to the wedding, so a foreign id
    is a no-op, and only a row whose position changes is written (`sort_order`
    is in the list index, so a rewrite of an unchanged row costs an index write
    too). The builder sends nothing when the order it holds is the one last
    saved.
  - `DELETE /invite/faqs/:faqId` → delete an entry.
  - The FAQ routes live in `cire/api/src/routes/invite-faq.ts` and share the
    invite builder's per-IP write limiter. They use PUT rather than PATCH: the
    API's CORS allow-list (`cire/api/src/app.ts`) does not list PATCH, so a
    browser refuses a PATCH preflight.
  - `POST /invite/image/:slot` → upload an image.
  - `DELETE /invite/image/:slot` → reset slot to default.
  - `PUT /invite/image/:slot/crop` saves a crop, or with `crop: null` goes back to
    the whole image. The body names the photo the crop was drawn on, as
    `imageVersion`, the `v` of its URL. When the slot holds another photo, or none,
    the route answers 409 with `reason: "image_changed"` and stores nothing. The
    write has the photo's key in its `WHERE`, so an upload that lands between the
    read and the write is refused too. A body with no `imageVersion` is a 400 that
    says to reload the page. `PUT /events/:eventId/image/crop` works the same way,
    and its 409 also carries the photo and crop there now (`imageUrl`,
    `imageCrop`). `isDrawnOn` in `event-image.ts` compares the two; it reads the
    hero's `v` up to the dash, so a new blur is not taken for a new photo.
  - The text, theme, design, envelope, visibility, crop, image-upload and
    image-delete writes answer with the whole customisation, built from the row
    the write's `RETURNING` clause hands back — they never read the row again.
    They leave out `envelopeEntitled`, which no invite write changes; it rides
    the `GET /invite` alone. The image URLs in it take the wedding id and slug
    from `weddingEditor()`, which read them with the caller's role.
  - The builder commits an upload's answer, and reloads the invite when the
    answer is not a customisation: the API and the portal deploy in no set
    order, and the API can be rolled back alone. When two writes that answer
    the whole customisation are out at once (the FAQ writes do not count), it
    reads the invite again after the last one answers, and shows the row that
    read brings unless a newer write has started. Until such a read lands,
    the next write to finish reads again too. The page stays usable while a
    read is out: it is a plain request, not a refresh of the builder's async
    signal, because Solid holds every write that renders beside a pending
    signal.
  - Ownership mismatch returns **403, never 401** (a 401 makes `@osn/client`
    `authFetch` discard a valid session). See `[[cire-auth]]`.
- **Organiser image read** — `GET /api/organiser/weddings/:weddingId/invite/image/:slot`
  (`createInviteImageServeRoutes`), behind `osnAuth()` and
  `weddingMember(db, { inviteImages: true })`. That option joins the wedding's
  image keys into the gate's own query (`hostsService.authorizeWithInviteImages`),
  so a load costs the one statement that finds the caller's seat, plus the
  organiser-session lookup on the cookie path. The same serve tail as the public
  image route (`serveSlotImage`: variant, hero blur, cache key, and how long a
  gated response is kept), always `Cache-Control: private, max-age=3600`. Its own
  instance so the per-IP write limiter does not count the builder's image loads.
  The builder links only the closing image here; see the claim gate above.

Image URL paths are returned relative to the API origin (`/api/invite/<slug>/
image/<slot>?v=…`, or `/api/organiser/weddings/<id>/invite/image/footer?v=…`
for the closing image in an organiser-facing customisation); clients (guest
island + organiser preview) prepend their API base. The portal loads both as
plain no-cors images: the organiser route needs the `cire_org_session` cookie,
and a same-site image load carries it, as a guest's load of the gated public
route carries `cire_session`. The builder's thumbnail, crop editor and previews
all load one URL per image, the `card` variant (`inviteImageSrc` in
`cire/host/src/lib/invite-image.ts`), so the browser fetches each image once.

### Responsive image variants + the blurred hero backdrop

`GET /api/invite/:slug/image/:slot` optionally transforms the R2 original through
the Cloudflare Workers **Images** binding (`env.IMAGES`) into a bounded,
allowlisted **variant** — `cire/api/src/services/invite-image-transform.ts`
(`IMAGE_VARIANTS`, the single source of truth):

| Variant   | Width  | Blur            | Used for                                   |
| --------- | ------ | --------------- | ------------------------------------------ |
| `thumb`   | 320px  | —               | small in-page thumbnails / `srcset`        |
| `card`    | 800px  | — (the default) | common in-page size (story photo, cards)   |
| `hero`    | 1600px | —               | a crisp full-res hero, where wanted        |
| `hero-bg` | 1600px | **server-side** | the **blurred** full-bleed hero backdrop   |

Named variants (not an arbitrary `?w=` / `?blur=`) are deliberate: the count is
exactly four per slot, which keeps the edge cache hot and stops an attacker
minting endless distinct transform URLs (a cache-poisoning / cost
amplifier — the Images binding bills per call). An unknown/absent `?variant=`
collapses to `card`, never a 400.

**Blur is a server constant, never client input.** `VARIANT_BLUR` maps a variant
to a fixed Gaussian blur radius (`hero-bg` → ~28 in Cloudflare-Images terms; tune
that one constant for a softer/sharper backdrop). `blurForVariant()` returns it;
`transformAsset` threads it into `.transform({ width, blur })`. Only `hero-bg` is
blurred — the sharp `hero`/`card`/`thumb` variants are unaffected, so the blur is
scoped to the backdrop and can never be swept across values by a malicious client.
The binding input is always the organiser's own uploaded R2 object.

When the Images binding is absent (local/dev/tests, or no Images product) or a
transform fails, the route falls back to the raw R2 original — it never 500s on a
transform miss. Edge-cached via the Worker Cache API, keyed on
`slug+slot+variant+format(+server version)`.

### Upload validation

`POST /invite/image/:slot` reads the raw body. Defences: a Content-Length
pre-check + a post-read byte cap (`MAX_IMAGE_BYTES` = 5 MB), and **magic-byte
sniffing** (`detectImageType`) — the stored content type comes from the bytes,
not the declared `Content-Type`, so a mislabelled / hostile payload (HTML, SVG)
is rejected (415). Allowlist: JPEG, PNG, WebP.

## Guest rendering (SSR)

`cire/invites` is an `output: "server"` Astro site (the `@astrojs/cloudflare`
adapter), deployed as a **Cloudflare Worker with Static Assets** — _not_ Pages.
The wedding is resolved from each request's path or `slug` query parameter, so
there is no build-time `PUBLIC_WEDDING_SLUG`:

- **`/cire/invite?slug=<slug>`** (`cire/invites/src/pages/cire/invite.astro`) —
  the invitation route for newly generated links. It resolves the invite through
  `POST /api/invite/resolve`, keeping the slug in the request body. The query
  string is redacted from production native traces. The `code` and `frame`
  query parameters work as on `/<slug>`, and it answers as `/<slug>` does: no
  slug or an unknown one is a 404, and an API error still renders the shell.
- **`/cire/registry?slug=<slug>`** (`cire/invites/src/pages/cire/registry.astro`)
  — the gift page for newly generated links and both Stripe return URLs; it
  uses the same fixed API lookup and keeps the rules of `/<slug>/registry`
  ([[cire-registry]]). Existing `/<slug>/registry` links continue to render.
- **`/<slug>`** (`cire/invites/src/pages/[slug].astro`) — an existing per-wedding invite link. The
  route reads `slug` from the path, fetches `GET ${PUBLIC_API_URL}/api/invite/<slug>`
  **server-side per request** (`cache: "no-store"`), and renders the resolved
  frame pack's `src/frames/<pack>/Document.astro`, which mounts that pack's own
  `InviteHeader` + `InvitePage` islands (`resolveFrameId` picks the pack; unknown
  or missing ⇒ classic). An
  unknown slug (API 404) returns a real **404** with a tasteful `NotFoundDocument`;
  a transient API error renders the invite shell with built-in defaults (no false
  404). A slug holding a `.` is the same 404 with no call to cire-api, on this
  route and the query routes: no wedding slug holds one, and the file paths that
  browsers and bots probe for (`/sitemap.xml`, `/wp-login.php`) do. Every other
  slug is asked. The check stops at `.` because `weddings.slug` has no constraint
  on its characters. The `?code=<host code>` auto-claim deep-link rides on either
  route (LoginSection reads it client-side, unchanged).
- **`/`** (`cire/invites/src/pages/index.astro`) — the bare domain. **302-redirects
  off-origin to the marketing site** (`PUBLIC_MARKETING_URL`, defaulting to the
  apex `https://cireweddings.com`), through `marketingRedirect` in
  `src/lib/invite.ts`. The answer carries `Cache-Control: public, max-age=300`,
  so a browser that comes back within five minutes does not ask the Worker, and
  a changed destination reaches everyone within that time. It is not a permanent
  redirect, which a browser would keep for good. It makes no API call, so it has no failure
  mode and renders nothing. Any query string is dropped deliberately — the only
  one that ever rode the bare domain was a `?code=` host-preview deep link, which
  means nothing to the marketing site and shouldn't be forwarded off-origin.
- **`/privacy`, `/terms`** — opt back into static prerendering
  (`export const prerender = true`); guest routes are per-request SSR.

**Search engines index the legal pages and nothing else.** Every SSR response
carries `X-Robots-Tag: noindex, nofollow`, set by `securityHeaders()` in
`cire/invites/src/lib/security-headers.ts` and applied by `src/middleware.ts`.
The invite and gift routes show a couple's names and
photo and are meant for invited guests, so they stay out of search. It is a
header rather than a `robots.txt` disallow: a crawler that obeys a disallow
never fetches the page to see a `noindex`, and a disallowed URL can still be
indexed from links elsewhere. The prerendered legal pages are served by the
static-asset layer without running the Worker, so they get only the
`public/_headers` rules, which leave `X-Robots-Tag` out on purpose.
`Origin-Trial` is left out of that file for the same reason: the legal pages do
not use the trial ([[cire-development#Chrome origin trials]]).
`tests/lib/security-headers.test.ts` fails if `_headers` gains either, and
`tests/pages/legal-pages.test.ts` fails if a legal page stops prerendering.

**A shared invite or gift-list link unfurls as a preview card.** Both design
packs' `Document.astro` and the gift page's `GiftRegistryDocument.astro` write
the tags from `linkPreviewTags()` (`cire/invites/src/lib/link-preview.ts`):
`og:type` (`website`), `og:title` (the page's own tab title), a fixed
`og:description`, `og:url`, `og:image` with `og:image:alt`, and `twitter:card`
(`summary_large_image`) with `twitter:image:alt`. Messaging apps read these
despite the `noindex` header. The tags come from the public invite payload and
the page's canonical path, so they hold no household name or code: `og:url` is
built from the slug (`invitePath`, `giftRegistryPath`), never the request URL,
which can carry `?code=`. The image is the couple's hero photo at the `card`
variant (800 px) when the hero is shown, served by cire-api; otherwise
`public/link-preview.png`, a fixed 1200x630 card of the placeholder wax seal,
which alone also carries `og:image:type`, `og:image:width` and
`og:image:height`. The asset layer serves the card with a one-day
`Cache-Control`. `bun run --cwd cire/invites link-preview` redraws it, taking the
wax from `@cire/envelope/seal-colours` and the ground from
`public/favicon.svg`; run it after either changes and commit the PNG, since the
build does not run it. The `cire-invite-edges` E2E flow fetches an invite with
and without a hero photo, the gala pack and the gift page as four crawlers, and
writes what each saw to `e2e-artifacts/cire-invite-edges/link-preview.json`.

`public/robots.txt` lets every crawler fetch every path, so crawlers reach the
header. It, `public/favicon.ico`, `public/apple-touch-icon.png` and
`public/apple-touch-icon-precomposed.png` are static files, so the asset layer
answers their paths and none reaches the `[slug]` route. Safari asks for the two
touch icons on its own, as when a guest adds the page to the home screen.
`public/_headers` caches the three icon files for one day, since a redrawn icon
keeps its name, and `tests/lib/security-headers.test.ts` fails if a rule goes.
`tests/public/static-assets.node.test.ts` fails if `robots.txt` gains a rule, if
one of those files goes, if the two touch icons differ or are not an opaque,
square-cornered 180px PNG, if `link-preview.png` stops being a PNG of the
size its tags state or grows past 300 KB, or if `wrangler.jsonc` makes the Worker run ahead of static
assets. `bun run --cwd cire/invites favicon` draws `@cire/ui`'s
`brand/monogram.svg` in gold on the page's ground and writes it to
`public/favicon.svg` here and in `cire/landing`, `cire/host` and `cire/vendor`,
then to `public/favicon.ico` here at 16, 32 and 48px, and to both touch icons at
180px with square corners, since iOS rounds them itself. Run it after any change
to that drawing and commit all seven files; the build does not run it.
`static-assets.node.test.ts` fails when the SVG here is stale, a
`favicon.node.test.ts` in each of the other three when theirs is, and
`tests/public/favicon.browser.test.ts` when the `.ico` or the touch icon is.

**History (changed 2026-08-02).** `/` used to resolve a "primary wedding" via a
public `GET /api/primary-wedding` and redirect to `/<slug>` — returning the sole
wedding, or the **most-recently-created** when several existed. That was a
single-tenant assumption left over from the bespoke era: once cire took a second
wedding it served one arbitrary couple's invite to every bare-domain visitor, and
let any anonymous caller learn whose invite was newest. The route, the
`weddingsService.primaryWeddingSlug()` query behind it, and the guest-side
`fetchPrimaryWedding()` helper were all deleted rather than fixed — there is no
correct single wedding to resolve, so the concept itself was wrong. Guests always
arrive on their own `/<slug>` link; nothing needs the bare domain to name a
wedding.

The route's server fetch is the **only** request for the invite on a normal
render. It paints the hero with the real image and copy in the SSR'd HTML (fast
LCP, no-JS fallback), and the design pack's `Document.astro` passes the payload to
both islands as props, so neither island fetches it again. An organiser's edit
reaches a guest on their next load, not on a page they already have open.

When the route's fetch fails (the shell rendered with built-in defaults), each
island **retries it from the browser**, once, after it mounts. That retry lives in
`cire/invites/src/components/invite-retry.ts` (`createInviteRetry`), which every
design pack's islands call:

- A call site passes a `slug` only when it has no payload — the header when its
  `initial` prop is `null`, the page when `Document.astro` sets `inviteMissing`.
  With no `slug` the primitive fetches nothing.
- The fetch starts in `onSettled`, which never runs in Solid's server build, so
  the Worker never makes it and the HTML never waits on it.
- The value is a signal filled from `onSettled`, not an async memo: an async
  memo would run during the server render, which Astro's renderer waits for,
  and one read again in the browser would hold the island's nearest
  `<Loading>` while the request is in flight.
- A non-OK response, a thrown fetch or an unparseable body writes nothing, so the
  painted value keeps its identity and no palette effect or memo downstream
  re-runs.
- Each caller passes its own `fallback()` and `select()`: a header falls back to
  its whole `initial` prop and takes the payload unmapped, a page falls back to a
  value built from three props and maps three fields out of the payload.

| Path | Worker requests for the invite | Browser requests |
|---|---|---|
| Route fetch succeeds | 1 | 0 |
| Route fetch fails | 1 | 2 (header on load, page when it hydrates) |

*Measured 2026-09-25 — the built Worker under `wrangler dev --config dist/server/wrangler.json`, a stub API on the baked `PUBLIC_API_URL` counting `GET /api/invite/:slug` (an `Origin` header marks a browser request), and `/<slug>` loaded in Playwright Chromium.*

> [!warning] An async read in a server-rendered island fetches in the Worker
> Solid's server build runs an async memo during the render, and Astro's Solid
> renderer waits for every pending read before it sends the island. Hydration
> then adopts the server's value, so the browser never makes the request at
> all. The `*.ssr.test.tsx` files in `cire/invites/tests/frames/` render both
> islands through Astro's Solid renderer and fail on any fetch made during the
> render. General rule: [[frontend-patterns#Server-rendered islands]].

- `cire/invites/src/frames/<pack>/InviteHeader.tsx` (`client:load`) — the hero +
  "Our Story" sections. Drives the hero **image**, copy, story, and the hero/story
  **theme** from its `initial` prop, or from the browser-side retry when that prop
  is `null`.
  - **Hero backdrop image**: the uploaded hero image renders as a full-bleed
    **backdrop behind the title**. The island always requests the `hero-bg`
    variant; how soft that backdrop is comes from `heroDisplay.blur` (0–40,
    default 28), a **per-wedding** value applied server-side on the transform —
    0 is the sharp full-bleed photo, 28 today's soft look. The radius is never
    sent from the client (see [[#Responsive image variants + the blurred hero backdrop]]). One
    1600px width is enough (a fixed-purpose `src`, not a responsive `srcset`),
    and the title in front stays readable via the radial-gradient scrim.
  - **Hero title backdrop (legibility panel — organiser choice)**: two numbers
    rather than an on/off switch. `heroDisplay.titleBackdrop.opacity` (0–100,
    default 0) sets how solid the panel behind the title block is, and
    `.blur` (0–20, default 0) a frosted-glass `backdrop-filter`. Opacity 0 ⇒ **no
    panel**, just the radial scrim (the original look); above 0 the title block
    gets a translucent panel at the 16px card corner (`rounded-ui-lg`) painted
    `color-mix(in oklab, var(--invite-panel) <opacity>%, transparent)`, so the
    organiser's own scheme carries it. Every frame reads both through
    `titleBackdropOf` (`src/components/hero-display.ts`), which holds a stale or
    malformed payload to those ranges. (Future: auto
    contrast-check the title colour vs the image and auto-enable the panel — see
    [[decisions/deferred-decisions]].)
  - **Visible-or-gone load lifecycle (the "invisible hero" SSR fix)**: the backdrop
    fades in on `load`. The hero section's `--hero-photo` is the one switch: 0 in
    the served HTML, 1 once the photo has loaded, and the opacity of the `<img>`
    (`heroImgFadeClass`) and of the crop layers. On a failed load (`onError` — e.g. a 404'd image) it
    **unmounts** so the base gradient shows through (replacing an `onLoad`-only gate
    that had no failure path). Two SSR-specific traps are handled so a served hero
    is reliably visible:
    1. **A `load` before hydration.** On an SSR page the browser starts loading
       the server-rendered `<img>` during HTML parse, and its `load` event commonly
       fires **before** the Solid island hydrates and attaches `onLoad`. A script
       in the page's head (`HERO_PHOTO_BOOT_SCRIPT` in
       `src/components/hero-boot.ts`, only on a page with a hero photo) hears that
       event and sets `--hero-photo` and `data-hero-backdrop="loaded"`, so the fade
       starts when the photo is in and waits for no island. Hydration leaves both as
       they are. The island then comes to the same state: it
       holds a `ref` and, in `onSettled`, checks `img.complete && img.naturalWidth > 0`
       → marks it `loaded` immediately. `onLoad`/`onError` still cover the
       not-yet-loaded path.
    2. **Re-arm only on a real URL change.** The re-arm effect resets to
       `pending` (opacity 0) **only when the resolved backdrop `src` actually
       changes** (a re-upload, or a new `heroDisplay.blur` — the served version is
       derived from the key *and* the blur, so changing either moves the url). New
       invite data can carry the **same** url (props Astro reconciles, a
       browser-side retry); resetting on every `data()` change would leave a shown
       image stuck invisible, because an unchanged `<img src>` never re-fires
       `load`. On a genuine change a `queueMicrotask` re-runs the ref check to also
       catch an already-cached new src.
- `cire/invites/src/frames/<pack>/InvitePage.tsx` (`client:visible`) — the
  "details"/events section. Renders the per-request `theme`/`details`/
  `welcomeMessage` props threaded from the pack's `Document.astro`, and retries
  through the same primitive only when `inviteMissing` is set. Unlike the header
  it **maps** the response down to the three fields it renders. With no `slug`
  (e.g. unit tests) nothing is fetched. After the claim it also renders, from
  the claim response, the FAQ section under the events and the closing section
  under that.

Net effect: **invite customisation (hero image + theme) is read per request — no
site rebuild needed, no baked-in wedding slug, and one invite request per
render.** The `/api/claim` event/guest flow (`InvitePage`'s claim/RSVP logic) and
its animations are untouched.

### The footer's version

The footer ([`GuestFooter.astro`](../../cire/invites/src/components/GuestFooter.astro),
filling `@cire/ui`'s `site-footer.astro`)
prints the build's version on its own line under the legal row — "Version"
and the first seven characters of the commit the guest site was built from —
so a report from a guest's phone, or the owner's, names the build it came
from. Everything merged at or before that commit is in it. Its own line, not a
fourth item in the row, because the three legal links already fill a 320px
phone.

- **Where it comes from.** `PUBLIC_BUILD_SHA`, set to `github.sha` on the
  guest-site build step of `stack-cire-dev` (`deploy.yml`) and of
  `sites` (`production-release.yml`), and typed in
  `cire/invites/env.d.ts`. Astro inlines it like `PUBLIC_API_URL`, into the
  SSR Worker and the prerendered legal pages alike.
- **No stale build.** A `PUBLIC_*` variable is in turbo's `build.env` hash
  (`turbo.json`), so a new commit never replays an older `dist/` from the
  cache.
- **What it means per tier.** Dev builds on each push to `main` that touches
  the guest site; production builds `main` at release time, and only for a
  release that ships the guest site. So production's version is the commit of
  the release that last deployed it, not `main`'s head.
- **Without it** — a local build, the end-to-end suite's `astro dev` — the
  line reads "Version local", which the `cire-rsvp` flow checks.
- **The marketing site** prints its own the same way, from the same variable
  on its own build step (`MarketingFooter.astro`, [[cire-landing]]).
- **The host and vendor portals** print theirs as the last line of the account
  menu (`ProfileMenu.tsx` in each), from the same variable on each portal's
  build step in both workflows, typed in each portal's `src/env.d.ts`.

### Organiser links

Organiser-side links to the guest site put the wedding slug in the query string
of a fixed path:

- **Preview invite** (`cire/host/.../PreviewInviteButton.tsx`): opens
  `${CIRE_WEB_URL}/cire/invite?slug=<slug>&code=<host preview code>&envelope=1`.
  The slug comes back from the
  `POST /api/organiser/weddings/:weddingId/preview-code` response, which
  returns `{ publicId, slug }`. `envelope=1` is on every preview, with or
  without an envelope: it asks the guest site to play the wedding's stored
  envelope even though a code is in the address, which otherwise skips it.
  The guest site does not read it yet; once it does, it shows no envelope to
  a wedding without one, and none over a hero that is switched off or empty.
- **Copy invite message** (`cire/host/.../invite-message.ts`, used by
  `GuestTable` and `invite/InviteMessageCopy.tsx`): links to
  `${CIRE_WEB_URL}/cire/invite?slug=<slug>`. The slug is threaded
  `OrganiserApp → ModuleShell → GuestTable | InviteBuilder → buildInviteMessage`. Three lines
  — the host's line, that link, then `Your invitation code: <code>`. The label
  is composed around the code rather than written into the default prose, so a
  host who replaces line 1 still sends a code a first-time guest can place; the
  words match the guest site's own field (`Invitation code`), not the
  organiser-facing `Family Code` column. In Guests → Households the host's
  line comes from a `GET /invite` read made each time the table mounts, and
  "Copy message" stays disabled until that read settles: on a remount the cached
  rows paint at once, and a copy before the read lands would send the default
  line. In the builder the line is the saved one the builder already holds.
  An owner's or editor's copy marks the household sent
  (`POST …/families/:familyId/mark-shared`) through `lib/mark-shared.ts`, which
  also stamps the server's time on the household's cached guest rows when that
  list is fresh, so Households shows "Sent" after a remount. The request carries
  the code that was copied: the API answers 409 `code_changed` and marks nothing
  once the household has another. Both copy actions then say that the copied
  message won't open the invite, and read their list again for the new code. A
  viewer's or helper's copy marks nothing. A re-mint
  invalidates the cached guest and household rows, since every code in them has
  just stopped working.

**Cache discipline (why edits surface):** `GET /api/invite/:slug` is sent
`Cache-Control: no-store`, and the route's fetch and the islands' retry both
request it with `{ cache: "no-store" }`. The JSON hands out the version-busted
hero/story image URLs, so if it were itself cached (heuristically by the browser,
or at an edge) a guest's next load would read a stale body and the new hero/theme
would never appear — the exact "saved in settings but not on the invite" symptom. The image **bytes** at
`/api/invite/:slug/image/:slot` stay `immutable, max-age=1y` for the hero and
story; that's safe because every upload writes a fresh R2 key, and their URL's
`?v=` is a digest of that key. The gated closing image is kept for an hour.

The **theme** drives CSS custom properties (`--invite-accent`, `--invite-surface`,
`--invite-heading`, `--invite-body`) set on each section wrapper's inline `style`,
consumed by the section's elements via `var(--invite-*, <built-in-token>)`
fallbacks — so an unset (or validation-rejected) field resolves to the original
gold / surface / display token. `cire/invites/src/components/invite-theme.ts`
(`sectionThemeVars`, `fontStack`) builds the validated variable map (re-checking
colours + resolving the font key). The hero + story sections read the theme from
`InviteHeader`'s value; the "details"/events **and** "welcome" (code entry +
welcome banner) sections read it from `InvitePage`'s own (each is the route's
payload, or the island's browser-side retry when the route had none).

> **Scoped token bridge (`sectionTokenBridge`).** Section states (input focus
> border, button hover fill, event-card date lines) live in Tailwind
> pseudo-class utilities that inline styles can't reach, so instead of
> per-element `var(--invite-accent, …)` styles the section wrapper
> **re-points the scoped Tailwind tokens** at the validated variables:
> `--color-gold: var(--invite-accent, <gold literal>)`, plus `--color-gold-dim`
> (a `color-mix` at the original 0.35 alpha), `--color-surface`,
> `--font-display` and `--font-body`. Every gold/surface/font utility inside
> the wrapper — including hover/focus — then follows the organiser's pick, and
> an unset variable falls through to the literal built-in token (a var()
> self-reference would be a cycle, hence the literals).
> `sectionTokenBridge(theme, section)` in `invite-theme.ts` is the shared
> helper; it styles the **welcome** wrapper (`LoginSection`, which keeps its
> `transparent` background default), the **events/details** wrapper in
> `InvitePage` (this is what makes the details accent reach the `EventCard`
> buttons — previously only the section header was themed), and — via the
> `AnimatedModal.themeVars` prop — the event sheet, one dialog holding the
> details and the RSVP form, which paints outside any themed section wrapper
> and would otherwise stay on the built-in tokens.

> **Render-boundary resilience.** `sectionThemeVars` reads the section sub-object
> defensively (`theme[section]?` → fall back to the built-in tokens) and never
> throws on a truthy-but-partial theme. This matters because the "details" map
> styles the **events** section wrapper, so a throw here would crash the
> `InvitePage` island and make the whole events list vanish. A malformed/partial
> payload now degrades to the default section colours rather than taking events
> down — mirroring the organiser preview helper's `?? default` behaviour.

Which wedding's customisation the guest site renders is resolved **from the
request path** (`/<slug>`) at render time — see the guest-rendering section
above. There is no `PUBLIC_WEDDING_SLUG`: the build-time variable was removed
when the invite route became path-routed SSR, so one deployment serves every
wedding from its own link.

## Organiser UI

`cire/host/src/components/invite/` (2026-07-30 split — the former
1,650-line `InviteBuilder.tsx` is now a directory; the old
`components/InviteBuilder.tsx` path survives as a re-export so import sites
and tests are unchanged). `useAuth().authFetch` drives the organiser
endpoints; `@shared/toast` for feedback, `isAuthExpired` / `redirectToLogin` for
401 handling — same patterns as `ImportPanel`.

| File | Owns |
| --- | --- |
| `invite/InviteBuilder.tsx` | Orchestration: resource, draft store, save/upload/crop actions, layout, the view's cards, Content's section strip and the phone's place menu |
| `invite/model.ts` | Wire types, closed option sets, `COPY_CAPS` (client mirror of `InviteTextBody`), the `InviteDraft` shape + pure `textPayload`/`themePayload` builders |
| `invite/fields.tsx` | `TextField` / `TextAreaField` (live counters) / `ChoiceField` / `SliderField` (`aria-valuetext`) / `SectionCard` (`hidden` prop; `visibility` prop renders the "Show on the invite" switch, the reason line and a visually hidden `<output>` live region, and sets the fieldset's `data-state`) / `Disclosure` / `InstantBadge` |
| `invite/previews.tsx` | `HeroSample`+`HeroPreview` (crop-aware, desktop/phone toggle), `SectionSample`+`SectionPreview`, `DeviceToggle` |
| `invite/PreviewPane.tsx` | The composed whole-invite preview markup (exports `PreviewPaneProps`), and `PreviewColumn`, the sticky side pane that draws it at wide widths and measures its own room |
| `invite/NarrowPreview.tsx` | The SAME composed preview below the wide breakpoint, opened by the "Preview" button in the module's view bar with a wave from `@cire/waves`: the Gilded frame (`PreviewFrame`), or Distortion's second view (`?preview-wave=distortion`); the open and close states, focus and Escape. The Gilded wave loads through `lib/gilded-loader.ts`, one cached import for every screen that runs it; Distortion's import is here |
| `invite/DesignPicker.tsx` | Design radiogroup, roving tabindex, `aria-disabled` locked cards, thumbnails |
| `invite/EnvelopePicker.tsx` | Envelope radiogroup ("None", then the `@cire/envelope` catalog) under the design cards: the same card layout and roving tabindex, the premium lock, a stored choice shown switched off, and the notes on why guests would not see it |
| `invite/frame-layout.ts` | Per-pack structural signature the previews render (hero anchoring, copy alignment, code-entry panel, events rule) — drift-guarded against the catalog |
| `invite/ImageField.tsx` | Upload/crop/remove per slot, inline per-slot errors, the wait while a slot's upload runs (picker, crop and remove disabled, focus returned to the picker), remove confirm lives in the builder |
| `invite/write-tracker.ts` | Counts the writes in flight that answer the whole customisation (not the FAQ's), and reads the invite again after any that overlapped or whose answer was not a customisation |
| `invite/FaqEditor.tsx` | The FAQ list: add/edit/delete (each an immediate API call), drag and keyboard reorder through `@shared/sortable`, the coalesced order save, the pending flag for the unsaved guard |
| `invite/InviteMessageCopy.tsx` | The invite message's copy action, in Codes: its own `GET /households` read, the household picker, the composed-message preview, the copy and the mark-sent |
| `lib/mark-shared.ts` | `markHouseholdShared` — the mark-sent POST both copy actions share, with the code that was copied, and the patch to the cached guest rows |
| `lib/unsaved-guard.ts` | Cross-component dirty registry; `OrganiserApp.setRoute` confirms before SPA navigation, unless the guard `keeps` the next route (the builder keeps every Invite view of its wedding) |

**Structure: four views, one builder.** The Invite module's views are
**Template** (the design picker), **Style** (a global fieldset: two font
`<select>`s and the colour scheme visible; the five typography-option
`<select>`s — heading size/weight/style, body weight/style, all closed mirrors
of the `@cire/theme` enums — behind a "Fine-tune typography" disclosure),
**Content** and **Codes**. Content holds one card per guest-page section, in
the order guests scroll them, each owning everything about its section and
shown ONE AT A TIME: **Hero** (preview at the TOP of the card so the sliders
below act on something visible; image + two crops, title/subtitle, tone, and
the three hero-display sliders behind a "Hero display" disclosure), **Our
story**, **Welcome**, **Events**, **FAQ** and **Closing**. Codes holds the
copyable **Invite message** (not part of the guest page), with the owner's
code-style re-mint (`RemintPanel`) above it. Codes draws no guest-page preview, since
nothing there edits the page. `ModuleShell` mounts ONE builder
while the module is Invite and hands it `view`; a move between views is a
route change the builder's unsaved guard keeps, so the draft survives with no
prompt. All four views are an editor's (owners and editors); only the re-mint
is the owner's. Settings › Profile says which style new codes are made in, to every
role, on a card beside its form, and links an owner to Codes to change it (`HouseholdCodes.tsx`); the two
styles' words are in `lib/code-styles.ts`, for both. The E2E flow
`cire-checklist-holders` follows that link and re-mints a seeded wedding's two
households onto the simple style from Codes, after the warning that one household's code was sent, and checks in cire's database that both
codes changed and neither counts as sent
([`cire-checklist-holders.flow.ts`](../../tools/e2e/tests/flows/cire-checklist-holders.flow.ts)).

**The invite message copies a household's message.** Under the first-line
field sit a household picker, a preview of the composed message and a copy
button led by the copy glyph (`InviteMessageCopy`; [[component-library#`CopyGlyph` — the mark every copy action leads with]]),
so an organiser can send the message without leaving the Invite module:

- **Which households.** Read fresh from `GET /households` the first time Codes
  is shown in a builder mount, not from the households cache: a deactivation in
  Guests changes them, and the builder unmounts for it. The owner's re-mint sits
  above the message on Codes, where the builder stays mounted, so a re-mint
  reads them again (`RemintPanel`'s `onReminted` bumps `codesRevision`), and
  the rows are reconciled by household, so the pick and its option stay with
  the code updated. Only a household with a guest and a live code is
  offered. The block stays mounted after that first visit, so the pick survives
  a trip to another view.
- **No household chosen** (the default): the preview and the copy carry
  `[household code]` in place of the code, the button reads "Copy template",
  and nothing is marked sent. A first tap never marks a household the organiser
  did not pick.
- **Saved line only.** The preview follows the line being typed, but the copy
  sends the saved line and is `aria-disabled`, described by a note, while the
  two would give different text — `aria-disabled` rather than `disabled`, so
  the button keeps its tab stop and the note stays reachable. The comparison
  trims both and reads blank as the default, so a trailing space alone does
  not block it.
- **Roles.** The builder is editor-gated, so owners and editors copy, and either's
  copy marks the household sent. Selecting the preview selects the whole
  message, which is the way to copy it by hand when the clipboard refuses.

**The message points at the other place it comes from.** A household's
message has two homes: Invite → Codes, where its first line is written beside
a copy action and the code style that ends it (changed there by an owner, by
re-minting every code); and Guests → Households, with a copy action on every
row. Each carries one line naming the other (`InviteMessageLinks.tsx`), which
`ModuleShell` renders into a slot on `InviteBuilder` and `GuestTable`. A place
the reader's role cannot open — Codes for a viewer — is named as text with the
roles that can. Each place is an `<a href>` to its route, which `ModuleShell`
builds with `serializeRoute`, set in the sentence with `proseLinkClass`. A
plain left click calls `preventDefault` and goes through the shell's route
callback instead, because a hash change reaches `OrganiserApp` through
`onHashChange`, which skips the unsaved-changes check. A click with a modifier
key, or a middle click, is left to the browser: it opens the place in a new
tab, where there is no draft to guard. A link that crosses modules passes its
sub with the module (`onModule(module, sub)`), so the move is one route write
and never mounts the module's default view on the way. Focus moves to the new
view's heading, since the link that was clicked unmounts with the view it sat
in.

**The way between places is two glass strips in the module's view bar.** The
module's own strip (`SegmentedTabs` in `ModuleShell`) holds the four views with
their icons; under Content, the builder lends the bar (`ViewBar`) a second
strip of the six sections — `SegmentedTabs`, `semantics="tabs"`, label
"Invite sections", each tab `${id}-tab` controlling its section's card. Like
every strip it is manual activation: the arrows, Home and End move focus and
Enter, Space or a click chooses. It shares the views' row from a 58rem panel
and takes the bar's second row below that (`SAME_ROW_REM`). On the views' row
it stays mounted and `hidden` off Content, and fades and slides 6px as it comes
and goes (`section-track` in `global.css`: `@starting-style` and `display`
`allow-discrete`, on `--dur-base` and `--ease-out`); on the second row it mounts
under Content alone and the bar's height animation carries it. The Preview button
joins the bar's row, at 28px, while the composed pane cannot show
(`previewLayer() !== "wide"`, read in JS because the bar is outside
`@container/builder`). The builder's own sticky section bar is gone: the view
bar is already stuck under the top bar.

*Measured 2026-11-04 in Chromium — four labelled views 348px, six sections
471px, Preview 78px, 922px with the bar's gaps
(`cire/host/tests/components/GuestsStack.browser.test.tsx`, the tiers block, at
1280 and 1024).*

**On a phone, one pill.** Below a 30rem panel (`PHONE_REM`) both strips give
way to one button in the bar: a glass pill naming the place (a view, or under
Content the section) in the chosen choice's glass (`GLASS_FILL`) and
readable gold, beside a round glass chevron. It opens the shared accent menu
(`DropdownMenu`) with the strips' two tiers as two radio groups: the four
views (named "Views" for a screen reader), then Content's six sections under
the "Sections" eyebrow. On Content both carry a check; choosing a section moves
to Content on it, and Content comes back to the section left on. The
module's strip hides — `hidden`, kept in the document, so the panel's
`aria-labelledby` still resolves — only while the pill is mounted
(`ViewBar.replaceTabs`); the pill mounts with the loaded invite, so a builder
still loading, or one that failed, leaves the module's strip to leave by.

**A hidden section says so with an icon and words, not a fade.** Its tab, the
pill and its menu row lead with `HiddenSectionIcon` (lucide's `eye-off`,
`aria-hidden`, in the label's ink), and its name carries the state's words
(`SECTION_STATE_LABELS`: "Hero (hidden — empty)", "(hidden — switched off)"). The label keeps the idle
ink, so it reads at 4.5:1 (`@cire/ui` `segmented-tabs.browser.test.tsx`).
Only Content's six cards are tab panels (`SectionCard`'s `tabPanel`), and only
while the section strip is drawn: on a phone, with no strip, they are fieldsets
named by their legend, as the other views' cards always are.

**Sections stay MOUNTED — only visually hidden.** `SectionCard` (`fields.tsx`)
takes a `hidden` prop and applies it as the native HTML `hidden` attribute on
the `<fieldset>`, rather than the tab switch unmounting/remounting cards. This
matters for three things at once: the draft store and dirty-tracking are
builder-wide, not per-section, so nothing about them changes; every inline
preview (`HeroPreview`/`SectionPreview`) keeps updating live regardless of
which tab is active, so switching tabs never shows stale content; and it keeps
`InviteBuilder.dom.test.tsx` unchanged for the many tests that read fields across
several sections in one flow — `getByLabelText`/`getByText` don't filter on
the `hidden` attribute, so those pass untouched. `getByRole` DOES exclude
hidden elements from the accessibility tree, so tests reaching for a hidden
card's button/role move to it first (the `openSection("Hero")` test helper,
which picks the view and, under Content, the section).

**Two preview layers, one markup source — plus a third presentation of the
composed one.** Inline per-section previews (`SectionPreview`/`HeroPreview`)
render under each card on narrow layouts; at the builder's wide container
breakpoint they hide and a **sticky composed `PreviewPane`** takes over — the
whole guest page as one continuous column (hero → story → welcome → events →
closing) on its tone surfaces, with a desktop/phone frame toggle, so the tone
rhythm down the page is visible while editing. From 680px of its own width the
pane draws both devices side by side and hides the toggle; under that it draws
the one last chosen. CSS `zoom` sizes the miniature to its room, so its spacing
grows with its type. `PreviewColumn` reads that width outside the box the pane
scrolls in: read inside, a scrollbar could cross the line, change what is drawn
and go again. One preview is named "Invite preview"; a pair is "Invite preview,
desktop" and "Invite preview, phone". Both layers share
`HeroSample`/`SectionSample` and are styled with the SAME derived tokens the
guest consumes (`derivePalette` + `typographyVars` from `@cire/theme`,
resolved once in the `previewTokens` memo — and shared into `PaletteField`
via its `tokens`/`adjustments` props, so the whole builder derives exactly
once per colour-drag frame). A `ResizeObserver` on the builder container
picks which layer to mount (`previewLayer`: `narrow`, `wide` or `unknown`;
`unknown` mounts both), and each layer keeps its container-query classes as
the visual authority, so the two never show at once. The
`url("…")` sink both layers' crop rendering shares (`cropBackgroundStyle`,
lockstep organiser + guest copies) escapes its URL argument at the sink.
The hero preview is **crop-aware** (saved rectangles render via the
guest's background-fraction technique — the framing never lies) and the phone
frame uses the hero's phone rectangle, falling back to the desktop crop
exactly as the guest site does. Tone pickers render **as their surface**
(swatch buttons on the scoped tokens), not as text-only chips.

**The preview follows the DESIGN PACK too (2026-08-06).** It didn't, for as
long as there was more than one pack: colours, fonts and copy were exact and
the layout — the one thing a design pack actually *is* — was a fiction, so
switching Classic → Gala changed the radio card and nothing else in the
miniature. `invite/frame-layout.ts` now names each pack's structural signature
and `HeroSample`/`SectionSample` render it, in all three presentations at once
(inline cards, sticky pane, narrow preview):

| | `classic` | `gala` |
|---|---|---|
| Hero copy | centred in the frame | anchored bottom-left (editorial) |
| Section copy | centred column | left-aligned |
| Code entry | full-bleed band | narrow bordered panel, flush left |
| Events header | heading, then cards | heading closed by a hairline rule |

Every row traces to the pack's own markup — gala's hero is `items-start
justify-end` against classic's centred block, its columns are `text-left`
against classic's `text-center`, its claim panel is a `max-w-[400px]` bordered
card rather than a section band, its events header closes with a full-width
`<hr>`. It is deliberately a **sketch, not a second implementation**: the packs
in `cire/invites/src/frames/<id>/` own the real markup, and re-rendering it here at
miniature scale would be a copy to drift. What is described is the handful of
moves that read at 20rem wide and that an organiser is actually choosing
between. `frame-layout.test.ts` asserts every catalog id has an entry of its
own (a KEY-set assertion — comparing stringified shapes would fail the first
time two packs legitimately shared a signature, and a guard that fails for a
legitimate reason is a guard that gets deleted), and
`designLayout()` falls back to `DEFAULT_DESIGN_ID` for an id this build's
catalog doesn't carry — via `Object.hasOwn`, because a bare lookup resolves
PROTOTYPE keys, so `constructor`/`__proto__`/`toString` each returned something
truthy, the `??` never fired, and every field read `undefined`: a fourth,
unintended shape — the same fallback the guest registry's `resolveFrameId`
makes, so the two can't disagree about what an unknown id renders as. The pane
names the pack it is showing ("Gala design"), because the packs differ in
layout rather than colour: unlabelled, a re-shaped preview reads as a rendering
glitch instead of the design changing.

**The narrow preview: opened with a wave.** Below `@4xl/builder` there is no
room for the sticky side pane, and the inline per-section previews only ever
show the ACTIVE section. A "Preview" button in the module's view bar (hidden
once the sticky pane can show instead — the same 56rem threshold, measured by
the builder's `ResizeObserver`, so the two never both offer a way in; and on
Codes, which edits nothing on the guest page) opens the exact same
`PreviewPane` (`invite/NarrowPreview.tsx`), so there is still only one
composed markup source. The button and the wave share that one gate.

There are two waves (englishstreetventures/osn#2415, part of #1956), picked
by the page's `?preview-wave=` parameter, Gilded by default. Both live in
`@cire/waves` ([[component-library]] §cire's waves) and load with a dynamic import,
warmed when the pointer or focus reaches the button; an import that fails
opens the preview with no wave.

| | Gilded (default) | Distortion (`?preview-wave=distortion`) |
|---|---|---|
| Where the preview is | a frame fixed under the view bar, across the panel, to the window's foot, scrolling inside itself (`overscroll-behavior: contain`); portalled to `<body>`, because the shell's container boxes are the containing block of a fixed descendant | the wave's second view, in the form column's grid cell: the form column and the preview are its two views, as upstream lays them out |
| Mounted | only while open, so a closed preview takes no token writes | whenever the button can show; the column is built once and moves into the wave's first view and back, never rebuilt |
| The form | the builder `<section>` goes `inert` under the frame | the controller makes the hidden view `inert` and `aria-hidden` |
| The wave | a View Transition cut by a circle on the front, the gold on a canvas over it; never pictures the page | upstream's lens over a picture of the column, taken at idle and while focus is inside |
| The words | "Back to editing" at the hand-over | at the press, as upstream does |
| The page | does not scroll | scrolls to the column's top on opening, back where it was on closing |

Three states keep a frame under every wave: `wanted` (the button's choice),
`mounted` (the Gilded frame in the DOM, closed) and `revealed` (the wave's
target), so a wave never starts on a frame that is not there yet. Focus moves
to the preview itself, a region named "Live preview" that draws no heading of
its own (the pane's first line, "Live invite preview", names it), when it has
taken over, with the house ring drawn inside its edge after a key press, and
back to the button when the form has; Escape inside the preview, or on the button, goes
back; choosing a section or a view, or the builder turning wide, closes it at
once with no wave. The button carries no `aria-pressed`: its words say which
way it goes. `InviteBuilder.dom.test.tsx` opens and closes it in happy-dom, which
has no View Transitions, so it runs the fade; `@cire/waves`' browser tests and
the `cire-soft-shapes` E2E flow (`tools/e2e/tests/support/cire-preview-wave.ts`)
run the waves themselves.

`InviteBuilder.tsx` shares the `hero`/`story`/`welcome`/`events`/`closing`
slot values between the sticky `<aside>` and the narrow preview via five small
per-slot helpers (`heroPreviewProps(d)`, `storyPreviewProps()`, …), each
called at its own JSX prop position on BOTH consumers — e.g.
`hero={heroSlot()}` on both `<PreviewPane>` and `<PreviewView>` — so a change
to one slot's shape can't silently skip the other consumer. **Not** a single
function returning the whole `PreviewPaneProps` object spread with `{...}`
onto each consumer: Solid's compiler makes an individual JSX prop reactive by
wrapping its expression in a getter, so `hero={heroSlot()}` re-evaluates
every time `props.hero` is read inside a tracking scope. A spread of an
already-computed plain object has no such getter — the object is built once,
when the `<Show>` render-prop runs, and both presentations would freeze at
whatever the form looked like on first render.

**Mobile preview proportions (2026-07-30 fix).** `HeroSample`'s title used
`font-size: clamp(1.25rem, 6vw, 2rem)` — `vw` resolves against the real
browser viewport, which is correct for the guest site's actual full-bleed hero
but wrong for a preview: the organiser's screen is wide even when previewing
the "Phone" frame, so the title rendered pinned at the clamp's 2rem ceiling
regardless of how small the preview box (a 12rem phone toggle, a 10rem inline
card) actually was — badly out of proportion with everything else in the
frame. Fixed by making `HeroSample`'s own root the query container
(`class="@container"`, unnamed — no descendant needs to name it) and switching
the clamp to `9cqi`, so the title scales off the box it is actually rendered
into. `previews.dom.test.tsx` pins the new curve.

**Every preview sample follows the typography variables — none hardcodes a
look.** A sample that pins `font-light italic` in a class renders the same
whatever the organiser picks, so it doesn't merely fail to update: it
contradicts an explicit "Bold" / "Normal" pick made inches away. Each heading
sample therefore carries
`font-size: calc(<its clamp> * var(--invite-heading-scale, 1))`,
`font-weight: var(--invite-heading-weight, 300)` and
`font-style: var(--invite-heading-style, normal)` — the guest packs' literals
as fallbacks, so an un-set option renders exactly as before. The **body** pair
(`--invite-body-weight` / `--invite-body-style`) rides each sample's WRAPPER
beside `--font-body` and cascades to every line inside it, mirroring how
`global.css` applies it to the guest `<body>`; declaring it on the one body
line instead left the eyebrow and the mini event card on the pack default. This
applies to the third preview layer too — `PaletteField`'s "Colour scheme
preview", which sits directly under the Look card's typography controls and was
the one sample still hardcoded (fixed 2026-07-30).

The body pair is written as **Tailwind arbitrary properties**
(`[font-weight:var(--invite-body-weight,400)]`), the idiom the guest packs
already use for their heading elements, rather than as inline style. Heading
samples use inline style, because they resolve their values from `@cire/theme`
(below) and a class name cannot be built at runtime.

### The fallbacks are single-sourced too

`typographyVars` is the one place a **set** option resolves to a value. The
**un-set** state is the pack's own base look, written as each `var()` fallback,
and a consumer whose fallback differs shows "Default" wrongly. `@cire/theme`
names the fallbacks once, as `TYPOGRAPHY_FALLBACKS`, with
`typographyVar("headingWeight")` → `var(--invite-heading-weight, 300)` and
`headingSizeCss(base)` → `calc(<base> * var(--invite-heading-scale, 1))`, so a
pack keeps its own responsive curve and only the multiplier is shared.
`TYPOGRAPHY_VAR_NAMES` is the one spelling of the property names, and
`TYPOGRAPHY_VAR_KEYS` derives from it.

**Who can consume them, and who cannot.** The organiser's preview samples build
their declarations at runtime, so they call the helpers and hold no literal.
The guest site CANNOT: Tailwind generates CSS by scanning source **text**, so an
interpolated name produces no rule at all. Its stylesheet,
[global.css](../../cire/invites/src/styles/global.css), holds the literals: the
heading size, weight and slant once each, in the `invite-heading-*` utility, and
the body pair in the page's own rule. A frame gives a heading its size as
`invite-heading-[clamp(2rem,5vw,3rem)]`, which also caps it at 15% of the
screen's width. The organiser's class-based body previews hold their literals in
the class. `cire/theme/tests/typography-fallbacks.test.ts` holds every literal to
the canonical value. It fails on a fallback that disagrees, a reference that
omits its fallback (a bare `var()` renders at the CSS initial weight, not the
pack's 300), a variable no consumer references, or a frame whose headings do not
use the utility.

> **Testing note.** Resolving a value through a helper makes Solid treat that
> style object as computed, and it then applies those declarations via
> `setProperty` — where happy-dom discards a `var()` value for `font-weight`,
> `font-style` and `font-size`. Assertions therefore go through
> `tests/test-support/declared-style.ts`, which merges what Solid compiled into
> the template attribute with what it set at runtime. It is a test-environment
> limitation, not a browser one; do not reshape a component to work around it.

**One save, dirty-checked per half — and dirty state is REACTIVE.** The draft
lives in one `createStore` (`InviteDraft`); each half's serialised payload is
compared in a memo against the last server-acknowledged snapshot (a signal,
seeded on load, refreshed per successful PUT). That memo drives the sticky
save bar: the button **disables when clean**, a live **"Unsaved changes" /
"All changes saved"** indicator replaces the old click-to-find-out toast, and
a dirty draft is guarded against loss twice — `beforeunload` on tab
close/reload, and `lib/unsaved-guard` lets `OrganiserApp.setRoute`
`confirm()` before any in-app navigation unmounts the builder (browser
Back/Forward deliberately bypasses it). Each dirty half is **skipped when
unchanged**: a copy-only edit PUTs only `/invite/text`, a colour-only edit
only `/invite/theme`, and a no-op save is unreachable from the UI.
This keeps writes proportional to actual changes. On the server, a guest image
URL's `?v=` and its transform cache key carry a digest of the slot's R2 key,
and the hero's also carries `heroBlur` (the one theme field that alters the
served bytes), so a copy, colour or crop save changes neither and guests
download no image again (transforms are the metered resource, see the root
`[[free-tier-limits]]`). Image upload, image removal and a `heroBlur` change
also write the `images_updated_at` column, whose value no read uses. Dirty
parts run sequentially (text, then theme, then the section switches), mutating
the loaded data after each success — the API's three-endpoint split is an
implementation detail the organiser never sees.
(Before the restructure the builder had separate "Save copy" / "Save theme"
buttons with the hero sliders saved by the distant theme button — the source
of a "saved but didn't stick" class of confusion.) A text-half failure stops
before the theme PUT and shows that error; a later part's failure shows its own.
The builder is wrapped in a real `<form onSubmit>`, so Enter in any field
saves.

**Two persistence models, marked.** Text, theme and the section switches wait
for Save; images, crops, the design selection and the FAQ entries apply to the
LIVE invite immediately. Every
instant-apply control carries an "applies immediately" badge, image and FAQ-entry
**removal is confirm-gated** (the destructive, undo-less controls), and an
upload/remove failure surfaces **inside its own section card**
(`role="alert"` next to the control), not in the distant save bar — only save
failures live there. Copy fields enforce the server caps client-side
(`maxlength` + live counters from `COPY_CAPS`, kept in lockstep with
`InviteTextBody`), so the 300-char closing-note limit is a counter, not a 400.
**The FAQ editor inside a form.** The builder is one `<form>` whose submit saves
the invite, so Enter in the FAQ's question input would save the invite. The
entry form's container takes Enter from a single-line input, cancels it (which
stops the implicit submission) and saves the entry; Enter in the answer still
makes a new line. A half-typed entry, or a moved entry whose new order has not
saved yet, feeds the unsaved-changes guard and `beforeunload` (`faqPending`), but
not the save bar, which cannot save either.

**FAQ moves are saved together.** A move shows at once; one `PUT /invite/faqs/order`
with the whole list follows a 400ms pause after the last move, with one request
in flight at a time. The invite's write routes share a per-IP limit of 30 a
minute, and a keyboard walk moves a row once per key press, so a save per move
would run into it. A failed save puts back the last order the server
acknowledged, clears the move announcement, and says so in the card. Leaving the
builder inside the pause still sends the order.

A true draft→publish model that would unify the two persistence models needs
API/schema support — tracked as an open issue in `englishstreetventures/osn`, along
with an `updatedAt` concurrent-edit guard (the GET payload doesn't expose a
row version yet).

**Locked designs are perceivable.** A premium card the wedding cannot use
(below Crimson, with no `premium_templates` entitlement — see
[[cire-invite-designs]]) uses `aria-disabled` — never `disabled` — so it stays
in the accessibility tree: keyboard arrows land on it (announcing "Locked"),
Tab order keeps one stop, selection and click no-op, and the server enforces
the same rule regardless.

**The envelope picker sits under the design cards**, in the same Design card,
after a hairline and a heading, "Envelope". It is a radiogroup named "Invite
envelope": "None" first, the default, then each `@cire/envelope` catalog entry
(today the Wax seal). Each card is a design card's box with a neutral sketch
(an empty dashed frame for None; an envelope's outline, flap and a plain disc
where the seal sits), not the seal's art. A choice saves at once
(`PUT /invite/envelope`), like the design, with the toast "Envelope updated".

- **Shown only when the API has envelopes.** The picker renders when a
  `GET /invite` carries an `envelopeId` key; an older API sends none, and the
  builder hides it, as it does the FAQ.
- **Every envelope is premium, so it locks as a premium design does**:
  `aria-disabled`, "Locked", focus lands on it and choosing does not follow.
  The lock reads `envelopeEntitled` from `GET /invite`, not the wedding list's
  `entitlements` the design cards read. Both come from the same rule
  (`mayUsePremiumTemplates`), but after an upgrade in the same session they can
  disagree until the builder mounts again; the server enforces both. The
  write answers carry no `envelopeEntitled`, so the builder keeps it, and the
  "has envelopes" flag, apart from the customisation it replaces on each
  write, and sets both on every read.
- **A stored envelope the wedding may not use stays checked**, says
  "Locked" and "Switched off", and a note says guests open the invite without
  it. "None" still saves.
- **A save answered 403 `premium_envelope`** locks the card at once, so the
  next click does not fail the same way. Any other refusal leaves the choice
  where it was, with the toast "Could not update the envelope".
- **Hero notes.** While an envelope is chosen and allowed, a note says why
  guests would not see it over the hero as it stands on screen, unsaved
  changes included: switched off ("Turn the hero on to show it") or empty
  ("Add a title, a subtitle or an image to the hero to show it"). Guests are
  never shown an envelope over a hero that is not in the `shown` state.
- **Its standing note** says who sees the envelope: each guest once, in
  Chrome on Android or a computer; other browsers, and devices set to reduce
  motion, show the invite without it ([[cire-envelope]]).

`InviteBuilder.envelope.dom.test.tsx` holds the refusals (the hidden picker, the
lock by click and by every key, the switched-off card, the in-flight save, the
403, another refusal, an expired session). The `cire-checklist-holders` E2E
flow picks the Wax seal, reloads to see it held, reads the hero notes, and sets
None again with Home, on a Gold wedding holding a comped `premium_templates`
row.
Per-section **"Reset section"** actions revert a card's saveable fields to
defaults as a draft change (nothing saved until the save bar says so).

The five scheme seeds use the popover pickers (`PaletteField.tsx` over
`ColorPicker.tsx`: UI SDK's saturation and brightness area, a full-spectrum hue
slider and a labelled hex field, see [[ui-sdk-pilot]]) each with a "Use default"
clear (null ⇒ built-in token). The picker only emits a full `#RRGGBB`, in
capitals — never partial input, and never mid-typing — so the UI can never
submit a colour the server allow-list would reject.

**The hex field is a plain `<input>`, deliberately not UI SDK's
`ColorPickerInput`.** Nothing shorter than six digits is ever a decision: en
route to `#D4AF37` the partial `#D4A` is valid 3-digit shorthand, and committing
it expands to `#DD44AA` and yanks the swatch, preview and trigger to a colour
nobody chose. `ColorPickerInput` reads any CSS colour on Enter or blur and puts
the field back when it cannot, so it would commit that expansion and, for
anything else, revert without a word. Owning the input means owning the rule:
`onHexBlur` re-prints a committed hex in canonical form and restores the last
committed colour for anything incomplete, saying which colour it kept, so
leaving a half-typed entry never invents a colour. The cost is that 3-digit
shorthand stays unexpanded; that is the deliberate trade, since every full hex
passes through its own three-digit prefix on the way in.

`ColorPicker.tsx` reads every value through the shared parser (`@cire/theme`'s `parseColor`, which reads `oklch()`, the form every derived token and preset seed uses) and hands UI SDK's picker ([[ui-sdk-pilot]]) only the `#RRGGBB` it resolves to, so the trigger, the Hex field and `onChange` carry one hex form. A value the parser cannot read shows the caller's fallback, and without one the default gold. A discarded entry sets `aria-invalid` and announces the colour that was kept.

**Hero phone crop (migration `0046`).** The hero is the one full-bleed image
rendered at both wide-desktop and tall-phone aspects, so a single rectangle
can't frame both — subjects framed to the side of a wide crop fell outside the
tall centre-cover window on mobile. The hero therefore carries **two**
rectangles: the existing `hero_image_crop` governs the guest packs' `md:`
breakpoint and up, and `hero_image_crop_mobile` (same JSON shape, hero-only)
governs narrower viewports, **falling back to the desktop rectangle when
unset** so every pre-0046 invite renders unchanged. Saves go through the same
`PUT …/invite/image/hero/crop` route with an optional `screen: "desktop" |
"mobile"` body field (default `desktop`; `mobile` on any other slot or the
event crop route is a 400). Guest-side the packs render one focal cover layer
per breakpoint (`heroCropLayers` + `heroImgFadeClass` in
`cire/invites/src/components/image-crop.ts`); builder-side the hero `ImageField`
gains a "Phone crop" button opening the same modal on a tall `hero-mobile`
9∶16 default aspect, plus a phone-shaped WYSIWYG thumbnail. Upload/remove of
the hero image resets **both** rectangles.

**Crop editor.** Per-slot "Crop" opens `ImageCropModal.tsx` (cropperjs **v2**
web components wrapped by the `Cropper` class). Two v1→v2 behaviour gaps are
compensated in the modal — v2's `initial-coverage` covers the **canvas**, not
the displayed image, and v2 dropped v1's built-in containment of the crop box
within the image. The modal therefore fits the opening selection to the
displayed image itself (`fitAspectBox` in `lib/image-crop.ts`, honouring the
active aspect preset), vetoes out-of-image drags/resizes through the
selection's cancellable `change` event, refits within the image on preset
switches, and re-seeds a saved crop to its exact stored rectangle (NaN
per-change ratio, so the preset lock never "cover"-adjusts it). Save stores the
box as resolution-independent 0..1 fractions of the image, plus the image's
natural dimensions. The selection is `precise`: a box rounded to whole pixels
would drift from the saved rectangle on a small stage.

**The modal places the image itself** (`fitImage`): whole and centred in the
stage, worked out from the stage's laid-out size. cropperjs centres it too, by a
distance it measures on screen, which comes up short while the dialog is still
scaling open. The stage is never shorter than `min-h-25`, 100px at the default
text size, because cropperjs's canvas is at least 100px tall; in a shorter window
the dialog scrolls. When the stage changes size, as when a phone turns, a
`ResizeObserver` fits the image again and puts the box back over the same part of
it, so what Save stores does not change. That fit drops any zoom. A change during
a drag waits until the drag ends.

**Save stores only the part of the box that is on the image** (`boxOnImage`). A
zoom moves the image under a box that stays put, so the box can end up past an
edge, or off the image. Save then stores the overlap, and with no overlap it
stores nothing and asks the host to move the box onto the image. A box wholly off
the image gets a fresh one in the chosen shape when the stage changes width; a
change of height alone, which the notice itself causes, leaves it where it is.

**The crop box takes the focus** and answers the keyboard itself (`answerKeys`,
with the sums in `lib/image-crop.ts`):

| Key | What it does |
|---|---|
| Arrow | moves the box 5px |
| Shift and an arrow | moves the box's right side (left and right) or bottom side (up and down) 5px, keeping a chosen shape |
| `+` or `=`, `-` or `_` | zooms the image a tenth in or out under the box, from the whole image to five times that |

A key stops the box exactly on the image's edge, shrinks no side under 24px
(`MIN_BOX_SIDE`), and pans a zoomed image so the box stays on the stage. A resize
also stops at the stage's width and height. With Control, Alt or Command held the
key is the browser's. cropperjs's own `keyboard` mode stays off: it listens on the
whole document wherever the focus is, has no key to resize, and Delete clears the
box.

A left click, a tap or a drag anywhere on the stage gives the box the focus too,
so the arrows work next. cropperjs cancels the `pointerdown` that would do it,
so the modal calls `focus()`. The ring and, on a touch screen, the line that
names the keys wait for a key: the ring hangs on the box's `data-keys`
attribute, since after a scripted focus `:focus-visible` matches at once
whenever the element focused before it was ringed.

The box is a `role="application"` named "Crop box", so a screen reader passes
the arrows through, and it is described by the line that names the keys. A
status line says where the box stands, in whole percents of the image, 400ms
after the keys come up or the box takes focus, unless a left click, a tap or a
drag gave it, and nothing while a key is held. It empties, and says nothing,
when a pointer, the wheel or a new stage size changes the crop, or the focus
leaves. The line that names the keys shows wherever the device has a fine
pointer (`any-pointer: fine`), and on a touch screen from the moment a keyboard
reaches the box, where it takes its room from the stage and leaves a zoomed
image zoomed. The key that brings the line acts on the stage as the line leaves
it. The box's focus ring is in `cire/host/DESIGN.md` §4, Focus.

**A crop names its photo.** The dialog keeps the photo it opened on, whatever is
read behind it, and the save sends that photo's `v` (`createCropSession` and
`imageVersionOf` in `lib/crop-save.ts`; the event form's photo field uses them
too). On a 409 `image_changed` the dialog closes, the builder reads the invite
again, and the image's field says "Someone changed this photo while you were
cropping it, so nothing was saved." The words come after the dialog has closed,
since a live region behind an open modal is not read out, and go when the dialog
opens again or a picture is chosen or removed. The words and the picker are
scrolled clear of the save bar (`showPhotoChanged`), and with the photo gone,
focus goes to the picker. Text the host has typed stays.

**A crop changes no stored image.** The guest page applies it in CSS, and the
image routes resize a picture (`IMAGE_VARIANTS`) and never crop it. The editor's
text says so, and says per slot what the invite does with the frame:

| Slot | What the invite does |
|---|---|
| `hero`, `hero-mobile` | covers the screen and keeps the frame's middle in view (`heroCropBackgroundStyle`), so more can show around the frame, or less of it. A shared link's preview image is the whole photo (`linkPreviewTags`) |
| `story`, `event` | shows the frame at its own shape. The event card (`max-h-80`) and the classic story (`max-h-105`) cap the height, which trims the frame's top or bottom |
| `footer`, the closing image | shows the frame, all of it |

The veto runs on every pointer move of a drag, so it checks the box against
image bounds the modal already holds and never measures the layout. It refuses a
move that takes the box past an edge, or further past one it is already over, so a
box that a zoom left outside can be dragged back. The bounds are worked out from
the picture's natural size and the `<cropper-image>` transform matrix (cropperjs
lays the image out at the canvas origin and moves it only by that matrix), and
recomputed on each `transform` event: every pan, zoom and fit.
The selection opens, or a saved crop reopens, from a `load` listener that runs
after cropperjs's own and fits the image first. The image is not `rotatable` — a
saved crop carries no rotation — so a pinch zooms without tilting.
[`ImageCropModal.browser.test.tsx`](../../cire/host/tests/components/ImageCropModal.browser.test.tsx)
drives all of it with real input ([[browser-tests#Current coverage]]).

The modal's `<img>` **carries no `crossOrigin`**. The editor only reads element
geometry and `naturalWidth`/`naturalHeight`, never canvas pixels, so a no-cors
image is all it needs, and cropperjs copies `crossorigin` onto its own
`<cropper-image>` only when the source `<img>` has it. The image URLs it loads
are served `Cache-Control: public, max-age=31536000, immutable` (`private,
max-age=3600` for the closing image) with `Vary: Accept, Origin` — `imageResponseHeaders` in
`cire/api/src/services/invite-image-transform.ts`, on the Cache API hit path as
well. The dashboard thumbnail loads the same URL as a plain no-cors `<img>`
first, and a no-cors request sends no `Origin`, so `Vary: Origin` stops the
browser from answering a CORS-mode request with that cached copy: it goes back
to the network instead of failing the CORS check. Adding `crossOrigin` would
therefore work for the allowlisted portal origin, but it costs a second fetch on
every switch of mode, and an anonymous CORS load sends no cookie — the portal
links the closing image at the organiser image route, which answers 401 without
the organiser session. A future
feature that needs pixels (e.g. client-side export via `$toCanvas`) needs a
CORS-mode load; the API echoes `Access-Control-Allow-Origin` only for origins on
its allowlist.

**Live theme preview.** Every preview surface updates **instantly** as the
organiser edits — colour, font, typography option or copy — so they SEE the
effect before saving (originally a change only showed on the guest URL after a
save). There is no organiser-side theme mirror any more: `previewTokens` in
`InviteBuilder.tsx` calls the SAME `derivePalette` + `fontStack` +
`typographyVars` from `@cire/theme` that the guest root vars are built from
(`paletteRootVars` in `cire/invites/src/components/invite-theme.ts`), so the preview
cannot disagree with what a guest sees. The one map is derived once per frame
and threaded to all three layers — the inline `SectionPreview`/`HeroPreview`
cards, the composed `PreviewPane`, and `PaletteField`'s scheme sample (via its
`tokens` / `adjustments` props). What each sample must keep in lockstep is not a
copy of the mapping but the **consumption**: the `var(--invite-*, <pack
literal>)` declarations above.

## Observability

cire/api uses `@shared/observability` (workerd-safe subpaths) — see
`[[cire-workerd]]`. The invite-builder surface is instrumented with spans, the
redacting logger, and metrics:

- **Spans**: `cire.invite.{getForWeddingId,getForSlug,sessionOwnsWedding,
  imageKeyForSlug,upsertText,upsertTheme,setDesign,setEnvelope,setVisibility,setImage,
  removeImage,setCrop}` +
  `cire.invite.{storeAsset,fetchAsset,deleteAsset}` +
  `cire.invite.faq.{list,listForGuests,create,update,remove,reorder}` (the
  guests' read runs inside `cire.claim.buildResponse`).
- **Logs**: `Effect.logInfo` on save / upload / remove (FAQ writes log
  `invite faq saved` with the action, never the question or answer); `Effect.logWarning` on
  best-effort image cleanup failure; `Effect.logError` on every storage / DB
  defect path before returning the generic error body. All runs go through
  `runCire` so annotations are redaction-scrubbed. No `console.*`. No PII in
  logs (only `weddingId`).
- **Metrics**: `cire.invite.saved`, `cire.invite.asset.uploaded`, the
  `cire.invite.faq.write` counter (`action`: create / update / remove / reorder;
  `result`: ok / limit_reached / not_found), and the
  `cire.invite.asset.size` histogram (bytes), defined in
  `cire/api/src/metrics.ts`. No-op until a workerd exporter is wired (see
  `[[cire-workerd]]` → Deferred).

## Compliance

Uploaded images are personal data (wedding photos) and inherit the existing cire
retention gap. Tracked alongside the other cire entries — see
`gh issue list --repo englishstreetventures/osn --label product:cire`.

The FAQ entries are organiser-written free text that may name people or places
(a venue address, who to call on the day). They live in `wedding_faqs`, go with
the wedding (`ON DELETE CASCADE`), and reach guests only through the claim
response; `wiki/compliance/data-map.md` and `wiki/compliance/retention.md` carry
the row.
