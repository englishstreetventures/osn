# Vendor portal — design system

The visual system for `@cire/vendor` (`vendor.cireweddings.com`).

**It is the host portal's system.** `cire/host/DESIGN.md` is the document —
the colour law, the type ration, the shape/depth/motion scale, the layout rules,
the component contracts. Read that first; this file records only where this
portal differs, and why.

The two are two doors into one product, and a vendor who also hosts a wedding
moves between them in one session. A colour that is a shade off between the two
reads as a bug in whichever one they opened second.

---

## What is shared, and how it stays shared

The ramps in `src/styles/global.css` are **copied**, value-for-value, from
`cire/host/src/styles/global.css` — not imported. Importing the
host's stylesheet would bring its `@source` lines too, so Tailwind would scan the
host's source for classes, which costs a build and couples the two scanners.
`@cire/ui/late-in.css` holds one utility and no `@source`, so it is imported.

Copies drift, so the copy is asserted:
`tests/styles/tokens.node.test.ts` reads the host portal's stylesheet beside this
one and fails if any token in either ramp differs. A deliberate divergence goes
there as an exception with a reason, not as a silently different colour.

The same file also carries the host portal's own contract — every text pair over
4.5:1, every UI pair over 3:1, translucent tokens composited over their real
ground before measuring, and the two hand-duplicated light blocks held equal.

It also holds all four cire apps — this portal, the host portal, the guest site
and the marketing site — to one corner scale and one motion ladder. It reads
each app's `src/styles/global.css` and fails if a corner role (`control` 999px,
`field` 14px, `lg` 16px, `md` 10px, `sm` 6px, `hair` 2px, `pill` 999px), a
`--radius-*` step, `--toast-radius` (10px wherever `@shared/toast` loads) or a
line of the `--dur-*` ladder, its `pointer: fine` block or the easings differs,
or if the base-layer rules that draw an unchecked native checkbox or radio
(host §4, Checkboxes and radios) differ in any app. It also fails if this
portal's rules timing a theme change's cross-fade differ from the host's (host
§4, "A theme change cross-fades the page"), or if the guest or marketing site
carries them: both portals take the transition from `@cire/ui/lib/theme`, and
here too only the account menu's theme choice asks for it.
The 300ms hold on a skeleton needs no copy: both portals import
`@cire/ui/late-in.css`.
The one gap is by design: this portal renders no `Modal`, so it sets no
`--ui-modal-*` timing. `turbo.json` names the other three stylesheets as the
test task's inputs, so a change to any of them re-runs this suite rather than
replaying a cached pass. What each corner paints is host §4.

The theme and haptics preference, the theme boot script, touch feedback and
the auto-sized frame are `@cire/ui`'s (`lib/theme`, `lib/theme-boot`,
`lib/haptics`, `lib/auto-size`), shared with the host portal and tested there.
`src/lib/` holds only this portal's wiring: `preference-keys.ts` (the storage
keys and the boot script), `preferences.ts` and `touch-feedback.ts`. The
sliding pill is `@cire/ui`'s too. This portal declares both springs and
their `@supports` block (host §4): `--ease-glide`, because its glass strip
glides on it, and `--ease-spring`, because the enquiry thread's send button
grows on it.
Every form field here takes `@shared/ui`'s `size="form"` and is 34px, as host
§4 ("One form-field height") sets; `tests/styles/form-field.test.ts` holds
it. A button beside one would be `Button`'s `form` size; this portal has none.

The one pill language (host §4) holds here as it does there: this stylesheet
sets the two pill tokens `@cire/ui`'s `Button` reads, `--pill-ground` and
`--pill-sm-height` (`tests/styles/pill-tokens.browser.test.tsx` measures
both), and `--elev-2` carries the inner lip, so its menus are the host's
floating depth. Its primary button is gold, as the host's is (host §2).

---

## Motion

The vendor portal has no motion of its own. It uses the host portal's motion ladder
and rules (`cire/host/DESIGN.md` §4): the `--dur-*` and easing tokens, the
`transition-ui-colors` utility for anything that takes focus, and the
reduced-motion rule. The shared-contract check (§What is shared) fails when a
line of the ladder or an easing differs from the host's. A motion the host does
not already have goes into the host's §4 first, then here.

## The deltas

### Measure: 68rem, not 100rem

`page-frame`'s default `--page-max`. The host portal earns 100rem with a module
rail and a side-by-side invite preview; this portal has neither. A listing form
stretched across a widescreen is a form nobody can scan.

The login and claim pages set their own much narrower measures (30rem, 40rem)
through the same knob; the login page's is `@cire/ui`'s `SignInCard`, shared
with the host portal.

### Type: no italic

The host portal ships Cormorant's italics because its invite preview uses them.
There is no invite preview here, so only the roman is downloaded. Cormorant draws
what it draws there: a page's heading ("Your inbox", "Claim your listing"), an
empty state's title, an organisation's name, the name on a claim invite and an
account's initial (`PersonAvatar`, host §3).

Lato is gone. It was the guest site's body face and this is not the guest site —
the same split `cire/host` made.

### Haptics: four names, not five

`commit`, `reject`, `pickup`, `step`: the `names` `src/lib/touch-feedback.ts`
passes to `createHaptics`, which plays no other. A photo or a package that is
dragged is felt as a host's row is: `pickup` as it lifts, `step` at each place
it passes, `commit` where it lands. One put back in its own place ends without a
`commit`, and one whose new place could not be saved ends in `reject`. A move by
the arrow keys or the up and down buttons plays `commit` alone. The host portal
also has `dismiss`, for a dialog put away, and this portal has no dialog. A name
with no call site is a name the next person will find a use for.

### Storage keys: `cire.vendor.*`

Not `cire.host.*`. `localStorage` is partitioned by origin and the two portals
are two hosts, so they could not share a value even if the names matched — a
shared name would only promise a continuity it cannot deliver.
`tests/lib/preferences.dom.test.ts` pins this, because the obvious way to add a preference
here is to paste one from the host portal. `sessionStorage` keys take the same
prefix: `cire.vendor.claim-token` (`lib/claim-token.ts`) and
`cire.vendor.claimed-listing` across the claim's redirects, and `cire.vendor.billing-trip`, the organisation a tab sent
to Stripe (`tests/lib/billing-trip.dom.test.ts` pins that one). The claim token
stays through a sign-in and a claim the page cannot finish, and goes when a
claim works, when the API says the link is dead and when the person signs out.

### Navigation: a two-tab strip, no command palette

The host portal has seven modules, sub-tabs and a rail, which is what makes a
⌘K palette worth its weight. This portal has two views. A palette over two
destinations is chrome for chrome's sake, and it was deliberately **not**
ported. `ViewTabs` is `@cire/ui`'s `SegmentedTabs`, the glass strip every
segmented control in both portals is (host §7): one 28px track, a frosted
highlight that glides on `--dur-slow`, its place on `--ease-glide` and its
size on `--ease-out` (320ms on touch, 200ms at a desk; the owner's choice,
host §4), sentence-case labels, the chosen one in readable gold at medium
weight. It scrolls sideways inside its place in the top bar when the two labels
do not fit, as on a phone with its text at 200%, so the account menu stays on
the screen. In a frame narrower than 20rem this portal follows the host's rules
for enlarged text (host §5, The narrow frame): gutters of half a rem, rows that
wrap, fields no wider than their column. An organisation's own strip of three
views scrolls sideways there too.

Nor is the strip an ARIA `tablist` (`semantics="current"`). The tab pattern promises a panel that is a
sibling of the strip plus roving arrow-key focus, and neither is true — these
swap the whole page and push history. Two buttons, with `aria-current` naming
the one you are on.

### An organisation's three views: a strip inside the view

An open organisation shows one of three things: its **Listing** (the editor,
or, for a member who is not an admin, the same details as labelled rows under
an `info` `Notice` that says who edits them), its **Availability** (the
calendar couples see) or its **Billing** (Vendor Pro). It picks one from a
glass strip inside the view, `OrgView`'s `SegmentedTabs`, on a row with "← All
organisations" before it — host §7, "A tab strip inside a view": a view that
shows one of several things at a time picks it from a strip. The other two
places were weighed and do not fit. A third tab in the top bar would sit beside
Listings and Enquiries though it belongs to one organisation, and would have no
organisation to show before one is picked. A section under the listing editor
would put the price of a subscription at the foot of a long form, where a
vendor editing their listing scrolls past it, and would make the past-due
warning a thing to scroll to.

The strip takes `semantics="current"`, as the top bar's does, not the host's
`tabs`: each choice moves the address (`#/orgs/<id>`,
`#/orgs/<id>/availability` and `#/orgs/<id>/billing`), so Back undoes it, and
a link or a return from Stripe can open any view. Three buttons, with
`aria-current` naming the one shown.

The listing editor and the calendar stay mounted, hidden, while another view
shows, so an edit not yet saved survives a look elsewhere and back.
Availability and Billing are lazy chunks (`AvailabilityPanel`,
`BillingPanel`), fetched when an organisation opens rather than when the tab
is pressed. Each has one read, taken as the organisation opens
(`src/lib/org-availability.ts`, `src/lib/org-billing.ts`) and shared with the
Listing view, so a switch sends no second request. The availability read also
holds the days marked but not saved, so they end with the organisation and
never reach another's calendar.

The Listing view leads with one line when billing needs the vendor: past due
("Your last Vendor Pro payment didn't go through.", `warn`) or off until
billing is sorted out (`danger`), each a small `Notice` ending in an "Open
billing" `NoticeAction`. It shows nothing in any other state, and nothing when
the read fails: the billing view says why, and the listing is not about
billing.

Under it, a live listing with no day marked from today on has a small `info`
notice, "Couples can't see which days you're free yet.", ending in a "Mark your
days" `NoticeAction` that opens Availability. A draft, a claim awaiting
confirmation and a read that failed show nothing.

### Account: a link out, not a panel

The host portal's profile menu opens an in-portal security view. Passkeys and
recovery codes are bound to the `musubi.social` RP ID, so every ceremony has to
run on musubi's own origin anyway — a local screen whose every button then
redirected would be a hop that exists only to be got past. The row is the
shared menu's link row (`DropdownMenuItem as="a"`) to `PUBLIC_OSN_ACCOUNT_URL`
with `target="_blank"`, which adds `noopener noreferrer` itself. The menu is
the shared `DropdownMenu` on its accent look, as every portal menu is (host
§7), and ends on the build's version as the host's account menu does.

---

## Components

This portal holds no parts of its own: every part comes from the two packages
the host portal draws on (host §7).

- Shared with the host portal: `ReorderControls`, `StillGrip` and
  `reorderRowClass` (a photo's or a package's row and how it starts,
  `@cire/ui`), `PhotoBox` (a listing's photo, `@cire/ui`), `FileInput` (the
  photo picker), `InstantBadge` (beside "Photos"), `LateIn` and `SkeletonOutline` (a photo on its way), `Button`,
  `buttonClass`, `proseLinkClass` (the link inside a claim page's warning keeps
  the readable gold, as host §7 says of a link inside a tinted `Notice`),
  `Card`, `cardClass`, `cardBoxClass`, `Eyebrow`, `eyebrowClass`, `Wordmark` and
  `WordmarkPlaceholder` (the top bar's way home, the brand's monogram with its
  lettering from a 42rem frame up, and the boot bar's copy: host §7),
  `SignInCard` and `SignInPanel` (the login page), `RequireAuth` and its
  `SessionOutage` (the session check before the portal opens, and its "Try
  again" when the session could not be read: host §7, the outage here in
  `page-frame py-16`), `PersonAvatar` with
  `avatarTriggerClass` (the account trigger, and its placeholder while the
  menu's code loads), `EnquiryDetailsBox` ("From the couple", above an
  enquiry's messages: what the couple chose to send, host §7, An enquiry
  thread), and `MessageThread` (an enquiry's messages and reply box,
  host §7, An enquiry thread; it draws its own hollow messages while they are
  read, and this portal passes `openedBy="them"`) and `SegmentedTabs` (the top bar's strip, an
  organisation's three views, and the billing view's currency choice as
  `radio`), and `AvailabilityCalendar` and `AvailabilityMark` (the
  availability view, host §7, A vendor's days) from `@cire/ui`; `Notice`, `Stat` (a plan's price, at its default
  `md` step), `EmptyState`, `Field`, `Fieldset`, `Input`, `Textarea` and
  `Select` from `@shared/ui`.

**Not used here:** `Meter`, `Table`, `CardCta`. No surface here has a bar or a
table.

**Used here and not in the host portal:**

| Part               | Where                           | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Chip`, `ChipTone` | `shared/ui/src/ui/chip.tsx`     | A pill naming a state — a listing that is live or a draft, an enquiry open, quoted or closed. The tones are ramp tokens, never the raw Tailwind palette, so the chip moves when the theme flips. Its word is a badge, so it stays in small caps. Filled, its tint is 8% of the tone, so the word clears 4.5:1 on the light ramp; the host portal draws its badges, tags and run-sheet flags with the same part, outlined where a badge sits beside text (host `DESIGN.md` §7).                                                                                                 |
| `Loading`          | `cire/ui/src/loading.tsx`       | `<p role="status">` with a pulse, for a wait whose words say what is being waited for: "Confirming your subscription…" after Checkout and "Checking invite…" on the claim page. Content on its way is `HollowWait` instead, with no visible words (below). `status`, not `alert`: something starting to load is not urgent. Its words are a status line, so they stay in small caps.                                                                                                                                                                                           |
| `NoticeAction`     | `shared/ui/src/ui/notice.tsx`   | The button a notice's line ends with: the billing view's "Check again" while Stripe confirms a subscription, its "Try again" when the read fails and "Refresh" after the Stripe portal, the listing view's "Open billing", and the "Try again" of the claim page and of `SessionOutage`, which the host portal draws too. Those two are one part, `RetryAction` (`cire/ui/src/session-outage.tsx`): it reads "Checking…" while it runs, keeps focus and takes no second press. One press from the sentence that says why, without a second button row under a one-line notice. |
| `Checkbox`         | `shared/ui/src/ui/checkbox.tsx` | A native checkbox and its word as one clickable row, for the service-category grid. It takes its word as `label` and `box="native"`, so its box is the browser's own, as every cire box is (host §4, Checkboxes and radios).                                                                                                                                                                                                                                                                                                                                                   |

**No wait for content shows words** (the owner's choice, 2026-12-30: "do the
vendor portal's other loading words next"), as in the host portal (host §4,
Hollow rows). `HollowWait` (`src/components/HollowWait.tsx`) draws the content's
own markup hollow from a sample, unseen for the first 300ms, beside a status
only a screen reader finds: one organisation in the list, three rows of the
inbox, the listing's form with no packages, a month of the calendar, and the
billing view of an organisation with no subscription, with its two plans. A view whose code is
still on its way (`PaneBody`) is two lines and a block in its card, as tall as
the view's own outline to a line of text: the calendar's and billing's under the organisation's
name, an enquiry's under none. An address that names an organisation draws `OrgOutline`,
the strip and the view it names, until the organisation is known.
The page the address names is drawn the same way while the session is asked
for, so "Checking session…" never shows; an outage is never held back.
An enquiry's messages are drawn by `MessageThread` itself. Words stay for a
button that has been pressed ("Saving…", "Loading…" on "Load more enquiries").
One outline takes another's place without a fade: `panel-in` is for a swap the
vendor asks for, never for the dashboard's first panel or for an organisation
that lands where its outline stood.
`tests/components/waits.browser.test.tsx` holds those six to 2px of what lands
and the page drawn at the session check to the one after it, at 390 and 1280px,
checks that each of the six is held, said once and out of reach, and writes the
pictures to `e2e-artifacts/cire-vendor/waits/`.

`tests/components/session-outage.browser.test.tsx` draws the outage screen for
each reason in Chromium at 320 and 1280px, light and dark, at rest, hovered,
focused and checking, holds its notice and action in place through a check, and
writes each picture to `e2e-artifacts/cire-session-outage/vendor/`.

**A listing's page has three parts** for an admin: the form in one `Card`, its
photos in a second, and "Delete listing" under both. The form's packages wait
for "Save listing"; a photo's change saves as it is made, so it sits outside
the form. A member sees both among the details, packages as a name, a price and
a line of secondary ink, photos as a grid of 4:3 boxes. A listing whose claim
waits shows none of the three, and neither does one the API sent without them.

**Photos** are one list, a row each, so that the shared drag works in it
(`wiki/shared/drag-and-drop.md`): the grip, a 4:3 picture (96px wide, 128px from
a 42rem frame), its place, a `Chip` reading "Cover" on the first, the
description's field and ✕. In a narrow frame the field takes a line of its own.
Rows are `reorderRowClass`, the host's list row: 6px, `surface` at 10%, and the
one being dragged takes the gold edge and `--elev-2`. All rows are one height, which the drag's
gap needs.

- "Applies immediately" (`InstantBadge`, host §7) stands beside "Photos", since
  the form above waits for "Save listing" and nothing here does.
- In a frame under 20rem (§5 of the host's document, The narrow frame) a photo's
  row puts the grip and "Remove" on a line of their own over the photo, and
  "Cover" may stand under it.
- The line under the picker says what it takes, or, at twelve, "You can have 12
  photos. Remove one to add another."; both hold the same room.
- Each chosen file holds a hollow row at the end of the list until its photo
  takes it, so nothing moves when one arrives. "Adding 3 photos…" is for a
  screen reader, and so is what changed once it is saved, one line for a set of
  files: "Photo added. 4 of 12."
- What could not be done is one small `danger` notice under the picker, a line
  each: the files refused first, by name, then the changes that failed. A
  refused file's line stays until the vendor picks again with nothing on its
  way. A failed change's line stays until the vendor starts another change, or
  that same one saves after all; another change that was already waiting does
  not clear it.
- A colleague's change is a notice of its own in `warn`, over the photos as they
  now are. It goes when the vendor starts a change.
- An order shows at once and a description on leaving its field. One that could
  not be saved is put back, and the notice says so. When nobody can tell whether
  a change was saved, the notice says that and to reload the page, and a
  description stays in its field.
- The photos outlive the view for the visit. Files on their way still land when
  the vendor goes to another organisation, a description being typed is saved,
  and what was refused is there on coming back.
- A photo refused because the listing's claim waits stops every file still
  queued, names them, and reads the listing again, so the page shows "awaiting
  confirmation" once it is so.
- A photo that does not load leaves its box plain, in the ink at 5%, and keeps
  its description for a screen reader.
- Removing a photo is one press, with no undo: it is gone from storage. The
  focus goes to the photo that takes its place, or to the picker after the last,
  whoever removed it.

**Packages** are a `Fieldset` in the form: "Prices in", one currency for them
all, then a row each in the same dress as a photo's, then "Add package"
(`outline`, `sm`) with a line on what they are. "Amount" is always drawn, off
while the price is "No price", so choosing a kind moves nothing. The line under
it says what couples will read ("Couples see “From A$1,200.50”"). Nothing is
refused while it is being typed: "Save listing" is, with the reason in that
line's place and the focus on the first field that is wrong. A package added
after that says nothing until the next save.

- An amount is digits and one dot. Its decimals are counted as they are typed
  and never rounded, so "4.500" in euros is refused: it is as likely to mean
  four thousand five hundred.
- A currency's decimals come from `decimalsOf` in `@cire/places/amount`, ISO
  4217's, and never from `Intl`, whose engines disagree. `priceWords`, in the
  same package, writes the price for this portal and the couple's.
- A saved package in another currency than the rest opens with its amount empty,
  so the save asks for it.

**Deleting the listing** asks in place, since this portal has no `Modal`. At
rest it is one `quietDanger` button. The first press puts a `danger` card with
no fill there, its title focused, and the two answers under what goes: "Keep
listing" (`quiet`), which Escape also gives, and "Delete listing" (`danger`).
The page scrolls at once, with no slide, until all of the card is on screen
between the top bar and the foot of the window; in a window the card is taller
than, its title stands under the bar.
A refusal is said in the card. Afterwards the page is a new organisation's
empty form, focus is on the organisation's name, and a toast says "Listing
deleted". While the delete is on its way, files still queued wait for its
answer: they go up if it fails, and are dropped if it succeeds. A save or a photo
that finds the listing gone in that time says nothing and buzzes nothing, since
the vendor did it.

**A listing a colleague deleted** keeps the form as it was typed. The page lets
the listing go, so photos and delete leave with it, and the next save makes a
new one. The reason is said once, where the press was: in the form for a save,
and where the photos were for a photo or a delete. If what was pressed went with
the listing, focus is on the organisation's name. Files picked for that listing
never go to the next one. One already on its way may land there, so the new
listing's photos are read again once it has.

If the listing went while the vendor was in another organisation, the page says
so once on coming back: "Someone at your organisation deleted this listing while
you were away. “arch.jpg” wasn't added." It stands where the photos were, or in
`warn` over the photos when a colleague has made a new listing.

`tests/components/listing.browser.test.tsx` holds the page still as photos
arrive, keeps every part inside it at 390, 834 and 1440px, and pictures each
state in both themes in `e2e-artifacts/cire-vendor/listing/`.

**Corners here** follow host §4. The small steps this portal draws: the
wordmark's hover wash at 6px (a nav highlight, `Wordmark`); a listing's photos
(`PhotoBox`) and the rows of its photos and packages (`reorderRowClass`) at 6px
too; the profile menu's panel and
rows take the shared menu's 10px and 6px. The quote form nested in the enquiry thread's
card is 6px too, drawn from the card's box (`cardBoxClass({ fill: "none",
nested: true })`) with its own 16px padding, and so is each plan card in the
billing view. The login card takes the 16px card
corner. The thread's messages and reply box are `MessageThread`'s, drawn as host
§7, An enquiry thread, says; this portal adds no corner of its own to them. The round marks — the avatar, the
haptics switch — are `rounded-full`.

**Cards here** take a step of `cardClass` (host §7): an enquiry in the inbox is
the interactive card at `sm`, with what the couple chose to send as one run of
secondary ink at the small step under the wedding's name, parted by middle dots
and cut after six lines, and the sign-in card is `@cire/ui`'s
`signInCardClass`, `xl` on the opaque surface with the lit top edge, the same
as the host portal's. Every label that leads a
card or a section is `Eyebrow`, and the two `.astro` pages' is `eyebrowClass`.
None repeats the heading under it (host §3, "An eyebrow over a heading says
what the screen does not"): the top bar's tabs already say "Listings" and "Enquiries", so the listing editor's
heading (the organisation's name) and the inbox's stand alone. The sign-in and
claim pages keep "Cire · Vendor portal": neither has a top bar, so it is the
only line naming the site. The claim card keeps "You've been invited to
claim", the label of a card that holds only the listing's name.
`tests/components/eyebrows.browser.test.tsx` reads the inbox's and the listing
editor's headings in Chromium and pictures both at 390 and 1280px, light and
dark, in `e2e-artifacts/cire-eyebrows/vendor/`.
`tests/components/surfaces.browser.test.tsx` draws the inbox row, the quote form
and the sign-in card in Chromium at 390 and 1440px, light and dark, measures
each box and the quote form's label, and writes each picture to
`e2e-artifacts/cire-surfaces/vendor/`.
`tests/components/enquiry-details.browser.test.tsx` draws the inbox row and the
enquiry with the longest details in Chromium at 320, 390, 768, 1024 and 1280px,
light and dark, checks nothing runs off either, and writes each picture to
`e2e-artifacts/cire-enquiry-details/vendor/`.

**A claim the page cannot finish** puts one `alert` notice above the
organisations to pick from, and the invite stays. `warn` says what to do about
it: the organisation has a listing already, an admin has to claim this one, or
no answer to it could be read. That last one reads "We couldn't tell whether
your claim went through. Check your listings before you try again.", with "Check
your listings" a link to Listings: the claim may have been stored, so the page
does not call it failed. `danger` says "Your claim didn't go through. Your
invite still works, so pick the organisation again.", or that the person has no
access to that organisation, where picking it again would not help. One refusal
shows at a time: the next press clears it, and a press does nothing while a
claim is out. Only the API's own `claim_invalid` puts "This invite link is no
longer valid. Ask whoever sent it for a new one." in place of the invite, and
forgets it.

**An invite the page could not read** has the same `danger` `alert` notice where
the invite would be: "We couldn't open your invite." and "Try again", which
reads it once more; the link is kept. The notice stays where it is while the
button reads "Checking…", so nothing on the page moves, and `Loading` is for
the first read alone. Only the API's own `claim_not_found`, or a visit with no
link, says "This invite link is no longer valid." there; that notice is an
`alert` only when it answers a press.

**Focus on the claim page** stays on "Try again" while it reads. When the
control it was on goes, it moves to what took its place: the claim card once
the invite is read, or the notice that the link is dead, after a retry or a
claim. Each wears the page's 2px ring at its own corner, 16px and 6px. The
first read moves no focus.

**A name wraps, anywhere if it must**, in every box that prints an
organisation's, a listing's or a person's: the claim card, both notices, the
organisations to pick from and the listing's and calendar's notes. None is cut
there, and none scrolls the page. A name over a run of messages is the
exception (host §7, An enquiry thread).

`tests/components/vendor-replies.browser.test.tsx` draws the refused, the
failed, the unanswered, the unread and the retried claim, and a 100-letter name,
at 390 and 1280px, light and dark, in `e2e-artifacts/vendor-replies/`, and
measures the retry and the names.

**One failure is said once.** A reply that failed says why under the box, a
quote on its amount and a save in its form, each an `alert`, with no toast
beside it; a toast says only what worked ("Quote sent", "Listing saved"). A
save refused because the person is no longer an admin reads "Your changes
weren't saved. Only an admin of this organisation can edit the listing." and
keeps what was typed.

**A quote** carries a key as a reply does (host §7, An enquiry thread): the
same amount, currency and note sent again after a failure go under the same
key. The message the API answers with joins the thread, which is read again
only when that answer holds none. When a colleague has just quoted, nothing is
sent: the amount's error is "Someone at your organisation has just quoted
A$4,800.00. Check the conversation before you send yours.", the typed amount
stays, and the thread is read again to show their quote.

**The billing view** is one `Card`: the organisation's name as its heading,
with a `Chip` beside it naming the state, then one sentence of where Vendor Pro
stands, then what the vendor can do about it. The chip's tone and word per
state (`CHIP` in `BillingPanel.tsx`):

| State                                    | Tone      | Word        |
| ---------------------------------------- | --------- | ----------- |
| No subscription                          | `neutral` | free        |
| Trial                                    | `accent`  | trial       |
| Subscribed, or given Vendor Pro by Cire  | `success` | vendor pro  |
| Cancelled at the period's end            | `pending` | ending      |
| Past due, inside its grace               | `pending` | payment due |
| Off until the Stripe portal sorts it out | `danger`  | on hold     |
| Ended                                    | `neutral` | ended       |

Plans show only where there is nothing to manage instead: free, ended, or
given by Cire. Each plan is a nested card with its price as a `Stat` ("A$49",
"a month + GST") and an outline "Subscribe"; the list is an `auto-grid` at a
13rem minimum, so the two cards sit side by side where both fit and one above
the other on a phone. A "Plans" `Eyebrow` leads the list and names it.
Where the catalogue lists more than one currency, a `SegmentedTabs` radio
beside the eyebrow chooses it; an organisation that has paid before is held
to that currency, and a line says so instead of the radio. "Manage billing"
shows whenever the organisation has any subscription, past or present:
`primary` when the payment needs fixing (past due, on hold), `quiet` under the
plans, `outline` otherwise. One request runs at a time, and its button reads
"Opening Stripe…" while it does. A member who is not an admin sees every
button off and the line "An organisation admin manages billing." A plan list
with nothing on offer is an `EmptyState`, "No plans on offer", naming the
currency a lapsed organisation is held to; it has no action, since the vendor
can do nothing to fill it. Back from
Checkout, the state line and chip give way to "Confirming your subscription…"
until a read finds the subscription held; Stripe still confirming after the
poll is an `info` notice with "Check again", never a claim that it is on.
Checkout closed and the return from the Stripe portal are small `info`
notices, the second ending in "Refresh". Every line of a return sits in one
`role="status"` region that stays mounted until the vendor reads again, so
each outcome replaces "Confirming…" inside it and is announced.

`tests/components/billing.browser.test.tsx` draws the billing view in Chromium
in every state above, plus a member, no plan on offer, the return from the
Stripe portal, a return still confirming and the listing view's past-due line,
at 390 and 1280px, light and dark, on a pinned clock so the dates are the same
on any day. It checks nothing runs off the screen, the strip names the view
shown, every action is a pill, the plan cards sit side by side only at 1280px,
and each plan card's corner is 6px, and writes each picture to
`e2e-artifacts/cire-billing/vendor/`. It also opens a return for an
organisation the vendor is not in, which must land on the picker.

**The availability view** is one `Card`: the organisation's name, a line on
what couples see, a row of statuses to pick from, the calendar, and "Save
calendar". The
vendor picks what days are, then presses the days: one choice, many presses,
one save (the owner's choice).

The statuses are a wrapping row of `glass` `Button`s, `aria-pressed`, in a
`Fieldset` whose legend is "Mark days as": loose pills rather than a strip because five words with their
discs do not fit a phone's width, and a strip would hide the last behind a
scroll. The row is the calendar's legend too, so each pill carries its disc:

| Pick      | Disc                    | Couples read |
| --------- | ----------------------- | ------------ |
| Available | gold, a tick            | Available    |
| Tentative | bronze, a question mark | Tentative    |
| Booked    | red, a bookmark         | Unavailable  |
| Blocked   | a ring, a bar           | Unavailable  |
| Clear     | an empty ring           | nothing      |

Booked and Blocked differ by shape before colour: a job taken is a filled disc,
a day off a ring. A blocked day's wash is neutral, the secondary ink at 10%.
Each filled disc has the thin edge of the host's reply circles, and each glyph's
outline sits in the middle of its disc (host §Status marks).
The calendar is host §7's (A vendor's days) with three differences:

- A day can be pressed, and takes a gold edge under the pointer. A day not
  saved has a dashed edge, which a contrast theme keeps, and its name ends "not
  saved"; the same dashed square stands before the count beside Save.
- Each weekday's name is a button, 32px tall and as wide as its column, that
  marks the month's days under it that have no mark. It takes `quiet`'s colours
  (`buttonLook`) on a 6px corner, a column head's (host §4), and its label is in
  sentence case, as a button's is. Its name says what a press would do
  ("Saturdays: mark as Available", "Saturdays: clear Available"). When that is
  nothing it is `aria-disabled` and drawn at 40%, as a locked Save is. The seven are one tab stop, with
  the arrows, Home and End between them.
- It has no legend of its own.

Save, Discard and the count hold their row at all times, so marking the first
day moves nothing. With nothing to save both buttons are `aria-disabled`, not
`disabled`, so focus stays where it was once a save goes through. The count is a
`role="status"`: "3 unsaved days", "Nothing to save". A save that fails puts a
small `danger` notice above the row, with how many days it left ("Saved 200
days, but not the other 37.") and what to do; the days it left keep their marks.
A save that goes through raises "Calendar saved". When it left a weekday
heading's days as another member had changed them, it says so with the count:
"Calendar saved. 1 day another member had changed was left as it is." A day
pressed itself always takes the vendor's mark, so it never counts.

With no listing the calendar's place holds an `EmptyState`, "There is no
listing yet", with "Open the listing"; it does not say the reader can make one,
since a member may not be able to. A claim awaiting confirmation is an `info`
notice, a draft listing a small `info` notice above the picker, and a failed
read a small `danger` notice with "Try again".

`tests/components/availability.browser.test.tsx` draws the view in Chromium in
each of these states and the Listing view's prompt, at 390 and 1280px, light
and dark, on a pinned clock, measures every day's number and mark's word at
4.5:1 on its wash, today's among them, and writes
each picture to `e2e-artifacts/cire-availability/vendor/`. It also walks the
headings by keyboard. `availability.dom.test.tsx` beside it marks, clears,
saves, fails and splits a save.

`tests/components/soft-shapes.browser.test.tsx` renders the dashboard's listing
editor in Chromium at 390 and 1440px, light and dark, and measures the computed
corners: "Save listing" and "← All organisations" pills, every text field and
select in the listing editor 34px at 14px, short of a pill, the description
textarea 14px, the editor card 16px, the
listing's status chip a pill, a category checkbox the browser's own box. It writes each
screenshot to `e2e-artifacts/cire-soft-shapes/vendor/`. `bun run --cwd cire/vendor
test:browser` runs it; `test:run` runs the unit project alone.

Both house rules from the host portal apply unchanged: anything spread onto an
element takes `SafeProps` (so `innerHTML` cannot reach a primitive), and colour
never carries a meaning on its own.

---

## The one design law, here

> **The container is continuous; only its contents change.**

`VendorApp` holds one `createAutoSize` frame around the whole panel. Switching
view, picking an organisation, opening an enquiry, and moving between an
organisation's Listing, Availability and Billing are all content swaps inside it: the frame
animates between heights and the new contents fade up (`panel-in`), and
nothing in the top bar moves. Inside an organisation the fade starts with the
first switch, as host §4's `view-arrive` does: the view that opens with the
organisation arrives with it, and the view it replaces goes at once. Notices
and states inside the availability and billing views arrive at once, as every
`Notice` does.

`createAutoSize` holds nothing at rest — no pixel height survives the
transition — so a resized window or a late font never fights a stale number.
