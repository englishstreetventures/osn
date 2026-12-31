---
title: Cire Landing
description: Marketing site for the apex cireweddings.com — static Astro brochure for the cire wedding-invite product
tags: [app, weddings, marketing]
status: active
packages:
  - "@cire/landing"
related:
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[production-deploy]]"
  - "[[free-tier-limits]]"
  - "[[dev-environment]]"
  - "[[cire-consent]]"
  - "[[cire-plus-ones]]"
  - "[[testing-patterns]]"
  - "[[cire-entitlements]]"
  - "[[cire-upgrades]]"
  - "[[cire-organiser]]"
last-reviewed: 2026-12-31
---

# Cire Landing

`@cire/landing` (`cire/landing`, dev port **4323**) is the **marketing site** for
Cire — the page a prospective couple lands on at the apex `cireweddings.com`. It
is a separate concern from the per-wedding guest invites (`cire/invites`) and the
organiser portal (`cire/host`), and is built and deployed as its own
package.

## Why a separate package

Three clean concerns, three packages, mapping onto the end-state domains:

| Surface | Package | End-state host |
|---|---|---|
| Marketing | `@cire/landing` | apex `cireweddings.com` |
| Invites (guest) | `@cire/invites` | `invite.cireweddings.com` |
| Organiser portal | `@cire/host` | `host.cireweddings.com` |

A marketing page should be **fully static** (best SEO + speed, no per-request
work). The guest site is per-request SSR (it resolves which wedding to render
from the path), so putting the brochure inside it would push a static page
through the SSR invite Worker and complicate the bare-domain redirect. Separate
packages deploy and scale on their own.

## Stack + brand parity

Mirrors `cire/host`: **static Astro + SolidJS islands + Tailwind v4**
(`output: "static"`, no Cloudflare adapter), served as static assets by its
site Worker. **Motion is CSS alone**: transitions and one
keyframe animation on cire's motion ladder ([[#Corners, labels and motion]]),
no motion library. `motion` and `three` are not
dependencies, and the bundle guard's threshold (`scripts/bundle-size-budgets.txt`)
is the measured build, with no headroom, so adding either trips the
guard's over-budget warning ([[bundle-size-guards]]). The reduced-motion block in `src/styles/global.css` snaps every
transition and animation off; the demo sheet's `Modal` (`@shared/ui`) checks the
same media query itself. `html` sets `color-scheme: dark`, so the browser's own
controls and scrollbars match the one dark palette, and `scroll-padding-top:
5rem`, so an in-page link or a focused control lands below the fixed masthead.

**The page follows the browser's text size.** `html` is `font-size: 100%`, 16px
by default, and the sections' breakpoints are in rem, so a visitor with larger
text gets the narrow layout on a wider screen instead of a squeezed wide one. These rules
hold the page inside a 320px screen at twice the default size:

- a display heading takes the smaller of its own size and 15% of the screen's
  width (`min(clamp(…), 15vw)`), which no screen of 320px or more reaches at the
  default size;
- a phone drawing is never wider than the screen less 3rem (`--phone-w`);
- a query at `15rem` takes padding off the calls to action, the plans, the demo
  and the journey's dashboard. No phone meets it at the default size: it is a
  320 or 390px screen with its text at 200%;
- the journey's frames and tables are `auto-fit` grids whose cells drop to a
  new row, and its tally is a wrapping row whose cells grow to hold their
  figure;
- the demo's reply sheet wraps its two buttons, and in a window narrower than
  20rem the row that holds them scrolls with the form.

**Macrostructure: "The invitation is the page"** (owner, 2026-10-29). The first
screen is a finished invitation, and the page sells the product by showing it
from both sides: what a guest holds, and what the couple run it from. Display
headings are **roman** (`.display` in `global.css`): italic stays on the
footer's "Cire" sign-off, the seal's monogram and inside running body copy only.
The whole page uses one eyebrow, the hero's: "Digital wedding invitations" is the
first screen's only line saying what Cire makes, since the heading and the lede
never say "wedding". "See it live" carries none, because its lede and the demo's
frame already say the invitation is live (`cire/host/DESIGN.md` §3, "An eyebrow
over a heading says what the screen does not"). No visible copy uses the
em-dash or the word "premium" (Classic, Gala and Atelier are free;
`tools/e2e/tests/flows/cire-landing-home.flow.ts` checks both over every text
node, hidden states included).

**Brand parity is deliberate**: `src/styles/global.css` keeps
the `@theme` token block **byte-identical** to `cire/invites/src/styles/global.css`
(deep-green oklch palette, gold accent, Cormorant Garamond display + Lato body)
and self-hosts the same faces (the guest site keeps its latin-ext ones in
`faces-latin-ext.css`). A visitor sees on the marketing page exactly
what their guests will see when they open the invite, so the site sells the
product by *being* a piece of it. **If you change a brand token in one, change it
in the other.**

## Corners, labels and motion

The page paints the corner roles of the four cire apps, at the same values
(`cire/host/DESIGN.md` §4), and carries the same motion ladder;
`cire/vendor/tests/styles/tokens.test.ts` reads this site's
`src/styles/global.css` and fails if a role, a step or a line of the ladder
differs. It loads no `@shared/toast`, so it sets no `--toast-radius`. Its base
layer carries the portals' checkbox rule — an unchecked native checkbox or
radio has no fill and a strong hairline edge, a checked one stays the
browser's own (`cire/host/DESIGN.md` §4, Checkboxes and radios) — plus a
`--ui-focus` ring on both and on a disclosure's `<summary>` (the FAQ's
questions), since the page has no ring of its own: 2px, set 2px off, never
animated, and no corner of its own. No native box
renders on the page today; the demo's dietary choices are `@cire/ui` chips.

| What | Corner | Label | Motion |
|---|---|---|---|
| The CTAs, `.cta-primary` and `.cta-ghost` (`Hero.astro`, `Pricing.astro`, `FinalCta.astro`) | a pill, `var(--ui-radius-control)`, with `0.95rem 2.25rem` padding so the label keeps a flat edge before each round end | sentence case, normal tracking, weight 500 (Lato loads 300, 400 and 700, so it draws the 400 face) at `--ui-text-base`, the size of `Button` `lg` | colour, fill and border on `--dur-fast`; the press's `transform` too |
| The hero's chips (`Hero.astro`, `.chips`) | the track and each chip a pill, `var(--ui-radius-pill)`, as `SegmentedTabs` draws its track and choices | sentence case at normal tracking, as a segmented strip's choices | colour, ground and inner edge on `--dur-fast` |
| The journey's tabs and plan badge (`Journey.astro`, `.tab`, `.panel__tier`) | the tabs none: a 2px gold underline marks the chosen one; the "Included in Gold" badge a pill, `var(--ui-radius-pill)` | the tabs small caps, a tab row as the privacy row is; the badge small caps at `--ui-tracking-wider`, as `Chip`'s caps | the tabs' colour and underline on `--dur-fast` |
| The plan cards (`Pricing.astro`, `.plan`) | 16px, `var(--ui-radius-lg)`, a card set on the page | — | — |
| The closing field (`FinalCta.astro`, `.claim__input`) | the 14px field corner, `var(--ui-radius-field)`, as the guest site's ink field | — | its edge on `--dur-fast` |
| The product drawings (`components/mock/`, the journey's dashboard, the closing thread) | their own, drawn at the phone's scale in `--screen-u` or as the portal draws its 10px module card; a round end `var(--ui-radius-pill)` | their own ([[#Product views]]) | — |
| The masthead link, `.site-nav__cta` (`SiteNav.astro`) | none: an underlined link with no box, which a corner would curl | sentence case at 0.875rem, the footer links' size, no medium weight | `--dur-fast`; the masthead's scrolled wash on `--dur-slow` |
| The photo (`Figure.astro`) | the 14px field corner, as a framed picture takes; the credit badge 6px, a text badge set in from the frame | the credit sentence case at `--ui-text-xs`, normal tracking | the credit's fade on `--dur-fast` |
| The demo invitation (`DemoRsvp.tsx`) | its frame and its two event cards 16px, as the guest event card is; the preview notice and member fieldset 6px, as in the guest sheet; Attending / Not attending pills, `@cire/ui` `Button` `choice` at the 44px floor as on the guest sheet — the chosen one with a 2px gold ring, side by side above 16rem and stacked below | sentence case | the pair on `--dur-base`, the field on `--dur-fast` |
| Legal pages (`LegalPage.astro`, rendering `@cire/ui`'s `legal-layout.astro`) | the draft banner 6px, a notice; an inline placeholder none: the mono face and the readable gold mark it, with no wash and no corner | "← Back to Cire" sentence case; the privacy tab row small caps (§Privacy pages) | the back link's colour on `--dur-fast` |
| Focus rings (`SiteNav.astro`, `PrivacyNav.astro`, and `@cire/ui`'s footer and legal layout) | `var(--radius-hair)`, 2px, set 3px off; a CTA's ring sets none and follows the pill; the FAQ's question takes the base layer's ring (below) | — | — |

Kept in small caps: the hero's eyebrow, the demo's frame label ("A live Cire
invitation") and its "Together with their families", the tab rows of the
privacy pages and the journey, the journey's plan badge, the draft banner's
"Draft" and the "Anything else" field label. The demo's sheet carries no
eyebrow: its title is the event's name, as the guest sheet's is, with
"Respond," for screen readers alone, and its confirmation is "That's the
feeling." on its own. The eyebrows are `@cire/ui`'s (`eyebrowClass` on the
hero, `Eyebrow` in the demo), at the one letter-spacing every cire label uses
(0.16em); the page keeps no eyebrow rule of its own. The footer's links are link labels, so
sentence case: "Privacy notice", "Terms", "Refunds". The page's
own choreography keeps literal timings longer than `--dur-slow`: the scroll
reveal (`[data-reveal]`, 0.7s), the hero's fan of phones (`fan-open`, 0.9s)
and the cross-fades of the hero's screens and the journey's panels (0.45s),
all on `var(--ease-out)`.

## Page structure (`src/pages/index.astro`)

`SiteNav`, then one `<main>` holding the sections below, then `MarketingFooter`.
Each section is a component under `components/sections/`; the drawings of the
product are under `components/mock/` ([[#Product views]]).

| # | Section (id) | Component | What it does |
|---|---|---|---|
| 1 | Hero (`#hero`) | `Hero.astro` | Eyebrow, the h1 "Invitations worthy of the moment", a 16-word subhead, "Create your invitation" and "See a live invite". Under them a fan of five phones: the middle one is the sample wedding's invitation, the four around it dashed "?" silhouettes. Four chips switch the middle phone between **Sealed**, **Opened**, **RSVP** and **On the day** |
| 2 | See it live (`#see-it-live`) | `SeeItLive.astro` + `demo/DemoRsvp.tsx` | The working no-op RSVP ([[#Interactive no-op RSVP demo]]). `client:visible` |
| 3 | Journey (`#journey`) | `Journey.astro` | Five tabs (Invite, RSVP, Seating, On the day, Gifts); each shows the guest's phone beside the couple's dashboard. Seating, On the day and Gifts carry "Included in Gold" |
| 4 | Pricing (`#pricing`) | `Pricing.astro` | The three plans ([[#Pricing]]) |
| 5 | Craft / trust | `Craft.astro` | Privacy-first, guests need no account, your data is yours. The site's one photograph |
| 6 | Testimonials | `Testimonials.astro` | **Designed but hidden** behind `SHOW_TESTIMONIALS = false`; renders nothing until there are real, permissioned quotes. We don't fabricate social proof |
| 7 | FAQ (`#faq`) | `Faq.astro` | `@cire/ui`'s `Disclosure` in its rule tone, which Astro renders to static HTML with no island: a native `<details>` that works with zero JS. Its cost answer is built from `src/lib/plans.ts`, so it gives each plan's price and guest cap as the cards do |
| 8 | Closing (`#cta`) | `FinalCta.astro` | The one-to-one message a guest receives (the portal's three-line message, its link and the household's code) and the "Your names" field ([[#The claim field]]) |

Every organiser link (nav, hero, the three plans, the closing field, the
footer) points at `ORGANISER_URL` and reads "Create your invitation", or "Create
an invitation" in the footer. The footer's section links go to `/#journey`,
`/#pricing` and `/#faq`.

The footer (`MarketingFooter.astro`, filling `@cire/ui`'s `site-footer.astro`,
the one the guest site ends on too) is one centred stack: the italic "Cire"
sign-off and "Invitations worthy of the moment.", a gold rule, the section
links, the legal row (`/privacy/`, `/terms/`, `/refunds/`; the legal pages are
review drafts), "© 2026 Cire. Made with care." and the build's version — the
first seven characters of `PUBLIC_BUILD_SHA`, which the deploy workflows set to
the commit, or "local" for a build without it. Every link keeps the word's size
and takes a 44px hit area laid over it.

A minimal fixed masthead (`SiteNav.astro`) — the brand's monogram and lettering,
in the site's gold, and the one primary CTA — sits over the hero and gains a
hairline + blurred wash once scrolled (toggled by an `IntersectionObserver`
sentinel, no per-frame scroll handler). The monogram is 2.75rem high and the
lettering 1.625rem, 0.3125rem apart, the brand sheet's own spacing. Both show at
every screen wider than 288px; a row of 15rem or less, as a phone with its text at
200% has, draws the monogram alone and sets the action on closer lines, so the action stays on the screen. The drawings are `@cire/ui`'s brand files, set inline with
`set:html` and `aria-hidden`; their link is named "Cire Weddings", the words they
draw. The `cire-landing-home` flow holds the marks' heights and gold, and the
row at 390 and 320px. `public/favicon.svg` is written by
`bun run --cwd cire/invites favicon`, never by hand, and `public/_headers` caches
it for a day. How to replace the artwork is in [[component-library]], under
cire's `Wordmark`.

`BaseLayout.astro` preloads the three font files the first screen draws: roman
Cormorant for the heading, and Lato at 300 and 400. Italic Cormorant, whose one
reader there is the seal's "A&S", and Lato 700 load when the page asks for them.
`LegalPage.astro`, under the terms, the refunds and the privacy pages, preloads
roman Cormorant and Lato at 400 and 700, the weights their first screens draw.

### Chips and tabs without script

The hero's chips and the journey's tabs are native radios in a `<fieldset>`
with a visually hidden `<legend>` ("Show the invitation", "Choose a step").
The radios come first in the fieldset, so CSS sibling selectors do the work:
`#hs-opened:checked ~ .stage [data-state='opened']` shows a screen and
`#hs-opened:focus-visible ~ .chips [for='hs-opened']` draws the 2px gold focus
ring, offset 4px, on its chip. No island and no `:has()`, which Firefox 114–120
on the browser floor lacks. They switch with JavaScript off, and the arrow keys
move between them as between any radios.

- **A fieldset, not `role="radiogroup"`.** The group has to hold the phones as
  well as the radios, so the radios can sit before them, and a radiogroup may
  own only radios.
- **The hidden radios sit where their labels are** (the chips' row, the tab
  bar). Clicking a label focuses its radio, and the browser scrolls a focused
  element into view; a radio parked elsewhere would jump the page.
- **All states share one grid cell**, so switching never moves the page.
  Inactive ones are `opacity: 0; visibility: hidden`; the change is a 0.45s
  opacity and 0.5rem rise, and `transition: none` under reduced motion.
- **In a contrast theme**, which drops the gold and paints a transparent line
  like any other, the chosen chip has a 1px outline and the chosen tab alone has
  the 2px line. With focus the chip's outline is a 5px double at -1px, the
  chosen edge and the ring together, as a `Button`'s is
  ([[component-library]], §cire's `Button`). A tab's word stays in
  its place as the line comes and goes, since padding stands in for it.
- **Chips are at least 44px tall**, and at 390px the four fit on one row.
- **The journey's tabs wrap.** They stand on one row at 390px and on two at
  320px, and take more rows as the text grows. A strip that scrolled would hide
  the last tabs, and with no script the arrow keys could choose a tab that is out
  of sight. The radios sit over the first row; in a window narrower than 24rem
  each carries a `scroll-margin-bottom` as tall as five rows, so focus brings
  its tab onto the screen whichever row it is on.

## Product views

The page shows the product as drawings in landing tokens, never screenshots: a
drawing cannot drift from the brand when the portal's own look changes, and it
carries only synthetic data.

- **The sample wedding.** Amara & Sam, Saturday 20 March 2027, Byron Bay: the
  ceremony at Cliffside Chapel, the reception at The Glasshouse (the demo RSVP's
  two events). The hero, journey and closing follow one household, the Okafors
  (Chidi and Ngozi), whose code is `AMR-7Q2K` and whose link is
  `invite.cireweddings.com/cire/invite?slug=amara-sam-4c1e9a`. Every dashboard
  drawing says "Sample wedding".
- **`PhoneFrame.astro`** draws a phone; `variant="placeholder"` is a dashed
  silhouette with a "?" and no screen, never captioned. Its corners are
  `0.15 × --phone-w`: the corner roles are for controls and panels, and a
  phone's corners are part of its outline. Width comes from the parent through
  `--phone-w`, because under Astro's attribute scoping a parent's class cannot
  style a child component's root; a parent positions a wrapper of its own.
- **`InviteScreen.astro`** draws one guest screen (`sealed`, `opened`, `rsvp`,
  `replied`, `on-the-day`, `gifts`), in the guest site's own words where it has
  them ("Open Invitation", "Send RSVP"). Its type and spacing are multiples of
  `--screen-u`, a hundredth of the screen's width that `PhoneFrame` works out
  from `--phone-w`, so the screen scales with the phone at every breakpoint. The
  screen's own width is 100 of the unit, so the two agree at every zoom, where a
  1px border is not always 1px wide.
  Buttons and fields are `<span>`s: nothing on the page offers a
  press that does nothing.
- **The phone's screen is never a size container.** With JavaScript off the
  browser parses the body before the page's two stylesheets are in. If the
  sections' file lands first and Chrome reads a style before the tokens' file
  lands, as it does for the page's text field, a `container-type` on the screen
  can leave everything inside it with no box: an empty phone. The flow holds back
  each stylesheet in turn to check this.
- **`SealMark.astro`** is the CSS wax seal (a gold disc, unevenly round, with a
  monogram), sized by `--seal-size`.
- **Hidden from assistive technology.** Every phone is `aria-hidden`; the hero's
  `<figure>` carries a visually hidden caption for the chosen state, the
  closing thread one for the message, and the journey's views visible captions
  ("What a guest sees", "What you see").
- **Seating is the organiser's.** The guest phone on the Seating tab shows the
  household's reply, never a table: guests do not see the plan ([[cire-seating]]).
- **The link preview is text only.** The guest site sets no `og:*` tags, so the
  closing thread draws a plain card (host, names, "You're Invited") rather than
  an image.

**The fan.** The hero's `overflow-x: clip` keeps the outer phones from panning
the page.

| Width | Middle phone | Neighbours | Outer pair |
|---|---|---|---|
| < 40rem | 10rem × 20rem, or the screen less 3rem | scale 0.82, ±62%, leaning in 5°, opacity 0.55 | not drawn |
| 40–64rem | 12.5rem wide | scale 0.84, ±66%, fanning out 5°, opacity 0.6 | scale 0.7, ±118%, 9°, opacity 0.35 |
| ≥ 64rem | 13.5rem wide | scale 0.86, ±72%, 6° | scale 0.72, ±132%, 10° |

At 390 × 844 the primary call to action sits above the fold and the middle
phone inside the screen; the flow checks both. The fan opens once on arrival
from a closed stack (0.9s, inside `prefers-reduced-motion: no-preference`).

## Pricing

Each plan's name, guest limit and what it adds are in
[`@cire/ui/plans`](../../cire/ui/src/plans.ts), which holds no price;
`src/lib/plans.ts` adds the prices, and `Pricing.astro` renders the offer: Ivory free
for up to 100 guests, Gold A$99 for 500, Crimson A$149 for 1,000, each paid
once per wedding; a wedding on Gold moves to Crimson for A$50. Each plan lists
what it adds ([[cire-entitlements]]); Classic, Gala and Atelier are free, so no plan
promises designs. Every plan's call to action is the same "Create your
invitation": a couple starts on Ivory and upgrades from the dashboard
([[cire-upgrades]]). Gold is the raised card, with the gold-filled button. The
FAQ's cost answer is built from the same `PLANS` and `GOLD_TO_CRIMSON_PRICE`,
so the page cannot quote two prices for one plan.

- **Guest caps and the tier list are tested.** `tests/lib/plans.test.ts` reads
  `TIERS` and `TIER_GUEST_CAP` out of `cire/api/src/services/tiers.ts` and fails
  when a cap, a tier or their order differs, or when it cannot find them. It
  reads `ENQUIRIES_PER_DAY`, `SENDER_ENQUIRIES_PER_DAY` and their window out of
  `cire/api/src/services/enquiry-limit.ts` too, and holds the terms and the
  hosts' notice to them, and it pins which plan lists the vendor directory.
- **Prices are not.** What a host is charged is the billing Worker's product
  price in [`cire/billing/src/products.ts`](../../cire/billing/src/products.ts)
  ([[cire-billing#Products]]); the amounts here are the published offer,
  checked by hand against those products before a release. Change a product,
  change `plans.ts`.
- **The legal pages describe the plans in their own words.** Change what a plan
  opens, change `/terms`, `/refunds` and the hosts' and vendors' notices with it.

## The claim field

The closing section's "Your names" field previews the link Cire would make and
carries the names to the organiser portal.

- **The preview** reads `invite.cireweddings.com/cire/invite?slug=<slug>-······`.
  The slug comes from `slugPreview` in `src/lib/slug-preview.ts`, a copy of
  cire-api's `slugifyDisplayName` (`cire/api/src/lib/slug.ts`); the six dots
  are the suffix Cire adds. Empty, it shows `wedding-······`, as the API would.
  It is written with `textContent` and only ever shows the slug (`[a-z0-9-]`):
  the names themselves are echoed nowhere.
- **The call to action is a link**, `ORGANISER_URL/?name=<the trimmed names,
  encodeURIComponent>`, never a form: the CSP's `form-action 'self'` refuses a
  submit to another origin. Enter in the field follows it. The field's
  `maxlength` is 120, the API's limit.
- **Without JavaScript** the field does nothing and the link opens the portal
  with no name.
- **In the portal**, setup's names page reads `?name=`, fills its fields from it
  and drops the parameter from the address
  ([[cire-organiser#Arriving from the marketing site]]). A signed-out visitor keeps it
  through `/login/?returnTo=`; the `cire-checklist-starter` flow signs in from
  that address.
- **Held to the API by a test.** `tests/lib/slug-preview.test.ts` imports
  `cire/api/src/lib/slug.ts` and compares the two rules on a corpus of names
  (ampersands, accents, emoji, repeated spaces, punctuation, a 120-character
  name), and holds the field's cap, the API's and the portal's
  `MAX_DISPLAY_NAME` equal. A slug the couple choose themselves needs an API and
  schema change and is not offered.

## Privacy pages

Four pages, set by the owner on 2026-10-20: a common page and one notice for
each kind of person who uses Cire. Each notice carries its own "Last updated".

| Page | Source | Who it is for |
|---|---|---|
| `/privacy` | `src/pages/privacy/index.astro` | Everyone: who runs Cire, what the three notices say in short, the bot-check cookie, rights and contact. Every statement on it is one a notice already makes |
| `/privacy/hosts` | `src/pages/privacy/hosts.astro` | Couples, co-hosts and organisers |
| `/privacy/guests` | `src/pages/privacy/guests.astro`, rendering `cire/ui/src/guest-privacy-notice.astro` | Invited households and the people they bring |
| `/privacy/vendors` | `src/pages/privacy/vendors.astro` | Wedding suppliers |

The site footer links `/privacy/`, which links to the three notices. So does the
organiser portal's RSVP editor, under a plus-one's dietary attestation; the
portal reads this site's origin from `PUBLIC_MARKETING_URL`
(`CIRE_MARKETING_URL` in `cire/host/src/lib/osn.ts`).

**One guest notice, two sites.** The guest site renders the same component as
its own `/privacy` page, so a plus-one sent to cireweddings.com/privacy reaches
the same words one link on. The component takes a `choices` slot: the guest site
passes its button that opens the guest's privacy choices, which live on that
origin; here the slot is empty and the notice points at the invitation's footer.
Its cookie list is generated from the consent vendor registry, which lives in
`@cire/ui` with it ([[cire-consent]]).

**The hosts' and vendors' notices** share every section that applies to both;
what concerns only organisers (their accounts, guest information, purchases, who
changed a reply, an AI assistant they run) is in the hosts' notice, and directory
listings and a supplier's own vendor-portal account in the vendors'.
Each points at the other in its first paragraph.

**`PrivacyNav.astro`** (`src/components/`) is the row of links across the top of
all four pages: Overview, Hosts, Guests, Vendors. Plain links in a `<nav>` named
"Privacy notices", the current page marked `aria-current="page"`. No JavaScript;
each page is its own URL and prints on its own, with the row left out.

**The look**, in landing tokens only, no new token:

- The row: four labels on a `--color-border` hairline, each as wide as its
  word, `1.75rem` apart, wrapping if they ever run out of room. It is a tab
  strip, so its labels are small caps — Lato `0.8125rem`, uppercase, `0.06em`
  tracking — where the "Back to Cire" link above it is a link label: the same
  size, sentence case, no tracking. Other pages `--color-text-muted`; the
  current one `--color-text` with a 2px `--color-gold` underline; hover
  `--color-text`, on `--dur-fast`; focus ring 2px `--color-gold`, offset 3px,
  at the 2px `hair` corner, as the CTAs and footer links draw theirs. In a
  contrast theme only the current page has the line; the others keep its 2px as
  padding.
- Sections are `h2`, as on the other legal pages. The guest notice's sub-sections,
  and the four parts of the vendors' notice's "Your vendor account" section, are
  `h3`, drawn as the guest site draws its `h3`, in the readable gold
  (`@cire/ui`'s `legal-layout.astro`, which both sites' legal pages render
  through their own `layouts/LegalPage.astro`).
- Two paragraphs in a row, or a paragraph after a `div`, stand 0.75rem apart, set in
  the same layout, since both sites' resets take a paragraph's own margins.
- One dark palette, like the rest of the site: a light-scheme visit renders the
  same page.

`tools/e2e/tests/flows/cire-privacy-pages.flow.ts` follows the row through all
four pages, checks the current page is marked with JavaScript on and off, tells
the hosts' and vendors' notices apart, compares the guest notice with the guest
site's, prints, and screenshots each page at 390 and 1280 px. It also reads
every legal page on both sites — the tab's title ("— Cire" here), the line back
home, the footer's legal links in order, the version line, the italic sign-off,
a tap 18px above a link's centre landing on it, and 4.5:1 for every footer link
and the version — and shoots the top of each page and its footer.

## Interactive no-op RSVP demo

The "See it live" section, straight under the hero, renders a working
invitation in miniature for the sample wedding. Visitors can pick events, toggle
attendance per person, type a dietary note and "Send RSVP" — everything is
interactive, but **nothing leaves the browser**: a valid submit shows a
confirmation panel making the no-op explicit, and never calls any API.
`DemoRsvp.test.tsx` asserts `fetch` is never invoked, and gates merges; the
`cire-landing-home` flow also sends a reply in a real browser and records every
`fetch`, XHR, beacon and event-source request it makes, which must be none. This
lets the page *show* the product instead of describing it.

The organiser's **host preview** in `cire/invites` gets the same treatment: its
RSVP is fully interactive, with submit short-circuited to a no-op and a "Nothing
you send here is saved" banner (`RsvpPanel`'s `preview` prop), so a host can walk
the exact guest RSVP flow without adding rows to their own RSVP data.

## Generative vine backdrop

A procedural botanical backdrop runs behind the whole page (`VineCanvas.tsx` +
`lib/vines/`). Vines emerge from the left/right page edges, meander down and
inward, curl into logarithmic-spiral tendrils, and carry golden-angle
(phyllotactic) leaves + the occasional flower — and they **"grow" (draw on) as
you scroll past them**.

- **Procedural + seeded.** A pure, deterministic generator (`lib/vines/generate.ts`)
  builds the field from a seed via a seedable PRNG (`prng.ts`: xmur3 + mulberry32)
  and a Catmull-Rom → cubic-Bézier smoother (`geometry.ts`). Stems are a
  turtle-walk with layered sine+brownian curvature; branching is depth- and
  budget-limited so it never becomes a bush. Same seed ⇒ same plant.
- **SSR roots, client growth.** The server prerenders a deterministic baseline
  (stable roots + a fully-drawn static field — also the no-JS / reduced-motion
  fallback). On mount the client measures the real document, regenerates with a
  **fresh per-load seed** (so every visit is subtly different), and animates.
- **Scroll-linked draw-on.** Stems are STROKED with `pathLength="1"` +
  `stroke-dasharray:1`; a passive-scroll + `requestAnimationFrame` loop maps
  each vine's document band to a single CSS custom property `--p` (0→1), and CSS
  draws the stroke (`stroke-dashoffset: calc(1 - var(--p))`) and fades the
  leaves/flowers in just behind the growth front. One property write per in-view
  vine per frame; `prefers-reduced-motion` shows the vines fully drawn. (Chosen
  over CSS `view()` scroll-timelines because SVG sub-elements aren't reliably
  tracked by view-timelines, and the JS map gives exact per-vine document
  positioning. The `lib/vines/` math is unit-tested for determinism.)
- **Width changes only.** `VineCanvas.tsx` regenerates the field on a real width change. A height-only resize, as when a phone's URL bar shows or hides during a scroll, keeps the field, so nothing rebuilds mid-scroll.

## Imagery

The site carries **one photograph**, in the craft section; the product is shown
as drawings ([[#Product views]]). It is **self-hosted**: four WebP files, 480,
720, 760 and 854 px wide, in `public/images/`, listed in `src/lib/site.ts`
(`IMAGES.craft`) and served by `Figure.astro` as a `srcset`. No visitor's browser asks another
host for it, so no image host learns a visitor's IP address or user agent; the
fonts are self-hosted for the same reason (`astro.config.mjs`).

- **Licence.** It is an Unsplash photo, used under the Unsplash License, which
  allows downloading, copying and serving it, commercially and without
  attribution, but not selling unmodified copies or compiling a competing
  service. The credit, "Photo: Jonathan Borba / Unsplash", shows on hover.
- **CSP.** `img-src 'self' data:` in `public/_headers`;
  `tests/self-hosted-images.test.ts` fails if another origin is added.
  `astro preview`, which the E2E stack runs, applies no `_headers`, so the
  `cire-landing-home` flow checks the photo loads from the landing's own origin.
- **Crop.** The files are 4:5, the shape of the frame, cropped from the centre of
  a 1,600 by 1,068 px original. 854px is the widest 4:5 crop that original
  gives, so a screen that needs more gets the 854w file enlarged: 1.12 times on a
  2x desktop, 1.2 times on a 390px phone at 3x, and 1.68 times on a 2x screen
  767px wide, the most at 2x. A sharper one needs a larger original.
- **`sizes`.** `Figure.astro` takes the width the picture is drawn at from its
  caller, since only the caller knows its grid. That is the frame's inner width
  only because the files are cropped to the frame: `object-fit: cover` draws a
  picture of another shape wider than its frame and hides the rest. In the craft
  section it is 478px from a 1072px viewport up (half of a 64rem container less
  its gap, less the frame's 1px borders), `50vw - 58px` from 768px, and
  `100vw - 50px` below that. Change the grid or the frame's shape in
  `Craft.astro` and its `sizes`, or the files, change with it.
- **Widths.** 1x screens from 768px up take 480w, 2x phones 720w or 760w, and 2x
  desktops and 3x phones 854w. Above 1x, Chromium may take the narrower of two
  files when a screen falls between them, so the widths are set by the screens
  they serve and not by even steps. The flow checks, at five viewport and
  scale pairs, that `sizes` states the drawn width and that the file has a pixel
  for each one drawn or is the widest.

  *Measured 2026-12-24 — Chromium and WebKit on the built page at 23 viewport and scale pairs from 320px to 1920px, each file's own width against the drawn width times the scale*
- **Credit.** `--color-text` on a solid `--color-bg` badge at `--ui-text-xs`, so
  its contrast does not depend on the picture behind it.
- **Cache.** `/images/*` is `public, max-age=86400`: the file names carry no
  content hash, so a replaced image reaches every browser within a day.
- **Placeholder.** Swap the files and `IMAGES.craft` for the brand's own art
  when it exists. The `<img>` paints over a gold gradient so a slow or failed
  load never leaves an empty hole.

## Configuration (`src/lib/site.ts`, all build-time `PUBLIC_*`)

- `PUBLIC_ORGANISER_URL` — target of every organiser link: the nav, the hero,
  the three plans, the closing field (with `/?name=` when the couple typed their
  names) and the footer. Dev default is the local organiser
  (`http://localhost:4322`); end-state prod is `https://host.cireweddings.com`.
  **Held in one place, so the apex cutover is one env change and not a search
  through the code.**
- `PUBLIC_DEMO_INVITE_URL` — optional, read by the hero only. When set, "See a
  live invite" links to a real seeded invitation; unset, it scrolls to the
  in-page interactive demo.
- `SITE` — canonical origin for SEO meta (`astro.config` `site`).

## Deploy + the domain migration

**Apex cutover — done in code 2026-07-16 (domain reshuffle).** End state: apex
`cireweddings.com` → this landing site; `invite.cireweddings.com` → guest site
(`cire/invites`); `host.cireweddings.com` → organiser portal (`cire/host`, moved
off `app.cireweddings.com`). In `.github/workflows/production-release.yml` the `sites`
job builds it with its production values, and the cire stack deploys that build to the
`cire-landing` Worker, which is `worker` in `shared/infra/src/production-sites.ts` and
serves the apex since release 42817386650 (2026-11-10)
([[infrastructure-as-code#Production sites]]); the `cire-landing` Pages project it
moved from is deleted ([[production-deploy]] §5.7). The apex also holds the zone's Email Routing MX records and SPF TXT record, which
the move left in place. `record-cire-landing` records each production deploy whose
smoke check passed. On dev the cire stack
serves it as the `cire-landing-dev` Worker, with static assets, on `cire.<DEV_DOMAIN>`,
a host derived from the `dev` Environment's `DEV_DOMAIN` variable
([[infrastructure-as-code#Dev hosts]]); `deploy.yml`'s cire stack job deploys and
smoke-checks it, and its record job `deploy-cire-landing-dev` leaves the dev
Deployment record. The cire stack ships the site only in a production release, once dev
has deployed the same content and a human has approved the `production` GitHub
Environment twice: the plan, then the deploy. See [[dev-environment]] and [[production-deploy]].

**Passkey safety:** prod `OSN_RP_ID = cireweddings.com` (the registrable apex), so
WebAuthn credentials are scoped to the whole domain — moving the organiser portal
`app.` → `host.` does NOT invalidate existing organiser passkeys (no
re-registration). Only the origin allowlists gain `host.`; `app.` + the old apex
stay in the allowlists for the switchover window, then get pruned.

The code side (this PR): `cire/invites/wrangler.jsonc` route → `invite.`; deploy.yml
`PUBLIC_SITE_URL` → `invite.`, `PUBLIC_CIRE_WEB_URL` → `invite.`,
`PUBLIC_ORGANISER_URL` → `host.`, landing `SITE` → apex; cire-api `WEB_ORIGIN` +
osn-api `OSN_ORIGIN`/`OSN_CORS_ORIGIN` gain `invite.`/`host.` (keep `app.`/apex for
the window). **No apex 301 for old invite links — decided 2026-07-16 there are no
apex-based invite links in the wild (guests use the full link).**

Remaining **manual** steps (Cloudflare dashboard + one deploy), sequenced in
[[production-deploy]]:
1. `host.cireweddings.com` is on the `cire-host` Worker (since 2026-11-10). The
   `cire-host` Pages project is deleted ([[production-deploy]] §5.7).
2. The apex `cireweddings.com` is on the `cire-landing` Worker (since 2026-11-10). The
   `cire-landing` Pages project is deleted ([[production-deploy]] §5.7).
3. Confirm `invite.cireweddings.com` is on the `cire-invites` Worker: the cire
   stack declares it as that Worker's custom domain.
4. ~~Redeploy osn-api manually~~ — osn-api deploys through the musubi stack job
   (`stack-musubi-production` in `production-release.yml`); `OSN_ORIGIN` ships
   with the next release that ships osn-api.
5. Cleanup PR — **DONE 2026-07-16**: pruned the transitional apex + `app.` from
   cire-api `WEB_ORIGIN` and `app.` from osn-api `OSN_ORIGIN`/`OSN_CORS_ORIGIN`
   (`cire/invites`'s Worker route was already `invite.`-only, no apex route to drop).

## Roadmap — toward a wedding platform

Cire's longer-term plan is to compete with all-in-one suites (withjoy.com): not
just the invitation, but the whole wedding **management platform** run from the
organiser dashboard. The gift registry, with money gifts, named cash funds and group gifts,
is built ([[cire-registry]]). Tracked, not yet built:

- **Wedding-management platform** — budget, vendors, seating, schedule/timeline,
  guest communications — built out from the organiser portal (`host.cireweddings.com`).
- **Marketing depth** — real testimonials (flip `SHOW_TESTIMONIALS` once
  permissioned), case studies, blog/SEO content. Pricing is built
  ([[#Pricing]]).

The data model is already multi-tenant (`weddings` root), so growing into a
platform is a product decision, not a migration — see [[cire]].

## Deferred

- **Real photography** — the craft image is still a self-hosted Unsplash
  placeholder (`lib/site.ts` `IMAGES`); swap for the brand's own art when it
  exists.
- **More designs in the fan** — the hero's four "?" phones stand where designs
  Cire has not made yet would go. Each becomes a real screen only when that
  design exists.

## Tests

- **The page, end to end:** `tools/e2e/tests/flows/cire-landing-home.flow.ts`
  (`bun run test:e2e -- --grep cire-landing-home`). It checks the section order,
  that no copy carries an em-dash or "premium", that every in-page link lands
  and every organiser link is the portal (or the claim link), with the nav's,
  the hero's, each plan's and the footer's checked by name; the claim field's
  preview and link, for a name, a name with spaces around it and only spaces,
  its 120-character cap, and Enter following the link; each hero state by
  mouse and arrow keys and by the caption a screen reader hears; the demo
  sending nothing; the journey tabs; the plans' prices and caps, and the FAQ
  giving each plan the same; the craft photo loading from the site's own
  origin, and having a pixel for each one drawn; the page with JavaScript off, once as it loads and once with each
  stylesheet arriving last, and under reduced motion; the layout
  at 390 and 768 px; on a 320 px screen, at the browser's text size, half
  again and twice it, that nothing on the page, in the demo's sheet or on the
  privacy notice and terms ends past the screen, that the journey's dashboard cuts no
  word, and that each journey tab is on the screen when it takes focus; and on a
  1024 px screen at twice the text size, that the narrow layout is drawn. It never loads the portal, whose API calls would make
  `results.json` differ between runs: Enter in the claim field lands on a page
  the flow serves at the portal's address. The portal's half is
  `cire-checklist-starter`'s ([[cire-organiser#Arriving from the marketing site]]).
  Screenshots land in `e2e-artifacts/screenshots/cire-landing-home/`.
- **In a real Chromium:** `tests/styles/contrast-marks.browser.test.ts`
  (`bun run --cwd cire/landing test:browser`, [[browser-tests]]) puts the
  stylesheets of the hero, the journey and the privacy row under an emulated
  contrast theme, and reads the chosen chip, tab and page apart from the others.
- **The E2E suite runs the built site**, `astro build` then `astro preview`, not
  `astro dev` ([[testing-patterns#The end-to-end suite]]). An island that fails to
  hydrate in a build prints nothing, so the flow's reply to the demo invitation is
  what notices.
- **The `repo` project.** `tests/lib/plans.test.ts`, `tests/lib/slug-preview.test.ts`
  and `tests/styles/design-token-contract.test.ts` read files in other packages.
  They run as the vitest `repo` project (`test:repo`), which
  `cire/landing/turbo.json` reruns when those files change; `test` runs the rest
  ([[testing-patterns#Tests that read files outside their package]]).
  `test:run` runs both.
- **happy-dom, not jsdom.** The landing's tests run under happy-dom (`vitest.config.ts`): jsdom has no `<dialog>` and no `showModal`, so the demo's `Modal` cannot open there.
- **To look at it**, run `CLAUDECODE= bun run dev:cire-landing` (or
  `PORT=<port> bun run --cwd cire/landing dev:app` beside a running E2E stack,
  which holds 4323). `dev:landing` is `@musubi/landing`, a different site.

## Related

- [[cire]] — the wedding-invite stack the landing page markets
- [[cire-auth]] — guest vs organiser auth (the two CTAs' destinations)
- [[production-deploy]] — secrets/vars + the cutover steps
- [[free-tier-limits]] — Cloudflare Free-tier ceilings the stack runs under
