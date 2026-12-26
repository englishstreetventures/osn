---
title: "The RSVP dwell is a budget, and the page says the save aloud"
tags:
  - decision
  - cire
  - accessibility
  - frontend
related:
  - "[[cire]]"
  - "[[cire-rsvp-deadline]]"
  - "[[cire-invite-designs]]"
  - "[[toast]]"
  - "[[browser-tests]]"
  - "[[decisions/README]]"
last-reviewed: 2026-12-25
---

# The RSVP dwell is a budget, and the page says the save aloud

When a guest saves an RSVP, the cire invite's sheet swaps its Save label to
"Saved", locks its controls, and holds before closing itself. Once it has
closed, a live region at the root of the page says "Your RSVP for … has been
saved." The hold and the words are timed apart: no dwell number bears on whether
the save is heard.

| Constant | Value | What it is |
|---|---|---|
| `SAVED_DWELL_MS` | 600 | A **budget** spent from the click. Whatever the request spent is deducted from it |
| `SAVED_DWELL_MIN_MS` | 300 | A **floor** under the budget, sized by the "Saved" label |
| `SPEAK_AFTER_CLOSE_MS` | 150 | How long after the sheet closes the words go into the region |

The first two are in `cire/invites/src/components/rsvp-saved.ts`, the third in
`cire/invites/src/components/createRsvpSavedStatus.ts`.

## Why the sheet holds at all

A sheet that is simply gone is indistinguishable, to a guest, from a mis-tap
that dismissed it — the reply is recorded and nothing says so.

## Why a budget, not a fixed hold

A fixed hold started when the reply lands **stacks on the round-trip**, and the
RSVP POST is a run of D1 round trips behind a Worker: the guest waits through
"Saving…" before the hold even begins. A budget spent from the click means a
slow reply eats the hold instead of adding to it.

The floor bounds how far that goes. Up to the **knee** — a reply of
`SAVED_DWELL_MS - SAVED_DWELL_MIN_MS`, 300ms — click-to-close is flat at
`SAVED_DWELL_MS`. Past the knee the total is `request + SAVED_DWELL_MIN_MS`,
which grows with the network again.

`rsvp-saved.test.ts` pins the knee as a *relationship between the two
constants*, so it stays true of whatever they are retuned to.

## Why the floor is 300

It is the time a guest has to see the button read "Saved" before the sheet
goes. It answers to that label alone. 300ms is a judgement, not a measurement.

## Why the words come from the page, after the close

- **The sheet unmounts the moment the dwell ends**, and focus goes back to the
  event card. A live region inside it would go with it, and a focus change is
  what cuts a queued polite message short.
- **The sheet is a modal dialog** (`showModal()`), so everything outside it is
  inert. A region at the page root is out of the accessibility tree while the
  sheet is up, and words put in it then are never spoken. So the panel hands
  the event's name to the page as the save lands (`onSaved`), and the page holds
  it until no sheet is open, whichever event's it is and however it closes: at
  the end of the dwell, or by a guest who closed it first. Two events saved
  before then are both named.
- **The region is mounted from the first render and never conditionally**, since
  a region created together with its words is often missed. It is empty as the
  sheet closes, and the words go in 150ms later: by then focus is on the card
  and the region is exposed. The 150ms is a judgement, not a figure measured
  with a screen reader.
- **An open sheet empties the region, and so does a save that lands with none
  open.** So a second save of the same reply changes the region's text, in a
  later task than the one that cleared it, and is said too. Emptying it is
  silent: a polite region speaks what is added.
- **Signing out empties it**, so the next household to use the device does not
  find the last one's event in it.

## A save that ends after the sheet has closed

The guest can close the sheet while the button reads "Saving…", and the save
goes on. How it ends is shown as a toast:

- **Landed:** the same toast as any save, and the page says it aloud, once.
- **Refused, or not known to have landed:** an error toast in the words the open
  form would use. It is an ordinary error toast, so it announces itself. One
  raised while another event's sheet is up is seen, and is inert until that
  sheet closes ([[toast]]).
- **The household has signed out, or another has signed in:** nothing. The panel
  asks the page whether it still shows that household (`isShowing`, from
  `createInviteSync`).

## Said once

Three things could speak for one save. One does:

| | Seen | Said |
|---|---|---|
| The page's region (`RsvpSavedStatus`) | No, `sr-only` | Yes, once, after the close |
| The toast | Yes | No: raised with `politeness: "off"` ([[toast#Accessibility]]) |
| The sheet | The button reads "Saved" | It has no live region for the save |

The toast has to be silent on purpose. It is raised while the sheet is up, so it
is inert at first, and becomes exposed with its words already in it as the sheet
closes, which a screen reader may read as new.

`cire/invites/tests/frames/InvitePage.saved-status.test.tsx` holds this in the
three frames, with a listener that hears what a live region says.
`InvitePage.saved-status.browser.test.tsx` beside it reads Chrome's own
accessibility tree: no region outside the sheet is exposed while it is up, and
as the words go in no modal is open, focus is on the card, and the page's region
is the one live region naming the save.

## What would make this worth revisiting

- A run with VoiceOver on iOS, which puts a real number on the 150ms.
- The RSVP POST becomes quick enough that most replies land before the knee,
  which makes the budget bind in the common case rather than the floor.

Nothing else is timed against the dwell: the Respond-button celebration is
measured from the moment the sheet uncovers that button (see
`rsvp-responded.ts`), and the toast is up before the close and stays up past it.
