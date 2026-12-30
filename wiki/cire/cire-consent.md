---
title: Cire site-wide consent framework
tags: [architecture, privacy, compliance, web, cire]
related:
  - "[[index]]"
  - "[[cire-invite-builder]]"
  - "[[cire-invite-designs]]"
  - "[[cire-landing]]"
  - "[[cire-envelope]]"
last-reviewed: 2026-12-25
---
# Cire site-wide consent framework

Where the guest site's cookie/third-party consent lives, what it governs, and
the rules for adding a vendor to it. Code: `cire/invites/src/lib/consent/` (logic)
and `cire/invites/src/components/consent/` (UI); the categories and the vendor
registry are in `@cire/ui` (`cire/ui/src/consent-categories.ts`,
`cire/ui/src/consent-vendors.ts`), because the guest privacy notice built from
them is published on cireweddings.com too ([[cire-landing#Privacy pages]]).

## Why it exists

Before this, consent was a property of one component. `PinterestBoard.tsx`
carried its own `cire:pinterest-consent` localStorage key, its own module-level
signal, its own prompt and its own copy — and it was the *only* gate on the
site. The Google Maps venue embed made an equivalent transfer (guest IP + UA) to
an equivalent US recipient with no gate at all, not because anyone had decided
that was acceptable but because nobody had written it one. Consent lived
wherever someone had remembered to put it, which meant a new embed shipped
un-gated by default.

The framework fixes the structural problem rather than the Pinterest-shaped
symptom: every third party is governed by one wrapper and declared in one
registry, so a new embed either goes through the gate or is a visible, deliberate
omission. A wrapped embed waits for the guest's yes, the visit count runs until
the guest switches it off (see the defaults below), and each stays listed where
the guest can switch it off again.

## The model

**The site does no personal tracking, and the guest has a switch for exactly
three things.** What the invite stores or loads to work at all — the claim-code
session cookie, the record of these choices, the Turnstile bot check, and the
flag that says whether this device has been shown the envelope opening
([[cire-envelope#Storage]]) — is strictly necessary, needs no consent under ePrivacy, and is described in the
privacy notice instead of being switched. Each of the three
is a third party that sees a guest's IP address and browser the moment it
loads, and each has its own switch. Two show content, and stay off until the
guest allows them. The third, the visit count, is on until the guest switches
it off ([§The visit count](#the-visit-count)).

Cloudflare also sets a cookie of its own on the guest site, `cf_clearance`, from
the bot check it runs on every page. It is strictly necessary, so it has no
switch. No code of ours sets it, so it has no entry in the vendor registry: the
guest notice names it in a paragraph written by hand under the list the registry
builds ([[eprivacy#What we currently set]]).

| Category | Required? | Covers |
|---|---|---|
| `necessary` | yes, never a switch | `cire_session` claim cookie, Turnstile, the consent record itself, the envelope's seen flag |
| `pinterest` | no — "Pinterest moodboards" | The Pinterest moodboard in an event's details |
| `maps` | no — "Google Maps" | The Google Maps venue embed in an event's details |
| `visits` | no — "Visit counts" | Cloudflare Web Analytics, on pages whose addresses hold nothing private ([§What the script can and cannot see](#what-the-script-can-and-cannot-see)) |

Vendors declare which category they belong to; the preferences sheet shows one
switch per optional category, naming its company and linking its privacy
policy. Granting from a blocked embed's in-place button — the moodboard's
"Show it here", or "Allow …" on the framework's default placeholder — grants
that switch and nothing else, and the moodboard's says so before it is
pressed ("switches on Pinterest moodboards in this browser"). Once the
moodboard is on, "Stop showing moodboards" under it (`withdrawCategory`)
switches the same switch off from the same place — one press to give, one to
take back. There is deliberately **no
`marketing`, `advertising` or preferences category**: the site does none of
those, and an unused switch is a claim we would have to keep true. The visit
count's category is `visits`, never `analytics`: a stored cookie may still
carry an `analytics` key given for something else, and a different id keeps
`normaliseGrants` ignoring it.

## Defaults: nothing but the visit count until the guest decides

| Category | Applies before a decision? |
|---|---|
| `necessary` | yes |
| `pinterest` | no |
| `maps` | no |
| `visits` | yes |

Pinterest and Google Maps are off until the guest allows them — prior consent,
the ePrivacy posture for EU and UK visitors, applied to every guest. The visit
count is on for a guest who has never answered: the owner's choice of
2026-12-24, whose risk [[eprivacy#Counting visits without asking first]]
records. The prompt
holds the invite's pages until it is answered, so in practice the guest
decides on the first visit. Before then, and after a refusal, the map's place
is taken by a compact card drawn in the invite's own colours, with the
address above it and "Open in maps" below — links out to the guest's own
map app, which the guest follows —
and the moodboard's by one block that says the board is on Pinterest, links
out with "Open on Pinterest", and, for a board that can be shown in the page,
offers "Show it here". Nothing from either company loads until the guest
allows it.

### Three grant maps, and why they can't be collapsed

| Function | Meaning |
|---|---|
| `defaultGrants()` | **The floor.** Required only. What "Reject all" writes, what applies before the cookie has been read, AND what applies while the browser holds an earlier answer nobody can use. |
| `preDecisionGrants()` | **Unasked.** Each category's `defaultGranted`: the floor and `visits`. |
| `allGrants()` | Everything. What "Accept all" writes. |

Two traps this separation exists to avoid:

1. **Refused ≠ unasked.** A guest who was never asked is counted; one who
   refused is not. And only a refusal is a decision: unasked re-prompts, refused
   never does.
2. **Pre-hydration ≠ unasked.** `record() === null` means "we haven't looked
   yet" before hydration and "we looked, there's nothing" after. Only the second
   may resolve to the pre-decision defaults; the first must hold at the floor, or
   every page load would ignore a refusal for one tick. Enforced in
   `store.ts`'s `isCategoryGranted`.

## The visit count

`VisitCount.tsx`, inside `ConsentBanner`, adds Cloudflare Web Analytics' script
(`https://static.cloudflareinsights.com/beacon.min.js`) through the same
`<ConsentGate>` as the embeds. The page adds it, not Cloudflare's automatic
setup: a script added at the edge would load whatever the guest chose. The
owner's steps are in [[production-deploy#3.3b Cloudflare Web Analytics on the guest site]].
Only the production release has a token (`PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN`);
with none there is no script, no request and no error. With one, the release's
smoke check fails if a page's HTML names Cloudflare's script, since a copy there
is the edge's and not ours.

The script is added after the page's `load` event, so it never competes with the
hero photo. The guest may have refused in another tab by then, so the cookies and
the addresses are read again just before.

### What each stored choice means

| The browser holds | Counted? | Asked? |
|---|---|---|
| Nothing | Yes | Yes |
| A current record with `visits: true` | Yes; an off marker beside it is deleted | No |
| A current record with `visits: false`, or a value that is not a boolean | No | No |
| A current record that does not name `visits`, whatever else it allows or refuses | No | No |
| A record under another policy or structure version, or one that does not parse | No, until they answer | Yes |
| On https, only the bare `cire_consent` | No, until they answer | Yes |
| Only the off marker | No, until they answer | Yes |
| No cookies allowed at all | No, until they answer, and the answer holds for the open page | Yes |

So `null` is not always "never asked". `mayHaveAnsweredBefore` (`cookie.ts`)
looks for any trace of an earlier answer, and a trace keeps the floor.

### A refusal is kept in a second cookie

The record lapses after 182 days, and Safari keeps a cookie written by a page
for seven at most. A lapsed refusal would read as "never asked" and be counted.
So the page also asks the server for the **off marker**, `__Host-cire_visits_off=1`
(`cire_visits_off` over http), which a response may set for 400 days:
`POST /cire/visits-off` (`src/pages/cire/visits-off.ts`). The answer is the same
for everyone, reads nothing but the request's scheme, and can only turn counting
off.

- A usable record beats the marker, because every save writes the record at
  once. So an answer that arrives late cannot undo a newer yes.
- The page asks after every save with the count off, and again on each page load
  while the marker is missing and the stored choice **refused**: it says
  `visits: false`, or it allows nothing optional. A record that allowed an embed
  and does not name `visits` is not counted, but is not made a refusal.
- A yes deletes the marker.

A guest is counted again without answering only when every trace is gone: they
cleared the browser, 400 days passed, or no request for the marker ever
succeeded and the record then lapsed.

### Switching off with the script in the page

`stopVisitCount` takes the settings off the script's element and off `window`.
A script still downloading then does nothing, and one already running sends
nothing more. This leans on how Cloudflare's script reads its settings, which
Cloudflare may change. A withdrawn yes also reloads the page, as for any vendor
with `runsInPage`. A **first** answer never reloads: a reload would make refusing
slower than accepting, and would lose an invitation code filled in from the link.
If Cloudflare changes the script, a first refusal could be followed by one last
post for that page. No later page loads the script.

A refusal in another tab stops this one too: `ConsentBanner` reads the cookie on
`visibilitychange` and `pagehide`, before the script's own listener runs. It
only stops the count, and never reloads, so a half-typed reply is safe.

### What the script can and cannot see

**What it sends,** read from the script Cloudflare serves (version `2026.10.1`):

- the page's address and the page the guest came from, both without their query
  string and fragment;
- how fast the page loaded and responded, and which elements the timings are
  about, as CSS selectors. For the slowest response that is the element the guest
  used, and whether by pointer or keyboard;
- the address of the page's largest image, which holds the wedding's slug;
- the browser and its version, and the operating system's version, which it asks
  the browser for.

The request itself carries the IP address, from which Cloudflare takes the
country, and the browser and device type. Cloudflare says it drops the IP address
at the data centre that receives it and
[does not store it](https://developers.cloudflare.com/speed/observatory/rum-beacon/).
The script sets no cookie and writes no storage.

*Read 2026-12-25 — `curl https://static.cloudflareinsights.com/beacon.min.js`*

**What it could read.** It runs in the page, so it could read all the page can:

- the claim code while the guest types it;
- the RSVP form, with its dietary answers;
- the household's own API answers, since the browser sends the session cookie for
  any script on this origin. `GET /api/claim/session` answers with the
  household's claim code.

Only Cloudflare's conduct limits that. The script has no integrity hash:
Cloudflare changes the file in place, and says there is
[no safe way to add one](https://developers.cloudflare.com/web-analytics/faq/)
to a copy the site adds. The content policy only reports
(`CSP_ENFORCE = false`), and once enforced would still allow posts to
Cloudflare's collector. This trusts no new company: Cloudflare already serves
this site and holds its database.

**It is not added where an address could hold a claim code.** This keeps a code
out of the addresses the script sends; it does not put a code typed into the page
out of its reach. An invitation link can carry one in `?code=`. Script in the page
can read four kinds of address:

- the one showing;
- the one the page was opened at, which the browser keeps in its navigation timing
  after the code has left the address bar;
- the referrer;
- where the browser has the Navigation API, each page of this site in the tab's
  history, and the page this one replaced.

`pageMayBeCounted` (`visit-count.ts`) checks them all, and a page view that fails
is not counted, even after the code has gone from the address bar. An address the
browser holds back (`null`) fails. An invitation takes the code out of its own
address, and so out of the history, so the page opened from it can be counted. A
legal page leaves the code where it is, so no page reached from it in that tab is
counted.

It is an allowlist, so a new secret or a mangled link needs no new rule:

- The path must be one of the site's page addresses: `/<slug>`,
  `/<slug>/registry`, `/cire/invite`, `/cire/registry`, `/privacy`, `/terms`.
- The two `/cire/` pages may take `slug`, a wedding's name in lower-case letters,
  digits and hyphens. The gift list may also take `gift`, `thanks` or `cancelled`.
  Anything else, a repeated parameter or a fragment refuses.
- A referrer on this site meets the same rule. One on another site must be a bare
  origin.
- **Only a page that found its wedding is counted.** A claim code in lower case
  has the shape of a wedding's slug, so no address rule can tell them apart. When
  the lookup fails for any reason, the invitation, the gift list and the not-found
  page pass `countVisits={false}` to the banner. They also send no referrer, and
  the browser then holds their address back from the next page, so that is not
  counted either.

Give a new guest page, or a new parameter on one, an entry in `COUNTED_PAGES`
only if nothing in it is private. Without one its visits are not counted.

## Files

Paths are under `cire/invites/src/`, except the first two, which are in
`cire/ui/src/` and imported as `@cire/ui/consent-categories` and
`@cire/ui/consent-vendors`.

| File | Responsibility |
|---|---|
| `consent-categories.ts` (`@cire/ui`) | The categories — `necessary` and the three switches, `pinterest`, `maps` and `visits` — with their display metadata. |
| `consent-vendors.ts` (`@cire/ui`) | **The vendor registry** — one source of truth (see below). |
| `lib/consent/record.ts` | The persisted record: versions, grant normalisation, encode/decode. |
| `lib/consent/cookie.ts` | Cookie transport (`__Host-cire_consent` / `cire_consent`), and the off marker. |
| `lib/consent/visit-count.ts` | Cloudflare's script: which page views may have it, adding it, stopping it. |
| `pages/cire/visits-off.ts` | Sets the off marker. |
| `lib/consent/store.ts` | Module-level Solid signals shared by every island. |
| `components/consent/ConsentGate.tsx` | The wrapper + the default blocked-content placeholder. |
| `components/consent/ConsentBanner.tsx` | The first-layer prompt — a dialog on the invite's pages, a bottom banner on the legal pages — and the standing `ConsentPreferencesLink`. |
| `components/consent/ConsentPreferences.tsx` | The "Choose" dialog. |
| `components/consent/VisitCount.tsx` | The visit count, behind the gate. |

Tests put the consent cookie and store into a known state with
`seedConsentForTest` and `resetConsentForTest`, in
[`cire/invites/tests/test-support/consent.ts`](../../cire/invites/tests/test-support/consent.ts).

## The vendor registry is the source of truth

`consent-vendors.ts` drives the preferences dialog, the guest privacy notice's
lists (`cire/ui/src/guest-privacy-notice.astro`, published on the
guest site's `/privacy` and at cireweddings.com/privacy/guests), and
(by test assertion) the CSP origin allowlist in `lib/security-headers.ts`.
One vendor is described outside those lists: the notice's list holds what is off
until allowed, so the visit count has a paragraph written by hand in words the
owner approved. The registry still supplies the company it names and the link to
that company's policy.
Without it the same facts live in four places that drift independently — the
consent copy inside the component, the privacy prose, the CSP, and
`wiki/compliance/subprocessors.md` — and forgetting one produces either a CSP
block (loud) or an undeclared transfer (silent, and the one that matters).

The registry's own shape is tested in `cire/ui/tests/consent-vendors.test.ts`;
its join with this site's CSP and `<ConsentGate>` ids in
`cire/invites/tests/lib/consent/vendors.test.ts`.

**To add a third party:**

1. Add a `ConsentVendor` entry to `CONSENT_VENDORS`. A `"gated"` vendor must
   also declare `runsInPage` (see below); the type check fails until it does.
2. Add its origins to `CSP_DIRECTIVES` in `lib/security-headers.ts` —
   `vendors.test.ts` fails until you do.
3. Give it its own switch: a category in `consent-categories.ts`, off by default
   (`visits` is on by the owner's choice, not a pattern to copy), with
   a title the placeholder's "Allow" button and the preferences sheet use.
   Wrap the component in `<ConsentGate category="…" vendor="…">`, and check the
   prompt's copy still names it.
4. Bump `CONSENT_POLICY_VERSION` in `record.ts` if an existing category's
   meaning changes. A new category needs no bump (see below).
5. Add a row to the root `[[compliance/subprocessors]]` register.

### `enforcement: "gated" | "always"`

Each vendor states plainly whether the gate actually blocks it. A registry that
listed a vendor the gate didn't block would be a lie told in a compliance-shaped
voice.

- `"gated"` — the guest's choice genuinely controls it: no request is made while
  the category is switched off. Pinterest and Google Maps both mount inside the
  click-opened details sheet, and the page adds Cloudflare's script only after it
  has read the guest's choice, so none is in server-rendered HTML and a
  client-side gate is sufficient. Whether a gated vendor starts on or off is its
  category's `defaultGranted`.
- `"always"` — loads regardless: the first-party storage the invite needs (the
  session, the consent record, the opened envelope) and Cloudflare Turnstile,
  which the code form cannot work without. The dialog and `/privacy` list them
  as strictly necessary. A third party whose resource sits in the `<head>` of
  the server-rendered document cannot be gated at all, so it is self-hosted
  instead, as the site's fonts are.

### `runsInPage` — gated vendors only

Every `"gated"` vendor states where its code runs, because that decides whether
switching its category off needs a page reload (see the next section).
`ConsentGate` unmounts the embed either way; the question is whether the unmount
stops everything the vendor started.

| Vendor | `runsInPage` | Why |
|---|---|---|
| Pinterest | `true` | `pinit_main.js` is a `<script>` in the invite page. Its globals, listeners and timers outlive the unmount. |
| Google Maps | `false` | The embed is a sandboxed cross-origin `<iframe>`. Removing it destroys that browsing context and everything running in it. |
| Cloudflare Web Analytics | `true` | `beacon.min.js` is a `<script>` in the page, and its listeners outlive the unmount. |

Storage is not the test. A reload clears neither a vendor's storage on its own
origin nor anything it wrote to ours, so a vendor that sets cookies but runs
only in its own frame is still `false`.

## Storage

A cookie, `Path=/`, `Max-Age` 182 days, `SameSite=Lax`. Not `HttpOnly` — client
code rewrites it.

**One name per origin.** On https the cookie is `__Host-cire_consent`; on http
(local dev) it is the bare `cire_consent`, because `__Host-` cookies are
rejected outright without `Secure`, which http can never set. `cookie.ts`
chooses the name once (`consentCookieName`) for both writing and reading, and
**a secure origin never reads the bare name** — not as a fallback, and not to
carry it over onto the `__Host-` name. A script on a sibling
`*.cireweddings.com` origin can set a `Domain=.cireweddings.com` cookie of the
bare name, and honouring it would let that origin decide for the guest — turn a
stored refusal back into "allowed", or answer the prompt on a first visit.
`__Host-` is a browser-enforced promise (rejected without `Secure`, `Path=/`,
and no `Domain`), so only this origin can have set it.

The cost is one question: a guest whose choice exists only under the bare name
on https is asked again. Nothing migrates it.

**The client can rewrite the cookie, so every field is checked.** `record.ts` checks `decidedAt` as it does the two version fields: it fails closed, and a length bound refuses a multi-kilobyte string.

**Why a cookie and not `localStorage`** (which the old Pinterest gate used): a
cookie is the only store the server can read. Both currently-gated embeds mount
client-side, so localStorage would technically do — but that is a property of
where those two components happen to live, not of the framework. The moment a
third party needs to load from the `<head>` or from SSR'd markup (an analytics
tag, a chat widget, the font `<link>`), a client-side store is structurally too
late: the request has gone before any script reads it.

`SameSite=Lax` not `Strict`, because a guest arriving from the couple's emailed
link is a cross-site top-level navigation and `Strict` would withhold the cookie
on exactly that first hop — re-prompting someone who already decided.

### Withdrawal stops code that already ran

Switching a category off unmounts its gated embeds immediately — `ConsentGate`
doesn't render children, it disposes them, so no further request escapes. For
an embed that runs in its own iframe, that is a full teardown. For one whose
script ran in the invite page, it is not: the globals it set, the listeners it
attached and the timers it started stay live after the DOM node is gone. A
guest who allowed the moodboard, opened an event's details sheet and
later switches it off does so with a third-party context already live.

`saveConsent` (`store.ts`) reloads the page — `location.reload()`, via an
injectable module-level `reloadPage` reference so tests can substitute a spy.
The reload stops the vendor's code; it does not clear storage the vendor has
already written. Three conditions gate it, all load-bearing:

1. **A stored yes that is revoked, only.** Not a refusal turned into a yes, not a no-op save, not
   a first-time grant — none of those leave anything to tear down. Not a first
   answer either: only the visit count can have run before it, and
   `stopVisitCount` stops that in place.
2. **A vendor with `runsInPage` must have rendered under the revoked category
   this visit.** `ConsentGate` calls `noteGatedContentLoaded(category, vendor)`
   when it renders children — never for the placeholder, which runs no
   third-party code — and the store keys what it records by the gate's own
   category, the one whose revoke unmounts the embed. Two cases skip the reload.
   A guest who saw only the map loses nothing to a plain unmount. And both
   embeds mount only inside a click-opened event details sheet, while the
   first-layer prompt holds the invite until it is answered, so a guest who
   answers it has almost never opened either. A reload in either case would spend a full
   document load, every island's hydration and a re-fetch of the invite to
   clear nothing. The record is a plain module-level `Map`, not a signal:
   nothing renders from it, and it resets on reload, which is exactly right,
   since a reload is what clears the thing it tracks.
3. **The cookie write must have actually succeeded**, checked with a read-back
   of `document.cookie` (`writeConsentToDocumentAndVerify` in `cookie.ts`)
   rather than trusting that the write call merely returned — it swallows
   failures by design (see "Storage" above). Reloading on an unpersisted
   refusal would discard the very refusal the reload exists to enforce: the
   guest would watch the page reload believing they'd just refused, and land
   back on the pre-decision defaults with no record of having tried.

The preferences dialog states this plainly rather than leaving it implicit — a
silent reload the guest didn't expect is its own kind of surprising — and says
the page "may" reload, because condition 2 means it does not always happen:
"What you turn off stops when you save, and the page may reload." It also
says "Data already sent can't be recalled.": neither the unmount nor the
reload takes back what a vendor received or stored. That is the short form;
`/privacy` states it in full, naming the company and when the data left.
`ConsentBanner.test.tsx` pins both sentences.

### Two versions, two jobs

- `CONSENT_RECORD_VERSION` — the storage shape. Bump when the record's structure
  changes incompatibly.
- `CONSENT_POLICY_VERSION` — the disclosure. **Bump whenever the vendor list or
  what a vendor does materially changes.** A guest who agreed to a Pinterest
  embed has not thereby agreed to whatever we add next month, so their stored
  consent was never *informed* about the newcomer and cannot be reused. A
  mismatch decodes to `null`, which re-prompts.
  A new category with its own id needs no bump: a record that does not name it
  reads as off for it, so no earlier answer is used for the newcomer, and a bump
  would throw away every stored refusal.

### `null` vs "refused everything"

The distinction the design turns on. `null` (no usable record) means **ask**:
show the prompt; with no trace of an earlier answer, it means never asked. A
record with every optional grant `false` means **refused**: never re-ask. A
prompt that reappeared after a refusal would be nagging the guest towards consent.

## Hydration rule

`record()` starts `null` and is only populated in `hydrateConsent()`, which runs
from `onSettled`. This keeps the server-rendered markup and the first client
render identical (both show the un-consented state), and nothing third-party can
load in the gap because gates deny until the same hydration completes. Every
gate calls `hydrateConsent` itself rather than depending on a prompt having
mounted first.

## UI rules that are not negotiable

- **On the invite's pages the prompt is a dialog the guest must answer.**
  The first-layer prompt is an `@shared/ui` `Modal` sheet at every width on
  every design's pages, the gift registry and the 404 page. Nothing but an
  answer closes it, so once answered nothing is left over the invite's hero.
  - `closedby="none"` keeps Escape away from it in every browser, since
    `Modal` reads the attribute before it acts on the key, and keeps the back
    gesture away in browsers that support the attribute, where the back
    gesture then goes back a page, as it does anywhere else. Elsewhere the
    back gesture fires a `cancel`, which is refused, and where the browser
    will not allow that (it does only after the guest has interacted), the
    dialog closes and a fresh one opens at once — so in those browsers the
    back gesture does nothing until the guest answers. A tap on the backdrop does
    nothing (`dismissable={false}`). There is no close button.
  - **It opens on its heading.** Focus never starts on an answer, which would
    be a nudge, nor on a link, where a stray Enter would leave the page.
  - **It links to both legal pages,** because it blocks the footer that
    otherwise carries them. The legal pages show the banner, never the
    dialog, so the guest can read the notice before deciding.
  - **A page restored from the back/forward cache reads the cookie again**
    (`refreshConsentFromDocument` on `pageshow`), so a guest who answered on
    the privacy notice and pressed back is not asked a second time.
- **On the legal pages the prompt is a banner.** `LegalPage.astro` passes
  `prompt="banner"`: the prompt links there, and a dialog would stand between
  the guest and the notice they came to read. The banner rides the bottom of
  the screen at every width (`sticky`, the last box on the page), so at the
  end of the page it rests below the footer instead of over it, and while it
  is up the page keeps a bottom scroll padding of its height, so whatever Tab
  moves to is scrolled clear of it.
- **The prompt says what is off and what is on, and which answer changes it.**
  It names Google and Pinterest and what they would see, says their content stays
  off until the guest allows it, and names "Accept all" as the answer that does.
  It says visits are counted, by whom, and that "Reject all" switches that off.
  Asserted by test.
- **Refusing is exactly as easy as accepting.** The prompt's three answers are
  "Accept all", "Reject all" and "Choose", in that order, all drawn by one
  component (`BannerButton`, `cta` style) at the same size and weight: no
  answer is highlighted. "Reject all" is the refusal's one name, everywhere.
  Both forms render the same three buttons. `ConsentBanner.test.tsx` asserts
  the order and that the classes match, and `ConsentBanner.browser.test.tsx`
  that the dialog paints all three alike at 320, 390 and 1440px. `cta` ink is
  gold-ink, which the palette derivation holds at 4.5:1; a gold fill at rest is
  avoided because the derivation holds it at only 3:1 against the page ground.
- **"Choose" opens a small sheet with the three switches and Save** — nothing
  else. Each switch names its company and links its privacy policy, and each
  saves independently. The switches scroll and Save does not (`Modal`'s `frame`
  with a `ModalFooter`), so Save is in view on any screen
  (`consent-dialog-surface.browser.test.tsx`).
- **Rendering never writes a record.** The defaults apply without fabricating a
  decision, so the prompt keeps appearing until the guest genuinely makes one.
  An implied consent silently promoted to a stored, timestamped one would cost
  them the chance to refuse.
- **The sheet's switches show what is actually loading** — on a first visit,
  both embeds off and the visit count on.
- **A switch the guest did not touch is saved on only if the stored choice is on
  too** (`saveShownConsent`), since another tab may have answered while the sheet
  was open. "Show it here" and "Stop showing moodboards" also start from the
  stored record, not this tab's memory.
- **The sheet's switches are a local draft** until Save. A guest who flicks a
  switch to see what it covers and then closes the dialog has granted nothing.
- **Withdrawal is permanent and findable** — `ConsentPreferencesLink`,
  labelled "Privacy choices", in the footer's legal row on every page
  (`GuestFooter.astro`, which fills `@cire/ui`'s footer's `consent` slot and
  gives it the class `consent-link` the footer styles it by), plus a copy on
  `/privacy`.
- **What is switched on in place is switched off in place.** The moodboard is
  the one embed a guest can switch on from inside the details sheet, where the
  footer is out of reach behind the modal, so while it is on the sheet carries
  "Stop showing moodboards" under it. Its note says the page reloads, which
  is the teardown for Pinterest's in-page script (§Withdrawal stops code that
  already ran). It ignores a press for the half second after "Show it here",
  so the second tap of a double tap cannot undo the first. The map has no
  in-place grant, so it needs no in-place withdrawal.
- **The consent dialogs reach above the details sheet.** The sheet is a
  `showModal()` dialog, so it renders in the **top layer**, which no `z-index`
  reaches — see [[component-library]] §What has to sit above a
  modal, and [[top-layer-over-z-index-stack]] for why the guest site's scale
  ranks nothing against a sheet. The first-layer prompt and the preferences
  dialog are `showModal()` dialogs too, and carry no `z-index` because they
  have nothing to rank against. An undecided guest cannot open a sheet: the
  prompt holds the page until it is answered, and if it arrives while a sheet
  is already open it opens above it. The embeds in the sheet offer no way
  into the preferences — the footer's "Privacy choices" is the route from
  the invite's pages, and the moodboard's own switch-off is the route for the
  one thing the sheet can switch on — but a gate left on the default
  placeholder would: its
  "Privacy choices" opens the dialog as the blocking one, and the sheet goes
  inert beneath it. The banner carries `Z_LAYER.CONSENT` (200) and
  appears only on the legal pages, which have no sheets.

Only `ConsentBanner` draws the dialog, and every page mounts one.
`ConsentPreferencesLink` is a button that asks for it, so a page with several
links still opens one sheet with one draft. A press before the banner's island is
ready is kept, and the sheet opens with the stored choices once it is.

The banner draws nothing until its own island mounts. Every island shares the consent store, so another island may have filled it first; drawing the prompt during this island's hydration would then differ from the server's empty markup, and Solid abandons the island. "Choose" swaps the first-layer dialog for the preferences dialog in one update, so the top layer never holds two modal dialogs.

Closing the preferences dialog is not a decision. Escape and a backdrop tap throw the draft away and play the dialog's exit; once it has finished, `afterClose` calls only `closeConsentPreferences`, so no way out of it writes a record. Save closes it through the store at once, with no exit, since a withdrawn consent may reload the page. It uses `@shared/ui`'s `Modal`, not the invite's `AnimatedModal`, because `/privacy` and `/terms` carry no invite theme.

## Legacy migration

The old `cire:pinterest-consent` key is **deleted on hydration, not migrated**:
that click was given against an older disclosure, so it is not consent to the
current one. Those guests are asked once more.

**`CONSENT_POLICY_VERSION` is `2026-10-08`.** Records made under `2026-07-29`
held a single `embeds` grant for both third parties together; reading it as a
yes or a no to the two separate switches would answer a question the guest was
never asked, so those records decode to `null` and the guest is asked again.
`CONSENT_RECORD_VERSION` is unchanged: a current record that still carries the
keys of removed categories (`functional`, `analytics`, `embeds`) parses, and
`normaliseGrants` ignores the extra keys.

## The two embeds, once allowed

**Google Maps** (`MapPreview.tsx`) is a cross-origin `<iframe>`. It sends `referrerpolicy="strict-origin"`, which keeps the invite's path, with its slug and any `?code=`, out of Google's `Referer` while still sending the origin Google's key restriction checks. Its `sandbox` grants scripts, same-origin and popups only; with no `allow-top-navigation` or `allow-forms`, the frame cannot move the guest's page.

**Pinterest** (`PinterestBoard.tsx`, `pinterest.ts`) has two URL gates, each re-parsing with `URL` against a host list: `isSafePinterestLinkUrl` (https on a Pinterest host, `pin.it` included) for the plain `<a href>`, and the stricter `isEmbeddablePinterestBoardUrl` (a `/<user>/<board>` path) for the embed. The half that loads `pinit_main.js` is its own component, mounted only inside `<ConsentGate>`, which renders no children without consent, so the script cannot be requested before the guest allows it. Pinterest offers no SRI hash for the script, so the consent gate stands in for one, and the request sends no referrer.

Success is read from the page, not from an event: Pinterest's script strips `data-pin-do` from the anchor and adds an iframe or a `[data-pin-internal]` element, and a `MutationObserver` watches for either. Tracker blockers (EasyPrivacy lists `pinit_main.js`) stop the script or its later requests with no `error` event, so a cutoff scaled by `navigator.connection` ends the wait; iOS Safari has no `navigator.connection` and gets the slow cutoff. A failed embed falls back to the moodboard block and never asks for consent again: the guest already gave it, and asking would blame consent for a failure on Pinterest's side. Withdrawing after the script ran reloads the page ([[#Withdrawal stops code that already ran]]).

## Where it's mounted

`<ConsentBanner client:idle … />`, the dialog, in five document shells:
`frames/classic/Document.astro`, `frames/gala/Document.astro`,
`frames/atelier/Document.astro`,
`components/gift-registry/GiftRegistryDocument.astro` and
`components/NotFoundDocument.astro`. The first four pass `countVisits` as whether
the lookup found the wedding, and the not-found page always passes `false`
([§What the script can and cannot see](#what-the-script-can-and-cannot-see)). The
sixth shell, `layouts/LegalPage.astro`,
mounts the banner after the footer, through `@cire/ui`'s legal layout's
`after` slot: `<ConsentBanner slot="after" client:idle prompt="banner" />` (see
the UI rules above). All six end on `GuestFooter.astro`, which carries the
standing control.
`tests/layouts/legal-layout.test.ts` reads the six shells and the footer as
text and fails if either form moves, if a shell drops the footer, or if the
footer drops the control. `tests/pages/visit-count-shells.node.test.ts` renders
the pages and checks what each passes when the lookup finds the wedding, finds
none, or fails.

## Not covered

- **The organiser portal** (`cire/host`) has no consent surface. It loads
  no third-party embeds, and its users are authenticated hosts rather than
  guests. If it ever gains one, promote `lib/consent/` to a `@cire/consent`
  package rather than copying it.
