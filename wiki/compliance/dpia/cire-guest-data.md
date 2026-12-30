---
title: DPIA — Cire guest data (special-category dietary)
tags: [compliance, gdpr, dpia, weddings, special-category]
related:
  - "[[cire-run-sheet]]"
  - "[[index]]"
  - "[[gdpr]]"
  - "[[data-map]]"
  - "[[retention]]"
  - "[[dsar]]"
  - "[[subprocessors]]"
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[cire-plus-ones]]"
last-reviewed: 2026-12-30
---

# DPIA — Cire guest data (special-category dietary)

A Data Protection Impact Assessment (GDPR Art. 35) for the cire
wedding-invite app. This processing needs a DPIA because it
involves **special-category data** (Art. 9 — dietary free-text reveals
religion and health) about **guests at scale** who are not the controller's
direct users, which meets the Art. 35(3) / EDPB criteria (sensitive data +
data subjects in a position of asymmetry relative to the controller).

**Status: gating mitigation resolved; sign-off pending on the residual
retention items.** This is the initial assessment filed with the cire merge. The
dietary-consent affordance it depended on — **shipped
in this session (PR #123)**: the RSVP form now captures explicit Art. 9(2)(a)
consent via an unticked opt-in checkbox, the API rejects (422) any non-empty
dietary submitted without it, and a server-stamped consent record
(`rsvps.dietary_consent_at` + `dietary_consent_version`, the version of the
wording ticked: `GUEST_RSVP_CONSENT` in `@cire/dietary` on the invite, currently
`"2026-12-15"`; migration `0012_dietary_consent.sql`)
evidences the condition. The lawful-processing blocker is therefore **closed**;
final sign-off now turns only on the residual retention gaps below.

> **Label note.** This page names findings by topic. The OSN account-erasure item in [[gdpr]] once used the same kind of number, so the topic names tell the two apart.

## 1. Description of the processing

- **What.** A wedding organiser (the couple) uploads a guest list to cire.
  Guests open a household claim code (`families.public_id`) on a public,
  general-adult-audience site and submit an RSVP, optionally including
  **dietary requirements**, held in two columns: `rsvps.dietary_presets`, a
  closed sixteen-entry vocabulary the guest picks from, and `rsvps.dietary`,
  free text for anything the vocabulary has no key for. See [[data-map]] for
  the full field list and [[cire-auth]] for the two-auth model.
- **Member attribution (migration 0075, every guest household but a wedding
  listed in `CIRE_MEMBER_STEP_EXCLUDED_WEDDING_IDS`, where it stays behind
  `cire.account-linking`).** A claim
  code proves a household, not a person. After a claim the invite asks "Who
  are you?" (a household of one is chosen for) and the session records the
  member (`sessions.member_guest_id`); every reply records the member who sent
  it (`rsvps.submitted_by_guest_id`, plus `submitted_via_link` when sent while
  signed in to that member's linked musubi account, only where
  `cire.account-linking` is on) and every change-log row its actor
  (`rsvp_changes.actor_guest_id`). The household sees "Answered by
  {first name}" under each reply; the organisers see the same rows, each with
  "Answered by {first name}", and a "linked musubi" mark where
  `submitted_via_link` is set. Ids only, kept as long as the row they sit on.
  The mark goes when the seat's account link goes (the guest's unlink, their
  removal from "Remove my Cire data", the deletion of the profile that made
  it, or an account deletion's erasure), and a
  reply sent while the link goes takes none; the cases where a mark outlives its link are englishstreetventures/osn#2689.
  Deleting a member nulls the id on `rsvps` and `sessions`; on `rsvp_changes`
  it stays, with no foreign key, until the row ages out at 90 days
  ([[retention]]). Basis Art. 6(1)(f), wedding administration, as
  `rsvps.status`. The choice is the guest's word, backed by the household
  code: the household trust model the claim has always had. The guest privacy
  notice lists which member sent each reply.
- **Seat assignments (migrations 0089 and 20261026040620, a Gold
  module).** An organiser may set out tables for an event and seat invited
  guests at them (`seating_assignments`), in up to five versions of the chart
  per event (`seating_plans`), one of them in use. A seat says who sits beside
  whom, so it can imply a relationship; it holds ids only and no answer, is
  read by the wedding's owners and co-hosts, and is never shown to other
  guests. A guest may have a seat in each plan, so a plan nobody uses still
  holds that inference until it is deleted. An owner may download the plans in
  use (`seating.csv`: names, household, table, reply, meal and, for a guest
  whose reply holds a consent record and has not declined, dietary needs), and
  every plan (`seating.csv?plans=all`: names, household, table, reply, each
  plan's name and its empty tables, no meal and no dietary data; any tier, and
  the file the locked card offers below Gold),
  and anyone who
  reads a plan may print it, for the venue. Basis Art. 6(1)(f),
  wedding administration, as the guest list it is drawn from. Seats in every
  plan go with the guest's invitation and with the 1-year guest-data sweep
  ([[retention]]); the guest privacy notice lists them.
- **The couple's own questions and meal choices.** An editor may ask guests
  questions with the RSVP, per event: a meal, a pick from a list, a yes or no,
  or free text ([[cire-rsvp-questions]]). The couple words them and nothing
  judges the wording, so a question, or a free-text answer, can draw out
  health, faith or anything else. Every answer is therefore held as
  special-category data is: **one tick, worded to cover dietary needs, meal
  choices and answers together, stands behind all of them**, and an answer is
  stored only under a consent version that names answers (422
  `consent_required`). The four wordings name one list of recipients: the
  couple, their caterers and the venue. No answer is read by anyone but the
  household, the wedding's owners and its editor and viewer co-hosts. Both
  read one only while the reply holds that record, and the hosts only while it
  says the guest is coming: every reader asks the same test of the record as
  the writers do (`consentCovers`). An owner or editor who opens one reply to
  record it is told which kinds of answer are kept that they may not read (a
  meal, an answer, a household's), so that they know what a no would delete,
  and never what one says. The token their save then names is an HMAC under a
  key the server holds, so it gives away nothing of those answers either
  ([[cire-rsvp-questions#The read]]).
  The Questions page prints no hidden answer, but two of its figures still
  reflect them: the number of answers to a question counts every one held, and
  a choice is marked as taken when only answers they may not read chose it, with
  no number beside it. The number of answers to a choice counts only those they
  may read. So the couple can tell that a hidden answer took a choice and, for
  a choice question, how many are hidden; where few are, they can work out
  whose, with the kinds the read of one reply names. The mark is there because
  the words of a choice somebody chose are locked, and the lock shows as much.
  A dietary-only tick by another kind of writer is refused over it (422), so
  the record always names what its own writer agreed to. **Withdrawing is as
  easy as giving** (Art. 7(3)): the household gets its own answers whatever
  the reply's status and whether or not the question is still asked, and clears
  them at any plan tier until the RSVP deadline. **A no withdraws them too**:
  it deletes the guest's answers and their dietary requirements at that event,
  whoever records it, and the
  household's answers once every member invited has said no and no guest they
  bring is coming ([[cire-rsvp-questions#A no removes the answers]]), so nothing
  is kept about a meal nobody will eat (Art. 5(1)(c)). A maybe, which an
  organiser records and the invite does not offer, hides the guest's answers from the hosts and keeps
  them where the household can clear them. Both consent records of a reply go with the last answer or dietary need
  either stood for, with a no unless one covers a household answer that stays, and an answer given for the household goes once no member's
  reply holds consent that covers it, as when the guest who gave it is taken
  off the list. An owner may
  download the answers, and catering lists with meals and dietary needs, for
  the caterer. Answers go with the guest's invitation and with the 1-year
  guest-data sweep ([[retention]]). The guest
  privacy notice names this data, its basis, who may be given it and how to
  withdraw it, and the hosts' notice lists it among guest information.
- **Relayed dietary consent.** A household member often answers for others,
  and the sheet asks for consent once per submission. The record now shows
  which member ticked the box for whom, which makes visible a gap that already
  existed: one adult relaying another adult's health or religious data. The
  consent gate is unchanged — a household member relays the consent of the
  members they answer for, on their word. The submitter column holds an id,
  never dietary content. Revisit if an organiser or guest asks for a
  per-person step.
- **Organiser-recorded RSVPs (PR 5b).** An organiser (owner/editor co-host)
  may ALSO record a **phone/paper RSVP on a guest's behalf** —
  `PUT /api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId` —
  writing the SAME `rsvps` row the guest form writes (upsert on
  `(guest_id, event_id)`; last-writer-wins). Such rows carry
  `rsvps.consent_source = 'organiser_attested'` (default `'guest'`); a guest's
  own reply is `'guest'`. This is the writer attribution AND the consent-basis
  in one column — see §2 (lawful basis) for the Art. 9 story of the
  organiser-attested variant. The two differ when an organiser saves over a
  reply that holds the guest's or household's own consent record: the column
  then keeps the maker of that record, not the writer of the save, and an
  attestation the organiser made is stored beside it (see the
  organiser-attested variant below).
- **Plus-ones (migration 0066).** An editor co-host may let a guest bring a
  plus-one (`guests.plus_one_allowed`). The household then types the
  plus-one's name on the invite, and the plus-one becomes an ordinary `guests`
  row pointing at the guest who brought them (`guests.plus_one_of_guest_id`),
  able to carry an RSVP like any member. This is the one place cire holds
  personal data **supplied by another guest** rather than by the organiser or
  the person themselves: the plus-one's name, and in time their reply. Their
  replies carry `rsvps.consent_source = 'inviter_attested'`. See §2 for the
  consent basis and [[cire-plus-ones]] for the contract.
- **Guest email addresses (migration `20261026144244_guest_emails`).** Each guest may have one address,
  for the wedding's guest email, which goes through Resend. It makes a guest contactable, so it is a new class
  of data with its own consent record, kept beside it on the guest row:
  `email_source` says who supplied it — `guest`, given on the invite for the
  seat the household says is answering, under the guest's own tick
  (`GUEST_EMAIL_CONSENT`), or `organiser_attested`, added by an owner or
  editor in the guest editor or a spreadsheet, under their attestation that
  the guest agreed (`ORGANISER_EMAIL_ATTESTATION`) — with the time, the
  wording's version and the attesting organiser. Basis Art. 6(1)(a) either
  way: the guest's own consent, or consent the owners obtained and an
  organiser attests to on their behalf. An organiser-added address was not
  obtained from the guest (Art. 14): the attestation commits the organiser to
  passing on the guest notice, which the portal links under the box, and the
  invite shows the guest "Your hosts added this" with Change and Remove, and
  with Remove alone once the RSVP deadline has passed. The
  household sees only the chosen member's own address, and whether someone in
  the household stopped emails to it, never a list, but
  anyone holding the code who picks that member sees it — the household trust
  model that already shows every member's dietary answers. `guest` therefore
  means "given on a household session for this seat"; nothing verifies the
  inbox. Every door stores an
  address in one form, trimmed, lower-cased and in printable ASCII only, so
  one mailbox has one stored value and one hash. A guest's Remove
  clears the address and its record and writes a row to the suppression list
  (`email_suppressions`), which holds a per-wedding SHA-256 of the address,
  never the address, so the withdrawal outlives the address. When the hosts
  added the address the row binds the wedding; when the guest gave it
  themselves it binds their own seat alone (`guest_removed_own`): anyone
  holding the code can type any address on a seat, so a wedding-wide row for
  it would let one household block another's mailbox. A guest who replaces an
  address the hosts added with another writes a wedding-wide row for the old
  one (`guest_corrected`): they have said it is wrong. A wedding-wide opt-out
  stops mail to that address for every seat holding it; only the seat that
  made a row can clear it, by giving the address again, which it may do even
  at its cap of 10 opt-outs. Once that guest has been deleted, any seat of the
  wedding that gives the address again clears it. A host may re-add a withdrawn address — on any
  seat after a wedding-wide row, on that seat after a seat-only one; the
  preview warns first, and it is stored, shown as opted out, and not mailed
  there. Hosts
  cannot change an address a guest gave themselves, only remove it from the
  editor; a spreadsheet or a revert never touches one, and a revert never
  restores an address a guest withdrew. Plus-ones have none. See [[data-map]].
- **Sending to guests (2026-12-17).** Every email a wedding sends its guests
  goes through one service ([[cire-guest-comms]]). An address gets the
  wedding's emails on the consent recorded with it, the guest's own or the one
  a host attests to, and is not asked to confirm first. Every email carries a
  one-click unsubscribe. In an email to an address on the guest list, it
  deletes the address, with its consent record, from every guest of the
  wedding who has it, and keeps its hash on the suppression
  list as an `unsubscribed` row, for every spelling of its mailbox at the few
  providers known to treat spellings as one mailbox. Whoever
  gives the address again, it then gets one thing: an email that asks whether
  its reader wants the wedding's emails (at most 3 times, at least 7 days
  apart, or a day apart when the guest saves the address on the invitation,
  counted by mailbox; a guest who saves it there, or links the account it
  belongs to, starts the 3 again). Only the link in that email lifts the
  unsubscribe. That email shows the
  wedding's name only when it is a plain name, so it carries no link, address
  or number a host typed. A guest who saves an address on the invitation is
  emailed at it, usually within minutes: that it is saved, the wedding's name
  under the same rule, the invitation page and the stop link, and nothing of
  the guest or their household, since a mistyped address may be a stranger's.
  An email that cannot go at once waits under a row that names the guest and
  holds no address (`guest_mail_waiting`), which the first hourly run after 72
  hours deletes, later while a restore's stop stands. One mailbox gets at
  most 5 guest emails a day from every wedding together, at most 3 of them
  from guests' own saves and at most 2 from one host profile; one profile's
  sends, and one wedding's guests' saves, mail at most 1,000 a day each
  ([[cire-guest-comms#The day's limits]] has every limit). A household's own
  saves of an address are counted by the day too, all together and for each
  address. The counts keep a keyed tag of the mailbox, never the address, and
  the guest notice says that we keep them. Hosts see that an
  address was unsubscribed, and no more. A seat linked to a Musubi account is mailed at the account's address
  instead, only when the guest linked after the link box told them so (the
  link keeps that wording's version), and that address is kept on the link,
  refreshed when a profile that made one of the account's links signs in to
  cire, and cleared when Musubi revokes cire's access or the account's email
  changes. The basis is the hosts' legitimate interest in reaching a guest
  where they use the account they linked (Art. 6(1)(f)), weighed in §2. An
  account links only to the guest it names, or after the person confirms the
  seat is theirs, and only that account removes the link. The unsubscribe in
  an email sent there deletes the account's address from every link of the
  account in the wedding and keeps the hash of the address the email went
  to; no guest loses an address.
  Any other address of one of those seats stays on it and gets nothing there
  (`account_stopped`), and another guest who has it keeps their emails. A
  later sign-in to cire stores no address on those links. Hosts are told
  that the account's own seats stopped their emails, and never see
  the account's address. One who gives any seat the account's address, or
  finds it on one already, sees no warning and no mark on the guest list;
  the address gets the request to confirm and nothing else, and a preview
  and a send read for that seat as for an address nobody stopped, `sent`
  included, so a host learns nothing of the stop by guessing the address.
  An unsubscribe from an email to an address also stops every link that
  keeps it, and the hosts are told nothing of that: the seat reads as linked,
  and gets nothing while the link stands. A log (`guest_comms_log`) records what came of each email per
  guest, with no address; it goes with the guest data. Production sends no
  guest email until cire-api holds a `RESEND_API_KEY` and the link key.
- **Records kept outside the database.** So that a restore of the database
  cannot undo a guest's choice, or bring back a code the hosts replaced, cire
  keeps one object in its deletion-record bucket for up to 31 days after each.
  An unsubscribe's holds the wedding, the
  mailbox's hash and, when the email went to a linked account, that account's
  id; an unlink's holds the wedding, the guest's id and the account's id; a
  removal of links from "Remove my Cire data" holds the account, the ids of
  its profiles and the times; a new household code's holds the wedding, the
  household's id and the time, or, when every household got one, the wedding,
  the codes' style and the times, and never a code. No name, address or reply is in one, and only
  cire-api can read the bucket. The guest privacy notice says so. See
  [[data-map]], [[retention]] and
  [[backup-dr#Deletion records outside the databases]].
- **A host's own AI agent.** Anyone with a seat on the wedding, a helper
  included, can run an AI agent in their own browser, and it reads whatever page
  they have open. To an owner, an editor or a viewer, never a helper, the
  organiser portal also offers three read-only tools for that agent: the guest
  list, the replies and the checklist ([[cire-agent-tools]]). The recipient is
  the agent and whoever provides it, chosen by the person who runs it; cire has
  no contract with the provider and sends it nothing itself. A tool's answer
  holds the wedding's name, often the couple's names, and the names, households,
  events and replies of guests, whether the hosts turned a household's
  invitation off, or tasks' titles, statuses, timeframes and due dates. It holds
  no household code, email address, dietary answer or task note. The guest notice
  ("Who can see it") tells guests that a host may use an assistant, and that it
  can read what that host can see about them, such as name, household, events,
  replies, and any dietary requirements, meal choice, answer or email address on
  the page the host has open;
  the hosts' notice ("Who we share it with") tells hosts that they choose it,
  and that what it keeps is between them and whoever provides it. Basis Art.
  6(1)(f), wedding administration, as the rows it reads; cire stores nothing for
  it.
- **Data classes.** Family + guest names, RSVP status, the guest claim code
  (a credential), the guest session, each guest's email address with its
  consent record and the wedding's suppression list, and — the focus of this
  DPIA — the dietary
  fields `rsvps.dietary_presets` and `rsvps.dietary`. Raw organiser spreadsheets are stored in
  R2 (`cire-sheets`), but not a file from WithJoy: Cire stores its own translation of it, with none of its contact
  details, replies or answers ([[cire-guest-event-editor#5.1 Files from other services]]). All in cire's **own** Cloudflare D1 + R2, separate
  from `osn/db`.
- **Roles.** A wedding's owners are **joint controllers** of its guest data
  (Art. 26): every owner holds every owner power and decides alone what to
  collect and what it contains. OSN/cire is their **processor**, providing the
  platform, except for the three decisions cire takes for every wedding alike
  (retention, security posture, telemetry — [[data-map]] §Controller /
  processor note). Each owner is themselves an OSN data subject.
  **Open:** Art. 26 asks joint controllers for an arrangement setting out each
  one's duties, with its essence available to guests, and Art. 28 asks for the
  processor terms. Neither is written yet: the organiser terms do not name the
  owners' duties or a point of contact, nor that cire deletes a wedding's guest
  data three years after its creation when one of its event dates cannot be
  read or it has no events, before the wedding if it is planned further out
  (§3), and the guest notice
  (`cire/ui/src/guest-privacy-notice.astro`, "Who decides what") does not say a
  guest may exercise their rights against any owner.
- **Scale.** Per-wedding guest counts (tens to low hundreds today; multi-tenant
  scaffold allows many weddings). We collect special-category data from a
  meaningful fraction of the guests who RSVP.
- **Subprocessors.** Cloudflare (D1 + R2 store) and — on the guest site,
  **desktop-only and opt-in only** — Pinterest's `pinit_main.js` embed (touch
  devices get a plain link-out to Pinterest with no embed and no tracker).
  Cloudflare also counts visits there (Web Analytics) until a guest switches it
  off. It is sent page addresses, timings, the elements they are about, the
  browser and system versions and the country, and nothing a guest types; as
  script in the page it could read more ([[cire-consent#The visit count]], and the
  risk table below). See [[subprocessors]]. The organisers' RSVP change notices
  add none: the change
  log (`rsvp_changes`) holds ids and a kind (and, on an organiser's
  status-save row, that organiser's profile id), never the dietary content, and the
  daily digest email through Resend carries counts only — no household or guest
  name — so no guest data reaches the mail provider ([[cire-rsvp-changes]]).
  Guest email does: Resend (US) receives each guest's address and the
  wedding's message to them ([[cire-guest-comms]]), named in the guest
  privacy notice.

## 2. Necessity and proportionality

- **Purpose.** Catering for guests' dietary needs is a genuine, limited
  purpose of a wedding RSVP. Collecting the data is necessary to serve it.
- **Data minimisation.** The field is optional and free-text. Free text is
  proportionate (dietary needs vary widely) but carries the risk that
  guests volunteer more than needed (e.g. naming a medical condition). The
  form copy should ask only for dietary requirements, not reasons.
- **Who can widen the recipient set (2026-10-01).** Only an owner can seat
  another OSN account (`weddingOwner()` on `POST /hosts`), and every seat but a
  `helper` reads this field plus the household claim codes on screen; the CSV
  exports that carry them are owner-only. Assessed as acceptable: removal and
  demotion are owner-only too, seats are capped per wedding, owners counted,
  below the list's read ceiling so no owner's view can silently truncate, and
  each row records which owner created it. **Residual:** a new seat is live
  immediately with no notification to the other owners, so "any owner can
  revoke it" depends on them noticing. Tracked in the private findings
  tracker; the mitigation is a notification to the other owners when one of
  them seats someone.
- **Several owners (2026-10-01).** A wedding can have several owners, all
  equal, so an owner can seat another person with every owner power — the
  guest list and its dietary field, the claim codes, billing, the registry's
  payout account, and the power to remove every other seat, its creator's
  included. Assessed as acceptable: both partners owning their wedding is the
  intended model, only an owner can make an owner (an editor asking is refused
  with 403), the portal asks before granting it, owners count towards the
  per-wedding seat cap, and a wedding never loses its last owner. Mail about the wedding's data — the
  RSVP digest and the retention sweep's parting gift summary — goes to every
  owner. See [[cire-auth]].
- **A helper's run-sheet scope (2026-10-20).** A `helper` seat reads none of
  the guest data above — no guest list, dietary field, claim codes or replies
  — and an owner may now set how much of the day's run sheet that helper is
  shown: `own`, the tasks they hold, or `full`, every task and who is
  doing each one (`PUT …/hosts/:osnProfileId/run-sheet-scope`, owner only).
  Every new helper starts at `own`, any role change but helper to helper
  resets the scope to `own`, and the portal asks before it is widened, saying the helper will see who
  else is doing what. A `full` helper therefore receives the other seat
  holders' names against their tasks, and the tasks' free-text titles and
  notes, which an organiser may use to name a guest. **Those titles and notes
  may also carry a guest's dietary or health detail** ("table 4: Sam's nut
  allergy"), special-category data under Art. 9 that no guest-list gate
  covers once an organiser has written it into a task, which a `full` helper
  receives with every task on the run sheet (an `own` helper only with the
  tasks they hold); it is mitigated by widening being an
  owner's alone, behind a confirmation saying the helper will see every task,
  and by every helper starting at `own` and returning to it on a role
  change, and it is **accepted**, because the owner chose names readable to
  every helper and widening needs an owner's confirmation. **The owner chose
  (2026-10-20) that the names of the people the run sheet assigns are readable
  to every helper, `own` helpers included**, so this is a deliberate
  disclosure within the wedding team, not a leak to guard against. **The
  disclosure is live** (2026-10-21): `GET …/run-sheet` serves it, on Gold
  weddings only ([[cire-run-sheet]]). What each helper receives:
  - **`own`** — the tasks their seat holds (title, notes, status, time); for
    each person who holds those tasks with them, their seat id (a random key
    that names nothing outside this wedding) and the handle, display name and
    photo URL OSN gives them, and never their OSN profile id or role; for
    each person on the wedding mentioned in those tasks' notes who holds none
    of them, the seat id, handle and display name, and no photo; and the
    events those tasks are linked to: name, start, end, time zone, venue
    name, **full address** and **run of show** (each item's time and label).
    The owner chose (2026-10-21) to give an `own` helper the address, since
    someone carrying the cake has to find the venue; an event's address can
    be a private home. The owner chose the same day that the run sheet shows
    each event's run of show, and that an `own` helper gets it only for the
    events their tasks link to. A run-of-show label is organiser free text
    written for guests, and may name a person ("Speeches by Sam"); it is
    already read by every invited household of the event. The owner chose
    (2026-12-22) that an `own` helper is given the name of a co-host an
    organiser mentions in the notes of the helper's own task, holder or not:
    the organiser wrote that name for whoever does the task, and "ask a
    co-host for the keys" helps nobody. A mention names only someone seated on
    the same wedding, never a guest, and stops naming them when their seat
    goes. Nothing of any task, event or person not linked to their own tasks.
  - **`full`** — every task on the run sheet, who holds it and who its notes
    mention (the same fields for each person, with no photo for one only
    mentioned), and every event of the wedding with the same fields,
    addresses and runs of show included.

  **Everyone who reads the run sheet may keep a copy of it.** The owner chose
  (2026-12-22) that an owner, editor, viewer or helper can print the run sheet
  and download it as `run-sheet.csv`, each holding only what the same person's
  screen does, and that both carry the tasks' notes. So the free text assessed
  above, a guest's dietary or health detail an organiser typed into it
  included, can leave cire on paper or in a file that outlives the wedding's
  own deletion ([[retention]]). Accepted: whoever reads the screen can already
  copy or photograph it; the day has to run where the portal cannot be opened;
  the server narrows the file exactly as it narrows the screen; and neither
  copy carries a photo or a profile id. Both say when they were made, that they
  are a snapshot, and, for an `own` helper, that they are not the whole day.

  Never the guest list, an RSVP, a dietary answer or a claim code, and no
  event field beyond those named (no description, dress code, getting-there
  notes, guest policy or image).
  Assessed as acceptable: only an owner widens a helper, behind a
  confirmation; it never opens the guest list; a helper's response is
  narrowed on the server, not in the page, and a test pins the exact fields;
  and no task text, person's name, event address or run-of-show label is
  written to a log by the route. The names and photo URLs are held in the
  Worker's memory for at most five minutes, keyed by profile id, so a re-read
  does not ask OSN again; nothing is written. See [[cire-auth#The run-sheet
  scope]].
- **Granularity (2026-08-01).** The field is stored per **(guest, event)** — a
  guest answers once per event they are invited to — and `GET …/rsvps.csv` now
  discloses it that way, one dietary column per event. It previously collapsed
  to a single column holding the first non-empty note per guest, which
  *under-reported* the data held rather than minimising it: the other events'
  answers stayed in the database and simply never appeared in the export. The
  per-event shape is the honest disclosure and is the more minimised one at the
  point of use — each event's caterer reads that event's requirement rather than
  a cell that silently mixed two events' answers.
- **Lawful basis.** Art. 6(1)(a) consent for the dietary field; the
  special-category condition is **Art. 9(2)(a) explicit consent** —
  **now captured at the RSVP form via an explicit opt-in checkbox + a stored
  server-stamped consent record** (shipped PR #123). Other
  guest fields rest on Art. 6(1)(f) (organiser-controlled wedding
  administration) per [[data-map]]. Explicit consent is the appropriate
  Art. 9 condition because no employment/vital-interest/substantial-public-
  interest condition applies to a wedding RSVP.
  - **Emails at a linked account's address (2026-12-15).** A guest who links
    their seat to a Musubi account is mailed at the account's address. The
    link rests on the guest's consent (Art. 6(1)(a)). Using the address rests on
    Art. 6(1)(f): the hosts' legitimate interest in reaching a guest where they
    use the account they linked. The owner confirmed this basis on 2026-12-15.
    The balance:
    - **Purpose.** Only the wedding's own emails to its guests go there: a save
      the date, the invitation, reply reminders and changes to an event. No
      marketing.
    - **Why it is needed.** The seat may have no address, or one the hosts
      typed. The account's address is on an account the guest uses, and osn-api
      gives it to cire only when it is proven ([[cire-auth]]). When cire holds none, the
      seat's own address is used under its own rules.
    - **What the guest expects.** The link box says, before the Link button:
      "Once linked, this wedding’s emails go to your musubi account’s email
      address instead of any address saved on this invite." A link made
      without those words is never mailed at the account's address.
    - **Effect on the guest.** They get emails about a wedding they are invited
      to, at an address they did not give the hosts. Cire keeps a copy of it
      for longer than the 7-day sign-in it came from.
    - **Safeguards.** The notice comes before the link. Every email has a stop
      link, which deletes the copy and ends this wedding's emails there, and at
      every seat the account is linked to, until the mailbox confirms that it
      wants them. The guest can unlink on the invitation or in the portal. Hosts
      never see the address; they are told only that the seat stopped its
      emails. The copy also goes
      with the link,
      when Musubi revokes cire's access, when the account's email changes, and
      with the guest data ([[retention]]).

    The emails are few, expected and easy to stop, so the guest's interests do
    not outweigh the hosts'. How to object is in
    [[dsar#Art. 21 — Right to object]].
  - **One consent per submission (2026-09-17).** The affordance is asked once
    per reply rather than once per guest: a household of four offering dietary
    data ticks one box, not four saying the same thing. Three properties make
    that collapse lawful rather than merely convenient. The box **names every
    member it covers** ("…for Ana and Ravi"), so the consent stays specific
    about whose data it authorises. A plus-one it covers is named in a sentence
    of its own (the inviter-attested variant below). It is **unticked by default**, and submit is
    blocked until a human ticks it. And it **may only open pre-ticked when every
    member it covers already has a current consent record of their own** — one
    person's prior consent never carries another's, so a household where anyone
    is new to consent is asked afresh. "Their own" means a record the guest
    made (`consent_source = 'guest'`) against the current wording, which names
    meal choices and answers beside dietary requirements: a record of the older
    wording, which named less, does not open the box ticked, and neither does
    an organiser's recording of a phone reply, on its own or beside the
    guest's record
    (`isConsentCurrent`, `cire/api/src/services/rsvp.ts`). The evidence is unchanged: the server still stamps
    `dietary_consent_at` / `dietary_consent_version` on each affected row
    individually, so the stored record is still per-guest.
  - **A prefilled tick stands only for what is on file.** The box may open
    ticked for a household already covered. It unticks at the first value given
    or changed for a person it names, dietary requirements, meal choices and
    answers alike, and for a household answer, the member whose agreement it
    needs. So nothing new is stored on a tick given before it existed. A guest
    who ticks the box in this visit has agreed for the people it names, and it
    stays ticked for what they go on to enter. A save that only changes a status
    re-stamps the current version on the replies it sends: the current wording
    is on screen, ticked, beside the data it authorises. A reply the guest did
    not touch is not sent, so its record keeps its own date.
  - **Not the cookie-consent framework.** Moving this into the site-wide
    consent framework (`cire/invites/src/lib/consent/`, see
    [[cire-consent]]) was considered and rejected. That framework is an
    ePrivacy cookie instrument: one switch per third party (Pinterest and
    Google Maps, off until the guest allows them, and the visit count, on until
    the guest switches it off), and a client-writable
    cookie the guest can clear. None of those can carry Art. 9(2)(a) *explicit* consent specific to
    a named purpose, satisfy the Art. 7(1) duty to demonstrate it, or express
    per-guest consent from a per-browser store — and the organiser-attested
    path has no guest browser at all.
  - **Organiser-attested variant (PR 5b).** When an organiser records a
    phone/paper RSVP with dietary needs, a meal choice or an answer to the
    couple's questions, the guest is not present to tick the
    form opt-in. The Art. 9(2)(a) condition is instead met by the **organiser's
    explicit attestation** that the guest consented to storing them: the record
    UI shows one "I confirm the guest consented…" checkbox for all of it
    (mirroring the guest opt-in), and the API rejects
    (422) any of it submitted without the tick — identical to the guest
    path. On a reply with no consent record of the guest's or household's own,
    the row is stamped `consent_source = 'organiser_attested'` alongside
    the same server-set `dietary_consent_at` / `dietary_consent_version`
    evidence, so the stored record distinguishes **guest-given** from
    **organiser-attested** consent (who asserted it, when, which copy version).
    **On a reply that holds the guest's or household's own record, both are
    kept** (owner decision): that record stays as they made it, and the
    organiser's attestation goes beside it, with its own version, time and
    attester (`rsvps.host_attested_version`, `host_attested_at`,
    `host_attested_by_osn_profile_id`, migration
    `20261224010629_rsvp_host_attestation`). So an organiser's
    attestation never replaces the evidence of a consent the guest gave
    (Art. 7(1)). A later organiser's
    attestation replaces an earlier one, and the guest's own tick on the
    current wording, which covers everything the reply holds, removes it. The
    couple is told such a reply was entered by a host
    ([[cire-rsvp-questions#Two records on one reply]]).
    The version names the organiser's own wording, not the guest's:
    `ORGANISER_RSVP_ATTESTATION` in `@cire/dietary` holds the sentence
    beside its version (currently `"organiser-2026-12-15"`): "I confirm the
    guest consented to any dietary requirements, meal choices and answers to
    the couple's questions being stored for this wedding and shared with the
    couple, their caterers and the venue." The portal renders
    that sentence and sends that version. The API also takes the older
    `ORGANISER_DIETARY_ATTESTATION` (`"organiser-2026-10-01"`), from a page
    loaded before the newer words, for dietary requirements and for no answer,
    and refuses (422 `dietary_attestation_outdated`) dietary data sent with any
    other. Organiser
    rows stored before that version carry the guest's `"2026-09-17"`.
    The box opens unticked every time, and appears only once the organiser
    gives something to store: an edited dietary answer, or a meal or answer
    given or changed. **A yes or a maybe that leaves the dietary answer as it
    was is status-only**: the portal sends no dietary field, and the API sets
    the status and keeps the stored answer, its consent records and its
    `consent_source`, whoever gave them (owner decision). So a guest's own
    consent is never restamped as an attestation nobody made. Who wrote is
    kept apart from the consent basis (migration 0080): every organiser save,
    status-only included, stores the organiser's OSN profile id in
    `rsvps.recorded_by_osn_profile_id`, and an organiser's consent record names its attester, in
    `rsvps.dietary_attested_by_osn_profile_id`, or in
    `rsvps.host_attested_by_osn_profile_id` beside a guest's record,
    so with several editor seats each write and each attestation traces to one
    person. The writer column holds the latest organiser writer only: once
    anyone saves over a row, the earlier writer is gone from it. So every
    save that gives no dietary answer, any no among them, also writes a `host_status_set` row to the RSVP change log
    naming the organiser (`rsvp_changes.actor_osn_profile_id`, migration 0084),
    in the same D1 batch as the status, and that row keeps who set the status
    for 90 days whatever is written over the reply after
    ([[cire-rsvp-changes#Organiser status saves]]). The organisers' change
    notices (card, badges, digest) never read those rows. The
    dashboard badges a host's status change on a guest's or household's reply
    as "Host-updated", and the RSVP CSV labels it "(status by organiser)"; no
    read endpoint returns any of the four profile ids. The
    household's claim payload carries one yes or no derived from
    `consent_source` (`householdReplied`: whether any of its replies is its
    own), so the invite can greet a returning household. It is a household
    total rather than a field on each row, but with one reply on file, or
    with only a host's, it does show where they came from; the household
    those replies are about is its only recipient. A household rename of a plus-one clears each attester
    with the consent record that named them.
    **A no an organiser records keeps nothing the guest gave** (owner
    decision): their dietary answer, meal choice and answers at that event are
    deleted with it, as they are when the guest declines on the invite. The
    consent records go too, except a member's while either covers an answer given
    for their household, as long as that answer stays. Since the organiser is deleting
    what somebody else wrote, the API first names each kind and refuses the
    save until the organiser has confirmed all of them over the reply as it
    stands (409 `removal_unconfirmed`, `reply_changed`;
    [[cire-rsvp-questions#The save]]): a guest's newer reply or answer is
    never deleted unseen (Art. 5(1)(d) and (f)). Migration
    `20261224001411_clear_declined_dietary` emptied the dietary answers of
    replies already declined, and each of their consent records with nothing
    left under it, and the daily run does the same for any such reply an older
    Worker writes (`sweepDeclinedDietary`). Until it has, no read of the
    couple's carries a declined reply's dietary needs. The run also clears an
    organiser's attestation from any reply with no first consent record for it
    to stand beside.
    The RSVP export leaves the dietary cell blank for any declined reply, so
    the sheet that reaches caterers carries no requirement for someone who is
    not coming (Art. 5(1)(c)).
    **A plus-one's dietary data** may be recorded by an organiser under an
    attestation of its own, which speaks of the plus-one and covers their meal
    choice and answers too:
    `ORGANISER_PLUS_ONE_RSVP_ATTESTATION` in `@cire/dietary`, currently
    `"organiser-plus-one-2026-12-15"`, worded as the guest's but for "I confirm
    the plus-one consented". The portal shows it in place of the guest wording on a
    plus-one's reply and sends its version and the plus-one's full name; the
    API stores a plus-one's dietary data from the organiser only under that
    version or the older dietary-only one
    (`ORGANISER_PLUS_ONE_DIETARY_ATTESTATION`, `"organiser-plus-one-2026-10-01"`),
    and their answers only under the first (422 `plus_one_dietary_unavailable` for the guest wording, 422
    `dietary_attestation_mismatch` for the plus-one wording on anyone else's
    reply) and for the name the row carries now (409 `plus_one_changed`, as on
    the invite). The attestation is stored with the version sent, as the row's own record or
    beside the household's, as above.
    The owners (as the wedding's **joint controllers** — §1 Roles) are accountable for
    the truth of the attestation; cire (processor) captures it. No new
    subprocessor, no new data class beyond the `consent_source` discriminator.
  - **Inviter-attested variant (migration 0066).** A plus-one's reply is typed
    by the household that brought them, and stamped
    `consent_source = 'inviter_attested'`. It is not the `'guest'` case, even
    though one household member already ticks consent for another there
    (above): every member of a household is on the organiser's list, holds the
    household's claim code, and can open the invite and its privacy notice
    themselves. A plus-one does none of that — their identity itself comes from
    another guest, and they may never see the invite. So the household's tick
    for a plus-one is an **attestation** that the plus-one agreed, like the
    organiser's, not a consent the plus-one gave. **One tick may carry both**
    (owner decision): the invite's Respond dialog has one box, whose words
    change with whom it covers. For the household alone it is their own
    consent. A plus-one adds a second sentence, naming only the plus-ones and
    worded as a confirmation ("I confirm that Sam agreed to this too."), and a
    box for plus-ones alone holds that confirmation in full. The two stay
    specific and distinguishable (Art. 7(2)) because each names its own people
    and says what is being done for them, a person who joins the box after it
    was ticked unticks it, and each reply's record is stamped apart, with the
    version and the source of its own sentence. The plus-one's wording and its
    version are one constant (`PLUS_ONE_RSVP_ATTESTATION` in `@cire/dietary`);
    the reply names the version it showed, the API stores a plus-one's dietary
    data only under that version or the older dietary-only one
    (`PLUS_ONE_DIETARY_ATTESTATION`), which a page loaded before it still sends
    (422 `plus_one_dietary_unavailable` otherwise), stores their answers only
    under the first, and stamps the one it was sent on the row. So the stored record pins the attestation copy, never
    the guest's own-consent copy, and a guest site and API from different
    builds cannot store evidence for words that were not on screen. The reply
    also names the person the sheet showed the attestation for, and the API
    refuses (409 `plus_one_changed`) a name the row no longer carries, so a page
    opened before a rename cannot attest for the person named since. The name
    is tested inside the write itself, so a rename that commits while the save
    is in flight is refused too. Every reply that names a plus-one is held to
    the same test, a no included, and one with no name is refused while they
    hold dietary requirements or answers there, since a reply replaces or
    deletes them. **A
    household rename of a plus-one to another name clears their dietary
    answers, their answers to the couple's questions and the consent record**
    in the same write, since a new name may be a different person
    (Art. 5(1)(d)). **An organiser may record a plus-one's
    dietary data only under the organiser's plus-one attestation** (the
    organiser-attested variant above). **An organiser's status-only yes or maybe
    for a plus-one keeps the household's dietary answer, its consent record and
    `consent_source = 'inviter_attested'`**, and changes only the status (owner
    decision, englishstreetventures/osn#1251), as it does for every guest; a no
    deletes the answer and the record, as any no does (above). On a reply kept so, the
    column then states the dietary data's consent basis, which is still the
    household's attestation, and no longer who wrote the status; who wrote it
    is `rsvps.recorded_by_osn_profile_id` and the save's `host_status_set`
    change-log row (above). The status is not special-category data and the
    dietary evidence stays accurate. An organiser dietary edit on a plus-one replaces the dietary
    answer and stores the organiser's attestation, beside the household's record
    where there is one. A household box never opens ticked over a
    record the organiser made, so a household that re-submits its reply
    afterwards must tick its own attestation for the organiser's answer, or
    clear it; the row is then stamped `'inviter_attested'` again. The
    owners remain joint controllers and accountable; the household is the
    attester.
  - **Art. 14 notice for a plus-one.** Their data is not obtained from them, so
    the controller owes them the Art. 14 information. The invite's plus-one
    prompt asks the household to share the privacy notice (`/privacy`) with
    their guest, and the notice — the same text on the guest site's `/privacy`
    and at cireweddings.com/privacy/guests, which cireweddings.com/privacy
    links to — has a section for a
    person a guest brings: the source of their details (the guest bringing
    them, or a host who records their reply and dietary requirements for them),
    the basis for each (legitimate interest for name and RSVP; for dietary
    requirements, their explicit consent as confirmed by that guest, or by the
    host who records it), and how to correct, withdraw or delete them without a
    code of their own. When an organiser records a plus-one's dietary answer
    by phone or on paper, the controller gives the notice through that
    organiser: under the organiser's plus-one attestation the portal asks them
    to pass it on, with the line "Share our privacy notice with them:
    cireweddings.com/privacy", linked to that page in a new tab
    (`cire/host/src/components/RsvpView.tsx`). An owner who records the reply
    gives it as one of the joint controllers; an editor passes it on for the
    owners (§1 Roles). The owners, as joint
    controllers, answer their requests, and can correct a plus-one's name at any time (see
    [[dsar]]). Name alone (Art. 6(1)(f), wedding administration) rests on the
    same basis as every other guest name.
- **Retention.** Tied to the wedding lifecycle; see [[retention]]. A daily
  **1-year guest-data sweep now exists** (`retentionService.sweepExpiredGuestData`,
  PR #132): `rsvps` (incl. dietary + its consent record), `guests`, `families`,
  `removed_households` (the name and code of a household a change deleted)
  and `imports` rows are deleted for any wedding whose final event is >365 days
  past, and the sheets their `imports` rows name are reaped from R2 in the same
  sweep. The sweep reads a final event only from Starts and Ends that begin with
  their date: a wedding with any other value has its guest data deleted 3 years
  after it was created (`weddings.created_at`), whatever its other events'
  dates, and a host who fixes the event puts it back on the year rule. A wedding
  planned more than 3 years ahead with one unreadable event can therefore lose
  its guest data before a readable event of it, which the owner accepted. A
  wedding with no events, never given one or with every one removed, has its
  guest data deleted on the same bound, and adding an event puts it on the year
  rule. Each run logs how many weddings it keeps because it cannot date them
  while they hold guest data: one with an unreadable event, or one with no
  events whose creation time is not epoch seconds. It also logs how many it
  deleted by their creation, weddings with an unreadable event and weddings
  with no events on separate lines (counts, no id, no date). A wedding its owners delete is purged whole 7–8 days later (later if
  the daily purge cap or a payment still settling defers it): every row by
  cascade, and its sheet and image objects ([[cire-auth#Soft-deleted weddings]]).
- **What outlives the sweep (2026-10-15).** The sweep leaves the couple a record
  of their gifts on `registry_settings.gift_summary_json`: counts of list gifts
  reserved and bought, a total and a count per currency, and **each money gift's
  amount, currency and day** (at most 200 a wedding). No household, no name, no
  note. It stays with the wedding until the couple delete it. Each per-gift line
  is a guest's personal data: unnamed, but an amount and a day match one charge
  in the couple's own Stripe account, which names the payer. Basis Art. 6(1)(f):
  the couple's interest in seeing the gifts they were given, balanced on their
  already holding every one of these facts, with the name, in their own Stripe
  and bank records — the line tells them nothing new about a guest. Every member
  of the wedding reads it, viewers included, the audience that read the named
  gift log before the sweep; the owners are emailed it. Guests are told in the
  privacy notice. See [[data-map]] and [[retention]].

## 3. Risks to data subjects

| Risk | Likelihood | Impact | Notes |
|---|---|---|---|
| Special-category data collected without a valid Art. 9(2)(a) consent affordance | **Low (residual)** | High | **RESOLVED — PR #123.** The RSVP form now shows an explicit, unticked opt-in checkbox once dietary text is entered, the API rejects (422) any non-empty dietary without consent, and a server-stamped consent record (`rsvps.dietary_consent_at` / `dietary_consent_version`) evidences the Art. 9(2)(a) condition. Collection is now lawful. |
| A couple's own question draws out health, faith or other special-category data, or a guest volunteers it in a free-text answer | Medium | Medium | Any answer needs the same explicit tick as dietary needs, under a wording that names answers; the hosts see answers only while the guest is coming and the consent record stands; a no deletes them, and the rest go with the guest data at one year. The wording of a question is the couple's, as joint controllers, and is not checked: the owner chose consent over a word list, which cannot tell a needed question from a prying one |
| An event's name, sent to a vendor with an enquiry, reveals the couple's religion or ethnic origin | Medium | Medium | Outside the guest data this assessment covers, and recorded here because it is special-category data cire passes on. The couple's enquiry can carry an event's date, and its name only on a second, unticked choice whose words say that a name can show faith or culture; the composer shows the exact words before Send. The enquiry keeps the version of the words beside that choice (`shared_names_consent_version`), and a name sent under words the API does not know is refused. The vendor then holds them as its own controller, and nothing recalls them. See [[data-map]] §S4 |
| Dietary free-text reveals more than intended (religion, medical condition) | Medium | Medium | Free-text invites over-disclosure; mitigated by form copy + minimisation guidance, not technically enforceable. |
| Indefinite retention of guest PII + raw CSVs (incl. across reverts) | High | Medium | Mitigated: the 1-year guest-data sweep (rows and their sheets) and the purge of a deleted wedding (every row, both R2 buckets); a sheet whose delete failed is reaped by the daily `cire-sheets` reconciler within one pass over the bucket ([[retention]]). Residuals: browser copies of public images can live a year, the couple's Stripe Express account and Zap enquiry chats outlive the purge, and while an operator has the reconcilers stopped (a `reconcile/stop` object or `CIRE_R2_RECONCILE_DISABLED`, around a database restore) orphaned sheets wait for them — emailed to the operator daily, 14 days at most by the runbook. |
| A wedding with an event whose date the sweep cannot read loses its guest data three years after it was created, before a readable event of it still ahead, and loses whatever guest data is added after that at the next daily run | Low | Medium | Both write doors refuse an unreadable Start, so it needs a revert to old rows and a wedding planned more than three years out. The hosts' notice states the rule and that fixing the event's date puts the wedding back on the one-year rule, and the events editor asks the hosts to fix such a date. **Accepted by the owner, 2026-11-18** ([[retention]]). From 90 days before the three years, and after them, the organiser portal warns the wedding's owners and editors from what day its guest list goes and which events to date (osn#2416; [the portal's design](../../../cire/host/DESIGN.md#a-weddings-guest-list-close-to-its-three-years)). |
| A wedding more than three years old whose events are all removed, or that is given households before its first event, loses its guest data at the next daily run, inside its final event's year, and with it the change history a revert of the removal needs | Low | Medium | Needs a wedding planned or kept for more than three years. The editor asks the hosts to confirm a save that removes every event (the spreadsheet door does not), and the hosts' notice says that removing every event from a wedding three years old deletes its guest information at the next daily run. **Accepted by the owner, 2026-11-19** (osn#2410, osn#2418): the rule stands with no hold after a change. The organiser-portal warning covers a wedding with no events too, from 90 days before its three years and after them, and appears as soon as a save in the portal removes the last event of a wedding past them (osn#2416). |
| Guest spreadsheets or invite photos permanently deleted by the daily R2 orphan reconciler while the rows naming them are missing — a bad migration, a wrong bulk delete, a `cire-db` restore — with no versioning or second copy of `cire-sheets` or `cire-assets` to restore from ([[backup-dr]]) | Low | High | Mitigated: only objects R2 says are 7 days old are judged; a failed or empty reference read, a database paired with another environment's bucket, or a lookup that loses its control deletes nothing; at most 500 objects a run; a run whose rows naming the bucket's objects fell by more than half holds, emails the operator, and keeps holding against the earlier count for up to 7 runs; an operator's `reconcile/stop` object stops a reconciler without a deploy, and the restore runbook in [[backup-dr]] sets it first; every delete batch logs a warning. Residuals: no backup of either bucket; a loss under half the rows is not held; a hold lasts 7 runs and a stop relies on an operator acting on the email; an empty table or a total wipe aborts every run with a warning log and sends no email. |
| An organiser's OSN account deletion leaves their data, or a wedding no one owns, in cire | Low | Medium | Mitigated: the account deletion reaches cire over ARC. The account cannot be deleted while it is the only owner of a live wedding it has not answered for: the person adds another owner, deletes the wedding, or chooses to have it deleted. At the erasure cire removes their seats, deletes a wedding left with no owner in the same batch (the purge then takes it, guest data and all), and clears every column that names them; nothing of the person is kept ([[dsar#Cire (wedding-invite) data]]). Residual: a guest's reply or consent record an organiser attested stays with the wedding, unnamed, as the evidence it is. |
| A guest's gift amount and day outlive the year in the couple's record | Medium | Low | Kept unnamed, with no note or Stripe identifier, a day rather than a time, at most 200 lines a wedding; read only by the wedding's members and mailed to its owners. The couple can still match a line to the payer in their own Stripe account — but they were the recipients and hold that record anyway, so the residual is that cire keeps a copy past the year. Guests are told in the privacy notice; the record goes when the couple delete the wedding. |
| A plus-one's name and reply held on another guest's word, and they may never see the notice | Medium | Low–Medium | The household names the plus-one; the plus-one never holds the claim code. Mitigated: dietary data on a plus-one's reply is stored only under an attestation that speaks of the plus-one — the household's, or the organiser's for a phone or paper reply — each in its own wording, pinned by its own version and to the name the plus-one carries now; a household rename clears the plus-one's dietary answers; the capture copy asks the household to pass on the privacy notice, which has a section for them, and the portal asks an organiser recording a plus-one's dietary answer to pass on cireweddings.com/privacy, which leads to it; an editor can correct the name at any time; the household can remove the plus-one until the RSVP deadline and the organiser at any time (permission off with the remove flag); swept with the household by the guest-data sweep ([[retention]]). |
| A member's reply attributed to the wrong person on a shared device | Low | Low | Anyone holding the household code can pick any member's name — the household trust model the claim has always had. Mitigated by "Not you?" (clears the member and ends the browser's musubi sign-in), by the invite naming the member answering — the write refuses a reply when the session's member is not the one the page showed (409 `member_changed`), so another tab's choice never takes over this tab's answers — and, where account linking is on, by musubi showing which account is signed in before a link, or asking for a sign-in when none is (`prompt=select_account`). There `submitted_via_link` lets the organisers tell "signed in as" from "picked from a list"; where it is off, every attribution is "picked from a list". |
| One household member relays another adult's dietary consent | Medium | Medium | Existing gap, now visible in the record (which member ticked the box for whom). Accepted: the consent gate is unchanged and the household relays consent on its own word; revisit on request. |
| A guest's email address used without their agreement — an organiser attests falsely, or one household member gives another's address | Medium | Medium | Every address carries who supplied it and the consent behind it: the guest's own tick, or the attestation of a named owner or editor under a versioned wording that also commits them to passing on the notice. The guest sees a host-added address on the invite, labelled as the hosts', with Remove; Remove stops mail to it for the wedding. Once emails are sent, whoever reads a wrong mailbox can stop them with one click: that deletes the address from the wedding's guest list, and nobody but they can start them again. Residuals: an attestation is the organiser's word, not proof; an address is never verified, so a mistyped or someone else's address gets the wedding's emails until its reader stops them (the owner's decision on englishstreetventures/osn#2471). |
| A guest's address disclosed to the wrong person in the household | Low | Low–Medium | The household receives only the chosen member's own address, never a list, and only on its own session. Anyone holding the household code who picks that member's name sees it — the household trust model the dietary answers already rest on. Accepted. |
| A withdrawn address mailed anyway, or a withdrawal undone by someone else | Low | Medium | A removal writes a suppression row, in the same batch as the clear and decided on and naming the address the row held then, that sending must check: for the wedding when the hosts added the address, for the guest's own seat when they typed it; so does a guest's replacement of an address the hosts added, for the replaced one, for the wedding. A wedding-wide row suppresses the address for every seat; a seat-only row for its own seat. Only the seat that withdrew it can clear its row, so another household saving the same address cannot undo it. A revert never restores a withdrawn address, and a host re-adding one where it is withdrawn is warned before attesting — an apply whose addresses or withdrawals differ from its preview's is refused for a fresh preview — and sees it marked opted out. A seat gives a new address only while it holds fewer than 10 opt-outs, and may always give back one it withdrew. Removing an address the guest gave themselves binds no other seat, so a household cannot block an address for the wedding by adding then removing it. Residual: a seat can still block for the wedding an address the hosts put on it, which fails safe, since nobody is mailed — an operator deletes the row by hand on request ([[dsar]]); and another seat may give the address a guest typed and removed, which is that seat's own consent. An unsubscribe is stronger than a removal: it binds the address for the whole wedding, and only a link sent to that mailbox lifts it. It comes from a link in an email to that address. The link in an email to a linked account binds another address its seat has for that seat, so typing another guest's address and stopping one's own account does not stop theirs. |
| The suppression hash reversed by guessing | Low | Low | It is an unkeyed SHA-256 of the wedding id and the address, so anyone holding the database and a candidate address can test it. It keeps the plain address out of the table and needs no secret whose rotation would drop every opt-out. Accepted while the change history in R2 still holds addresses in plain text for up to a year. |
| Addresses left in copies after a guest removes theirs | Medium | Low | The uploads, editor drafts, previews and before-images in `cire-sheets` keep the addresses their rows held, except the before-images of changes to the events alone, which hold no address, consent record, external ID or household code (one an older cire-api stored does, until it is deleted). The copies stay until the 1-year sweep, the 7-day preview sweep, the prune to the last 10 event changes and the last 10 others or the purge deletes them ([[retention]]). Not reachable from any guest-facing path. Accepted, and stated in the data map. |
| Guest claim code (`public_id`) leaking — it is a credential | Low–Medium | Medium | Rate-limited claim endpoint; redacted in logs. Still a shared, low-entropy-looking string. |
| Guest names and replies read by an AI agent a host runs in their own browser, and kept or passed on by whoever provides it | Medium | Low–Medium | The host picks the agent; cire has no contract with its provider and cannot see what it keeps. The portal's agent tools ([[cire-agent-tools]]) hand over the wedding's name, guests' names, households, whether an invitation is turned off, events, replies and tasks, never a household code, an email address, a dietary answer or a task's notes, say in each description that names pass to the agent and whoever runs it, and stop when the wedding closes or the host signs out. Both privacy notices name the assistant. Residual: the tools do not limit an agent. One that reads the page the host has open sees what the host sees there, dietary answers included, with or without them. An editor's or a viewer's agent can read these lists too, though only an owner can download the guest list or the replies ([organiser-weddings.ts](../../../cire/api/src/routes/organiser-weddings.ts)). Accepted: that person can already read and copy every one of these rows on screen, and only an owner gives out seats or changes a role |
| Guest data in operator logs | Low | Medium | `@cire/api` has no redacted logger yet; deny-list is the interim guard for cross-service logs only. |
| Third-party (Pinterest) exposure of guest IP/UA/behaviour | Low | Low–Medium | Consent-gated under its own `pinterest` switch (off until allowed, persisted), on every device; an outbound link replaces the board whenever it is not showing — refused, blocked or timed out; DPA/transfer basis TODO ([[subprocessors]]). |
| Visits counted by Cloudflare Web Analytics, or a claim code reaching it in an address | Low | Medium | No cookie or identifier; a switch in the first prompt, the footer and the notice; a refusal kept for up to 400 days. The script is not added unless the page found its wedding, and its address, the address it was opened at, its referrer and the tab's history are all known to hold nothing private ([[cire-consent#What the script can and cannot see]]). Residual: it runs before the guest answers ([[eprivacy#Counting visits without asking first]]). |
| Cloudflare's visit-count script changed or taken over, reading what a guest enters | Low | High | It shares the page with the claim code as it is typed, the RSVP form with its dietary answers, and the household's signed-in API answers, one of which holds the claim code. A guest who switches counting off never loads it. Nothing technical limits it for the rest: it has no integrity hash, because Cloudflare changes the file in place, and the content policy only reports ([[cire-consent#What the script can and cannot see]]). Accepted because it trusts no new company: Cloudflare already serves the site and holds its database. |

## 4. Mitigations

- **dietary consent gate — RESOLVED (PR #123).** The RSVP form shows an
  explicit, unticked opt-in checkbox with clear text (linking the `/privacy`
  notice) once dietary text is entered, gates submit on it, and the API rejects
  (422) any non-empty dietary submitted without consent. A consent record is
  **persisted and server-stamped** — `rsvps.dietary_consent_at` +
  `rsvps.dietary_consent_version` (server-set to the version of the wording
  ticked: `GUEST_RSVP_CONSENT`, currently `"2026-12-15"`, for a save that says it
  showed that wording, and otherwise `GUEST_DIETARY_CONSENT`, `"2026-09-17"`, the
  older one a page loaded before it still shows; migration `0012_dietary_consent.sql`) — so the
  Art. 9(2)(a) condition is evidenced (who/when/which copy version). This was
  the gating mitigation for sign-off and is now in place. **PR 5b extends the
  same gate to organiser-recorded RSVPs**: the record UI shows an "I confirm the
  guest consented…" attestation checkbox gating the dietary field, the API 422s
  a non-empty dietary without it, and the row is stamped
  `rsvps.consent_source = 'organiser_attested'` (migration
  `0037_rsvp_consent_source.sql`; default `'guest'` back-fills legacy rows), or
  keeps the guest's own record with the attestation beside it
  (`rsvps.host_attested_*`), so
  guest-given vs organiser-attested consent stay distinguishable in the stored
  evidence + the RSVP report ("Recorded By" column / dashboard badge).
- **Plus-ones (migration 0066).** A plus-one's reply is stamped
  `consent_source = 'inviter_attested'`, distinct from a guest's own and an
  organiser's, so the stored evidence says who attested. The RSVP report keeps
  it apart too: the dashboard badges such a reply "Household-entered", the
  report's "Recorded By" column says "Household" — "Household (status by
  organiser)" once an organiser has set one of those replies' status — and a "Plus-one Of" column
  names the guest who brought them. The invite takes a plus-one's dietary
  data, meal choice and answers only behind the household's attestation, and
  the API stores them only when the reply names the attestation version it
  stamps and the name the plus-one carries now. The organiser's route takes it only under the
  organiser's own plus-one attestation, on the same two checks. A
  household rename to another name clears the plus-one's dietary answers, their
  answers to the couple's questions and the consent record. Turning a guest's permission off
  where a plus-one is named is refused unless the organiser also asks for the
  plus-one to be removed, so a plus-one's data is never deleted — or kept past
  its permission — without an explicit choice.
- **Guest email addresses (migration `20261026144244_guest_emails`).** An address needs its consent
  record at every door: the guest route refuses a consent version the page
  did not show (422), and an apply that sets an address on the organiser's
  word is refused without the attestation's current version (422
  `email_attestation_required`), before any write; the stamped record names
  the organiser. The attestation covers only the addresses the preview
  showed: apply refuses (409) when the addresses it would set on the
  organiser's word, or which of them a guest has withdrawn, differ from the
  preview's, so a guest's removal between preview and apply sends the
  organiser back to a preview that warns of it. The editor sends an address only for a guest the organiser
  changed, with the address it loaded, and the write applies only while the
  stored address and its source are still those, so a guest's own save —
  even of the same address — is never overwritten. No address appears in a log line: `email` is a redacted key and
  no message string carries one, which `guest-email.test.ts` checks.
- **Retention.** The wedding-lifecycle purge (an owner's delete, purged 7–8 days
  later) and the expired-`cire_session` sweeper exist; an R2 lifecycle rule
  that also fires on import revert does not. See [[retention]].
- **Cross-database deletion.** Done: the account deletion's fan-out reaches cire
  over ARC, and an account that alone owns a live wedding must settle it first.
  The hosts' privacy notice
  ([`hosts.astro`](../../../cire/landing/src/pages/privacy/hosts.astro), "How long
  we keep it") says so. See [[dsar#Cire (wedding-invite) data]].
- **Log redaction.** Cire PII field names + `cire_session` added to the log-redaction
  deny-list now (interim guard); adopt `@shared/observability` in
  `@cire/api` to gain a redacted logger + RED metrics + `/health`. See
  [[soc2]].
- **Minimisation copy.** RSVP form asks for dietary *requirements* only; no
  free-text prompt that invites medical detail.
- **Minimisation by vocabulary (2026-09-17).** The form's primary control is a
  closed sixteen-entry list rather than a text box, and the text box appears
  only once a guest picks "Other". This is a stronger minimisation control than
  copy alone: it collects the requirement without offering a place to explain
  it, so a guest who would have written "coeliac, diagnosed last year" now taps
  *Gluten / coeliac*. The vocabulary also separates **diet** from **allergy**,
  which is the distinction a caterer acts on, so the organiser gets a countable
  answer from the same or less data. Rows written before the picker keep their
  prose; nothing back-fills it into keys, because inferring which keys a
  sentence meant would be the kind of guess this control exists to remove.
- **Accuracy across a vocabulary change (Art. 5(1)(d)).** The vocabulary
  grows on the server first, and a guest's open page keeps the build it
  loaded with, so a saved reply can carry a key that page does not know.
  The guest invite and the organiser portal keep such a key through an edit
  and send it back with the reply, so changing one answer never erases
  another. They also show it, labelled from the key itself (`presetLabel` in
  `@cire/dietary`: `no_pork` reads "No pork"). On the guest sheet it is a
  checked pill after every known one, wrapped in with the rest, which the guest can untick, so the consent box's "any dietary
  requirements, meal choices and answers above" names something the guest can
  find. On the organiser
  portal it appears in the table cell, the search and the picker's
  summary, so a row whose only answer is such a key no longer reads as "no
  requirement". The label made from the key can be vaguer than the one a
  newer build carries (`gluten` would read "Gluten", not "Gluten /
  coeliac") until the page reloads. The CSV export is built by the server,
  which knows every key, so it always carries the full label.

### Household session (2026-08-02) — now auto-discloses, and cannot be ended

**What changed.** `GET /api/claim/session` (branch `claude/invite-code-gating-hints-g8nw0o`)
lets the guest site re-open an invite from an existing `cire_session` cookie.
Before it, `cire_session` was in practice a *write* capability: the invite UI is
gated on a claim result that only `POST /api/claim` could populate, so a
returning visitor saw the code form regardless of the cookie. After it, opening
the page renders the full household payload — guest names, per-event dietary
free text (Art. 9), the couple's private closing note — with **zero
interaction**, for the cookie's 30-day life.

**Why this is a change in risk (Art. 35(11)).** The DPIA's risk analysis and the
"household-mediated" characterisation in [[scope-matrix]] both rest on the claim
code being the gate. Automatic disclosure on page load is a different disclosure
model, and the device assumption it depends on — that the browser belongs to the
household — is weakest exactly where this product is used: a family tablet, a
phone handed to a relative, a venue kiosk, a hotel business centre.

**Assessed residual risk: not high.** The disclosure is to a device the
household itself authenticated, the payload is unchanged in content (no new
field, no new recipient class — see [[data-map]]), and the scope is one
household. Art. 36 prior consultation is not triggered.

**Mitigations in place.**

- The payload is `Cache-Control: no-store` + `Vary: Origin, Cookie`, so no
  shared cache can retain or replay it to another household.
- The restore is bound to the wedding being rendered via `sessionOwnsWedding`,
  so a session cannot disclose one household's data inside another wedding's
  page.
- Deactivating a family still deletes its sessions in the same commit, and the
  restore re-checks `deactivated_at` independently.

**Guest sign-out — in place since 2026-08-09.** A credential that exercises
itself needs a way for the guest to stop it. `POST /api/claim/signout`
(`cire/api/src/routes/claim.ts`) clears the household cookie, revokes the
session as a best effort, and always answers 204, so a stale cookie is cleared
too. The restored invite shows a "Not the <name> family? Sign out" control
(`cire/invites/src/components/LoginSection.tsx`). An organiser can still end a
session by deactivating or reminting the family.

**Open question.** Whether 30 days (`SESSION_TTL_SECONDS` in
`cire/api/src/routes/claim.ts`) is the right lifetime for a cookie that
exercises itself on every visit.

## 5. Consultation

No supervisory-authority prior consultation (Art. 36) is required: the
The dietary consent mitigation is now in place — explicit consent + a stored
consent record gate the field, so residual risk is not "high". (Had the
dietary field shipped without consent, Art. 36 consultation would have been
mandatory.)

## 6. Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| DPO / privacy owner | <pending> | **Pending** — gating dietary consent capture resolved (PR #123); confirm residual retention posture | — |
| Cire engineering owner | <pending> | Pending | — |

**Outcome: the lawful-processing blocker is closed — `rsvps.dietary` may now
be collected in production behind the shipped explicit-consent gate (PR #123).** Re-review this DPIA when the residual retention items
close, and at each material change to the guest data flow.
