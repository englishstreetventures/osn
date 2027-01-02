# @tools/e2e

## 0.3.95

### Patch Changes

- 46f6ff1: Move the dependencies to releases past their wait: Elysia 2.0.0-rc.13, UI SDK 0.1.0-beta.26, TypeScript 7.1.2, Astro 7.5.5, Vite 8.4.6, Wrangler 4.171.0 and the rest. The two Astro patches go, since their fix is released. Cire host setup links its own stylesheet before it opens. A dialog or menu that is removed while it closes tells its host nothing, and the command palette opens on its first row each time.
- Updated dependencies [46f6ff1]
  - @osn/db@0.38.1
  - @pulse/db@0.20.48

## 0.3.94

### Patch Changes

- 8f1d75f: `/api/support/open` takes a request for help from the invite and from cireweddings.com, which may call no other route of cire-api from a browser. Its read says whether the form may be offered, and its send opens a ticket with no profile on it, after a Turnstile check and at most 5 times a minute from one address. Without `SUPPORT_TURNSTILE_SECRET_KEY` the form stays shut on a deployed tier, and no tier opens it yet.
- 8f1d75f: The support Worker's `status` answers `signedOutFull` too: whether today's 200 guest and signed-out tickets have all arrived. The inbox says "Email accepted" once Cloudflare has taken an answer, since the mailbox can still refuse it. The owner hears that the day is full when its 200th ticket arrives, and at a refusal if that alert was not written or has been cleared. A repeat of an earlier send writes an alert that was not written, and leaves one they have cleared. A ticket that fills the day again gives the open alert a new time, so a page drawn earlier cannot clear it. An alert that cannot be written is logged with its method.
- Updated dependencies [8f1d75f]
  - @shared/dev-urls@0.5.3

## 0.3.93

### Patch Changes

- f3a09a5: cire-api serves support requests from hosts and vendors under `/api/support`, over a service binding to the Musubi support Worker. The routes are closed unless `SUPPORT_OPEN` is `"true"`, which no deployed tier sets. On dev, a deleted account or profile, a removal of someone's Cire data and a purged wedding are queued in `support_forgets`, in osn-api's and cire's databases, until the Worker has twice confirmed that it forgot them. An account export holds the person's support tickets there. Production binds no support Worker, queues nothing for one and exports nothing from one. The Worker's `open` for Cire takes `begunAt`, and its `forgetPeople` a time for each person. `dev:cire` and `dev:osn` start the Worker locally.
- Updated dependencies [f3a09a5]
  - @osn/db@0.38.0
  - @shared/dev-urls@0.5.2

## 0.3.92

### Patch Changes

- fa7d111: The `cire-soft-shapes`, `cire-window-sizes` and `guests-speed` flows wait for a recorded reply to land, by the focus it gives back, before they go on. `cire-soft-shapes` records its reply on a seeded event and reads the badge in that guest's own row. `guests-speed` times a reply that no question stops. The local API servers and the suite's stand-ins hold an idle connection for 255 seconds, up from Bun's ten, so a request that reuses one after a short pause no longer meets `ECONNRESET`.

## 0.3.91

### Patch Changes

- a473580: A page, part or menu of the host portal whose code did not load says so and offers another try, then a reload, instead of staying blank.

## 0.3.90

### Patch Changes

- 2abc668: The end-to-end suite runs the support Worker and drives its inbox in a browser.
- Updated dependencies [2abc668]
  - @shared/dev-urls@0.5.1

## 0.3.89

### Patch Changes

- 193fce2: Codes counts and lists the households from one read, counts every household a re-mint gives a new code, and reads them again as the confirmation opens and after a re-mint that may have changed some. While a re-mint nobody answered may still be running, the message offers no code. The confirmation takes the keyboard's focus and gives it back. A redeemed code sets the wedding's plan with no further request. The text boxes in the gift list, a recorded reply and a vendor's notes have no resize grip, and an event card asks the browser to decode its picture asynchronously.

## 0.3.88

### Patch Changes

- ea2e5d3: Cire spells the sign-in account "Musubi" throughout. The organiser and vendor portals, the invitation, the hosts' privacy notice, the email stop pages and cire-api's error messages no longer say "OSN" or "musubi". The account-email notice on the invitation keeps its words.

## 0.3.87

### Patch Changes

- e4550bc: An organiser can preview ten changes a minute to a wedding's guest list or schedule, apply ten and revert ten, each counted apart. Past that the route answers 429 with `Retry-After: 60` and stores nothing. The host portal keeps the edits or the chosen sheet and says to wait a minute and try again. A preview's body is at most 1 MB, an apply's 64 KB and a revert's 1 KB.

## 0.3.86

### Patch Changes

- a43afbb: A household's code follows the word "Code" on its Edit card, and the preview before a guest list is saved says what deleting a household takes with it. A co-host with no handle shows as "Musubi profile id" and the id. A guest's email line wraps, so the whole of it shows. A module's hint shows on hover and on keyboard focus on the open rail as on the collapsed one, and a link pill drawn as its mark alone shows its word the same way. The face of someone who holds a task shows their name on hover, on a helper's run sheet as in the rest of the portal.

## 0.3.85

### Patch Changes

- 29f3a9b: The member-step flow saves an address on the invitation, reads the email that follows and uses its links.

## 0.3.84

### Patch Changes

- b996d41: The guest site counts visits with Cloudflare Web Analytics until the guest switches it off, with a "Visit counts" switch in the privacy choices, and the privacy notices say so. It adds the script only on pages whose address holds nothing private, and only in a build that has a site token.

## 0.3.83

### Patch Changes

- 433e5a6: Settings shows a wedding's plan with how many guests and people it uses of its limits, to owners and co-hosts alike. An owner sees each higher plan there, what it adds and its limits, and can upgrade to it or use a code. A wedding over a limit is told that everyone keeps their place. Settings also says which style new household codes are made in, and links an owner to the page that changes it.

  The upgrade dialog says a price is "paid once", as setup does. When a price does not load it says so in an alert with "Try again", which reads it again in place; opened again, it shows no failure from the last time. A code that takes a wedding to Crimson from Settings puts the focus on the plan's heading.

  The warning before every code is re-minted is a `Notice`, under the heading "Change the codes' style".

  For API callers: `GET …/settings` answers `codeStyle`, and with `?include=plan` a `plan` with the tier, the counts of guests and people, and every tier's limits.

## 0.3.82

### Patch Changes

- cc8c5d7: The `cire-vendor-every-plan` flow has the vendor answer while the couple are in another tab, then brings the couple back and checks the message, their draft and the enquiry's row.

## 0.3.81

### Patch Changes

- 9badc4c: A money gift charges the amount the guest typed, in every currency. A currency's decimals come from one table in `@cire/places/amount`, not from the browser, which gave the forint, the rupiah and others none in some versions and charged a hundredth of the gift. The guest site sends the text as typed and the API reads it with the same function, sends Stripe the figure Stripe expects for the króna, the Ugandan shilling and the ariary, and records a refund in the gift's own units, never as more than the gift. The amounts on offer, the least and the most suit the size of the currency. Budgets and quotes read the same table, and a budget total goes up to 9,000,000,000,000 minor units.

## 0.3.80

### Patch Changes

- 278f799: The host portal reads time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, counts calendar days in one place (`src/lib/days.ts`), and ships no Temporal polyfill. An enquiry whose last message has no time and a past change with no upload time show no date, and an invite whose opened time is missing is not called opened. `@shared/temporal/iso` gains `epochMillisecondsToLocalIso`, the reader's own clock as ISO text with no offset. In the date picker, the days of the months beside the one shown and the prompt of an empty field are drawn in the full muted ink, which reads at 4.5:1 or more.
- @osn/db@0.37.2
  - @pulse/db@0.20.47

## 0.3.79

### Patch Changes

- b6a81a3: The Checklist and the Budget are easier to read and to work in. The months beside the list are headed "Tasks by month": a press opens a month, a second closes it, and a finished month opens its done tasks. One people picker filters the list and says who has a task, with a search field from eight people up. Every date in the Checklist, the Budget and the registry is chosen in the portal's own calendar. "Start from a list" is in the Add task form, and its dialog keeps one size. Later takes the full width while nothing is due sooner. The Budget's bar is three solid parts with no notes under its amounts, and a line just added opens a gap in its list and is uncovered there.

## 0.3.78

### Patch Changes

- 3be4a10: The window-sizes flow checks the pages that are forms: what an unfolded phone's fold crosses, what is half typed across a fold, and where each column stands.

## 0.3.77

### Patch Changes

- 5d77b91: The window-size flow folds and unfolds a phone half way through a reply, saves a reply beside the guests, and reads Households two across.

## 0.3.76

### Patch Changes

- c209887: A window resized as a view switches no longer leaves the page still for four seconds. Chromium can stop a view transition before its first frame when the window's size changes beside it. The seating views, the portals' theme fade and the invite builder's wave now skip a transition that shows no frame half a second after its change. Back, Forward and a changed address now move between Seating's List and Floor with the same motion as a press on the tab.

## 0.3.75

### Patch Changes

- 0742c8e: The guest site, the vendor portal and `@cire/ui` read time through `@shared/temporal/now` and `@shared/temporal/iso` instead of `Date`, and neither site ships the Temporal polyfill. An event whose end time cannot be read keeps its "Add to calendar" menu, with the end on the start, and a vendor's billing screen leaves out a date it cannot read. With no end date to show, a trial or a cancelled subscription words its next step without one.

## 0.3.74

### Patch Changes

- 1146287: Signing out everywhere else, changing the account's email and disowning a recovery end the account's sessions in each app that keeps its own, through one helper. Pulse's leave sweeps delete expired web sessions.
- 2af141c: The Musubi flows read an element's size, weight and colours again when the page replaced that element during the read, so a search result redrawn by a newer answer no longer fails the check of its size and weight.
- Updated dependencies [1146287]
  - @pulse/db@0.20.46

## 0.3.73

### Patch Changes

- @osn/db@0.37.1
  - @pulse/db@0.20.45

## 0.3.72

### Patch Changes

- 9e00f84: The envelope a guest opens before a wedding invite is now drawn as real paper under one light, and it floats. It sails in and hangs in the air until the guest taps. Then the wax snaps, the flap springs open, and the invite comes straight out of the pocket and sticks to the screen from the top down, like a peel run backwards, while the empty envelope sinks away. The envelope is an ordinary one, wider than it is tall, on every screen. Shadows follow every part, and the wax is domed and breaks to a rough edge. The three breaks, the taps that speed the opening up and the hand-over to the invite are the same. On a device too slow to draw the float, the envelope hangs still. Replaying the envelope twice within three seconds no longer cuts the second replay short.

## 0.3.71

### Patch Changes

- 817674b: The cire flows edit events on the one Events page: an address saved with no question, an earlier event first on the page and on the invite, a delete that names the replies that go, a save refused after a co-host's change, and the change history.

## 0.3.70

### Patch Changes

- Updated dependencies [55103a1]
- Updated dependencies [55103a1]
  - @shared/dev-urls@0.5.0
  - @osn/db@0.37.0

## 0.3.69

### Patch Changes

- 4374bb1: Gold costs A$99 and moving from Gold to Crimson costs A$50; Crimson stays A$149. The two changed prices take new lookup keys, `gold_v2` and `crimson_from_gold_v2`, so the plan sync has to run before a Worker with this version can sell them.
- 4374bb1: The upgrade dialog says above its payment button that an upgrade is one payment and no subscription, and Gold's description names the run sheet.

## 0.3.68

### Patch Changes

- e6d806f: While Musubi signs someone in to one of our own apps, the page draws the moving orb above the app's name and says "Signing you in…", then "Taking you back…". Other companies' apps, and every other wait on the page, keep the words they had. `@shared/ui` and `@osn/auth-ui` change only what they say about where the orb goes.

## 0.3.67

### Patch Changes

- 56d021d: The guests import takes WithJoy's import template or its "Export All Guests" file as it is. The preview says what the file holds and which columns stay behind, asks which event everyone is invited to, and asks about each guest it cannot be sure of. A later export updates the same guests and undoes nothing set in Cire. Contact details, replies, tags and answers in the file are never stored.

  A guest can move to another household and keep their reply, answers, seat, address, plus-one and linked account, through such a file or a revert. A move, or a guest's removal, ends the invite sessions that chose them and those in the household they leave that chose nobody. A before-image holds each guest's ID in WithJoy. A revert finds a household by its id or invite code and a guest by their id, never by name, and a guest it brings back keeps that id.

  A Cire guests sheet with two households of one name keeps them apart. The change history counts guests who move.

## 0.3.66

### Patch Changes

- c0655ac: Every plan can browse the vendor directory and write to vendors. The couple's own vendor list, with its quotes and its links to the budget, stays part of Crimson.

  - **API**: the directory, a listing's calendar and the enquiry routes need no plan. `POST …/directory/:id/add`, the vendor list's own routes and `POST …/enquiries/:id/add-to-budget` still answer 402 below Crimson. A directory listing says whether the wedding has written to it (`enquired`). A directory page holds no email or phone: `GET …/directory/:id/contact` answers them for one listing. Its `total` is null after the first page.
  - **`DELETE …/enquiries/:id`** deletes an enquiry on every plan, for an owner or editor. The vendor, its budget lines and the record of the send stay. The daily run checks for a delete just before each email, chat and first message it sends.
  - **Limits**: a wedding opens at most 20 new enquiries in any 24 hours (429 `enquiry_limit`) and one to a listing in that time (409 `enquired_recently`), each with `nextAt`. A listing gets at most one email about a wedding in 24 hours, the daily run's included. What a person sends from a wedding they made and still have a seat on is also held to 40 new enquiries in 24 hours, and to one enquiry and one email to a listing in that time, across all such weddings. Each refusal says which it is in `scope`: `wedding` or `sender`. The new `vendor_enquiry_sends` table holds the times, and these limits never refuse an enquiry already stored. `POST …/directory/:id/reach` says in `mustWait` what a new enquiry would be refused with, and takes `{ "for": "thread" }` from a thread, which asks billing nothing when no answer could move its enquiry.
  - **An unclaimed listing gets one email** for an enquiry: at its address, or at its forwarding address when it has none. An enquiry's category must be one of the service categories.
  - **`POST …/enquiries/:id/move`** moves an enquiry that went by email to a conversation in Cire once its vendor takes them there. It answers `outcome`: `moved`, `by_email` or `sender_left`, or 503 `move_undecided` when nobody can say yet.
  - **A chat opens in the name of whoever sent the enquiry** only while they have a profile and a seat on the wedding that may read enquiries, so not a helper's. The vendor's `willEmail` says so too. For an enquiry whose sender has no such seat, `reach` answers `enquired: "sender_left"`, the couple's inbox carries `senderLeft`, and the thread says to delete it and send a new one.
  - **The daily run's caps** come from `ENQUIRY_HANDOFFS_PER_RUN` and `ENQUIRY_OWED_EMAILS_PER_RUN`: 20 and 10 on production, 10 and 5 where they are not set. A run that fills one logs what is left, takes up to five enquiries whose sender has no seat beside its cap, and starts at most five vendor emails a second.
  - **Host portal**: Vendors opens on every plan, on Browse below Crimson, where My vendors says what the plan adds. A listing says "Enquired" and links to the enquiry. A refused enquiry says whether the wedding's limit or the sender's holds it and when the next can go, and keeps the message. An email enquiry's thread offers the move to a conversation, and says why when nothing changed. An owner or editor deletes an enquiry from its thread, with Undo. An opened listing asks for its email and phone. The enquiry dialog says as it opens when a new enquiry must wait, announces each answer in a notice of its own, and at large text on a narrow screen an event's name wraps whole over its mark. While a delete of that vendor or its enquiry waits for Undo, Send first checks that the vendor can take a new enquiry and that the couple has read how it replies. The enquiries list and the page's panel show the focus ring.
  - **Marketing site**: the plans, the terms, the refund policy and the hosts' and vendors' notices say what each plan opens, the limits, and how long a couple's copy of a vendor's details stays.
  - **E2E**: `cire-vendor-every-plan` follows a couple on the free plan from the directory to a vendor's reply, a deleted enquiry and the day's limit, and `cire-registry-money` moves an emailed enquiry to a conversation.

## 0.3.65

### Patch Changes

- 7de8190: Signing in to one of our own apps through Musubi goes straight to the app when there is no profile to choose. The passkey, the sign-up or "Keep my account" is the last thing to press. The app's name stays on screen until it opens. Other companies' apps still show "Allow". The Privacy Notice and the terms say which apps ask, what our own receive and what turning one off does. Once a person refuses an app, nothing is approved without a new press.

## 0.3.64

### Patch Changes

- 2a31fc5: The `cire-soft-shapes` flow opens the host portal's sign-in page again while the sign-in request is still held, rather than aborting that request first, so Chromium's own error page can never cut the load off.

## 0.3.63

### Patch Changes

- 951d5ec: A Cire event can hold the city it is in and that city's country (`place` on each event, `City` and `Country` in the events sheet and the event exports), both or neither. The host finds the city by typing in the event's form, from a list the portal serves itself; a new event takes the city's time zone, and a saved one keeps its own. Guests are not sent either.

  `@cire/places` gains the country names both the API and the portal read, and a list of towns with its search. `@cire/ui`'s `Combobox` gains `chosenOnly`, which takes only a value the caller's `meantBy` names. It also tells `onChange` how the value changed, and draws no panel when it has no row and `empty` is blank.

## 0.3.62

### Patch Changes

- 30e5a16: `cire-registry-money` books a vendor at a new quote and takes it back, then adds and books a venue, which makes a budget line and ticks a task that one Undo puts back.

## 0.3.61

### Patch Changes

- 94067f2: The host portal uses the whole window. The sidebar stands on the window's edge and the page in its middle, up to 116rem wide, and Seating as wide as the window. The tab strips, the buttons beside them, the sidebar and the top bar grow a step at 90, 115 and 155rem. On windows under about 1208px the sidebar starts as icons, and the toggle still opens it. A phone held sideways gets the icon sidebar in place of the bar at the foot, and its top bar scrolls away. On a small screen the Overview opens with a one-line strip, so what is late shows before any scroll, and nothing crosses the fold of a phone unfolded like a book. The invite builder's cards, its picture field and its household picker fit a 320px window.

## 0.3.60

### Patch Changes

- c9d6fcc: The `cire-checklist-starter` flow sets a wedding up from the marketing site's link to the dashboard, through every page of setup.
- c9d6fcc: The `cire-setup-checkout` flow sets a wedding up with a partner, leaves and comes back, turns back from a payment and then pays; local Stripe says where a session sends its buyer at `GET /__local/stripe/sessions/:id`.

## 0.3.59

### Patch Changes

- a0d8ccf: Signing in to an app with several profiles asks which one to use. `/authorize` lists the profiles, with the main one marked and, when the app is already on for two or more, "Show other profiles" for the rest; Continue goes straight to the app when it needs no consent. `GET /authorize/context` answers with `mainProfileId`, `chooseProfile` and `readyProfileIds`, and `POST /authorize/decision` takes `consentShown` and refuses with `consent_required` when a consent screen is needed after all. Settings' Connected apps lists each profile's apps under that profile.

## 0.3.58

### Patch Changes

- 5735858: Guests gets an Answers page: how many guests chose each dish, who must choose again and who has not chosen, then every other question's answers, one event at a time. An editor opens a waiting guest's reply in place, and an owner downloads the answers, the catering list and the meal totals from one menu.

## 0.3.57

### Patch Changes

- 8809077: A starter task no longer gets a due date that has already passed when the couple choose their wedding month, add a first event or move the wedding. It is left with no date, and gets one if the wedding later moves far enough away. A task that was already overdue keeps its date until the wedding moves. Adding tasks from the starter checklist first checks that the wedding has not moved since the dialog opened, and shows the new dates to check when it has. A task somebody else removed in the meantime is not added back, and the keyboard stays on Add throughout.

## 0.3.56

### Patch Changes

- 9a59724: Every cire page takes its text size from the browser's own setting, and its layouts follow: at up to twice the default size, on a screen 320 px wide or more, buttons and fields stay on the screen and names stay readable. On a phone with enlarged text the host portal's top bar keeps the wedding's name, Preview and the account menu, and Search is in the More menu. The invite editor's save bar stands on the phone's tab bar, so its explanation is in view. The marketing page's journey tabs wrap onto a new row.

## 0.3.55

### Patch Changes

- 4e8dda3: The invite says "Your RSVP for … has been saved." from a live region at the root of the page, once no RSVP sheet is open, in all three frames. It says it for every save, one of the same reply included, and for a guest who closes the sheet before the save lands. A save that ends after its sheet has closed shows a toast: that it was saved, or why it was not. A household that has signed out meanwhile is shown and told nothing. The toast for a landed save is silent to a screen reader, so the save is said once, and it uses the same words. The "Saved" label holds for at least 300ms. `politeness` on a toast takes `"off"`, for a message the page says aloud somewhere else; an error toast keeps its alert role.

## 0.3.54

### Patch Changes

- 5d624f4: Anyone in a vendor's organisation can read a couple's enquiry, answer it and send a quote under their own name; only its admins can claim a listing or change it. An enquiry to a listing an organisation owns opens a conversation as it is sent, unless the organisation's plan sends enquiries by email. One the messaging service does not take is kept for a daily run to deliver.

  While a couple's first message waits, a line stands in place of the reply box: it says that we have emailed the message and they can write again once the vendor joins, when an email to an unclaimed listing went, and otherwise that the message has not reached the vendor yet. A vendor reads when an enquiry is still opening or goes out by email. The couple see the name of whoever writes for the vendor, and colleagues see each other's names; someone on the reader's own side with no name shows as "Your co-host" or "A colleague".

  A message sent again after a failure is kept once, and a quote replaces only the price its sender had seen. A message holds up to 8,000 characters. When the person who started a conversation deletes their account before anyone else has written in it, both sides see that it has ended.

  The claim page says what failed when a claim does not go through or the invite cannot be opened, and keeps the invite so it can be tried again. The email about a new enquiry to a listing an organisation owns links to the vendor's Enquiries page. The hosts' and vendors' privacy notices say who at a vendor sees and answers an enquiry.

## 0.3.53

### Patch Changes

- a8ad9e8: An app is on for one profile, not for a whole account. osn-api keeps one record for each profile and app, `profile_apps`, and a migration fills it from the consents and app enrolments people already have. `GET /authorize` signs a person in as the one profile that has the app on. It shows the profile picker when several have it on, and for one of our own apps when none does and the account has more than one profile; `prompt=none` then answers `account_selection_required`. `GET /authorize/context` answers `linkedProfileIds`, every profile the app is on for, and the sign-in page says what the app will know for none, one, and two or more. Connected apps in Musubi lists each profile's apps, shows the profile's handle, whole and on a line of its own, on an app two profiles have on, names each Revoke by its app and profile, and revokes an app for that profile alone: `DELETE /oidc/connections/:clientId` now needs `profileId`. The data export gains `profile_apps`, and its `oidc_consents` keeps only the consents no profile has an app record for.

  A person signs in to Cire as their account's main profile, with no picker. Cire's co-host search suggests main profiles, and adding a co-host by the handle of another profile answers that no such handle exists. Where a page sent a person to another of their profiles for a seat, it now asks them to write to us, says what for, and that it comes before they remove their data. When the list of weddings a host can open fails to load, Remove my Cire data says so and offers it again. The vendor portal sends a person with no organisation to Musubi's Organisations page and says to create one as their main profile. When an operator's replay after a database restore deletes a profile again, Cire hears of that profile and no other.

- Updated dependencies [a8ad9e8]
  - @osn/db@0.36.0

## 0.3.52

### Patch Changes

- 05708b2: The checklist sorts tasks by when they are due: overdue, the next 30 days, no date yet, then a closed line for each later month. A strip of names narrows it to one person's tasks, and two people of one name show their handles. On a wide screen the tasks per month up to the wedding stand beside the list, and a task's details open there. Ticking a task keeps the keyboard focus on it. The drag handles are gone, and so is `PATCH /tasks/reorder` in cire-api.

## 0.3.51

### Patch Changes

- 3a936ac: The seating flow imports a guest sheet without a household and ticks the box that lets it be deleted.

## 0.3.50

### Patch Changes

- 15a6fb5: The invite builder's preview steps wait for the section menu to leave before the page clock is paused, and poll the preview's focus ring until it is drawn. The email-change flow records whether the reloaded wait shows the request's number, not the random number itself, so two runs write the same `results.json`.

## 0.3.49

### Patch Changes

- eb8817e: An organiser can make 120 My vendors changes a minute, 10 of them listing a vendor or sending its invite again; past either, the answer is 429. A vendor is listed in the directory once: a second `list-in-directory` for it answers 409 `vendor_has_listing`, with nothing written or sent.

  An organiser can send a vendor's invite again from My vendors, to the same address or another, for as long as nobody has claimed the listing. The new link lasts 7 days and carries the vendor's current name. A link sent to a different address stops working. While a listing holds 5 links made in the last 24 hours, `POST …/vendors/:vendorId/invite` answers 429 `invite_limit`, and My vendors says so; a link whose email did not send counts. A different address is saved all the same and stops the links sent to the old one: the answer adds `addressChanged: true`, and My vendors says the old link has stopped working. `GET …/vendors` names the address an invite can go to again as `inviteEmail`. A vendor that is already listed does not offer "List in directory", and the form asks for an address before it lists one. When an invite fails after its form has closed, a toast names the vendor and says why. When no answer comes within 30 seconds, My vendors says the invite may have gone and reads the list again.

  The claim email links the vendors' privacy notice and gives the address for questions. The notice says that a claim link stops sooner when the couple changes the address the invite goes to, and that the couple see the address the invite goes to until the listing is claimed.

  An organisation keeps one directory listing when two people save its first one at the same moment, or when a save and a claim for it land together: the later save updates the listing, or answers 409 while a claim waits, and a claim for an organisation that has just gained a listing answers 409 `org_has_listing`. A listing's details and its categories are saved together or not at all, and a category named twice in one save is stored once.

## 0.3.48

### Patch Changes

- 9f482fa: What the invitation's gift band and the gift page read, and when.

  - `GET /api/invite/:slug/registry/summary` gives a signed-in household the gift list's headline, message, intro and at most four picture names, with no item rows. The invitation's gift band reads it in place of the whole list.
  - The gift page sends its list request, and the household's in a browser that has claimed, from the document head, beside the page's script download. The page takes each answer once; every later read goes to the network.
  - The gift page paints the list together with the household's reservations, address and Reserve controls. When that second read fails, it says so in its own words.
  - One live region tells a screen reader that the list is opening, locked, closed or out of reach.
  - A read that is still out when a guest signs out is dropped, on the invitation and on the gift page.
  - A gift picture that fails to load leaves no frame in the invitation's gift band, and a long headline wraps inside a phone screen.
  - The household's own reservations are read through the index on the household.
  - The gift section's intro text (`registry_body`) reaches only guests who have entered their code: it travels as `intro` in the two signed-in gift reads. The public invite payload carries the section's eyebrow and heading.

## 0.3.47

### Patch Changes

- 890fe67: Start the invitation's hero photo at opacity 0, so nothing of it shows before it has loaded.

## 0.3.46

### Patch Changes

- 0c47140: The Budget shows what is paid, agreed and estimated against your total, lists the payments due with a Mark paid button, and opens an item's details beside the list where there is room and under its row on a phone. A quote counts as estimated until its vendor is booked or a final price is set. Items keep the order they were added in, and the API's reorder route for them is gone.

## 0.3.45

### Patch Changes

- 9a5bfc0: Host portal: the sidebar's rows hold still when a host opens or leaves the Overview. The card above them stays on that page and greets the host by name over today's date.

## 0.3.44

### Patch Changes

- 216a349: A run with a failed flow writes `failed-flows.txt`, one line a flow, and CI's warning about a suite that passed on its second run names them.

## 0.3.43

### Patch Changes

- 3f0b660: A reply of not coming now holds no dietary requirement, whoever records it. The API names what a host's reply would delete and refuses it until the host has confirmed each kind over the reply they were shown, and refuses any reply saved over one that has changed since it was opened. Hosts' forms can read one reply at a time: the event's questions, the answers they may see and the kinds they may not. A migration clears the dietary requirements, and the consent record nothing else stands on, from replies already declined. The guest privacy notice says so, and says that answers behind a maybe show again once the reply is a yes.

  Hosts can write the couple's questions in the portal. Guests → Questions lists what each event asks, and an owner or editor of a Gold wedding adds, rewords, orders, retires and deletes the questions and their choices there. The form that records a reply asks them too: a host enters a guest's meal, answers and dietary requirements under one confirmation that the guest agreed, and is told what a no would delete before it is saved. The RSVPs table leaves out the dietary requirements of a guest who has declined, in its rows and its search.

  The warning on a guest list or schedule change now counts every household answer the change deletes, those left with nobody coming or no consent behind them included. The landing page's demo RSVP wraps its dietary pills on a phone, as the real form does, and `DietaryPresets` takes `wrap` as a yes or no.

  When a host adds dietary requirements, a meal or an answer to a reply that holds the guest's or household's own consent, both records are now kept: theirs stays as they made it, and the host's confirmation is stored beside it with its version, time and OSN profile id. The guest's or household's next tick covers everything and removes the host's. Until then their consent box opens unticked, and the couple sees the reply as entered by a host.

  A host's no, or a plus-one's maybe, is refused when something it would delete arrives while it is being saved, whether or not the save names the reply it was made over. The API sends no dietary requirement for a declined reply, and a daily run clears any still stored. The Questions page says that a choice is taken, and beside a choice it counts only the answers the couple may read.

  The buttons on Guests → Edit, and the count on Guests → Households, keep clear of the page's tabs at every window width.

## 0.3.42

### Patch Changes

- a1cdb34: The vendor, enquiry, claim, session, account link and guest email tables hold their times as `Temporal.Instant`, through the `instant` column. A stored time keeps its value, and so do the answers, links and exports made from it.

  - A household's or an organiser's session, and a vendor claim link's preview, count a stored expiry that cannot be read as expired.
  - These columns take a `Temporal.Instant` or null, and throw for anything else.
  - A slow hand-off to Zap that fails after its claim ran out leaves the next attempt's claim and chat alone.
  - An owed vendor email stays owed when the listing gains an address while the daily sweep runs.

## 0.3.41

### Patch Changes

- 0b26b91: Serve the marketing site's photograph as 4:5 files, the shape the page shows, and tell the browser the width it is drawn at. A wide 1x screen fetches a 480-pixel file of 32 kB, and phones and 2x screens fetch files of 76 kB or less. The photograph's text alternative describes the picture, and its credit reads on a solid ground.

## 0.3.40

### Patch Changes

- 6eb5f73: Refreshing the host portal while signed in no longer flashes "Checking session…" and "Loading weddings…". The portal asks for the session and the weddings at the same time, so it also opens sooner. A load that takes longer than a moment shows a skeleton of the page instead of words.

## 0.3.39

### Patch Changes

- aafa398: Every page of the host portal opens on its sub-tabs or its first card, about 56px higher, with no title or gold rule above it: the sidebar, and on a phone the bottom bar, show where you are. The name stays as a heading for screen readers. A helper now has the sidebar too, and the bottom bar on a phone, holding one tab: Run sheet.

## 0.3.38

### Patch Changes

- 59e9ab9: Every Cire site shows the whole monogram, crest and all, in the browser tab, and the host and vendor portals have a favicon for the first time. `bun run --cwd cire/invites favicon` writes all four `favicon.svg` files from `@cire/ui/brand/monogram.svg`, and each portal's is cached for a day. `@cire/ui/brand/monogram-small.svg` is gone.

## 0.3.37

### Patch Changes

- ddb81e3: The host and vendor portals' light mode takes a pale, soft gold, champagne, for filled buttons, reply marks and progress bars. Dark mode does not change.

  The token contract gains `--ui-accent-mark`: the accent drawn as an edge or a glyph that says something by itself. It owes 3:1 and falls back to `--ui-accent`. `@shared/ui`'s switch, radio, checkbox and focused field, and `@cire/ui`'s `choice` button and dietary pills, draw with it. The portals map it to a deeper gold, `--gold-mark`, which also draws the open module's icon and bar, chosen cards, today in the date picker and a drop target.

  `cssBlockBody` in `@cire/theme` reads the block a selector names when the selector carries its own brace, so both portals' dark contrast tests measure the dark palette.

- 14f7643: Mutation runs and end-to-end runs on a Mac wait for one turn shared by every worktree. A mutation run starts four test runners, three for `@cire/api`, and gives each mutant at least 30 seconds beyond its expected time, so a busy machine does not report mutants as killed by timing them out. A second stop signal within 15 seconds does not cut short the end-to-end suite's shutdown.

## 0.3.36

### Patch Changes

- dc31ba1: The cire first-paint flow no longer counts a request from the page before against the next frame. It loads `about:blank` between frames, so each frame's count holds what its own page asked for until it was left.

## 0.3.35

### Patch Changes

- cd7c0ab: A budget line can be linked to one of the wedding's vendors. My vendors shows each vendor's lines with the Budget's own quote, actual and payments, and the Budget names each line's vendor. A line can be linked or unlinked from either side, and My vendors or an enquiry can add one. Deleting the vendor leaves the line and its payments.

  Adding a vendor to the budget makes one line however often it is pressed, from an enquiry or from My vendors. A further line needs its own name and starts with no quote. When an unlinked line in the vendor's category is already there, the portal asks whether it is theirs before it makes another.

  When a vendor's quote and their line's differ, both are shown, and the line takes the vendor's only when the couple press the button that says so.

  Marking a vendor as Booked offers the starter checklist's booking tasks that are still open, none of them ticked.

  The owner's budget download has a Vendor column.

## 0.3.34

### Patch Changes

- c2b3ae5: A couple can send a vendor the facts they need with an enquiry: the dates of any of their events, the events' names, the area and a guest number. Nothing is chosen for them, and the composer shows exactly what the vendor will get before Send. The vendor reads it in the inbox row, on the enquiry and in the enquiry email, as it was when it was sent; a detail left out is not mentioned. The portal never adds an event's venue, address or map link, and stops one typed as the area. A send that finds a co-host has already written to that vendor now says so. The enquiry records which wording the couple saw when they chose to send an event's name. Both privacy notices say what an enquiry sends.

## 0.3.33

### Patch Changes

- 728fc47: Cire's starter checklist leads with the tasks a late couple may have missed.

  When a wedding is close enough that the usual date of some starter tasks has passed, the dialog lists those tasks first, under "Check these first". None is ticked. One the couple ticks is added with no due date, so it never shows as overdue, and moving the wedding later or earlier never gives it one.

  For API callers: `POST …/tasks/templates/:templateId` takes an optional `undated`, keys to add with no due date, beside `items`. A key in both is added once, with none. A body without it works as before.

## 0.3.32

### Patch Changes

- ac4c88f: A wedding invite's hero photo fades in as soon as it has downloaded, whether or not the page's scripts are running yet. The invite fetches its later parts only once the page has loaded, in every browser. The couple's colours are worked out once per scheme in the browser, and a cache may keep the redirect from the guest site's bare address for five minutes. The panel behind the couple's title follows one shared set of limits in every frame. `toneScheme` in `@cire/theme` takes the derived tokens instead of the seeds and preset.

## 0.3.31

### Patch Changes

- @osn/db@0.35.2
  - @pulse/db@0.20.44

## 0.3.30

### Patch Changes

- 9acb191: An owner or editor can change a vendor's name, category, contact, email, phone, quote and notes from its row, and a checklist task's title and due date from the task's title. Only what changed is sent, so a new title leaves a starter task's date following the wedding's month and events. The form for adding a vendor takes a phone number and notes, and a vendor's notes show on its row.

  Deleting a vendor can be undone for five seconds. The toast says that any enquiry goes with the vendor, and Undo brings back both.

  Signing out sends any delete still waiting on its undo toast before the session ends, on every list that offers Undo. A page closed in the meantime signs out as it goes, and the sign-out request outlives the page. A delete the server refuses says so in a toast when the couple have moved to another screen, and a row someone else has already deleted counts as deleted. Changes to one vendor or one task reach the server one at a time, in the order they were made. The vendors' privacy notice lists the notes a couple write about a vendor.

## 0.3.29

### Patch Changes

- Updated dependencies [341325e]
  - @osn/db@0.35.1
  - @pulse/db@0.20.43
  - @shared/dev-urls@0.4.1

## 0.3.28

### Patch Changes

- 2c307d0: An account's oldest profile is its main profile, for good. Musubi marks it "Main profile" in Settings and in the account menu, and lists it first. No one can change which profile is main, and no one can delete a single profile for now: the Delete button is gone, `POST /profiles/:profileId/default` is removed, and `POST /profiles/delete` answers 409 `profile_delete_unavailable`. `GET /profiles/list` names the main profile as `mainProfileId`, and `@osn/client` exposes it. When an operator's replay after a database restore deletes a profile again, the profile's app consents and authorization codes go with it, and Cire deletes the guest links it made. If the account's consent to Cire named that profile, Cire also signs out the account's other profiles. A new profile is always younger than every other on its account, and creates sent together never take an account past its profile cap. When a profile is deleted while an app signs in as it, `GET /authorize` answers as for the account's current consent, or for none, and `POST /authorize/decision` answers 400 `invalid_request`. Cire refuses a revoke that names both an account and what becomes of a profile's guest links with 400 `invalid_request`.
- Updated dependencies [2c307d0]
  - @osn/db@0.35.0

## 0.3.27

### Patch Changes

- e964d7e: An invite downloads its own frame's stylesheet and no other frame's, and the Worker runs only that frame's code. The gift list links the same stylesheet as its invite.

## 0.3.26

### Patch Changes

- 3c45f58: A wedding has a month in place of a date. In Settings the couple choose a month and a year, or leave it "Not decided".

  The starter checklist's due dates count from the first event in or after that month, or from the month's 1st until there is one. With no month they count from the first event of any kind. Saving the month, or adding, moving or removing an event, moves the open tasks whose dates the couple have not set. When this ships, the dates already on such tasks move once to match.

  The Overview and the rail's wedding card count down to the next event of any kind and name it. With no event ahead they show the month. A wedding with neither shows "No month yet", and an owner gets a way to set it. An event's name in Arabic or Hebrew reads from its own side in both places.

  For API callers: `GET` and `PUT …/settings` carry `weddingMonth` (`YYYY-MM`, or null for not decided), and the starter preview answers `countsFrom`, the day its dates count from. `weddingDate` is still answered and accepted for now: settings answer it as the month's 1st, a save that sends it alone sets the month it falls in, and the preview answers it with the value of `countsFrom`. The settings file in a wedding's download has the row "Wedding month" in place of "Wedding date".

  New for owners: `PUT /api/organiser/weddings/:weddingId/onboarding` saves how far a couple is through setup, and `GET /api/organiser/weddings` answers `setup` for a wedding in setup. No page uses either yet.

## 0.3.25

### Patch Changes

- 5cffeed: When a gift on the list has a link and no name, the portal offers the linked page's title as a button under the name. Pressing it fills the name in, ready to edit; nothing is filled in without the press. The offer is in the add form and the edit form. A link used for both the name and the picture is read once.

## 0.3.24

### Patch Changes

- 3d7f92b: Vendor quotes are read and shown in the wedding currency's own minor unit in the organiser and vendor portals: a quote of 50,000 yen is stored as 50,000, not 5,000,000. A vendor's quote names its currency, and cire-api refuses one the couple has since changed. Neither portal takes or prints a quote until it knows the currency. The hosts' and vendors' privacy notices say the vendor sees the wedding's currency.

## 0.3.23

### Patch Changes

- c56c46c: The guest editor marks a guest who is invited to no event, in words, and counts them. Pressing the count goes to the next one, and so does a button in the row it went to. The preview of a save and of a spreadsheet import says how many guests are invited to nothing and names the first five. Nothing is ticked for the host, and saving works as before.

  A spreadsheet import that leaves a hand-added guest in place keeps their invitations, and their plus-one's.

  The guest editor's bar keeps Add household clear of the sub-tabs at every panel width.

## 0.3.22

### Patch Changes

- 46ac923: The phones on the cireweddings.com home page draw their invitations in Chrome with JavaScript off, whichever of the page's stylesheets arrives first.

## 0.3.21

### Patch Changes

- 4795c74: Rename Cire invitation designs to frames across the catalog, database, API, guest site, host portal, landing page and E2E flows, and add the free Atelier frame alongside Classic and Gala.

## 0.3.20

### Patch Changes

- 44e82bf: The OSN client, the auth UI and Musubi read time through `@shared/temporal` instead of `Date`. Every label, stored value and expiry reads the same as before. The sign-up form, now a chunk of its own that signing in does not download, the security settings and the account deletion window load the Temporal polyfill, about 19 KB gzip; no other screen does. `@shared/temporal` gains `localTimeZone()`, which answers `UTC` where a browser cannot name its zone, and `@shared/temporal/iso`, which turns ISO text into epoch milliseconds and back without the polyfill.
- @osn/db@0.34.8
  - @pulse/db@0.20.42

## 0.3.19

### Patch Changes

- b86b34c: Everyone who can read a run sheet can print it and download it as a CSV file. The page and the file hold only what that person sees on screen, say when they were made and that they are a snapshot, and give every time on its own clock. The wedding archive holds the run sheet as `run-sheet.csv` too. The hosts' privacy notice says that a teammate can keep a copy.
- 92ca632: Owners and editors can edit a checklist task's notes from its row, and type @ to mention someone on the wedding. The checklist and the run sheet show the mention as that person's name and mark the reader's own with "(you)". `tasks.csv` and the wedding archive print the name too. A helper who sees only their own tasks is given the names of people mentioned in those tasks' notes.

## 0.3.18

### Patch Changes

- a79ea92: A wedding invite paints its first screen from its first response. Each design pack's hero styles are written into the page, and the full stylesheet loads after the hero without holding it up. A guest opening an invite with no envelope downloads about 13.5 KB before the first paint, where that took about 33.7 KB, and that page leaves out the envelope's style, script and button. A new `cire-invite-first-paint` flow holds the stylesheet back in both designs and checks the hero is already painted, and does not move when it arrives. Safari paints that first screen at once too, on an invite with no photo and a short story as on any other, because each page carries a small clear picture, which is what WebKit needs before it paints.

## 0.3.17

### Patch Changes

- d806f5a: Vendors mark the days they are available, tentative, booked or blocked on a calendar in the vendor portal, and couples see in the directory whether each vendor is free for each of their events. Opening a listing shows the vendor's calendar with the couple's event days marked. Booked and blocked days both reach a couple as Unavailable.

## 0.3.16

### Patch Changes

- 4a6eccf: Cire's new brand replaces the star and the word "Cire". The host and vendor top bars draw the monogram with the "CIRE / WEDDINGS" lettering beside it, and the monogram alone on a phone. The landing nav draws both, and its link is named "Cire Weddings". The favicons on the landing and invite sites are the monogram's C and W. The artwork is three SVG files in `cire/ui/src/brand`, traced from the brand sheet until the vector files replace them. The host and landing pages preload only the font files their first screens draw. The upgrade dialog shows its price in the portal's working face with tabular numerals.

## 0.3.15

### Patch Changes

- 27bf490: The end-to-end suite builds Cire's marketing site and serves the build, rather than running its dev server, so its flows test what ships.

## 0.3.14

### Patch Changes

- 80a92ef: The host portal's module rail opens with a wedding card on every page but the Overview: the days to go, the wedding date, and how many invitations have a reply, as a bar and its count. A wedding with no date shows an owner "Set a date", which opens Settings, and anyone else "No date yet". Collapsed, the rail keeps the day count, with the rest in its tooltip. The phone's bar does not carry it. A host who opens the portal on a page other than the Overview now reads the wedding's settings once.

## 0.3.13

### Patch Changes

- 22219bb: Harden auth UX flows across OSN, Musubi, Cire, Pulse, and shared packages: bring every screen that waits on an emailed link back to it after a mobile reload, with a press to go on, and forget the wait when the person leaves the screen or the session ends, clarify sign-up and pending-deletion copy, distinguish WebAuthn cancel vs failure and surface conditional-UI autofill errors, forward `prompt=select_account` after explicit sign-out from any tab, link to sign-in from the sign-up wait, invalidate reactive RP sessions on 401 and distinguish transient session probe outages from signed-out state, keep sibling tabs signed in when the same account signs in again, from whichever profile, and keep Cire's 5-minute Musubi confirmation armed across guest-link and host-data removal.

## 0.3.12

### Patch Changes

- 2135816: The host portal's module rail names the plan on each locked row and counts what needs the host on the Guests, Checklist and Vendors rows. The replies, tasks and vendors each come from one shared read, and the replies stay live while the tab is in front. cire-api's `GET …/rsvps` now has its own per-user read limit of sixty a minute, apart from the export allowance. The other cire apps, and `@cire/ui`'s test stylesheet, gain the `--dur-count` motion token.

## 0.3.11

### Patch Changes

- 9855965: Seating: arrange the room on the floor. Editors switch the floor to Arrange room to drag, nudge and turn tables and features, add tables (several round tables at once), a dance floor, stage, bar or doors, resize the room, and undo or redo each layout change. Arrange room is offered on any device with a fine pointer or a screen wider than a phone's, whatever the zoom. Several tables arrive in one request and leave in one on undo. Spacing problems show as outlines on the floor and in every status line, the daily arranging limit gets its own words without a reload, and deleting a table asks first in a dialog and keeps a table someone sat at meanwhile. The API gains an all-or-nothing layout batch, feature routes, shaped and placed table creation, bulk table create and empty-table delete routes, an `ifEmpty` table delete, a per-user layout limiter, and a per-wedding daily budget of 20,000 D1 rows for room arranging, refused 409 `layout_budget`. `@cire/db` adds the `seating_layout_budget` table (migration `20261220154621_seating_layout_budget.sql`). `@cire/vendor` takes the same `--lift-ink` and `--floor-flag` tokens, so its ramps stay identical to the host portal's.
- 03403db: Seating: seat guests on the floor. `PUT /seating/plans/:planId/seats` moves up to 100 guests of one plan in one all-or-nothing batch, each entry naming where the guest stood, and refuses a stale batch with 409 `seating_changed`. Seat, reorder and table edits now spend the wedding's daily layout budget and the per-user layout limiter. A deleted table can be put back with its guests (`POST /seating/plans/:planId/tables` with `seats`, answering the guests it could not seat again in `notReseated`), a table delete can name who sits there (`{expect}` body; `?expect=1` says one was sent, so a body that is lost or cannot be read is refused 400 rather than read as none), and the chart sends the wedding's households and each guest's `householdId`.

  The portal's seating libraries take the new API: the chart's households, a seat at a named chair, several seats at once, a table put back with its guests, and a delete that names who sits there. Seat, seats, table delete and put-back, list adds and table order join the one undo history with the floor's changes, each refused write put back on screen with its reason, and a table put back under a new id is followed by every step and every write still waiting, table moves and feature deletes included. A redo of a table delete is one delete naming the guests at their chairs (`?expect=1` beside the body), and a single seat's undo goes to where the guest was saved. New pure helpers find a household's party, the best run of neighbouring free chairs, the tables that fit it best, and the guests to offer beside one just seated; Seating opens on Floor on a device that can arrange in a window at least 720 px wide. The daily-limit message now says "seating changes".

  On the floor, an editor now seats guests in Seat guests: the selected table's chairs are buttons (arrow keys go round, Enter opens a chair's menu to move, replace or take off its guest, or to seat someone on an empty chair; a bottom sheet on a touch phone), guests drag onto a chair or a table, and Not seated groups guests by household, each headed by the household's name as typed, with "Seat N together", which picks the household, previews the chairs it would take, tags the tables that fit it and dims those that cannot, and suggests up to three tables in a banner that floats over the floor's card, so the floor never moves. After one guest of a household is seated, a quiet "Seat Di beside Cy" offer follows the status words. One Undo and Redo pair sits at the right of the status row for List, Seat guests and Arrange room, and Ctrl/Cmd+Z works across the page. The delete dialog now says Undo brings the table back.

  `@cire/ui`'s `Button` gains a `toggle` variant for a pill that is on or off by itself: `quiet`'s rest unpressed, and pressed (`aria-pressed="true"`) a `--brand-wash` ground, a `--brand-ink` edge and the body ink. The wash is an inset shadow, so it moves with the edge and the ink on `--dur-fast`; where an app sets neither brand token the edge falls back to the accent ink and no wash is drawn. The household toggle in Seat guests uses it.

  The seating flow now opens Seating from the sidebar on Floor, seats a household on Hall's floor (a drag onto a chosen chair, the offer beside a guest just seated, "Seat 2 together" previewed from a chosen chair, a keyboard swap, undo and redo of each, a table deleted and put back with its guests), reloads and reads the chairs back from the database, and saves `cire-seating--together-preview.png` and `cire-seating--seated.png`. List's seat, move and add steps read the status words those writes now give.

## 0.3.10

### Patch Changes

- f1a90ae: The Musubi surface checks measure the rail search's box at 36px, not the input inside its edge, and `/search`'s box at 44px on a phone, with its "@" at the input's 16px. The org flow checks that `/search` focuses its field, that Escape and the clear "×" empty the rail's field and close its list, and that a pasted leading "@" drops from it; the create dialog's label gap is measured to the Handle's box.

## 0.3.9

### Patch Changes

- 7b60479: The checklist flow opens its second Gold checkout from the rail footer's Upgrade and checks that the request asks for Gold and names the open module, and its list of rail rows follows the rail's new order.

## 0.3.8

### Patch Changes

- c231d41: Use 128-bit recovery codes with peppered HMAC storage, 256-bit OSN session tokens, strict `__Host-` HTTPS cookies across Cire and Pulse, and prior-session revocation on OIDC callback.
- Updated dependencies [c231d41]
  - @osn/db@0.34.7

## 0.3.7

### Patch Changes

- 2e1e73e: Cire seating gains a Floor view beside List in the host portal: the plan on screen drawn as a room, read-only. Tables sit at their stored places, or where an automatic layout finds room; each chair shows its guest's reply, first names show on hover or selection, and a panel under the room lists the chosen table's chairs in words. Spacing problems (overlaps, anything past the wall and, in a room with real sizes, walkways under 1 m) are listed in words. List and Floor swap through a view transition that keeps the parts both views share in place, and every control in the view clears the stuck view bar when it takes focus. The E2E seed gains a second plan in a real-size room, and the seating flow checks the floor.

## 0.3.6

### Patch Changes

- Updated dependencies [805e158]
  - @osn/db@0.34.6

## 0.3.5

### Patch Changes

- f0ef9f2: Cire seating gives every seated guest a chair. One migration adds the room's shape and size to plans, kind, place, rotation and side split to tables, a chair to each seat and a table of room features, with triggers that hold one guest to a chair. Seating takes the lowest free chair or the one named; a capacity change renumbers the chairs and, once the host confirms, sends the guests past it back to Not seated. Both seating CSVs gain a Seat column, the portal and print sheet show "Seat N", and a copied plan keeps its chairs, layout and features.

## 0.3.4

### Patch Changes

- 76d47c6: Move 12 shared packages off `Date` to `@shared/temporal`: email, coordination, crypto, osn-auth-client, rp-auth, rate-limit, db-utils, realtime, feature-flags, and the tests of observability, infra and ui. Every clock read takes the integer `Date.now()` gave, so stored and sent values keep their bytes: server code through `Temporal.Now.instant().epochMilliseconds`, read once per call on the rate limiter, the ARC token cache, the JWKS cache and Resend's send metrics. `@shared/temporal` gains `@shared/temporal/now`, whose `epochMilliseconds()` reads the runtime's own `Temporal.Now` or else `Date.now()` and imports no polyfill; rp-auth and realtime's browser client read the clock through it, so cire/host, cire/vendor, cire/invites and pulse/web ship no temporal-polyfill and grow by at most 189 B gzip. `verifyTotpCode` takes `at?: Temporal.Instant`. `verifyArcToken` takes a required `expectedIssuer`, always pins `iss` to it, and refuses an empty one. `DeletionRecordBucket.head` and `readSweepStop` answer `uploaded: Pick<Date, "getTime">`, which R2's `Date` still fits; osn-api's and cire-api's replay services take the same type. Tests that fake `Date` fake `Temporal` too, and `house/fake-temporal-with-date` holds everywhere. The E2E suite clock shifts Bun's `Temporal.Now` beside `Date`, and its launcher checks `instant`, `zonedDateTimeISO` and `plainDateTimeISO`.
- @osn/db@0.34.5
  - @pulse/db@0.20.41

## 0.3.3

### Patch Changes

- b7e26d6: Retire Cire's own Stripe path for wedding upgrades; the billing Worker sells and settles every one. cire-api no longer mounts `POST /api/stripe/platform-webhook` whatever it holds, and `createApp` loses the `stripePlatformWebhookSecret` and `requireDistinctStripeSecrets` options and the `platform webhook not mounted: …` log. The daily cron no longer reconciles upgrades on Cire's own Stripe account and runs 13 sweeps with or without a Stripe key. The old upgrade service, its price catalogue (`upgrade-catalogue.ts`, `PURCHASABLE_TIERS`) and the six Stripe calls only it made go; the session body takes its tiers from `PAID_TIERS`. An upgrade start that finds an open purchase on Cire's own Stripe account answers 409 `processing` and logs `upgrade start held by a purchase on Cire's own Stripe account` at error, rather than closing it; the daily `upgrade refunds waiting for a person` count also counts such a refund still `refunding`. `cire.upgrade.purchase.settled` loses the `unpaid` and `failed` outcomes.

  `@cire/db` gives both `billing_shape` columns an app-side default of `billing_worker`; the SQL default and the CHECK are unchanged, so there is no migration. `@shared/infra` drops `STRIPE_PLATFORM_WEBHOOK_SECRET` from dev cire-api's secrets (production still forbids it) and `stripe_platform_webhook_url` from `dev-hosts`. `@cire/infra` and `@tools/e2e` stop setting the secret. `@cire/host` and `@cire/landing` change comments only.

## 0.3.2

### Patch Changes

- cf13059: The first guest email a wedding sends to an address is the email itself: no address is asked to confirm before it.

  An unsubscribe from an email to an address deletes the address from every guest of that wedding who has it, and keeps only its hash. At Gmail it also takes the same address spelled with dots or a `+tag`, and at Outlook.com, Hotmail, Live.com, Fastmail and Proton the same with a `+tag`; anywhere else, only that exact address. `guestMailbox` in `@cire/guest-email` folds spellings at those providers alone, for the unsubscribe and for the limits on asking. Whoever adds the address again, the next thing it gets is an email that asks it to confirm, and nothing else until someone who reads that mailbox does. The invitation tells the guest that the address was unsubscribed and has to be confirmed, and the guest list, the guest editor and the spreadsheet import tell the hosts. A linked musubi account that keeps that address stops too, and the hosts are told nothing of it: the guest reads as linked, and gets nothing while the link stands.

  An unsubscribe from an email to a linked musubi account deletes the address cire keeps from the account and stops every email about the wedding to that guest. It takes no address off the guest list, and the address the email went to gets nothing but a request to confirm, wherever it is. Signing in to cire does not start the emails again. Another address on the guest's invitation stays there and gets nothing until someone gives it again and it is confirmed; another guest who has it keeps their emails. The hosts are told that the guest stopped their emails, on the account's own guests alone, and never see the account's address: a host who finds it on a guest, or types it on one, gets no warning, and a preview and a send read for that guest as for any address. A send reads `linked_account` for a guest mailed at a linked account, whatever holds that address.

  A confirmation lifts the stop of a guest's own address, made from an email to their linked account, only when it was asked for that guest. A guest's cap on opt-outs counts no row kept for a stopped link. A send reads each guest's suppression rows once, and the host guest list returns one row per guest.

  Hosts cannot remove the link between a guest and their musubi account (`DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link` is gone). The guest still can.

  Nothing reads or writes `guests.email_confirm_after` or the `email_confirmations` table, and a later release drops them.

## 0.3.1

### Patch Changes

- 48ff5a6: Bump patch and minor dependency versions that have passed the release-age wait: Tailwind 4.3.5, Vite 8.4.2, oxlint 1.96, turbo 2.11.14, OpenTelemetry api 1.10 and semantic conventions 1.45, better-sqlite3 13.2, lucide 1.86, fflate 0.8.4, Cloudflare Workers types, fonts and type packages.
- Updated dependencies [48ff5a6]
  - @osn/db@0.34.4
  - @pulse/db@0.20.40

## 0.3.0

### Minor Changes

- ca45152: Sell wedding upgrades through Cire's billing Worker. cire-api's upgrade routes mount wherever the `BILLING` binding is and sell only while `WEDDING_UPGRADES_ENABLED` is `"true"`: the catalogue lists the Worker's products (Gold 79.00, Crimson 149.00, Crimson from Gold 70.00), and the start opens, reuses or replaces a page through the Worker's `purchase`, settling the wedding's open purchase first when the Worker says its page cannot go out, all within one 20-second budget. The return poll settles a pending purchase before it answers and has its own limiter, 30 a minute per organiser. The `upgradePrices` option and the `STRIPE_UPGRADE_PRICE_*` vars are gone; the platform webhook mounts on its own condition and only settles purchases sold before, logging `platform webhook not mounted: …` when its secret equals the Connect one on a deployed tier. On the Bun server, `POST /` takes the local billing Worker's purchase changes as JSON from a loopback peer, under a `Host` that names the server.

  `@cire/infra` turns `BILLING_PURCHASE_ENABLED` and `WEDDING_UPGRADES_ENABLED` on for dev (off for an investigation stage). `@shared/infra` forbids `STRIPE_PLATFORM_WEBHOOK_SECRET` on production cire-api. `@shared/dev-urls` gives the local billing Worker `BILLING_EVENTS_URL` and cire-api the flag under portless with TLS. `@tools/local-billing` takes an `https://*.localhost` `BILLING_EVENTS_URL`. `@tools/e2e` buys and refunds Gold through the local billing Worker, opening each page where the portal spends none of the organiser's shared export allowance, and drops the Stripe stand-in's platform checkout.

### Patch Changes

- Updated dependencies [ca45152]
  - @shared/dev-urls@0.4.0

## 0.2.3

### Patch Changes

- c19c5a2: A shared invitation link unfurls as a preview card in messaging apps: the page head carries Open Graph and Twitter tags, with the couple's hero photo as the image, or a fixed wax-seal card when there is none. The tab and preview titles use a middle dot in place of the em-dash, and so does the gift page title. The `cire-invite-edges` E2E flow fetches the page as four link-preview crawlers and checks the tags, the image and that no guest data is in the head.

  The gift-list page carries the same preview tags, and every preview image has alt text. `@cire/envelope` exports the placeholder seal's wax colours from `@cire/envelope/seal-colours`, which the preview card's script draws with. The hosts' privacy notice says that a messaging app keeps its own copy of a shared link's preview card, which deleting the wedding in Cire does not remove.

## 0.2.2

### Patch Changes

- 7205ea7: `@shared/ui`'s `DropdownMenu` runs on UI SDK's menu instead of Kobalte's, and keeps both looks, every row kind and `DropdownMenuHandle`. A trigger takes `render` in place of `as`; the menu takes `anchor` (an element, a point or anything with `getBoundingClientRect()`) in place of `getAnchorRect`, and `onOpenChangeComplete`, which runs once a close has finished; `DropdownMenuContent` takes `finalFocus` in place of `onCloseAutoFocus`. `@shared/ui/ui/exit-hold` leaves the exports: UI SDK keeps a closing panel drawn through its exit. A press outside only closes the menu; the page neither locks its scroll nor goes inert, and after a close, focus goes to `finalFocus`, else back to the trigger or what had focus before, unless another control has taken it. Tab is the exception: on a menu with a trigger, focus goes to the trigger and Tab moves on from there. The arrows, Home, End and typeahead pass over disabled rows, and letters no row starts with reach the page. The panel grows from the corner facing its trigger and, where the browser has the Popover API, paints in the top layer, so a dialog does not clip it. A separator is a `div` with `role="separator"`, a label a `span` naming its group, and a link row closes after the link's own click. `@cire/ui`'s message info opens on a right-click at the pointer, loads with the thread, closes when its message is deleted and gives focus back to the message, or once it has gone to the newest message left, else the reply box, else the line standing in for the messages (no messages yet, a failed read, or loading), which hands focus on to a message that arrives; its theme cross-fade drops a press on the page while it runs, ahead of any open menu; and it drops its `@kobalte/core` dependency. Cire's portal menus, musubi's account menu and theme toggle and the lab's stories move to the new props; `cire/vendor` takes UI SDK's layer stylesheet and depends on `@ui-sdk/core`. The token and stylesheet comments describe UI SDK's exit, and the end-to-end suite finds pulse's menu trigger by `aria-haspopup="menu"`.

## 0.2.1

### Patch Changes

- e8692e1: The RSVP form asks the couple's questions and the meal. Each guest who is coming answers for themself, the household answers its own questions once, and nothing is required. One tick covers the dietary requirements, meal choices and answers of everyone it names, and it unticks when someone new joins them, or when something new is given over an earlier agreement. A guest can clear any answer, and a no removes that guest's answers and says so first; the guest privacy notice says the same. A save sends only what was changed on the form. When another phone changed a reply or an answer meanwhile, the form stays open and says whose and what. The dietary pills wrap into rows at every width, phones included and in the read-only form too, instead of scrolling sideways.

## 0.2.0

### Minor Changes

- deaf98f: The E2E suite and `bun run dev:cire` run Cire's real billing Worker against a local Stripe in place of a hand-written stand-in. The local cire-api and osn-api take a `*.localhost` origin for `BILLING_HTTP_URL`.

### Patch Changes

- Updated dependencies [deaf98f]
  - @shared/dev-urls@0.3.0

## 0.1.14

### Patch Changes

- 152114f: Changing a Musubi account's email now reaches cire: osn-api asks cire-api to end the account's cire sessions and drop the old address from its guest links, and the next cire sign-in stores the new one. The change also deletes the account's OIDC authorization codes in flight, as signing out everywhere else does.

  A retry of an email change whose change is already stored is answered with the new address at every step that could refuse it, and asks cire again.

  Deleting one profile of an account ends that profile's cire sessions too, with `profile_deleted` as the `trigger` of `osn.auth.cire_session.revocations`, and so does a replay of osn-api's deletion records that deletes the profile again. The profile's guest links go to the profile the account last signed in to cire with and keep their address.

  Every request that ends cire sessions is sent up to twice more when cire fails, times out or answers 5xx, and `osn.auth.cire_session.revocations` counts each profile's last answer, with `email_changed` a new `trigger`. The tries of one request carry one random `requestId`, and cire acts on one of them alone, so a cire sign-in made in between stands. A run, its profile lookup included, stops after 25 seconds and counts one `timeout`.

  Neither a revoke nor a sign-in writes a guest link that already holds the address it would leave there.

  A cire sign-in must begin after its profile's last revoke. cire keeps the latest time it was asked, whatever order the requests arrive in, for an hour, and a sign-in that came back to cire by then makes no session and stores no address; `cire.organiser_session.created` counts it as `revoked`.

## 0.1.13

### Patch Changes

- be37fc2: A live region holds words only. `@shared/ui`'s `Notice` takes the control its line ends with as `action`, and draws it after the words and outside the live region: with `action` passed, the `alert` role sits on the words, "Error:" included, and not on the box. The action has an element of its own, there whenever `action` is passed, so a control that appears in it while a dialog is open is inert too. The new house lint rule `house/no-control-in-live-region` refuses a control written inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`, Musubi's `<EmptyNote>`): a button, link, field or frame, anything with an `onClick` or a reachable `tabindex`, a component in the same file that draws one, or a `const` that holds one. `@osn/auth-ui`'s `LoadFailed` and `SignIn`, Musubi's failed-load lines, its page error, its deletion screens (the delete page's two Try again buttons included) and its signed-out line, cire/host's save errors, guest-data notice and people limit, and cire/vendor's billing error move their controls out of the region; the toaster and cire/vendor's other billing and claim lines keep theirs, with the reason on the line. Musubi's `EmptyNote` takes the rest of a sentence that holds a link as `after`, on the words' line and outside its `<output>`, as Connections' and Discover's empty notes do. cire/vendor's lint config refuses a dialog import, since its remaining suppressions rest on it rendering none. The lab's `NoticeActions` story passes its actions the same way, and the `musubi-passkey` end-to-end flow reads each line and its control from the notice box, with the control outside the alert. Nothing changes on screen.
- be37fc2: `@shared/ui`'s `Dialog` runs on UI SDK's dialog instead of Kobalte's, and looks and moves as before: the scrim, the centred card, the sheet below `md`, the bottom sheet and the drag to close. No Kobalte dialog is left in any app. `dismissible` and the new `onDismissAttempt` move to the `Dialog` root; `DialogContent` takes `initialFocus` and `finalFocus` in place of Kobalte's focus hooks; `DialogTrigger` and `DialogClose` take `render` in place of `as`; `DialogPortal` and `DialogOverlay` leave the exports. The page behind an open dialog is `inert`, except the app's toaster and the page's live regions, which stay readable, so a toast or a status line is still announced; an open toaster is raised back above a dialog as it opens. A `Popover`, `InfoPopover` or `Tooltip` opened inside a dialog draws above it and takes presses with no mark of its own, so `PopoverContent` and the tooltip panel drop `data-kb-top-layer` and `pointer-events: auto`. A press during a dialog's exit reaches nothing beneath it, a control the keyboard focuses scrolls into view inside the panel, and a sheet let go to close slides out from where the finger left it. `@osn/auth-ui`'s step-up sheet, recovery codes and sessions views hand their outcome over once the sheet has left, through the dialog's `onOpenChangeComplete`, and its internal `sheet-exit` module is gone; after a cancelled step-up for a new set of recovery codes, the focus goes back to Generate. Musubi's dialogs, pulse's share sheet and cire's phone module menu move to the new props. The token comments name UI SDK's exit; the lab's stories use `render`; the end-to-end suite reads a sheet's motion from UI SDK's attributes.
- d9cd22e: `@shared/ui`'s `Modal` plays its exit on Escape instead of closing at once: Escape and a backdrop press ask through `onClose`, which `Modal` now calls once per close, and a busy caller that ignores the request keeps the dialog open. A closing `Modal` takes no key or press until its exit ends, and keeps the focus where it was. Under reduced motion a `Modal` still fades in and out, its backdrop with it, but does not rise or sink, and cire's host, guest site and landing leave its panel out of their reduced-motion clamp. A `Modal` opened from closed gives the focus to a descendant marked `autofocus`; More filters opens on From and the guest list on its ×, as they did under `Dialog`. `Modal` decides after every popup inside it has taken its own Escape, gains `afterClose` for a caller that mounts it only while open, and exports `useModalClose()`. A new `@shared/ui/ui/modal-parts` module, free of Kobalte, adds `ModalHeader` (sticky, with the scroll-edge fade in the panel's own fill), `ModalTitle`, `ModalClose` and `ModalFooter`. The `scroll-edge-fade` utility in `@shared/design-tokens` inherits its header's fill under a mask. pulse's guest list and More filters move from `Dialog` onto `Modal`, rising as they open and playing the exit on every close. cire's event sheet, consent preferences, event drawer and image crop dialog play the exit on Escape and on their own close controls, and the dialogs that buzz on a close buzz once. cire's guest site, landing and vendor portal leave the new module out of their CSS. The image crop dialog stays open on Escape while a save runs, and the delete-wedding and unlock-code dialogs clear their field once their exit has ended. More filters' friends-only box is `@shared/ui`'s `Checkbox`. `ModalTitle`, `ModalFooter` and `ModalHeader` share their classes with `Dialog`'s parts. Musubi's band test reads the new fill; the lab gains a `Modal` with a header; the end-to-end suite holds More filters rising and halfway out on Escape. The lab's smoke test renders each headless story in a test of its own, so a slow or failing story is named and no one test carries the time of all of them.

## 0.1.12

### Patch Changes

- @osn/db@0.34.3
  - @pulse/db@0.20.39

## 0.1.11

### Patch Changes

- 29ffbe2: Add cire's guest comms pipeline: one service that picks who a wedding's email reaches, asks each address to confirm before its first email, sends in keyed Resend batches, logs each guest's result with no address, and carries a sealed one-click unsubscribe and confirm link in every email. The log row is the claim on an email, so two sends at once mail nobody twice and a send cut off leaves nothing unlogged. Confirmation emails are limited per mailbox in each wedding and, each day, per mailbox over every wedding, per host profile, and per host profile and mailbox. A send tells the host that an address was asked to confirm, never what came of it; the log keeps that. The emails show the wedding's name only when it is a plain name.

  A guest who links their invite to a Musubi account after the link box's new notice is mailed at the account's address. A stop made there covers every seat of that account in the wedding, and stays with the seat when the guest unlinks. When a host takes the link off, or a linked guest is deleted and added again, the guest's own address is confirmed afresh before any other email. So is an address a linked guest had earlier, unless another guest still has it. `POST /api/account/link` links only the guest the account names, or on a confirmation (422 `other_guest_matches` or `confirmation_required`, then `confirmedGuestId`), and a new host route, `DELETE /api/organiser/weddings/:weddingId/guests/:guestId/account-link`, takes an account off a seat.

  Adds the `guest_comms_log`, `email_confirmations` and `email_confirmation_asks` tables, `guests.email_confirm_after`, three `guest_account_links` columns, the `guest-address-confirmation` template, keyed batches' refused positions, an index on `owner_notice_budget.day`, and the optional `CIRE_GUEST_LINK_SECRET`. `@shared/osn-auth-client` reads `email_verified` and gives a relying party only a proven address. osn-api's session revoke to cire names the account as well as the profile. The guest and host privacy notices name Resend and say how guest email works.

  On the invitation, the musubi link box asks "Are you {guest}?" when the account's name is another guest's or nobody's, and switches the household to the guest it suggests on a yes. The "Wedding emails" box says when emails to the address are stopped, with "Start emails again", and when they go to the linked account instead. The API tells it with `member.delivery` on the claim, restore and member-choice answers, and `delivery` on a saved address and an unlink. The unsubscribe and confirm links each have their own pages, the limit included, and share a shell with the reply digest's stop page. The guest privacy notice has a section on emails about the wedding, every email document says its language, and paragraphs on the legal pages stand apart.

  A guest's email address may not start or end with a dot, or hold two together, in the part before the `@`, with or without a `+tag`. The invitation, the guest editor and a sheet refuse one; an address already stored stays as it is, and the guest editor checks only one the organiser changed.

## 0.1.10

### Patch Changes

- 50d7fc9: The guest privacy notice names meal choices and the answers to a couple's own RSVP questions: what they are, the consent they rest on, who may be given them, how long they are kept and how to take them back. The hosts' notice and the privacy overview name them too. Paragraphs on both sites' legal pages stand apart.

## 0.1.9

### Patch Changes

- cf828a6: The API lets a couple on Gold ask guests their own questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. Guests answer through the claim and RSVP routes, for themselves, the household and a plus-one, and an organiser can record answers for them. An answer is stored only under a consent wording that names it, and shows only while its reply attends under that consent. A household sees its own answers whether or not a question is still asked, and can clear them at any tier. Co-hosts read the answers with meal counts; owners download `rsvp-answers.csv`, `catering.csv` and `catering-totals.csv`, and find them in the wedding download. `seating.csv` gains Meal, Dietary and Dietary Notes columns, and lists a plus-one straight after the guest who brought them; a line under its button on the seating chart says the file includes meals and dietary needs. Renaming a plus-one clears their answers with their dietary needs, the yearly guest-data sweep deletes answers, and `grant-tier.ts --lower` refuses a wedding that holds answers unless told `--allow-answers`. The RSVP routes read at most 256 KB of a body and the question routes 32 KB, and answer 413 past that. The database holds a reply's status and consent source to their known values. The logger redacts free-text answers. No screen asks a question yet. The invite's dietary consent wording is unchanged and comes from `@cire/dietary`; the RSVP sheet's Save draws with the shared button, so it presses as Cancel beside it does.

## 0.1.8

### Patch Changes

- e45c9b2: `@shared/ui`'s `Tooltip` runs on UI SDK's popover instead of Kobalte's tooltip, and its label becomes a keyboard stop: a `<button>` described by the explanation, which shows its panel at once on keyboard focus and draws the house focus ring inside the label's own edge. The panel mounts only while it is open, renders into an open modal dialog, and lets Escape go on when the pointer opened it, except inside a dialog or a popover, which keep open. cire's RSVP badges, run-sheet flag and top-bar role chip gain the tab stop, and so do cire's `TipNote` badges (a household's Opened, Sent or Deactivated mark, a co-host's role), which stay on the page's one tooltip panel and take the label's classes, now exported as `tooltipLabelClass` from `@shared/ui/ui/tooltip-classes`; the end-to-end suite Tabs onto an RSVP badge; the lab's Tooltip story says so.

## 0.1.7

### Patch Changes

- 3caca19: `@shared/ui`'s `Popover` and `InfoPopover` run on UI SDK's popover in place of Kobalte's, with the same look. `PopoverTrigger` takes `render` in place of `as`, `PopoverContent` takes `side`, `align`, `sideOffset`, `anchor`, `initialFocus`, `finalFocus` and `container` in place of Kobalte's placement and focus props, `InfoPopover` takes `side` in place of `placement`, and `PopoverAnchor` and `PopoverClose` are gone. A popover inside a `frame` `Modal` draws in full over the frame's edge, a press on a popover opened from a Kobalte `Dialog` stays out of the dialog's `onInteractOutside`, Tab from an open popover's trigger moves into its panel, which draws the focus ring when it holds no control, and a long word with no break in it wraps inside the panel. `musubi/social` and `pulse/web` load UI SDK's layer stylesheet and keep `@ui-sdk/core` out of Vite's dependency pre-bundling, as `cire/host` and now `tools/lab` do. The guest editor's cut-short event names, the dietary picker, the share button and the sign-up form's email note move to the new props; `cire/host` drops its `createPanelFocus` helper. `Toaster`'s TSDoc names the popover beside the modal dialog in the top layer.

## 0.1.6

### Patch Changes

- df62e53: The E2E suite declines a cire organiser sign-in on Musubi's form, checks the portal's sign-in page says it was cancelled with no marker left in the address, then signs in from that page.

## 0.1.5

### Patch Changes

- cb2ff53: Enforce public-key-only JWK import for verification keys, require the `exp` claim on verified ID tokens, align passkey step-up `userVerification` to `required`, add `webauthn` step-up (`cross_device_approve`) to cross-device login approval, extend the 72-hour post-recovery provenance hold and recovery-disown cleanup, add per-IP rate limits and fixed error messages on auth token and handle routes, enforce conditional cooldown updates on recovery completion, filter expired sessions in session classification and passkey enrolment, mount Musubi's `/recovery/disown` confirmation page, keep `ChangeEmailForm` confirmed links retryable on step-up cancel or failure with current-email copy and matching lab stories, and declare Zap's production `OSN_ENV` and `ZAP_CORS_ORIGIN` vars.
- Updated dependencies [cb2ff53]
  - @osn/db@0.34.2

## 0.1.4

### Patch Changes

- 4924f5b: Move drizzle-orm and drizzle-kit to 1.0.0-rc.6 and carry the query-error redaction patch forward. Integer `sql` select fields now decode with `.mapWith(Number)`, or drizzle's `count()`, so bun:sqlite returns numbers as D1 does.
- Updated dependencies [4924f5b]
  - @osn/db@0.34.1
  - @pulse/db@0.20.38

## 0.1.3

### Patch Changes

- 20799f9: The `cire-event-details` flow checks a dress-code swatch's colour picker over the event drawer and the command palette's search, Enter and Escape.

## 0.1.2

### Patch Changes

- 914df0d: `musubi-org-detail` drives organisation invites, leaving and hand-over. The owner invites the member through `POST /organisations/:handle/invites/:profileHandle` and the suite checks the row and the email, which names the organisation by handle only; a written row stands in for the member's Join. The member's invites to the owner, written with the shared 30-day expiry, are declined and joined in Musubi; the owner leaves the joined organisation through its sheet, accepts an ownership offer of another and finds Hand over on the former owner's row, and meets an invite withdrawn since its card was drawn ("This invite is no longer open."). It offers a third organisation to the member, reads the offer back with the organisation, withdraws it, withdraws one already gone, offers it again and, once a written row stands in for the member's Accept, reads as an admin and leaves. `musubi-account-deletion` checks that the preview counts an invite the person sent, the confirm step says it is cancelled for good, and the request drops it. `seedOsn` adds a second organisation the member owns, `e2e_declined_org`, and `animationsSettled` is exported from the Musubi surface helpers.
- Updated dependencies [914df0d]
  - @osn/db@0.34.0

## 0.1.1

### Patch Changes

- 973346b: `holdOverlay` holds a `Dialog` sheet on its first `transform` or `opacity` transition as it opens (`sheet-in`) or closes (`sheet-out`), since the sheet runs no keyframes.

## 0.1.0

### Minor Changes

- d2a9e58: Pulse's web app runs on Solid 2 and `@solidjs/router` 2, built by `@solidjs/vite-plugin` in start mode with no server render, in place of SolidStart. The routes are the same ten pages, as one `createRouter` table with intent preloading; links are plain `<a>` elements the router claims, and every path still serves the app shell. Each page loads inside its own `Loading`, so the header draws while a page's code arrives. Reads that were `createResource` go through a small `createRead` helper, which reads nothing when its source re-runs to the same value and never serves one source's value after a failed read for another. Each page draws one state from its read: Explore and the calendar keep their list on screen while they reread after a change, and no shared `Suspense` blanks the page; Explore's "Failed to load events." line now shows when the feed cannot be read; the event, series and venue pages draw a "Couldn't load this …" line when their read fails, and the loading line rather than the last record while another one is read; the series tabs and the guest list never show another tab's rows while a tab is read. The E2E support for the Explore screenshots hides no dev toolbar: start mode draws none.
- d2a9e58: The Pulse seed writes one finished public event, a weekly series and a venue, hosted by a seeded member no flow deletes. A new `pulse-routes` flow opens each of Pulse's ten pages signed out, and an unknown path; `pulse-event-rsvp` checks the onboarding gate's redirect on a deep link, the signed-in header, and that the session is probed once from the event's page load to the calendar. Two new cire flows: `cire-island-hydration` types into the invitation's code field before its island hydrates and checks the field keeps the text and the focus, and `cire-reorder` drags a checklist task and checks the new order survives a reload. In `cire-invite-envelope`, the step whose scene never paints steps the paused page clock 1 ms at a time until the overlay attaches, failing at 500 ms: Astro's Solid 2 renderer starts islands one at a time behind a timer, which a paused clock does not reliably fire.

### Patch Changes

- @osn/db@0.33.7
  - @pulse/db@0.20.37
  - @shared/dev-urls@0.2.4

## 0.0.174

### Patch Changes

- Updated dependencies [417840d]
  - @pulse/db@0.20.37

## 0.0.173

### Patch Changes

- Updated dependencies [0c23f92]
  - @osn/db@0.33.7

## 0.0.172

### Patch Changes

- fe07abc: Deleting an organisation now erases its billing. Every statement that deletes an organisation (the owner's delete, a decline with no one to pass to, and the owner's hard delete) queues the forget of its billing in the same batch, in the new `organisation_billing_forgets` table. osn-api then calls the billing Worker's `forget` for each queued organisation over a new `BILLING` service binding, in the background after the delete and on every cron run after the hard-delete sweep, and deletes the row only when the Worker answers `ok: true`; any other answer, a failure or a timeout leaves it for the next pass. A pass sends at most 8, 2 of them kept for rows that failed before; the cron makes another pass while the last was full and the Worker cleared at least one, up to `OSN_BILLING_FORGET_MAX_PASSES` (unset: 1; production sets 3). A deletion of an id still queued queues it again, and a pass clears and stamps only the rows it read, so a re-queue during a pass stays queued. An answer outside the contract is logged as `answer_outside_contract`, never the answer itself. The reference is `OSN_ISSUER_URL`'s origin and the organisation id, as cire-api builds it. The billing Worker serves `forget` alone on a new `BillingErasure` entrypoint, which the musubi stack binds to osn-api on dev and production; `BILLING_ERASURE` in `@shared/infra` names it, and the secret inventory forbids osn-api's `BILLING_HTTP_URL`, the Bun server's loopback stand-in, on both tiers. The account-deletion law set proves that a deleted organisation holds no billing at the Worker or has its forget queued, and the E2E suite's billing stand-in answers `forget`: the `musubi-org-detail` flow deletes an organisation that holds a subscription and checks the stand-in then refuses to bill it.
- Updated dependencies [fe07abc]
  - @osn/db@0.33.6

## 0.0.171

### Patch Changes

- faa7c57: Delete prose comments. What stays: directives, one-line `// WARNING:` and `// DEFER:` comments, TSDoc on exports and licence headers. The lab story test is now `tests/stories.dom.test.tsx` in the `unit-dom` project. No behaviour change.
- Updated dependencies [358527e]
- Updated dependencies [b7848e3]
  - @pulse/db@0.20.36
  - @shared/dev-urls@0.2.4
  - @osn/db@0.33.5

## 0.0.170

### Patch Changes

- Updated dependencies [df6ab6c]
  - @osn/db@0.33.4

## 0.0.169

### Patch Changes

- Updated dependencies [d312452]
  - @pulse/db@0.20.35

## 0.0.168

### Patch Changes

- @osn/db@0.33.3
  - @pulse/db@0.20.34

## 0.0.167

### Patch Changes

- d70c3d7: The couple is told before they send when a vendor replies by email. `POST /api/organiser/weddings/:weddingId/directory/:directoryVendorId/reach` answers `{ listing: { id, repliesByEmail, canReceive } }` from the same gate answer the open path uses, to an owner or editor of a Crimson wedding, behind a per-user limiter of its own (`enquiryReachLimiter`, 20 a minute), for live listings only. It writes nothing; it is a `POST` so the origin guard covers it, since each read may cost a billing call. The enquiry composer reads it when it opens, and aborts the read if it closes first: under the message box, above Send, it says "This vendor replies by email and will receive your email address." when that holds, and for a vendor that cannot take an enquiry it turns off the box and Send and says why. `POST …/enquiries` takes `repliesByEmailShown`, a boolean; an enquiry the gate would send by email without it answers 409 `replies_by_email` and writes, mails and posts nothing, and the composer then shows the line, announced, ending "Send again to go ahead.", with no toast, and sends again with it set. `cire.enquiry.disclosure_refused.count` counts those refusals. A new enquiry to a listing that is not live answers 404 before billing is asked.

  An email enquiry's thread shows what happened in place of a reply box: sending, sent with the sender's address (named as such to the other hosts), sent without it, or given up. The enquiry answer gains `emailed`, `emailCarriesAddress` and `emailFailed` for this, and every writer keeps `email_carries_address` true to the email that went: the sweep records an address-less retry as such, and its thread-to-email conversion keeps what an email already sent carried. `open` answers what the row holds after its send.

  The local dev server can answer the `BILLING` binding from a loopback stand-in (`BILLING_HTTP_URL`) and build the vendor chat client when `CIRE_LOCAL_VENDOR_CHAT` is `true`; both are forbidden on deployed tiers. The E2E suite runs cire-api with the vendor gate on, against billing and Zap stand-ins, and `cire-registry-money` enquires with a vendor before and after it subscribes.

## 0.0.166

### Patch Changes

- Updated dependencies [b8fc677]
  - @osn/db@0.33.2

## 0.0.165

### Patch Changes

- bffe977: Restoring a Pulse leave now tells osn-api the account is back, so its Pulse enrolment opens again. Leaves, restores and onboarding write the account's one row in the new `pulse_enrollment_notices` table, in the batch of the change; the latest ask replaces the last, so a stale leave can no longer land after a restore's join. Each ask is sent at once, and every send reads the row just before calling osn-api; the enrolment calls abort their request after 10 seconds. An ask settles only when osn-api answers a call made 15 minutes or more after it, which the six-hourly sweep makes, so onboarding's join now gets retries too. When the row turns to the other state during a call, its ask is sent once more after that ask's own call has had its timeout. A leave ask goes with the account's last leave job, and one the hard delete's own statement deleted before it settled counts as `abandoned` on the new `pulse.enrollment.notice.outcome` counter, which replaces `pulse.account.deletion.enrollment_notify` and `pulse.onboarding.enrollment_notify`. A notice sweep that cannot read its asks is logged, and the hard delete runs anyway. `pulse_deletion_jobs.enrollment_notify_done_at` is dropped. `POST /account/restore` still answers only `{ cancelled }`, and answers `cancelled: false` when the hard delete or the deadline took the job first. Completing onboarding for an account Pulse has erased stores nothing and answers 401. The account export carries the account's notice as a `pulse.enrolment` section (`state`, `requestedAt`, `sentAt`, no id), which osn-api's export header now lists. `@shared/db-utils` adds `commitBatchResults`, which commits like `commitBatch` and answers each statement's result. The `pulse-event-rsvp` E2E flow checks that onboarding and a restore each open the account's enrolment at osn-api.
- Updated dependencies [bffe977]
  - @pulse/db@0.20.33
  - @osn/db@0.33.1

## 0.0.164

### Patch Changes

- Updated dependencies [9c34059]
  - @osn/db@0.33.0
  - @pulse/db@0.20.32

## 0.0.163

### Patch Changes

- @osn/db@0.32.4
  - @pulse/db@0.20.31

## 0.0.162

### Patch Changes

- 8197309: pulse-api's leave-app ARC key (step-up verify, app-enrollment join and leave) is replaced before it expires: the Bun host registers each new key with osn-api, with the full pulse-api scope string, before it signs anything. A registration that fails, at boot or at a rotation, is retried in the background, 5 seconds then doubling up to 5 minutes, with a fresh key each time, while the current key keeps signing; a registration with no answer in 10 seconds counts as failed, and each failure logs a warning. `PULSE_LEAVE_ARC_KEY_TTL_HOURS` is read when each key is made and kept between 2 hours and about 24.8 days. The E2E launcher's comment says pulse-api retries a failed leave-app registration.

## 0.0.161

### Patch Changes

- Updated dependencies [895adb0]
  - @pulse/db@0.20.30

## 0.0.160

### Patch Changes

- 15894a1: The `musubi-passkey` flow now reaches four identity areas no flow reached. A phone signs in through a cross-device request this browser approves over the API, and once the page is signed in again its row's Sign out in Settings signs it out, after which its cookie renews nothing. The security banner's Acknowledge puts every event away behind a passkey step-up, and osn-api mails the account about the phone. The authenticator app authorises its own removal with its next code. `totpCode` takes how many steps ahead to compute.

## 0.0.159

### Patch Changes

- Updated dependencies [bd38f01]
  - @osn/db@0.32.3
  - @pulse/db@0.20.29
  - @shared/dev-urls@0.2.3

## 0.0.158

### Patch Changes

- bca6b44: The Stripe test-mode run calls Stripe in `2026-08-26.dahlia`, cire-api's new pin, and its check `stripe: the event is in the API version cire-api pins` expects that version, the default of the sandbox the nightly job runs against.

## 0.0.157

### Patch Changes

- 6471bb8: The Stripe test-mode flow waits for the Checkout page to load its session from Stripe, then confirms the amount due that Stripe's answer names, which Adaptive Pricing sets in the currency of where the browser runs. A refused confirm reaches the check as Stripe's code, parameter and message, secrets redacted. The flow checks that the paid event carries the gift's amount in the wedding's currency, and refunds whenever Stripe reads the session as paid.

## 0.0.156

### Patch Changes

- c621f31: `pulse-event-rsvp` ends by writing a padded and then a refused display name into osn-db for the host and creating two events and a series through the API: the rows hold the name trimmed, and, in place of the refused one, the `@handle` osn-api serves, which the step sets apart from the one the session holds. The host's name and handle are put back after.

  Tests only in `@tools/oxlint-house`: `law-set-imports.test.ts` probes `pulse/api/src`, where oxlint refuses law-set imports and every `@osn/api` or `@osn/db` import except `@osn/db/display-name`.

- Updated dependencies [c621f31]
  - @osn/db@0.32.2

## 0.0.155

### Patch Changes

- 3615bbc: New flow `cire-guest-remove-data`: a person who is both a host and a guest, with a link and a signed-in reply on one household seat and a bystander's on another, confirms on Musubi with a passkey from the guest part and removes their guest links. It checks their link and mark are gone while the reply, the bystander's link and mark, the wedding they host, their cire session and their Musubi account stay. `CIRE_GUEST_REMOVAL_PERSON` and its client address `192.0.2.14` join the config, and `seedOsn` seeds its account, profile, session and passkey.
- @osn/db@0.32.1
  - @pulse/db@0.20.28

## 0.0.154

### Patch Changes

- 7383fc6: Every `@cire/*` package and four `@tools/*` packages now have a `version` field and a `CHANGELOG.md`, rebuilt from the 869 changesets that sat unreleased in `.changeset/` because these packages had no version. `changeset version` now writes their changelogs and deletes their changesets.

## 0.0.153

### Patch Changes

- The E2E launcher counts pulse-api as ready once both of its boot keys are in osn-api's database, and a wait that runs out says how many arrived. cire-api's local database waits for another process's read lock as the other APIs' do. `musubi-account-deletion` waits for the window screen's buttons, not only its heading, and `cire-checklist-holders` waits the earlier toasts out before it clicks Restore.

## 0.0.152

### Patch Changes

- `musubi-passkey` lowers its account's cap to one under a list that still offers "Add a profile", and checks that the create is refused in the sheet with "You've reached this account's limit of profiles.", the handle not marked wrong and no profile list read, shot into `screenshots/musubi-profile-cap/`; then raises the cap to two and makes the second profile from the same sheet.

## 0.0.151

### Patch Changes

- `musubi-passkey` changes the account's display name on Settings' Profile tab and checks that the new name shows in the card and the account menu with one `PATCH` and no profile list read again.

## 0.0.150

### Patch Changes

- `pulse-event-rsvp` ends by changing the host's display name in osn-api's database and checking that the next page load shows it: in Pulse's session probe, the header's menu and the web session row.

## 0.0.149

### Patch Changes

- An on-demand and nightly flow times each move between the Guests views, and their interactions, from a browser trace on a production build.

## 0.0.148

### Patch Changes

- Bump `ws` to 8.23.0.

## 0.0.147

### Patch Changes

- The comment on `CIRE_OIDC.manageDataUrl` names the file that now holds `cireManageDataUrl`, `musubi/infra/src/manage-data-links.ts`.

## 0.0.146

### Patch Changes

- `musubi-passkey` sets its account's profile cap to two before it adds the second profile, then checks that the account menu offers no "Add a profile" and says the account has reached its limit.

## 0.0.145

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

## 0.0.144

### Patch Changes

- `musubi-passkey` checks that osn-api lists a renewed device's sign-in time before its last use, and that each session row gives its sign-in and its last use in days with the time.

## 0.0.143

### Patch Changes

- `totpSetupSurfaces` records Settings → Security's authenticator code row at 262px with 40.3px boxes on a 320px screen, and 332px with 48px boxes at 390px.

## 0.0.142

### Patch Changes

- The `cire-soft-shapes` flow also switches the guest editor to Spreadsheet import and back at each width, and checks that the view bar's mode switch does not move, the bar keeps its height, and Add household is in the bar, left of its divider. It still signs in once.

## 0.0.141

### Patch Changes

- `musubi-passkey` reads the setup key from the group its label names, and checks the key reads in groups of four.

## 0.0.140

### Patch Changes

- `cire-checklist-starter` drags the phone menu down to close it, and finds the Overview's figure by its paragraph.

## 0.0.139

### Patch Changes

- `musubi-step-up-email` changes the email on the Security tab of Musubi's Settings, from an osn-api client address of its own (`EMAIL_CHANGE_ADDRESS`). osn-api refuses the first complete, which carries a step-up token minted for another ceremony; the form steps up again in a new sheet and completes with a new token. Each screen of the change is shot at 320 and 768px, light and dark (`changeEmailShots`), checking nothing runs past the screen or the section.

## 0.0.138

### Patch Changes

- `musubi-org-detail` removes the member through the confirmation sheet: Cancel first, which removes nobody and gives focus back to Remove, then the sheet's Remove; it checks that no browser dialog asks anything through the removal and the organisation's deletion.

## 0.0.137

### Patch Changes

- `musubi-passkey` walks Settings' Security session list: this device tagged, the other device signed out from its row, every other device through the confirm sheet, shots at 320 and 768px; the banner's link to Security; one toast on sign-out. The request record writes a session handle as `:id`.

## 0.0.136

### Patch Changes

- Tests that polled a spy or a recorder now await the event itself: `claim-code` and `BudgetView`'s per-head mount await a promise their mock resolves when called, then check the call count once; the Gilded wave's deadline test awaits the frame request and moves fake time 50 ms on, as before; the cire nav flow arms `page.waitForEvent("dialog")` before the click that prompts. No shipped code changes.

## 0.0.135

### Patch Changes

- The `cire-seating` flow also drives the seating plan controls: at the reception it duplicates the plan in use, moves a guest in the copy, adds a table to it, renames it, records a decline from the page, checks both plans list it for review and neither moves a seat, puts the copy in use, downloads the venue file, deletes the original plan and starts a blank plan, checking the rows cire-api holds after each step, that the blank plan is drawn with no read and matches a real read of it, and where the keyboard focus lands after Duplicate, Rename, Use this plan and Delete plan. Last, on a wedding below Gold that kept two plans (`CIRE_ORGANISER.seatingLocked`), it downloads the file Settings offers and checks it holds every plan. It still signs in once.

## 0.0.134

### Patch Changes

- `musubi-passkey`'s Security surfaces check that the one passkey's Remove is disabled and described by the line under the list, and reach the summary by keyboard from Rename. The flow checks the sign-up's passkey is named after the browser that added it.

## 0.0.133

### Patch Changes

- `musubi-passkey` generates recovery codes on Settings' Security tab, presses Back with them unsaved, finds "Leave without saving your codes?", and checks that Cancel keeps the codes and the address; Back again and Leave runs the move to Profile with the codes gone, and Forward returns to Security, asking nothing, with ten of ten codes unused.

## 0.0.132

### Patch Changes

- New flow `musubi-authorize` walks `/authorize` signed out: osn-api's error page against Musubi's colours, sign-in and sign-up, a refused and a taken Cancel back to Pulse with `access_denied`, and the spent request's ending. `musubi-passkey` adds the account screen, Allow held busy and each screen's title, and `musubi-account-deletion` the deletion screen's title. Every `/authorize` screen is shot at 320, 768 and 1440px in light and dark.

## 0.0.131

### Patch Changes

- The `musubi-recovery-leave` flow gets a recovery session through an emailed link for an account of its own, leaves it without a passkey, and checks the end call, the cleared session cookie, that no `/logout` is sent, and that the cookie put back renews nothing. The recovery link budget test counts links per account, with each recovery flow recovering its own.

## 0.0.130

### Patch Changes

- `musubi-passkey` adds its second profile from the account menu's "Add a profile", finds the phone's account trigger by its name, and reads every button and link in the shell and each Settings tab at 390px. The Security tab's focus-ring check pins the colour scheme after a phone-width read, so it reads the probe and the summary in the same scheme.

## 0.0.129

### Patch Changes

- `musubi-recovery` reads "Passkey added" once the passkey is in, and checks that sign-in opens with the recovered address already in its field and focus on Continue.

## 0.0.128

### Patch Changes

- Seeded people whose sessions the flows use hold seeded passkeys, whose keys derive from the passkey's id (`src/passkey.ts`); `addVirtualAuthenticator(page).hold` gives a page's authenticator one. `musubi-account-deletion`, `cire-remove-my-data` and `musubi-step-up-email` hold such a passkey instead of enrolling a first one from an ordinary session.

## 0.0.127

### Patch Changes

- The account deletion flow checks the payout line in the preview, its words under "Delete everything", and the remaining owner's email after the erasure.

## 0.0.126

### Patch Changes

- `musubi-change-notice` sends a change notice of the suite's own to every account the stack's osn-api holds, and checks each got it once. The mail stand-in answers an armed address in a permissive batch's `errors`, records each batch's idempotency key and validation mode, keeps each message's HTML, and lists every message at `GET /__e2e/mail/all`.

## 0.0.125

### Patch Changes

- The Stripe stand-in makes Express accounts and their onboarding links (`POST /v1/accounts`, `POST /v1/account_links`), and answers an account it made as not yet able to take charges. `cire-registry-money` gains three sections: the payout account's holder marked in the hosts panel, whose Remove and Leave reach cire-api and are refused there; a hand-over from the Money gifts panel, sent at the generation the panel read, that frees the holder to step down; and an owner replacing the account of a holder who is no owner now, through a new Express account at the stand-in, after the Stripe routes' limiter has opened a window of its own.

## 0.0.124

### Patch Changes

- `cire-registry-claimed` and `cire-registry-money` check that an owner of the wedding holds its Stripe account, beside the switch, the charges flag and the account, before they read what the portal or the guest list says about money gifts: cire-api offers no money while the account's holder holds no owner seat. So the claimed flow's closed money is the key-only deployment's doing, and the money flow's open money is the couple's.

## 0.0.123

### Patch Changes

- `musubi-passkey` reads a row of Musubi's theme menu at 8px, the menu-row corner Musubi maps, and `musubi-account-deletion` reads the drawn "Delete everything" box at 6px, Musubi's small corner, so a fix that rounded the rows by raising the small corner fails there.

## 0.0.122

### Patch Changes

- cire's radius test holds the new `--ui-radius-menu-row` role unmapped in all four cire stylesheets, so every cire menu row takes `--ui-radius-sm`, the 6px the test already holds; a stylesheet that mapped it fails there. The host portal's `DESIGN.md` §4 names the role behind its portal menu rows. `pulse-event-rsvp` reads a row of each of pulse's avatar menus at 6px under pulse's own stylesheet.

## 0.0.121

### Patch Changes

- The end-to-end API sign-up adds the account's first passkey, and two flows reload mid-sign-up: `musubi-register-retry` keeps every field across a real reload, and `musubi-passkey` reopens on "Add a passkey" after one and finishes.

## 0.0.120

### Patch Changes

- `musubi-org-detail` reads each organisation's avatar as a square with 8px corners beside a person's circle. The owner makes the member an admin and removes them, with Remove held busy while its DELETE is held. Edit and Delete stay after a rename. A non-member is offered no Edit, Delete or Remove. `musubi-passkey` reads the theme menu's `aria-checked` and finds no profile rows in a one-profile account menu. It holds the slide, the drag to close and the shape of the "Create a new profile" sheet, which replaces the removed switcher dialog. It then adds a second profile through that sheet and switches to it and back from the account menu. On `/authorize` it chooses in the picker, goes on to consent, uses Change to pick the other profile and allows Pulse, and checks that the decision names that profile. It reaches `/terms` inside the app, so it still lists profiles no more than eight times.

## 0.0.119

### Patch Changes

- The E2E stack gives osn-api, pulse-api and cire-api one `OSN_ARC_KID_SECRET`, so the account deletion and export flows run with every app checking osn-api's key ids under it.

## 0.0.118

### Patch Changes

- The Musubi surfaces flow drags the profile switcher closed by its title row at 390px and shoots it half way down.

## 0.0.117

### Patch Changes

- `cire-remove-my-data` checks that Musubi's step-up sheet offers no emailed link when removing an app's data, and that the confirm card links a person with no passkey to Settings.

## 0.0.116

### Patch Changes

- `cire-remove-my-data` opens Musubi's Connected apps, checks cire's "Remove my data from Cire" link (its address, a tab of its own, no opener or referrer) and follows it to cire's removal screen. The seed gives cire's client its link and the removal person a cire consent; the stack's osn-api gains `CIRE_ORGANISER_ORIGIN`.

## 0.0.115

### Patch Changes

- Harness tests and flow checks that could not fail now can. A prefixed id or a 43-character token whose random part has no digit is recorded as `:id`, so such a draw no longer changes `results.json`. The hub stand-in's keepalive is held equal to `@shared/realtime`'s, a crashed process's early exit is checked inside the test timeout, and the Stripe CLI's error line is checked present and redacted before its key is checked absent.

## 0.0.114

### Patch Changes

- The stack starts Musubi's `wrangler dev` with `--inspector-port 0`, so workerd binds the devtools socket on a port the kernel picks. Wrangler and cire invites' `astro dev` no longer both pick from 9229 and race for it, which made Musubi exit with `Address already in use (socket "direct:1:default")`.

## 0.0.113

### Patch Changes

- `cire-checklist-starter` finds the Ceremony's count on the host Overview the way the page now draws it: the row named "Ceremony" in the list named "Attending by event", whose figure stands alone, since each row there no longer repeats the word "attending". The check records that figure against "2", so a failing run shows what the row counted.

## 0.0.112

### Patch Changes

- The registry and fund-gift flows find the budget's and gift list's empty states by their titles, which no longer end in a full stop.

## 0.0.111

### Patch Changes

- The invite builder's narrow-preview checks expect the frame to stand on the host portal's phone bottom bar, and scroll the page in whichever direction moves the view bar.

## 0.0.110

### Patch Changes

- `cire-checklist-starter` logs what the organiser portal reads from cire-api for each view it opens on a wedding of its own (`tests/support/request-log.ts`), checks that a second visit reads nothing before it draws (Settings › Profile and the invite builder read on every visit), and writes the whole log to `e2e-artifacts/request-logs/`.

## 0.0.109

### Patch Changes

- `queryOne` waits up to five seconds for a stack server's write lock instead of failing at once with `database is locked`; `writeRow` opens through the same helper and keeps the same wait. `tests/fixtures.test.ts` holds a write transaction open while a second process calls each helper, and requires the committed row. `musubi-account-deletion` closes the heir's context only once the organisation list the decline lands on has answered its read, so every run records that read.

## 0.0.108

### Patch Changes

- The Musubi surfaces check that the sign-in dialog's and the step-up sheet's title row is sticky with no line and no fade under it at rest, and `animationsSettled` skips the scroll-driven fade under a dialog's title, which ends only when the dialog scrolls.

## 0.0.107

### Patch Changes

- `musubi-account-deletion` starts sign-ins from apps during the window: from Pulse signed out, Musubi's `/authorize` signs the person in and shows the deletion screen naming Pulse, issues no code, and "Back to Pulse" sends Pulse its refusal; from cire's organiser portal while signed in, the screen shows at once, and "Keep my account" carries the sign-in on to consent and into cire. A third deletion then ends that cire session before the sweep. `routeOidcLegsFrom` sends an app's OIDC legs, and the `/authorize` they lead to, from a flow's own address, and counts them.

## 0.0.106

### Patch Changes

- `musubi-account-deletion` disputes a gift on the leaver's wedding before the final deletion, and checks the `account-deleted` email lists the wedding cire holds and that the wedding names no profile of the person's afterwards.

## 0.0.105

### Patch Changes

- `musubi-account-deletion` checks that the window screen, the confirm step and the scheduled email name the day the window ends on, with no clock time, and offer the keep before that day.

## 0.0.104

### Patch Changes

- `cire-event-details` reads the portal's guest-data warning on two seeded weddings close to three years old (`CIRE_BOUND`): near, past (after moving the wedding's creation in cire's database), cleared by dating the Ceremony from the warning's button, and for a wedding with no events.

## 0.0.103

### Patch Changes

- `cire-soft-shapes` checks the invite builder's narrow preview on a phone (`builderPreviewWave`): the Gilded wave held at three points through the page's development hook and shot, opened with the builder inert and focus on the preview, held on its way back, run both ways and turned mid-run; Distortion's wave paused on the page clock mid-run and shot, run to the preview and back to the scroll it left, closed at once by a section, and its form column taken out of the wave and back by a wide window and by Codes; either wave's module refused; each once under reduced motion, Gilded's opened from the keyboard with the focus ring checked. Shots go to `screenshots/cire-invite-preview-wave/`. It joins that flow's sign-in, so the run signs in no more often than it did.

## 0.0.102

### Patch Changes

- `bun run test:e2e:stripe` runs the guest's gift to a cash fund against a Stripe sandbox instead of the stand-in: cire-api opens the Checkout session at Stripe, the flow pays it with Stripe's test card, `stripe listen` forwards the event Stripe signs to the Connect webhook, the gift settles, the stand-in's answers are compared with Stripe's field by field, and the payment is refunded. The run starts the suite clock at the real now and refuses any key that is not a test-mode one. `cire-registry-money`'s fund journey shares its owner and guest steps with it and records the same.

## 0.0.101

### Patch Changes

- `musubi-passkey` opens the sign-up form's "Terms of Service" with the address typed: the terms open at `/terms` in a new tab, headed "Terms of Service", and once that tab closes the form still holds the address.

## 0.0.100

### Patch Changes

- New flow `cire-remove-my-data`: a host removes their Cire data while another person's wedding stays, after following cire's open action from Musubi's account deletion to the wedding's download. The stack's cire-api is registered with `step-up:verify` and `graph:resolve-account`, and the host portal sends people to the stack's Musubi.

## 0.0.99

### Patch Changes

- The E2E stack starts both osn-apis and pulse-api on `127.0.0.1` alone, as it starts both cire-apis and the stand-ins. Once the stack is up, the launcher stops the run if any API accepts a connection at the machine's network address, and skips that check, saying so, on a machine with none. `tests/stack.test.ts` holds every API spec to loopback and each package's `src/local.ts` to reading its address variable.

## 0.0.98

### Patch Changes

- `pulse-event-rsvp` now walks the guest through all six onboarding steps, searches and filters the explore feed, opens the event from a WhatsApp link and reads its counts and guest list, finds it on the guest's calendar, proves a guest-list event refuses an uninvited RSVP and a private event stays hidden, and saves the host's attendance setting, checking each write in pulse-api's database.

## 0.0.97

### Patch Changes

- A guest gives money to a cash fund end to end on the E2E stack. The stack's cire-api now holds the Connect webhook's secret, so it takes money gifts, and the Stripe stand-in serves a Checkout session on a connected account and signs its `checkout.session.completed` with the account and that secret. `cire-registry-money` adds a fund through the portal's form on a new wedding, a guest chooses it on the gift page and pays through the stand-in, and the flow checks the gift row reads `succeeded` under the fund's name. A second cire-api with the key and no secret keeps the deployment that offers no money gift under test: `cire-registry-claimed` and `cire-registry-preview` run against it through `throughKeyOnlyCireApi`.

## 0.0.96

### Patch Changes

- New flow `musubi-account-deletion`: a person mails themselves a link to their data, deletes their Musubi account with their sole-owned cire wedding answered, downloads their data from the window screen, signs back in to that screen with their passkey, keeps the account (handle, passkey, Pulse enrolment back, wedding untouched), deletes everything, and the sweeps erase the account, hold the handle, delete the wedding and send the deleted email; the organisation they owned passes to its admin, who declines it from the email's link, and it passes to the next member. The osn seed adds `DELETION_PERSON` — an account, its profile, an open Pulse enrolment, a live session, and an organisation whose heir holds a live session too — and the stack's osn-api sweeps every 2 s and keeps a sent client address, so the flow reaches osn-api from its own (`callOsnApiFrom`, `ACCOUNT_DELETION_ADDRESS`) and leaves the suite's limiter windows to the other flows. `musubi-org-detail` deletes its organisation through Musubi's own dialog. The flow moves its deletion job past its window with the fixtures' `writeRow`.

## 0.0.95

### Patch Changes

- `musubi-passkey` holds Settings' Security tab to Musubi's page cache: shown again with its three reads held, the tab's first frame holds the passkey, "Add an authenticator app" and the recovery line, with no placeholder; a passkey renamed with its read again held, then the tab left and shown again, draws only the new name; no stored value holds the name; signed in again after the session ended, the tab is a first load. The return is shot as `screenshots/musubi-page-cache/security-return.png`. `tests/support/draw-watch.ts` records what a page draws between an action and a read, and `musubi-org-detail` uses it.

## 0.0.94

### Patch Changes

- Every page download in the host portal is now one button: the download icon
  and "Download <what> CSV", the events page's outlined 28px pill, from one
  component, `CsvExportButton.tsx`. Events, the Households tab, RSVPs and the
  gift log fetch their file through it, so each one reads "Exporting <what>…"
  and is `aria-disabled` while the file is fetched, keeping the keyboard focus
  on it, and reports through a toast; the seating chart takes the same look and
  now ignores a second press while its file is fetched.

  The Households tab offers the guest list alone; its RSVP download, an
  unlabelled icon beside an identical one, is gone, and the RSVP sheet stays on
  the RSVPs tab. There the download ends the view bar's first row, where its
  words fit, and on a phone ends the search row as the bar's icon button, named
  by its hidden words.

  `@cire/ui`: the `bar` variant's doc comment lists the controls that draw it.
  `@tools/e2e`: the `cire-seating` flow clicks the RSVP download by its new name.

## 0.0.93

### Patch Changes

- Each automatic upgrade refund now has a record outside the wedding's cascade
  (`platform_refunds` in `@cire/db`: the purchase id, product, PaymentIntent,
  amount, reason, status, Stripe refund id and when the owners were mailed),
  written in the refund claim's batch. The purge no longer holds a deleted
  wedding for a refund cire owes: the daily reconciliation and `refund.failed`
  work from the record once the purchase row is gone. Once Stripe accepts a
  refund cire made, every owner of the wedding is emailed once (`upgrade-refund`),
  after the webhook has answered Stripe, on a daily refund budget of the
  wedding's own, and `owners_notified_at` is written only when the mail went out.
  The table's migration gives a record to any purchase already in a refund. The daily
  reconciliation works one queue, oldest first, across refunds and stale
  checkouts. The local cire-api resolves owners' addresses through osn-api when
  it has an ARC key and a local Resend, and the E2E stack now sells Gold: a flow
  buys it through a Stripe stand-in that serves Checkout and refunds, and a
  second checkout, on a wedding deleted while it was open, is refunded and its
  owners mailed.

## 0.0.92

### Patch Changes

- The seating flow downloads the whole wedding from Settings › Export and checks the archive's file list, its RSVP sheet and venue file, its invite picture and its manifest (`fflate` reads the ZIP). The account-export flow checks that cire's section arrives whole and names the dev profile an owner of the seating wedding, with that wedding's download page.

## 0.0.91

### Patch Changes

- Three cire organiser flows cover more of the portal on the sign-ins they already make. `cire-registry-money` drives the Budget module (a line, its actual cost, a total it runs over, a paid deposit, a delete whose Undo toast runs out) and the vendor directory and Enquiries (an enquiry to a listing with no vendor profile on it, which waits on the listing and mints no claim link, and a seeded quote added to the budget). `cire-seating` reverts a household-adding sheet from Change history. `cire-checklist-holders` redeems unlock codes on its own wedding (refused unknown, refused for the tier held, accepted to Crimson), re-mints its family codes, and deletes and restores it. Each step ends in checks against cire's database.

## 0.0.90

### Patch Changes

- The E2E stack gives osn-api cire-api's origin as `CIRE_API_URL`, the name osn-api now reads for both the organiser-session revoke and the account deletion.

## 0.0.89

### Patch Changes

- The Musubi surface checks (`musubi-surfaces.ts`: `at()` and `gapBetween`) wait out every animation that ends but two: a loading pulse, and the fill behind `CheckEmailView`'s "Resend in …s", which runs for the whole wait, so a flow on the "Check your email" screen never stalls for 30 or 120 seconds.

## 0.0.88

### Patch Changes

- `musubi-passkey` holds the profile switcher, a sheet at 390 px, sliding: its own height below the bottom edge as it opens and part-way down half-way out, at full opacity and unscaled. `holdOverlay` pauses every animation and transition on a panel and its scrim together, catches a sheet's `ui-sheet-enter` and `ui-sheet-exit` runs, and reads how far the panel sits below the bottom edge and how tall it is.

## 0.0.87

### Patch Changes

- `musubi-step-up-email` checks that the account export carries Pulse's section undegraded: osn-api's published key and kid MAC, verified by Pulse's own verifier.

## 0.0.86

### Patch Changes

- `musubi-passkey` starts the sign-up again from a new tab of the same browser rather than with "Start again": it checks the browser's shared entry holds only the request, its retire secret and its expiry, that the new tab's begin sends that as `previous`, that the first request reads pending before and expired after, and that the entry goes once the account is made. It still begins two sign-ups.

## 0.0.85

### Patch Changes

- `musubi-passkey` leaves the step-up's first passkey begin unanswered and moves the page clock past the client's deadline: Cancel still waits a second before it, then the page aborts the begin, the step-up says it could not connect, Cancel works again, and the next try passes. A test holds the flow's copy of the deadline equal to the client's.

## 0.0.84

### Patch Changes

- `musubi-org-detail` holds Musubi's page cache: hovering Discover reads its suggestions before the click and the visit reads them once more; the organisations list, coming back to it with its read held, draws the renamed row at once with no placeholder, and so does the organisation; a deleted organisation's stale link is a first load with a placeholder. The return is shot as `screenshots/musubi-page-cache/organisations-return.png`.

## 0.0.83

### Patch Changes

- The Musubi surface checks read the new dialog shape: the sign-in, profile switcher, organisation and removal sheets each with the title alone in the header and centred, and a footer reading Cancel then the action (Cancel alone in the switcher); "Lost your passkey?" centred under the field; the switcher opening on its row, Tab reaching Cancel and Shift+Tab coming back; the removal sheet's one line with none of the old step-up wording.

## 0.0.82

### Patch Changes

- `musubi-passkey` reads Settings → Security against probes (panel headings, a passkey row as a nested `Card`, its meta line, its actions on a phone, the disclosure's focus ring), takes the step-up's emailed link as far as its wait and back, removes the authenticator app through the step-up sheet with no browser dialog, and checks `/authorize`'s unframed panel and the app's name, then opens the create-account view there and goes back with its "Sign in instead". The dialogs are found by their new names. `flows.test.ts` tells recovery flows by "Send the link" and caps step-up email begins at osn-api's five a minute.

## 0.0.81

### Patch Changes

- `musubi-passkey`, `musubi-register-retry` and `musubi-recovery` check that the waiting tab keeps waiting after a wrong number or a decline on the link's page, then start again from the waiting screen; `musubi-passkey` and `musubi-recovery` send a new link from there and confirm it. `musubi-email-verification` presses "Start again".

## 0.0.80

### Patch Changes

- A checklist task's, a budget line's and a gift's ✕ can now be taken back. The
  row leaves the list at once and a toast offers Undo for five seconds; the
  delete is sent only once that toast has gone without Undo, or as the page is
  left, so Undo puts back the very row, with its holders, payments, claims and
  picture, and a second toast says so. The row lands where it stood unless the
  list was reordered while the toast was up. Several deletes stack, and each
  Undo names the row it restores. The shared helper is `src/lib/undo-delete.ts`.

  A ✕ pressed from the keyboard or by a screen reader moves focus to its Undo,
  and the toast waits while focus stays there; Undo hands focus back to the
  restored row's ✕. A delete that meets an expired session sends the organiser
  to sign in, the row still on the server.

  The undo toast arrives on the `--dur-slow` rung and the portal's ease-out
  (provisional, until the owner picks the rung by eye), and leaves at once since
  it holds a live button; every other toast keeps the package's arrival. A
  restored row fades in where it stood; under reduced motion all of it is
  immediate. A toast's action is drawn as a portal button: its label as
  written, on a pill.

  The `cire-checklist-starter` E2E flow now ends by deleting three starter
  tasks against the real API: one taken back with Undo, which never leaves
  cire's database; one whose toast runs out, which does; and one deleted as the
  page is left, whose `DELETE`, sent on `pagehide`, still lands.

## 0.0.79

### Patch Changes

- The cire stack declares a site whose production host `PRODUCTION_HOST_HOLDS` holds with no custom domain, keeping its Worker and build. `PRODUCTION_SITE_DOMAINS` is the host the production declaration gives each cire site's Worker, which `plan:guard` hands the guard in place of the site logical ids. A site is `off` or `worker`; the `staged` mode and its spare hosts are gone. `scripts/d1-latency-probe.ts` names what `scripts/smoke-check.ts` now imports. The `musubi-passkey` E2E flow expects Musubi's served policy to hash one inline script, the theme script.

## 0.0.78

### Patch Changes

- `musubi-passkey` and `musubi-org-detail` read what Musubi maps onto the shared overlays and titles: the account menu's separator as a 1px hairline fill with no border at 390 and 1440 px in both schemes; the first frame of the account menu, the profile switcher, the create-account dialog's email popover and the create-organisation dialog, and the half-way frame of the menu, the switcher and the popover closing, with no transform (`overlay-frames.ts` holds a run in the page from its `animationstart`); the switcher's, the add-a-profile card's and the organisation dialogs' titles at Musubi's title size and 500; and the authenticator setup's code-box digits at the title size from 768 px and 16px at 390 px. `pulse-event-rsvp` reads pulse's two avatar menus' separators the same way at 390 and 1440 px in both schemes, and finds them and the "More filters" dialog still opening from the contract's 96% (`pulse-menus.ts`), on two page loads after the host's sign-in. Both flows read a separator through one helper, `menu-separator.ts`, in one round trip. Shots go to `e2e-artifacts/screenshots/musubi-surfaces/` and `e2e-artifacts/screenshots/pulse-menus/`.

## 0.0.77

### Patch Changes

- The Playwright config's comment says why a flow is never retried within a run: CI now runs the suite once and reruns a failed run whole, on a fresh stack.

## 0.0.76

### Patch Changes

- `musubi-step-up-email` steps up for an account export through a link to the dev profile's own address, typed on a second browser's `/verify` page, exports with the token the first browser's poll receives once, then moves the account to a new address through a link picked at that address and a passkey step-up for `email_change`, and checks the account row holds it. Its tab takes the dev profile's token through `signInToMusubiAsDevWithoutApp`, on an empty page at Musubi's origin, so it lists no profiles and leaves osn-api's per-minute list budget to the flows that load Musubi. `linkFor` reads step-up and email-change links, and the source guards count the new confirms and the second Musubi sign-in.

## 0.0.75

### Patch Changes

- The E2E stack boots a second osn-api with the Email Verification API flag on and an issuer stand-in, and the `musubi-email-verification` flow signs up through it with a token: no email, then the passkey step. The begin budget guard counts that osn-api's begins apart.

## 0.0.74

### Patch Changes

- Chrome origin-trial tokens for `cireweddings.com`. Every server-rendered
  guest-site response carries the `HTMLInCanvas` token, so the invite envelope
  runs in stable Chrome without a flag; the organiser portal carries the `WebMCP`
  token on every path. `@cire/build-tools/origin-trial` holds the tokens and a
  decoder, and its tests fail within 14 days of a token's expiry. The notes that
  said Chrome 157 turns HTML-in-Canvas on now say the date is not confirmed.

## 0.0.73

### Patch Changes

- `musubi-recovery` gets back into a seeded account whose only passkey is lost through an emailed link: a reload keeps the wait, a `GET` on the link's routes approves nothing, a wrong typed number ends the first request, the second is turned down, and the number typed on the third confirms; the first browser gets the restricted session, adds a passkey and signs in with it, and the second never holds a session. `linkFor` reads recovery links too, `typeNumberOnPage` types a number on the link's page, and the source guards hold the flows to three recovery links from the run's address and count typed confirms.

## 0.0.72

### Patch Changes

- The Musubi sign-up flows sign up through the emailed link: `linkFor` reads the link from the mail stand-in, `waitingScreenNumber` reads the number the first browser shows, and a second browser context opens the link and taps it (`confirmLinkOnPage`), and the first reaches the passkey step. `musubi-passkey` first spends a link on a wrong number (`pickWrongNumberOnPage`) and checks a `GET` on the link's routes approves nothing; `musubi-register-retry` declines its resent link (`declineLinkOnPage`). `registerThroughApi` confirms and claims over the API, and the budget guards count begins, resends and confirms.

## 0.0.71

### Patch Changes

- `musubi-passkey` refuses two sign-up codes with a `429` in the page before the wrong code: sent by a click, focus stays on Verify email; sent with Enter in a box, it is back in box 1. It holds `GET /passkeys` on Settings' Security tab and reads the passkey list's own `Skeleton` in a busy region (the sunk well, an 8px corner, the pulse, still under reduced motion), shot at 390 and 1440px under reduced motion in both schemes, then checks the passkey row that replaces it is as tall. On the authenticator setup it finds the code boxes as a group named "Code from the app", reads box 1 focused after the step-up, records the row and box widths at 320 and 390px and shoots the panel at 320px, and types the code into the box named "Code from the app Digit 1". Revoking Pulse in Connected apps also holds the list's re-read after the `DELETE`, and checks the row and its busy Revoke stay with no placeholder in their place. `musubi-org-detail` leaves the organisations placeholder's height to `@musubi/social`'s `LoadingShapes` browser test, which measures the drawn block against the cards at 320 and 1440px.

## 0.0.70

### Patch Changes

- `pulse-event-rsvp` measures the explore page at 320, 390, 768 and 1440px, signed in on the host's page and signed out on the guest's (`tests/support/pulse-explore.ts`): no sideways scroll, the whole search field on screen with its placeholder unclipped and its accessible name, the header's three phone lines and its one desktop line, the active tab's underline and `aria-current`, the hero's stats, the greeting's date and "View all"'s chevron, where the header pins, and the create form's two times, stacked on a phone and side by side from 768px. It shoots the page into `screenshots/pulse-explore/` at 320, 390 and 1440px in light and dark. On the host's page it also reads the header's motion and focus: the tab and search box fade their colours on `--ui-dur-fast` and `--ui-ease-out` and never the focus mark, the focused search draws a 2px outline, and the two loops stop under reduced motion. It spends no sign-in of its own.

## 0.0.69

### Patch Changes

- `musubi-passkey` reads the shared parts the auth views draw, on steps it already takes: the create-account dialog's plain field labels and the date of birth's hint, the sign-in dialog's label and its standalone "Lost your passkey?" link, Continue busy while `/login/passkey/begin` is held (focus kept, one 20px orb, shot under reduced motion), `/authorize`'s "Create one" inside its sentence, and the contact address on `/privacy` and `/terms` as an inline link. It holds Register's send, verify and enrol calls, the step-up's passkey begin, the authenticator's confirm and a revoke of Pulse on Connected apps (authorised through the API first, with no page load), reading each button busy with focus kept and Cancel disabled beside it; it reads Discover's empty note's "Search for someone" link and the authenticator setup's span labels. `musubi-org-detail` reads the create-organisation dialog's plain labels and the handle's hint, holds the create's POST and the rename's PATCH to read Create and Save busy with focus kept, and holds a connection request from Discover and from `/search` to read each Connect busy, 40px tall at 390px. `holdMethod` moves into the shared fixtures. The surface helpers put back the motion preference as well as the viewport and scheme. No flow spends a sign-in more.

## 0.0.68

### Patch Changes

- `musubi-org-detail` now measures and shoots the surfaces its pages draw from shared parts (`tests/support/musubi-surfaces.ts`): the create and edit dialogs' padded bodies and footers, the organisations list's rows on `Card` in both themes and under the pointer, a member's name at title size, the role `Chip`'s shape and the owner's "Admin", a row's height against its loading placeholder, a search result's name and the rail field's height, and, after its token and profile checks, `/authorize`'s dead-end box on `Card`, with screenshots at 390px and 1440px in light and dark. `musubi-passkey` checks the signed-out note's Sign in (outside the live region, opening the dialog and taking focus back when it closes), names the profile switcher, reads Settings' profile name, the consent screen's "Verified by Musubi" line and the chosen profile's name, opens a third-party client's consent screen (the seed registers one, `THIRD_PARTY_OIDC`) to check its "Third-party app" chip and its scope rows on `Card`, then leaves it undecided, and finds the shell's own Sign in in the rail or top bar. Neither flow spends a sign-in more.

## 0.0.67

### Patch Changes

- `musubi-passkey` checks the error lines and the shell's notices in Chromium: a wrong sign-up code, a rate-limited passkey sign-in, a failed profile list and a rate-limited retry of it, a page that fails to render, and the signed-out notice after a refused renewal — opened from a phone's top bar as well as the notice, and cleared by signing in again — each notice's ink measured and shot at 390 and 1440 px in both schemes (`musubiNotice`). The Turnstile stand-in's `reset` now hands back a fresh token, as Cloudflare's does.

## 0.0.66

### Patch Changes

- New rule `house/no-literal-motion`, at `error` in product `src/`: a written duration, delay or easing in a `transition` or `animation` (class strings, style objects, injected stylesheets, vendor-prefixed properties included), Tailwind's `duration-*`, `delay-*` and `ease-linear` and their arbitrary forms, Tailwind's `ease-in`, `ease-out` and `ease-in-out` wherever they read Tailwind's own curve rather than an app's theme token (everywhere but cire, and `ease-in` in cire too), and `transition-all` are reported, so a motion reads the token for its job. Its matcher, `scripts/lib/motion-literals.ts`, also runs over `.css` and `.astro` files through `scripts/check-motion-literals.ts`, which CI runs. In cire, the hero fades, the scroll cue, the closing band, the marketing site's reveal, fan and cross-fades and the envelope's prompt now scale their durations by `--motion-scale` like every other cire duration, which changes nothing on screen; the envelope's prompt fades in on cire's `--ease-out`. The RSVP fill's sweep and the envelope's cover keep their written times, each with its reason: both are timed with script. The `cire-invite-envelope` flow now checks that a phone lays out only the hero's narrow crop layer and a desk only the wide one, each fading on 0.7s.

## 0.0.65

### Patch Changes

- `musubi-passkey` waits for the Connections heading on `/`, then checks the tab reads "Connections · Musubi", the title `@musubi/social` gives each page. `musubi-org-detail` checks the tab on the organisation list, on an organisation's page, and after the rename.

## 0.0.64

### Patch Changes

- The `musubi-passkey` flow adds an authenticator app in the Security section of Settings and removes it again, each behind a passkey step-up, with the code computed from the setup key the page shows (`totpCode` in the fixtures, on the suite clock). It then moves the page's clock past the access token's expiry and opens Security: one `/token` grant renews the token before any of the three authenticated reads leaves the page, and none is refused. It lists the connected apps and sees the empty state. Then it drops the session cookie and does it again: the refused grant is sent once, no read goes out, and the page shows the signed-out Settings note with the stored account gone.

  The stack now builds Musubi and serves the build through Wrangler's local asset server, which applies its `_headers` as the deployed Worker does, so every Musubi page in the flows runs under the Content-Security-Policy that ships. The build carries Turnstile's always-pass test sitekey, and a flow that sets the `turnstile` fixture option gets a stand-in for Turnstile at its real script and frame URLs. The fixtures record every Content-Security-Policy refusal, from the browser's `securitypolicyviolation` event by the document it happened in and from its console line, and each Musubi flow checks that none happened on a Musubi page. `musubi-passkey` checks the policy it is served; that no stored value holds a token once signed in and once renewed; that a reload keeping storage is signed in by one grant; that a reload with the stored account and no cookie is signed out by one refused grant and forgets the account; and it ends by signing in to Pulse through Musubi's `/authorize`, which loads Turnstile and the consent screen.

## 0.0.63

### Patch Changes

- `musubi-passkey` now measures and shoots Musubi's base styles once signed in (`tests/support/musubi-surfaces.ts`): the hairline a bare border draws and the ink edge a bare field keeps, the colour fade that leaves the focus outline out, the focus outline on the rail, the account-menu triggers, the section tabs, the bottom bar and the profile switcher, the theme menu's radio rows, the resting tab's ink and the current tab's bar, Settings' hint ink, 8px field corner and Security rows, and the legal pages' head and prose, with screenshots at 390px and 1440px in light and dark. It spends no sign-in of its own.

## 0.0.62

### Patch Changes

- Once a wedding's RSVP deadline has passed, a guest cannot add or change their own email address: `PUT /api/claim/member/email` answers 403 `rsvp_closed`, except for an address the same guest removed, which they can put back. The invite shows a stored address with its Remove button alone and no form, and offers a removed address back in one read-only form. Removing an address stays open, and the hosts' own import and change routes are not affected. The guest privacy notice says so.

## 0.0.61

### Patch Changes

- An editor schedule save refuses an event name, Start, End or timezone it sets to a value the spreadsheet upload would not store: a blank name, a Start or End that is not a date and time ending in a UTC offset (`Z` or `±HH:MM`) with no space around it, or a zone the Worker does not resolve. A field the save leaves as stored passes as stored, so an event saved before these checks never keeps its wedding's editors from saving; a new event is held to every check, and a Start or End the save sets holds the zone as well. A guests save holds only the name of an event it adds. The checks run at preview and again at apply, and a refused preview stores nothing. `POST /api/rsvp` refuses a body with no reply in it. The time-zone lookup cache keys on the ASCII-lower-cased name, so every casing of a zone shares one entry. The organiser portal shows a stored value these checks refuse as a warning on the event and in its drawer, without keeping Save shut, and sends Start and End as held. The end-to-end event-details flow saves around, and fixes, an event saved before these checks.

## 0.0.60

### Patch Changes

- New flow `musubi-org-detail`: the dev profile signs in to Musubi (`signInToMusubiAsDev`), creates an organisation, adds a seeded member through the API, opens, renames and empties it, opens an organisation it does not belong to from the search box, deletes its own and follows the stale link back. The seed adds that member profile and the organisation it owns, and `flows.test.ts` counts Musubi dev sign-ins against the ten dev logins a minute.

## 0.0.59

### Patch Changes

- `cire-soft-shapes` checks that the invite builder's Hero card shows its "Show on the invite" switch with no state pill, that the state's words sit only in a visually hidden live region, and that the image field's "Applies immediately" marker is an outlined pill, shot as `host-builder-instant-marker`.

## 0.0.58

### Patch Changes

- An owner can connect a Stripe account they already have to a wedding's gift registry, through Stripe Connect OAuth. The account question gains a third answer, "Connect a Stripe account you already have", which says that Stripe's fees come out of each gift at the account's own rates and that refunds and disputes are the couple's, in their own Stripe Dashboard. `POST …/registry/stripe/oauth` sends the owner to Stripe's authorize page with a state bound to them and the wedding. It is single-use, lasts 30 minutes and is kept only as its SHA-256 in the new `registry_stripe_oauth_states` table. `GET /api/organiser/stripe/oauth/callback` exchanges the code on the organiser session cookie, stores only the account id, and always answers a redirect to the portal with `?stripe_connect=<outcome>`.

  `registry_settings.stripe_account_type` (`express` or `standard`, NULL read as `express`) tells the two apart. A Standard account gets no onboarding link: `…/stripe/session` answers 409 `stripe_standard_account`, and the panel links its connector to their Stripe Dashboard. A completed Checkout Session on one settles only a gift that stored its id. Unmatched refunds and disputes on one are counted, not raised. An account another wedding names joins only under the reuse rules. An account cire connects and cannot use is handed back unless a wedding names it, and so is a purged wedding's. A deauthorization clears only rows that knew the account before Stripe's event.

  Off unless `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_SECRET_KEY` and `CIRE_API_ORIGIN` are all set. The E2E suite gains a Stripe stand-in and checks the connect in `cire-registry-money`.

## 0.0.57

### Patch Changes

- A couple can list a group gift — one item several households give money towards, which the couple buy themselves. Its target is soft: gifts may pass it, and nothing caps or refunds them. Guests see its name, picture and words and that it is a group gift, never its target, its total or who gave.

  - `@cire/api`: `POST /registry/items` takes `allowPartial: true` on a cash fund with a `targetMinor`, and refuses it on a gift to reserve or with no target with `400 invalid_item_fields`; an edit cannot clear a group gift's target. Every organiser read of an item carries `raised` — what a group gift has received, in the wedding's currency, and how many gifts — from the same statement as the wedding's total, and an edit learns it in its own `RETURNING`. The guest list marks a group gift `groupGift: true` among the funds. `cire.registry.item.write` counts `kind: group_gift`. The settle, fail and refund webhook writes carry the status they read in their `WHERE`, so two deliveries for one gift cannot put a received gift back to pending, close it as failed, or lower what was refunded. A settle or expiry that finds the gift already moved while attaching its session logs a warning that says so, kept apart from the error for a session another gift holds.
  - `@cire/db`: migration `20261105014325` adds two triggers that refuse `allow_partial` on anything but a cash fund with a target. The dev seed lists a group gift.
  - `@cire/host`: the gift list adds and edits group gifts. A group gift's row shows what has come in against its target, what is left, and whether the target is reached or passed; the gifts tab lists every group gift together. After the yearly sweep only the target shows. A group gift an older API saves as a plain fund is deleted at once. The settings tab names group gifts beside cash funds where it says why they do not count towards publishing, and where it says guests are offered none.
  - `@cire/invites`: the money panel marks a group gift and says the couple buy it with what comes in. A closed one is said in its own words.
  - `@tools/e2e`: the money wedding has a group gift past its target and one at it; the money flow reads both rows, adds a third through the form, edits its target, and finds all three on the gifts tab.

## 0.0.56

### Patch Changes

- An owner can give a second wedding the Stripe account they connected on another, so two weddings take their gifts through one account, and pressing "Connect an account" asks which account to use.

  - `@cire/db`: a partial index on `registry_settings.stripe_account_id` (migration `20261105010837_registry_stripe_account_idx`), for the webhook writes that update every wedding naming an account.
  - `@cire/api`: `GET …/registry/stripe/accounts` lists the accounts the caller connected on other weddings they own, by wedding name, with no account id or currency. `POST …/registry/stripe/reuse` takes a wedding id, never an account id, and gives this wedding that wedding's account in one statement, only when the caller is on record as its connector there and still owns that wedding, every owner here owns it too, and the account settles in this wedding's currency; any other source is one 404. No Stripe call. A create that loses a race to a reuse keeps the reused row's Stripe timestamp.
  - `@cire/host`: pressing "Connect an account" on a wedding with no account asks which account should take its gifts, with nothing chosen, when the owner has one on another wedding; "Use this account" stays in the portal. The delete dialog says a connected account keeps taking gifts for any other wedding that uses it.
  - `@tools/e2e`: `cire-registry-money` refuses another owner's account, shows the question on a second wedding and gives it the owner's own account.

## 0.0.55

### Patch Changes

- Cire's own links reach each page of its sites in one request. The marketing site's footer, privacy row and legal pages, the guest site's privacy and terms links, the portals' sign-in redirects and the claim page, and cire-api's vendor claim email and sign-in failure landings all name the page with its trailing slash (`/privacy/`, `/login/`, `/claim/?token=…`), the address the sites serve it at, rather than the slash-less address that Cloudflare's asset server redirects. A check after the build fails on any such link that drops the slash.

## 0.0.54

### Patch Changes

- The cire soft-shapes flow's header names the `Button` sizes the guest editor's buttons and Add household take.

## 0.0.53

### Patch Changes

- The cire buttons checks read the RSVP page's reply key as the bar's icon button: a grounded 28px circle that stands on the raised surface in its hairline while its popover is open.

## 0.0.52

### Patch Changes

- Both portals draw `@cire/ui`'s parts for their chrome: the top bar's wordmark and its boot-bar copy, which now land in the same place; one sign-in page, "Cire · Host portal" and "Cire · Vendor portal" over a roman heading and the opaque card, which shows "Connecting to musubi…" after the press and resumes on the page a sign-in bounced someone off; and one avatar for the faces on a task, both account triggers and the guest site's account card. A declined or failed sign-in on a portal now lands on that portal's sign-in page with its notice, and a sign-out goes to a plain sign-in page.

## 0.0.51

### Patch Changes

- `cire-soft-shapes` checks the portal's navigation and shoots it into `screenshots/cire-nav/`: the account menu's radio theme rows and haptics switch, the 28px glass strips on Guests and Edit with the chosen word at medium weight, and the invite builder's tiers — one row at a desktop width, a draft kept with no prompt across a move between its views, and on a phone one pill whose menu moves to a section. The builder steps in `cire-feedback`, `cire-forms` and `cire-surfaces` move through the new views.

## 0.0.50

### Patch Changes

- `cire-soft-shapes` reads cire's form parts from computed style and shoots them into `screenshots/cire-forms/`: the gift-list settings' visibility radios and money box, with nothing saved; the import picker; the claim panel's code field, opened with no code so no claim is spent; the RSVP sheet's ink field and dietary consent box in both designs; and the demo's ink field. `cire-registry-money` finds the Published radio by its role.

## 0.0.49

### Patch Changes

- `cire-soft-shapes` reads cire's buttons and links from computed style and shoots them into `screenshots/cire-buttons/`. A colour or shape read that waits on a transition the pointer cancels takes the settled paint instead of failing the flow.

## 0.0.48

### Patch Changes

- `cire-soft-shapes` reads the marketing demo's error line and preview note and the invite builder's section badge from computed style, and shoots them into `screenshots/cire-feedback/`. `cire-member-step` finds the email box's failure by its alert. `cire-event-details` reads the invitation's preview note from computed style and shoots it.

## 0.0.47

### Patch Changes

- `cire-soft-shapes` reads and pictures cire's shared cards, labels and disclosures in the host portal, the marketing site and the guest site, into `screenshots/cire-surfaces/`. Its guest FAQ checks add two FAQ entries through the organiser API and remove them at the end.

## 0.0.46

### Patch Changes

- Every cire surface takes the softer shapes: action buttons are pills with sentence-case labels, text fields and tiles have 14px corners, cards and centred dialogs 16px, popovers, menus, tooltips and toasts 10px, and small marks 6px or 2px. The four app stylesheets map one radius scale and one motion ladder, and a test holds them equal.

  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: each stylesheet maps the `control`, `field` and `lg` radius roles (pill, 14px, 16px) and raises `sm` to 6px and `md` to 10px. The guest site and the marketing site gain the host's `--dur-*` ladder, its `pointer: fine` block and its easings. Hand-written corners move onto the roles, raw buttons that match a `Button` variant become one, uppercase button and link labels become sentence case, and literal UI durations move onto `--dur-*`. Invitation designs' frames soften with the rest; their type, ornament and colour are unchanged.
  - `@cire/invites`: "Event details", "Open invitation" and "Enter your code" are sentence case in the source, and the tests and flows that find them by name moved with them.
  - `@cire/vendor`: a browser test project, a dashboard screenshot test, and a test that the four cire stylesheets carry the same radius scale, motion ladder and unchecked-checkbox rule; `turbo.json` re-runs it when another app's stylesheet changes. `DESIGN.md` names where `Chip`, `Checkbox` and `Loading` live now.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: a control that takes focus fades only its text, background, border and underline colours on hover, so its focus ring shows the moment focus lands rather than fading in.
  - `@cire/host`: `DESIGN.md` §4 states the radius roles, every small step that remains, and that a colour hover on a focusable control names its properties rather than `transition-colors`; §7 names `Button`'s sixteen variants by group and their corner rule.
  - `@cire/host`: every form field is 34px, whatever its size — the forms and modals, the event drawer, the guest editor's cells, the budget, the registry, the co-host form and the vendor list — so its 14px corner leaves a straight side, and a boxed button in a row with one is 34px too: Add item, Add payment, Add guest, Delete household, Add host and the like. A filter — the guest-list and RSVP search boxes, the RSVP sort select, and now the vendor directory's Category, Keyword and Location and the seating chart's Event select — is 28px with round ends, and so are the buttons beside one: Add household, Clear filters, Print and Download seating CSV.
  - `@cire/vendor`: every form field in the listing editor and the enquiry thread's quote form is 34px, the host portal's one form-field height, and the dashboard's browser test measures each.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: an unchecked checkbox or radio sits on its surface — no fill, a strong hairline edge, the native box's size — and a checked one keeps the browser's own fill and tick. In the host portal and on the guest site no box carries an accent colour any more, so every ticked one is the browser's blue, and a test in each fails on one that does.
  - `@cire/landing`: the hero and closing calls to action are pills with sentence-case labels.
  - `@cire/invites`, `@cire/landing`: the favicon fills the page background colour, and a test holds it to `--color-bg`.
  - `@cire/api`: the daily RSVP summary's stop page draws its button as a pill.
  - `@cire/host`, `@cire/vendor`, `@cire/invites`, `@cire/landing`: markup that duplicated a shared part uses it — `Loading`, `Notice`, `Select`, `Textarea`, `cardClass` and `Chip` in the host portal — and values that bypassed the tokens read them: line heights, type sizes, focus rings, durations and the display face. Display lines take `leading-ui-none`, so descenders draw whole.
  - `@tools/e2e`: a `cire-soft-shapes` flow measures the corners on the host guest list, guest editor and RSVP table and on both invitation designs and their RSVP sheet, at phone and desktop widths in light and dark, and keeps the screenshots. It checks the search boxes and the RSVP sort select are 28px filters with round ends, the guest editor's fields, Delete household and Add guest 34px, and Add household 28px. The organiser sign-in cap rises from six to seven.

## 0.0.45

### Patch Changes

- The `pulse-event-rsvp` flow goes on past the guest's RSVP: the host cancels the event through pulse-api, the cancelled row records its cancel time on the suite clock and the organiser reason, the guest's attempt to change their reply is refused with 422 and the reply is kept, the guest's event page shows the cancel and no RSVP buttons, `maybe_finished` is refused, and a three-instance series cancelled twice reports 3 and then 0. `signInToPulse` moves into the shared fixtures, and the sign-in budget test counts its `/authorize` calls.

## 0.0.44

### Patch Changes

- Once a wedding's Stripe account is connected, only the owner who connected it can open its onboarding links; the wedding's other owners see its status.

  - `@cire/db`: `registry_settings.stripe_connected_by_osn_profile_id`, the OSN profile of the owner who connected the account (migration `20261104040827_registry_stripe_connected_by`, an added column with no back-fill).
  - `@cire/api`: `POST …/registry/stripe/session` records the owner who connects a wedding's first account, in the write that fills `stripe_account_id`, and answers any other owner 403 `stripe_connector_only` before it calls Stripe — including an owner whose connect lost to another's, and every owner of an account with nobody on record. An account a losing connect minted is logged by id. `POST …/registry/stripe/refresh` stays open to every owner. Stripe deauthorizing the account clears the connector with the id. The registry settings carry `stripeConnectedByOsnProfileId` to owners only (`GET /registry`, `PUT /registry/settings` and its refusals); an editor or a viewer gets `null`. The guest gate does not read the column.
  - `@cire/host`: the Money gifts panel offers "Continue on Stripe" only to the owner who connected the account; another owner sees the status, worded as the account of the person who connected it, the button disabled with a note that only that person can continue it, and can still check again. A refusal from a page loaded before someone else connected the account switches the panel to that view.
  - `@tools/e2e`: `cire-registry-money` signs in as an owner of a wedding whose other owner connected its account, and checks the status-only panel, the 403 from the onboarding route and the unchanged row.

## 0.0.43

### Patch Changes

- The envelope flow pauses the page clock in a way that cannot fail on a slow runner: it freezes `Date` at the time it read from the page, pauses 16 ms past that, then lets `Date` move again, so `pauseAt` is never asked for a time the running clock has passed.

## 0.0.42

### Patch Changes

- cire-api sells a plan tier only where the platform webhook can grant it: the upgrade routes mount only with both `STRIPE_SECRET_KEY` and a non-blank `STRIPE_PLATFORM_WEBHOOK_SECRET`, and with the key and a Price id but no platform secret the Worker logs `upgrades disabled: STRIPE_SECRET_KEY is set without STRIPE_PLATFORM_WEBHOOK_SECRET` once when it builds the app. On a deployed tier, a platform secret equal to `STRIPE_WEBHOOK_SECRET` mounts no upgrade route either, and logs `upgrades disabled: STRIPE_PLATFORM_WEBHOOK_SECRET is the same value as STRIPE_WEBHOOK_SECRET`. The portal already reads the missing routes as nothing for sale; its comments now say so. The E2E stack carries a placeholder Gold Price, and the checklist flow presses a locked module's Upgrade to find nothing for sale.

## 0.0.41

### Patch Changes

- The organiser portal says guests can give money, and counts a cash fund towards publishing, only where the guest list really offers money — including when the couple's Stripe account pays out in a currency other than the wedding's, or has not said which.

  - `@cire/api`: the registry settings carry `moneyGiftsBlockedBy`, `null` when the guest list offers money and cash funds, otherwise the first reason it does not: `payments_unavailable`, `stripe_not_ready`, `stripe_currency_unknown`, `currency_mismatch` or `cash_gifts_off`. One function decides it for the guest list, a fund's picture and the contribute route alike. `GET /registry`, `PUT /registry/settings` (its answer, an empty save, the `settings_changed` refusal and the three money refusals, which now carry the settings too) and `POST …/registry/stripe/refresh` send it; the refresh answers from the row its write returned. A member who cannot edit is sent `cash_gifts_off` or `not_offered` in place of the two currency reasons, and the settlement currency itself is in no response.
  - `@cire/host`: the gift list's hidden-funds notice and the publish notice name that reason, the currency included; the Money gifts panel says when the payout currency keeps guests from giving; "Check again" calls an account ready only when its currency lets guests give; an owner whose Stripe has not named its payout currency gets the one live Stripe read on load; a refused money save shows the reason its refusal carries; and saving the wedding in a new currency re-reads the gift list.
  - `@tools/e2e`: `cire-registry-money` checks the registry read names `payments_unavailable` on the stack's site, which takes no money gifts.

## 0.0.40

### Patch Changes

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

## 0.0.39

### Patch Changes

- Move `playwright` from 1.62.1 to 1.64.1 in `@cire/host` and `@cire/invites`,
  and `@playwright/test` from 1.62.1 to 1.64.1 in `@tools/e2e`. The browser-test
  tier and the E2E suite both drive Chromium 156.0.8078.4 (revision 1248).

  Chromium 156 serialises a one-value `background-size` with its implied `auto`
  height, so the `InviteClosing` crop-layer browser test accepts `200%` or
  `200% auto`, and still fails on a second length.

  The `InviteHeader` scroll-cue browser tests scroll only after the resize has
  landed and two frames have drawn the mounted hero. Scrolled straight after the
  mount, the page moved with no `scroll` event, and the gala first-scroll test
  failed in most full runs of the tier on Chromium 156.

  `bun run check:playwright-pins` runs in CI and fails on a `playwright`,
  `@playwright/test`, `vitest` or `@vitest/*` specifier that is not an exact
  version or differs from the rest of its group.

## 0.0.38

### Patch Changes

- Organisers can choose their wedding's envelope in the invite builder. An envelope picker sits under the design cards: "None" by default, or the Wax seal, saved at once. Every envelope is premium, so a wedding without Crimson or the `premium_templates` entitlement sees the Wax seal locked, and a stored envelope the wedding may not use shows as switched off. The picker stays hidden on an API older than envelopes. While an envelope is chosen, a note says when the hero is switched off or empty, since the envelope opens onto it. Guests do not see envelopes yet. "Preview invite" now adds `envelope=1` to the preview address. The E2E stack gives the holders wedding a comped `premium_templates` row, and the `cire-checklist-holders` flow picks the Wax seal, reloads to see it held, and sets None again.

## 0.0.37

### Patch Changes

- The host and vendor privacy pages on cire's marketing site name Cloudflare as the provider that holds rate-limit state. The privacy summary, the host, vendor and guest notices say where Cloudflare keeps the data: the databases, which hold sign-in sessions too, have their primary in Oceania, with read-only copies in other regions Cloudflare chooses; uploaded files are stored in Eastern North America (the summary, the host notice, and the guest notice for the spreadsheets hosts upload); rate limits are counted wherever a request arrives. The privacy summary and the host notice say copies of images are cached where they are viewed, for up to a year (link thumbnails 30 days), and the host notice says removing a file or deleting a wedding leaves cached copies that can still be served until they expire. The host notice adds that the portal's live updates run on a server placed near the first request for each wedding. The guest notice gives Oceania as its primary region, as the database's primary is, and names no city. A comment in cire-api and the end-to-end suite's comments and environment test name the coordination store, and the suite's sign-up retry flow waits for the refused send before it counts it.

## 0.0.36

### Patch Changes

- The cireweddings.com home page leads with the invitation itself. The first
  screen is a fan of five phones: the middle one is a finished invitation for a
  sample wedding, and four chips switch it between sealed, opened, the RSVP and
  the day itself. Below it come the no-op RSVP demo and a five-tab journey that
  shows each step from the guest's phone and the couple's dashboard. Then the
  three plans: Ivory free for 100 guests, Gold A$79 for 500, Crimson A$149 for
  1,000, and A$70 from Gold to Crimson. The page closes on the message a guest
  receives and a "Your names" field that previews the couple's link.

  `@cire/landing`: the chips and tabs are radios switched by CSS, so they work
  without JavaScript. The product is drawn in the site's tokens with synthetic
  data, with no screenshots. The Three.js seal, `three` and `@types/three` are
  gone, and the bundle threshold drops to 52,425 bytes. The published plans and
  the slug preview are held to cire-api by tests that run as a new `repo` vitest
  project (`test:repo`). The FAQ's cost answer is built from the same plans, so
  it gives each plan's price and guest cap as the cards do; the footer links
  `#journey` and `#pricing`. The craft photograph is self-hosted under
  `public/images/` (cached for a day) instead of loading from Unsplash's CDN, and
  the CSP's `img-src` allows this origin and `data:` only.

  `@cire/host`: arriving at `/?name=<names>` opens the create form with the
  names in its field, for any organiser, and drops the parameter from the
  address. The value is stripped of control, direction and invisible characters
  (the zero-width joiner and non-joiner stay), has each run of whitespace made
  one space, is trimmed, and is cut to the 120 UTF-16 units cire-api accepts; it
  never submits on its own.

  `@cire/api`: `slugifyDisplayName` and `MAX_DISPLAY_NAME` move to
  `src/lib/slug.ts`, which imports nothing. Comments now say cire-api holds no
  money amount and that the marketing site's published offer is checked against
  the Stripe Prices by hand.

  `@tools/e2e`: a `cire-landing-home` flow. `cire-checklist-starter` now signs
  in from the claim link's address, `/?name=…`, and checks the create form opens
  with the names; `signInToCireHost` takes that starting address.

## 0.0.35

### Patch Changes

- Host portal: one stuck stack. Every module with sub-tabs draws a compact view bar that sticks under the top bar — the sub-tabs, then the open view's controls — and on Guests each view's own layer sticks under it: the RSVP table's head row, the households' head strip and each household's bar, the editor's card header. The RSVP and household tables scroll with the page, and below the width their columns need their rows stack. A search, filter, sort or sub-tab change made deep in a list brings it back to the stack's foot. The section intro paragraphs on the Guests tabs are gone. The E2E seating flow checks the view bar holds under the top bar. On Guests, a reply's status is a filled mark and a word, a plus-one reads "+1 · Kai", names keep one line, provenance badges are icons, and the RSVP page's events and reply filters are chips that fill green when chosen and show the focus ring from the keyboard. Icon-only controls and the household marks share one tooltip panel for the page, the household list's "⋯" opens one shared menu, and the editor's cut-short event heads one shared popover, so a long guest list mounts no popup per household. A "What the reply icons mean" key in the RSVP bar explains the provenance icons to a host on a phone or at the keyboard. The owner's RSVP download on the RSVPs page is a download icon beside the title, as on the Households tab. The bundle guard moves to the new measured size. The vendor portal carries the same five reply-mark colour tokens, so its ramps stay identical to the host portal's.

## 0.0.34

### Patch Changes

- An owner downloads the RSVP sheet from the RSVPs page as well as the Guests tab. Editors and viewers get no button, and the viewer's intro no longer points to a download they cannot use. The cire-seating E2E flow downloads the sheet from the RSVPs page and checks its name and every row.

## 0.0.33

### Patch Changes

- An old-style `#/weddings/<id>/<tab>` dashboard link resolves its tab name only
  to one of the seven legacy tabs; any other name opens the wedding's default
  module.

  Returning to a hidden organiser tab reads the wedding list once. When the
  socket the hidden tab closed reopens within a second of the tab being shown,
  its reconnect relies on the list read the return started: it sends none once
  that read has landed, waits on it while it is in flight, and reads only if no
  read started since the show lands. A slower reopening still reads again.

  The `cire-checklist-starter` E2E flow ends by hiding its page until the
  socket closes and showing it again, and checks the return reads the list once.

## 0.0.32

### Patch Changes

- Organisers can collapse the module rail to its icons and back, from a toggle at its top, and the browser remembers the choice.

  - `@cire/host`: collapsed, the rail is 2.625rem and the panel takes the width it gives up; no icon or row moves, and each icon reads at 3:1 or more. The rail slides on a press only; a container width step lands at once. Each row keeps its label as its accessible name and shows it, with the module's hint, in a tooltip on hover after 300ms or at once on keyboard focus. A locked row's tooltip names the tier; its card opens on a press and closes on a second press of the same row, and the collapsed rail has no three-second dwell. The toggle sits first in the tab order, as it is first on screen. The choice lives in `localStorage` under `cire.host.rail`, read before the first paint, so a collapsed page never slides on load. The phone's sheet ignores it. The sticky rail sticks below the sticky top bar, so its first rows stay in view however far the page scrolls.
  - `@tools/e2e`: `cire-checklist-starter` collapses the rail, reads a row's label from the keyboard, reloads to find the rail still collapsed with no slide on load, opens and closes the locked Vendors card from the narrow rail, expands it again and scrolls to check it sticks below the top bar. A focused row on the expanded rail shows no label.

## 0.0.31

### Patch Changes

- Guests can have an email address, each tagged with who supplied it and the consent behind it, and stored trimmed, lower-cased and in printable ASCII only, so one mailbox has one stored form. On the invite, the member a household says is answering can add, change or remove their own address after ticking a consent box, and the save button says what is missing until both are there; removing or replacing an address the hosts added puts it on the wedding's suppression list, which only that seat can clear, while removing an address the guest typed themselves withdraws it for that seat alone, and the hosts are warned before they put it back there. In the organiser portal, owners and editors add or change addresses in the guest editor or a spreadsheet's optional `Guest Email` column, and applying such a change asks them to confirm each guest agreed and to pass on the guest privacy notice; an apply whose addresses, or the guests' withdrawals among them, differ from what its preview showed is refused for a fresh preview. A host cannot change an address a guest gave themselves, only remove it; a spreadsheet or revert never touches one, and a revert never restores an address a guest withdrew. The guest list shows each address, who added it and any opt-out. Migration `20261026144244_guest_emails` adds the columns and the `email_suppressions` table, which the yearly guest-data sweep and the wedding purge delete with the rest. Both privacy notices describe the new data. No email is sent yet. cire/infra's tests rerun when `@cire/guest-email` changes, as they do for cire-api's other workspace sources.

## 0.0.30

### Patch Changes

- The organiser sign-ins send the dev secret in a form body, never a URL. `signInToCireHost` posts it to osn-api's `/dev/login/form`, and `cire-event-details` opens the form at `/dev/login?return_to=…`, types the secret and waits for the portal's own `/login` page.

## 0.0.29

### Patch Changes

- cire's organiser sessions now end when the OSN account signs out everywhere else or revokes cire's connection: osn-api calls cire-api's `POST /internal/revoke-organiser-sessions` with the `CIRE_INTERNAL_REVOKE_SECRET` both hold. The route checks the secret before its per-IP limiter, which only refused callers spend, so osn-api is never limited; it answers 503 while the secret is unset or shorter than 32 characters, and decodes its body with Effect Schema (`osnProfileId`, a `usr_` id of at most 64 characters). cire-api's Bun dev server now reads the secret as the Worker does, so the route works locally. The cire stack declares the secret as optional, and a cross-stack test holds osn-api's cire client id and URL equal to cire-api's own. The E2E suite gives both APIs the secret, and the `cire-registry-money` flow now ends by signing the account out everywhere else and checking cire-api holds none of the organiser's sessions and refuses the old cookie.

## 0.0.28

### Patch Changes

- Bump drizzle-orm to 1.0.0-rc.5. rc.5 qualifies the columns of a `UNION ALL`
  that is ordered or limited, and those queries then failed on the gift log, gift
  export and registry. The union members now alias each column by its database
  name, so the wrapper refers to names it exposes.

## 0.0.27

### Patch Changes

- The mail stand-in can refuse one send to an address the way Resend refuses an unverified sender, and a new flow signs up through that refusal: the resent code creates the account, and osn-api's log names why the first send failed without the recipient or the key. A source test holds the flows to osn-api's five sign-up begins a minute.

## 0.0.26

### Patch Changes

- The end-to-end suite runs the cire seating chart in the organiser portal. `CIRE_E2E_ORGANISER=1` adds a sixth Gold wedding, `CIRE_ORGANISER.seating`: a reception whose one plan, in use, seats three guests, and an after party with no plan. The `cire-seating` flow reads the reception's plan in use, adds the after party's first table, which makes that event's one plan, seats a guest there, and downloads the venue file, checking the rows cire-api holds after each step. It is the sixth organiser sign-in; `tests/flows.test.ts` now allows six, which spend 12 of cire-api's 15 OIDC redirect legs a minute.

## 0.0.25

### Patch Changes

- - `@cire/invites`: the invitation's gift band island now holds only the gift-list read. The band and its display helpers download the first time that read answers with a list, and the client that claims, releases and gives is not part of the invitation at all. A guest of a wedding without a list (below Gold, unpublished, or none) downloads 2,329 B gzip less on each design pack's invitation; a Gold wedding's guests 656 B less, the band arriving as a second request. The read and the list's types are in `src/lib/gift-registry-read.ts`, the shared display helpers in `src/lib/gift-registry-display.ts`; `GiftRegistryTeaserIsland` is the island both packs mount, and `GiftRegistryTeaser` is the band alone. The server build leaves the band out, since it never renders it.
  - `@tools/e2e`: `cire-rsvp-after-deadline` opens the Ivory sample wedding's invitation in a second tab and checks the list read answers 404 and the tab requests none of the gift list's band, display or client modules; `cire-registry-claimed` checks the Gold wedding's invitation requests the band and its display helpers, and not the client.

## 0.0.24

### Patch Changes

- Move to TypeScript 7.1 (`typescript@7.1.0-beta`). The cire Astro sites drop `astro check` and `@astrojs/check` and type-check with `tsc -p . --runExternalCode` and `@astrojs/ts-content-mapper`, which also checks the shared `@cire/ui` privacy notice that `astro check` never reached; `astro` moves to 7.4.2 and `@astrojs/cloudflare` to 14.4.2, the adapter release built for it; the Astro builds in CI and deploy jobs now run on Node 24, since astro 7.4 needs Node 22.23.4 or later. The tests that used TypeScript 6's compiler API use TypeScript 7.1's API, and Stryker runs without it.

## 0.0.23

### Patch Changes

- Guests are offered money gifts only where cire-api holds both the Stripe key and the Connect webhook secret that records each gift. With the key alone a guest could pay for a gift that stayed "Not cleared yet" in the couple's log for good.

  - `@cire/api`: the contribute route, money and cash funds on the guest list, and a fund's picture all need `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. A signing secret of only whitespace counts as unset for both Stripe webhook routes, Connect and platform. With the key and no secret, building the app logs one warning, "money gifts disabled: STRIPE_SECRET_KEY is set without STRIPE_WEBHOOK_SECRET", naming the variables and never their values. `GET /registry` gains a top-level `takesPayments` saying whether this deployment can take a money gift at all.
  - `@cire/host`: where `takesPayments` is false, the money-gifts panel says money gifts aren't available on this site yet; the switch cannot be turned on, but one saved on can still be turned off while Stripe can charge; a cash fund does not count towards publishing; and the gift list's hidden-funds notice names the site as the reason.
  - `@cire/invites`: the organiser's preview note says guests give money here only when the list offers it.
  - `@tools/e2e`: the stack's cire-api holds a placeholder Stripe key and no webhook secret, so the gift-list flows check that a key alone offers guests no money, and that cire-api logged its warning once; the preview flow checks the note leaves money out; and a new organiser flow, `cire-registry-money`, checks the portal says this site cannot take a money gift. cire-api's E2E seed adds the wedding it uses.

## 0.0.22

### Patch Changes

- Type-check with Bun's built-in checker. Each package's `check` script is now `typecheck` and runs `bun check` in place of `tsc --noEmit`, with the test tsconfigs checked the same way. The Astro packages keep `astro check`. Cold `turbo typecheck` across the workspaces takes 15.8 s, down from 42.3 s with `tsc`, and a deliberate type error still fails with exit 1.

  Three test files are reformatted by `bun fmt`, which the repo now uses in place of oxfmt.

## 0.0.21

### Patch Changes

- The flow fixture stands in for cire's realtime hub, so no organiser portal subscription gives up and the fallback beacon no longer lands in one run's results.json and not the next.

## 0.0.20

### Patch Changes

- The first-party sign-in e2e check asserts that the consent page makes no context read.

## 0.0.19

### Patch Changes

- Mobile Safari: the invite guest site draws its top and bottom edge colours behind the status bar and toolbar, on devices with a safe-area inset. The invite shells opt into `viewport-fit=cover`, the hero marks its root for the edge logic, and the scroll cue sits above the bottom strip.

## 0.0.18

### Patch Changes

- The day-of run sheet. A checklist task can be given a time on the day: a fixed
  time in a zone, or a link to an event counted in minutes from its start, which
  follows the event wherever it moves (migration `20261021153838_task_run_time`,
  `PATCH …/tasks/:taskId` `runTime`; every task answer carries the derived time).
  `GET …/run-sheet` lists the wedding's events, each with its run of show, with
  every timed or day-of task, by instant, narrowed on the server to a helper's
  scope, Gold and 120 a minute per organiser; a person on it is their seat and
  the name and photo OSN gives them, looked up at most once in five minutes per
  Worker isolate. A schedule change lists the tasks
  linked to an event it removes, removes the ones the organiser chose and keeps
  the rest unlinked at their time; an apply or revert that touches events, a
  change to a run of show alone included, tells the open tabs. In the portal: a
  Gold "Run sheet" module, loaded on demand, showing each event's run of show
  inside its band in the order guests read it, a helper's seat that opens onto the run sheet in its own
  cache scope, "Helper (needs Gold)" below Gold, the change preview's choice, and
  the checklist's and the run sheet's caches built on one shared re-read factory.
  The end-to-end suite reads the run sheet as an owner and as a helper scoped to
  their own tasks, and moves and removes its events.

## 0.0.17

### Patch Changes

- The event sheet gains a frosted bar that stays put while the panel scrolls under it, keeps its "Give RSVP →" / "← See details" badge, and the guest site's footer prints its build's version.

  - `@cire/invites`: the top of the event sheet is a bar holding the event's name, the badge to the other panel and the close button. It stays at the top of the sheet while the details or the form scroll underneath it, frosted so the content shows through as it passes. The event's name is always shown whole: a long one wraps between its words onto more lines, a size smaller on a phone narrower than 380px, and the bar grows to hold it, and a control reached by Shift+Tab is never left hidden under the bar, however tall it gets.
  - `@cire/invites`: the badge reads "Give RSVP →" on the details ("View your RSVP →" past the deadline for a household that has replied) and "← See details" on the form, as before the two-segment switch, which is gone. During a swipe its words move through it with the finger like a ticker, the old ones leaving by one side as the new come in from the other, rather than changing once the panels land, and it keeps one width throughout.
  - `@cire/invites`: the panels lose their own "Details" and "Respond" headings; each panel now starts with its first content. Screen readers still hear "Details, Mehndi" or "Respond, Mehndi" as the sheet's name, and on every switch.
  - `@cire/invites`: a swipe draws the arriving panel where it will rest, under the bar, at its full height, so the RSVP form's Save bar no longer lands past the sheet's bottom edge.
  - `@cire/invites`: while the sheet is open, a drag that reaches the end of its scroll no longer rubber-bands or scrolls the invite behind it, and iOS no longer flashes grey over the sheet on a tap.
  - `@cire/invites`: the footer prints "Version" and the first seven characters of the commit the site was built from, on its own line under Privacy Notice, Terms and Privacy Choices, or "Version local" for a build with none.
  - `@cire/ui`: `Button`'s `chip` variant is back, for a control in a sheet's own chrome: a pill on the surface fill in accent ink.
  - `@tools/e2e`: the `cire-rsvp` flow starts its swipes on the panels' content, drags on the sheet's bar, checks that a sideways flick on the bar's title leaves the details on screen, that the bar stays put while the details scroll 200px under it, that the badge shows part of each of its words side by side under a held swipe, and that the footer reads "Version local", with screenshots of the scrolled bar, the mid-swipe and the footer at 390 and 320px. `cire-rsvp-partial-after-deadline` opens the reply through "View your RSVP".

## 0.0.16

### Patch Changes

- Organisers can give each event a run of show, getting-there notes and a guest policy, and guests see them

  - **The organiser's event drawer** gains a **Run of show**: a list of items,
    each a time and a name, added, removed and reordered by drag or from the
    keyboard (the grip's Arrow keys, or the move buttons a screen reader
    reaches). Add item focuses the new item's name; Remove moves focus to the
    next item, else the previous one, else Add item (a dress-code swatch's
    Remove now does the same). An item's error is said under it once it is
    left ("Item 4 needs a name."). An item earlier on the clock than the
    event's start is marked as reading after midnight. The drawer also gains
    **Getting there** notes and a **Guest policy**: Children (not stated, Adults
    only, Children welcome), Plus-ones (not stated, By invitation, Welcome) and
    an optional note. The Events list shows all three, the run of show in the
    order guests read it. Against an API that does not send them yet, the
    drawer leaves the three out.
  - **The events spreadsheet** gains five optional columns: **Run of Show** (one
    item per line, a 24-hour time then the name, `16:00 Tea is poured`),
    **Getting There**, **Children**, **Plus-Ones** and **Guest Policy Note**. A
    sheet without one of them leaves what each event already has; a blank cell
    clears it, and the preview warns, per event, before a save clears any of
    them. A line without a time or without a name, or with a 12-hour time
    (`4:00 pm`), is refused with its row named. Both re-importable downloads
    carry the columns, so do the restore points a revert reads, and the
    reporting `events.csv` gains them before Invited Guests.
  - **Storage.** Migration `20261021132850_event_run_of_show.sql` adds a
    `run_of_show_items` table (event, wedding, sort order, time, label; deleted
    with its event) and four nullable `events` columns: `getting_there`,
    `children_policy`, `plus_one_policy` and `guest_policy_note`. A run of show
    holds at most 40 items of at most 200 characters; the notes are capped at
    10,000 characters, as every other value. A save rewrites only the lists
    that changed, and the editor door trims labels and reads blank notes, venue
    names and descriptions as a sheet does, so a download of an editor save
    re-imports unchanged.
  - **The guest invite's details sheet** shows the guest policy last among the
    key facts, then the run of show in time order from the event's start, then
    About, Dress Code and Inspiration, then Getting there; each is hidden when
    empty. The policy is wording only: the claim sends "welcome" only to a
    household with a member invited to the event who may bring a plus-one, and
    the sheet says "Plus-ones welcome" only to such a household; who may bring
    a plus-one is still each guest's own permission.
  - The claim response and the organiser's `GET /events` carry the five fields,
    read with the events in one statement; the claim's events are held to the
    household's wedding; the public invite read carries none of them. The guest
    site and the portal treat them as optional, so either can deploy before the
    API. An older API drops them from a save: deploy `cire-api` first.
  - The end-to-end flow `cire-event-details` now also builds a run of show
    (moving an item from the keyboard), sets the notes and the policy, clears
    two of them in a later save and reverts it, round-trips the events sheet,
    reads the event back in the Events list, and checks the guest sheet and the
    claim for two households: the organiser's preview, which may bring no
    plus-one, and one that may.

## 0.0.15

### Patch Changes

- The Musubi passkey flow now checks that the tab title is "Musubi", that the registration email's subject is "Verify your Musubi email", that the passkey-added notice's subject is "A passkey was added to your Musubi account", and that the signed-out top bar's "Create account" button fits a 320px screen. A new `mailFor(email, until)` fixture waits until a message matching `until` reaches an address, then returns every message the mail stand-in has received for it.

## 0.0.14

### Patch Changes

- Move to drizzle-orm and drizzle-kit 1.0.0-rc.4, and make a database migration
  one flat timestamped file.

  `@cire/db`: `db:generate --name <snake_case>` writes the next migration as
  `migrations/<YYYYMMDDHHMMSS>_<name>.sql`, diffing the working tree's schema
  against `HEAD`'s; `migrations/meta/` is gone. `@cire/api`: the shared
  `driverErrorText` replaces its own, and the test hooks follow drizzle 1.0's
  bun:sqlite session. `@tools/e2e`: seeds through drizzle 1.0's client option.

## 0.0.13

### Patch Changes

- The event sheet keeps the page still behind it, and moves between its panels with a switch that follows the finger.

  - `@cire/invites`: the event sheet now locks the page behind it on the root element, so a wheel or a touch on the sheet's chrome or backdrop no longer scrolls the invite underneath. A page showing a classic scrollbar keeps its width while the sheet is open, and a page showing none (a short invite, a phone) is left as wide as it was.
  - `@cire/invites`: after a swipe or a tap between the details and the RSVP form, the arriving panel's heading no longer shows a focus ring that reads as "selected"; a key press still shows it. A drag no longer carries a text selection across the sheet.
  - `@cire/invites`: the badge beside the close button is now a two-segment switch, Details and Respond ("Your RSVP" past the deadline), with the panel on screen filled gold. Its gold pill slides with a swipe and the words change ink as it crosses them, instead of the label flashing to new text once the panels land.
  - `@cire/invites`: tapping "Add to calendar" no longer opens the menu with Google Calendar already filled gold, as if chosen. A tap or click opens it on the menu itself; an item fills gold under the pointer, while a finger presses it, or when the keyboard reaches it, and opening the menu by keyboard still lands on the first item.
  - `@cire/invites`: "Open in maps" offers Google Maps, Apple Maps and Waze. An organiser's own maps link takes the place of the app it belongs to (for Google Maps, a link from `google.com` or one of a fixed list of Google's country domains, or a `goo.gl` or `g.page` share link), or comes first as "Venue map" when it is from another site; when it is the only place to go, the row keeps its plain link.
  - `@cire/ui`: `Button` loses its `chip` variant, which nothing uses any more.
  - `@tools/e2e`: the `cire-rsvp` flow names the switch's segments, checks that the page behind the sheet had room to scroll, that a drag on the sheet's chrome or backdrop leaves it where it was, and that the switch stands part-way under a held swipe, and writes a mid-swipe screenshot. `cire-rsvp-partial-after-deadline` opens the reply from the "Your RSVP" segment.

## 0.0.12

### Patch Changes

- The end-to-end suite's organiser portal flows get weddings of their own and a shared sign-in. The stack starts cire-api with `CIRE_E2E_ORGANISER=1`, which adds three Gold weddings the dev profile owns (`CIRE_ORGANISER`), and `signInToCireHost` signs that profile in: a session from osn-api's `/dev/login`, then the portal's real OIDC hop, checking that Musubi's `/authorize` page never loads and that cire-api writes one organiser session. Three flows run on it: `cire-checklist-starter` applies the starter checklist, `cire-checklist-holders` puts people on a task and takes them off, and removes a holder from the wedding, and `cire-helper-scope` widens, narrows and resets what a helper sees on the run sheet. Each checks the rows cire-api wrote. `tests/flows.test.ts` fails above five organiser sign-ins a run, counting a flow that signs in through `/dev/login` itself as well as the fixture's callers.

## 0.0.11

### Patch Changes

- Organisers can give an event a description and a venue name, and guests see both

  - **The organiser's event drawer** gains **Venue name** and **Description**
    fields. The events table shows both, and each is capped at 10,000
    characters, as the server caps it.
  - **The events spreadsheet** gains a **Description** column. Its **Location**
    column is now the venue's name and fills the new `events.venue_name` column
    (migration `0090_event_venue_name.sql`). It no longer stands in for a blank
    Address, which stays blank. A sheet without a Location or Description column
    leaves what each event already has; a blank cell in one clears it, and the
    preview warns, per event, before a save clears a venue name or a
    description. Both re-importable downloads carry the two columns, so do the
    restore points a revert reads, and the reporting `events.csv` gains a Venue
    column.
  - **The 10,000-character cap** applies to a sheet's cell once the download's
    formula guard is off, so a dash-list description at the cap re-imports from
    its own download, and the editor door now applies it to every value it
    stores, as a sheet does. The portal checks the Pinterest and maps links and
    swatch names against it too.
  - **The guest invite** shows the venue's name above its address in the
    details sheet (the address alone when it already starts with the name),
    puts it before the address in calendar entries (the `.ics` file and the
    Google Calendar link), and names the venue on the event card.
    The map searches for the address, or for the name when there is no address.
    About shows the organiser's description with its line breaks, and the card
    shows its first three lines. A link or one long word in the organiser's text
    breaks rather than widening the card or the sheet.
  - The claim response and the organiser's `GET /events` carry `venueName`. The
    guest site and the portal treat it as optional, so either can deploy before
    the API. The portal still sends `location: null` for an older API, which
    then drops the two new fields: deploy `cire-api` first. The API keeps that
    key in the change a preview stores, so the change still applies after a
    rollback. The guests editor's save leaves both fields out.
  - The bun dev server (`src/local.ts`) now builds the organiser sign-in client
    from `OSN_ISSUER_URL`, `CIRE_API_ORIGIN`, `CIRE_OIDC_CLIENT_ID` and
    `CIRE_OIDC_CLIENT_SECRET` when all four are set.
  - The end-to-end suite boots the organiser portal and signs an organiser in
    through osn-api's dev sign-in and a first-party cire client. A new flow,
    `cire-event-details`, sets a venue name and a description in the drawer,
    checks them in the preview's sheet, its claim response and its `.ics` file,
    and proves a later save of another field keeps both.

## 0.0.10

### Patch Changes

- A couple can list named cash funds — a honeymoon, a house deposit — and guests choose one when they give money through Stripe Checkout. Guests see a fund's name, picture and description, never its goal or what has come in.

  - `@cire/db`: migration 0088 adds `registry_contributions.item_title`, the fund's name as the guest saw it, and copies the current title onto every gift that names a listing. The dev seed has a fund.
  - `@cire/api`: `POST /registry/items` takes `kind: "cash_fund"` and a `targetMinor` goal, and refuses a field of the other kind with `400 invalid_item_fields` on create and edit. The guest list carries funds in their own `funds` array, offered only while money can be taken, a deployment's Stripe key included; without one, `cashGiftsEnabled` is false too. A fund's picture serves only while the fund is offered. A gift whose `itemId` is not a cash fund of this wedding is refused `409 fund_unavailable` before any row is written or Stripe is asked, and a fund cannot be reserved. A gift keeps its fund's name, so the gift log and `gifts.csv` still name it after the fund is renamed or deleted. `cire.registry.item.write` gains a `kind` attribute.
  - `@cire/invites`: the money panel asks what the gift is for — the couple's choice, or one of their funds. A fund that closed while the page was open is said so and the list re-read. The teaser band's picture row includes fund pictures.
  - `@cire/host`: the gift list adds and edits cash funds, with the goal shown to the couple only. Publishing counts a fund only while money gifts are on. A fund an older API saved as a gift is deleted at once.
  - `@tools/e2e`: the gift-list wedding has a cash fund and Stripe-ready settings; the claimed flow checks that neither money nor the fund is offered on a stack that cannot take a payment.

## 0.0.9

### Patch Changes

- The vendors' privacy notice (cireweddings.com/privacy/vendors) gains a "Your
  vendor account" section: what a supplier's vendor-portal account holds, why,
  who sees it and how long it is kept. The E2E privacy flow checks the section is
  there.

## 0.0.8

### Patch Changes

- The organiser's invite preview reads the gift list and never writes to it, as it never writes an RSVP.

  - `@cire/api`: every guest gift-list write — reserving, marking bought, releasing and giving money — admits only a `guest` household and answers `403 preview_read_only` to the wedding's host preview household. Giving money is refused before Stripe is asked anything. The checks ride in the statements that already check the household against the wedding, so no D1 round trip is added. The list read stays open to the preview, and `GET …/registry/mine` carries `preview: true` for it. The local dev server keeps a client address a request sends only when the E2E stack asks it to (`CIRE_E2E_CLIENT_ADDRESS=1`); otherwise the socket peer is the address. The E2E gift-list wedding has its host preview household.
  - `@cire/db`: migration 0085 sets every live claim a host preview household holds to `released`. The rows stay.
  - `@cire/invites`: in a preview, the gift page says "Preview mode", shows each Reserve button and the payment button disabled, and offers no Change or Release. A `403 preview_read_only` gets its own "Preview mode." message, and any other 403 a generic failure.
  - `@tools/e2e`: a `cire-registry-preview` flow opens the invitation at the preview code, sees the list with every Reserve disabled, and is refused `403` on a reservation sent anyway, with no claim row written. The organiser's claim goes out from its own client address, and the claim-budget test counts `code=` links as well as presses.

## 0.0.7

### Patch Changes

- cireweddings.com/privacy is a common privacy page that links to three notices,
  each its own page: `/privacy/hosts`, `/privacy/guests` and `/privacy/vendors`.
  The guests' notice is the guest site's own, from one shared source.

  `@cire/ui`: the guest privacy notice is one Astro component,
  `guest-privacy-notice.astro`, with a `level` prop for its heading levels and a
  `choices` slot for the guest site's privacy-choices button. The consent
  categories and vendor registry it is built from move here
  (`consent-categories`, `consent-vendors`), with the registry's shape tests.
  The notice now defines "the site" in its first paragraph, says a host may also
  record a plus-one's RSVP and dietary requirements with the host's confirmation
  stored, and is dated 2026-10-20. `@shared/legal` becomes a dependency.

  `@cire/landing`: `/privacy` introduces Cire's privacy stance, drawn from the
  notices, and who to contact. `/privacy/hosts` is the couples' and organisers'
  notice, `/privacy/vendors` a new notice for wedding suppliers holding the
  vendor parts of it, and `/privacy/guests` the shared guest notice. A row of
  plain links (`PrivacyNav.astro`) crosses all four pages and marks the current
  one with `aria-current="page"`; no JavaScript. Legal pages draw `h3` as the
  guest site does.

  `@cire/invites`: `/privacy` renders the shared notice with its
  privacy-choices button; the consent framework imports the registry from
  `@cire/ui`.

  `@cire/api`: comments name the notices' new paths.

  `@tools/e2e`: the stack boots cire landing on port 4323, and the
  `cire-privacy-pages` flow follows the row of links through the four pages,
  compares the guests' notice with the guest site's, and screenshots each page
  at 390 and 1280 px.

## 0.0.6

### Patch Changes

- Move between an event's details and its RSVP form with one matching badge, or a swipe.

  - `@cire/invites`: the event sheet's way between its two panels moves into the sheet's chrome, beside the close button. It is a pill reading "Give RSVP →" on the details ("View your RSVP →" past the deadline for a household with a reply on file) and "← See details" on the form. It replaces the details' call-to-action button and the form's text link. On a touch screen the panel follows a sideways drag toward the other one: it carries on past three tenths of the width or after a flick, and springs back otherwise. Vertical scroll, a drag in a text field and a drag on the dietary chips stay theirs. A double tap on the badge neither goes straight back nor closes the sheet.
  - `@cire/ui`: `Button` gains a `chip` variant, a control in a sheet's chrome.
  - `@tools/e2e`: the `cire-rsvp` flow opens the ceremony's details on a phone and checks four things: that a vertical drag scrolls, that a short drag springs back, that swipes go to the form and back, and that the badge returns with the unsaved answer intact before it saves. It writes screenshots of both panels.

## 0.0.5

### Patch Changes

- Prove end to end that a couple's gift list stays behind the household's claim code.

  - `@tools/e2e`: two flows. `cire-registry-locked` opens the gift list with no code, on both page addresses, asks the API directly, reads the public invite payload, opens the invitation, and comes back with a stale `cire_claimed` hint beside a session the API never issued: every list read answers 401 and none of the gifts, the couple's headline or their message reaches the visitor. `cire-registry-claimed` follows the locked page to the invitation, enters the household's code, sees the band and then the whole list, and signs out to find it locked again. A source test fails when the flows claim more codes than cire-api's claim limiter allows in a minute.
  - `@cire/api`: the local server adds a second wedding, on Gold with a published list, when it boots with `CIRE_E2E_REGISTRY=1`, which only the E2E stack sets. The comment on the invite payload's gift-section copy now says that copy is public.

## 0.0.4

### Patch Changes

- The household member step reaches every guest household, not only those with `cire.account-linking` on. After a claim, a household of several is asked "Who are you?", `POST /api/rsvp` answers 409 `member_required` until it says, and every reply records its sender for "Answered by"; a household of one is chosen for. The musubi link box, and the `submitted_via_link` mark, stay behind the flag: with it off, `POST /api/claim/member` answers `accountLink: { enabled: false }`. A wedding listed in the new `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS` secret (comma-separated wedding ids; unset ⇒ none) keeps the step behind the flag. A save from a page showing a member the session no longer holds (another tab chose someone else) now answers 409 `member_changed`, and the page asks "Who are you?" again. While linking is off, unlinking is refused for all but the linked account itself. The guest privacy notice now lists which member sent each reply. A new E2E flow, `cire-member-step`, proves the flag-off household's path end to end.

## 0.0.3

### Patch Changes

- Name the GitHub organisation `englishstreetventures` in the `repository` URL and in the comments and tests that cite a repository or issue.

  Comments and tests that pointed at an issue in the private tracker now state the constraint without the reference.

## 0.0.2

### Patch Changes

- An answered event's button reads "RSVP given" and stays usable after the RSVP
  deadline, opening the reply read-only; an event nobody answered loses its
  button, and every card carries an "RSVPs closed" badge.

  `@cire/invites`: the card shows "RSVP given" (bloom fill and tick once every
  invited member has answered; plain gold for a part reply after the deadline)
  and no answer button once closed with no reply. The details panel offers "View
  your RSVP" to a household with a reply after the deadline. The read-only sheet
  is titled "Your RSVP", writes each member's answer on file as words
  ("Attending", "Not attending", "Not decided", "No reply") in place of the
  answer buttons, shows the dietary choices on file for every reply but a
  decline, and replaces the consent boxes with one line saying dietary
  requirements on file are shared with the caterers. It reads the replies on
  file alone, so edits left unsaved when the deadline passes are dropped. Focus moves to Event
  Details when the answer button unmounts under it. Every gold button's label
  uses the new `--color-on-gold` ink, and the RSVP button's hover underlines
  rather than easing the gold.

  `@cire/theme`: `derivePalette` emits `--color-on-gold`, held to 4.5:1 on the
  gold by walking toward whichever of black or white contrasts more, and kept
  inside sRGB; bloom is held to 4.5:1 against the page; garden's bloom seed is
  `oklch(50% 0.068 128)`; `RESIDUAL_PAIRS` gains `label-on-bloom` and
  `label-on-gold`.

  `@cire/host`: the palette and invite previews paint their sample gold button's
  label in `--color-on-gold`.

  `@cire/api`: the local server sets the sample wedding's RSVP deadline from
  `CIRE_E2E_RSVP_DEADLINE` (`applyE2eRsvpDeadline`), refusing a malformed date.

  `@tools/e2e`: the stack sets that deadline to 2099-01-01, and two new flows,
  `cire-rsvp-after-deadline` and `cire-rsvp-partial-after-deadline`, move the
  browser past it.

## 0.0.1

### Patch Changes

- Add the end-to-end suite (`bun run test:e2e`): it boots osn-api, pulse-api,
  cire-api and the Musubi, Pulse and cire invite frontends on fixed ports, seeds
  fixed data on a fixed clock, drives Chromium through three flows (Musubi passkey
  sign-in, a cire guest RSVP, a Pulse event and RSVP) and writes traces,
  screenshots and a byte-reproducible `results.json` to `e2e-artifacts/`.

  `@cire/api`: the local server keeps its database in the file `CIRE_LOCAL_DB_PATH`
  names, when set, instead of in memory, and applies its schema and its seed in
  one transaction each.

  `@cire/invites`: `astro dev` no longer exits on its first request (two SSR
  dependencies are pre-bundled), and the consent prompt appears even when the
  footer's preferences link hydrates first.
