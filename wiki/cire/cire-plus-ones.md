---
title: Cire plus-ones
tags: [systems, cire, rsvp, guests, compliance]
related:
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[cire-rsvp-deadline]]"
  - "[[cire-guest-event-editor]]"
  - "[[cire-entitlements]]"
  - "[[dpia/cire-guest-data]]"
  - "[[component-library]]"
  - "[[cire-invite-designs]]"
  - "[[cire-rsvp-changes]]"
  - "[[cire-landing]]"
  - "[[cire-rsvp-questions]]"
last-reviewed: 2026-12-24
---
# Cire plus-ones

A guest may bring a plus-one when an editor co-host allows it. The household names the plus-one on the invite, and from then on the plus-one is a guest like any other: they appear in the Respond dialog, reply to their events, and count in every tally.

This page is the contract. The host permission UI, the guest capture on the invite and the host RSVP display build on it; they are described under [[#The portal]], [[#On the invite]] and [[#The RSVP table]].

---

## The shape

A plus-one is an ordinary `guests` row. Nothing else can carry an RSVP, a dietary answer or an event invitation, so nothing else would do.

| Column (`guests`, migration 0066) | On whose row | Meaning |
|---|---|---|
| `plus_one_allowed` | the permitting guest's | May bring a plus-one. Always `0` on a plus-one's own row. |
| `plus_one_of_guest_id` | the plus-one's | The guest who brought them. `REFERENCES guests(id) ON DELETE CASCADE`, unique. |

Every plus-one:

- is in the **same household** (`family_id`) as the guest who brought them;
- is invited to **exactly that guest's events** — copied when they are named, and kept equal afterwards (see [[#The change pipeline]]);
- is **one per guest, per wedding** — the unique index on `plus_one_of_guest_id` enforces it, and doubles as the probe the cascade runs on every guest delete. The index is **partial** (`WHERE plus_one_of_guest_id IS NOT NULL`): the column is NULL on almost every row, and as a full index the planner took it for `plus_one_of_guest_id IS NULL` filters and walked every wedding's guests. `tests/db/plus-one-index.test.ts` pins both halves;
- carries `source = 'manual'`, and is told apart by `plus_one_of_guest_id`, never by `source`;
- **cannot bring a plus-one** of their own.

Deleting the guest who brought them deletes the plus-one, with their replies and invitations.

---

## Who writes what

Two principals, each owning one half.

### The organiser owns the permission

Editor-gated (`weddingEditor()`; a viewer gets `403 read_only_role`), like every guest-list write. The RSVP deadline does not gate these — the organiser owns the date.

| Route | Body | Answer |
|---|---|---|
| `PUT /api/organiser/weddings/:weddingId/guests/:guestId/plus-one` | `{ allowed, removePlusOnes? }` | `{ guestId, plusOneAllowed, plusOneRemoved }` |
| `PUT /api/organiser/weddings/:weddingId/families/:familyId/plus-one` | `{ allowed, removePlusOnes? }` | `{ familyId, plusOneAllowed, guestsUpdated, plusOnesRemoved }` |
| `PUT /api/organiser/weddings/:weddingId/guests/:guestId/plus-one/name` | `{ firstName, lastName? }` | `{ plusOne, changed, dietaryCleared, answersCleared }`; the last two are always `false`, since this rename keeps both |

- The household route writes every member's flag and skips the household's plus-ones.
- **Turning permission off deletes only plus-ones the organiser confirmed.** `removePlusOnes` lists the plus-ones the organiser was shown and agreed to remove, each as `{ guestId, firstName, lastName }` exactly as `GET …/guests` served them (default: none). The write goes through only if **every** plus-one in scope is on that list; they are then deleted, with their replies and invitations, in the same batch as the switch, and so are the household's answers to the couple's questions at an event nobody of it may come to any more ([[cire-rsvp-questions#A no removes the answers]]). Otherwise nothing is written and the answer is `409 { error: "plus_one_named", named }`, `named` being how many plus-ones are in scope now. So a plain `allowed: false` over a named plus-one is refused, and so is a confirmation that has gone stale — a plus-one named since, or renamed, since a household can replace its plus-one by renaming the row it has. A confirmed plus-one the household has already taken back does not block the write: everything deleted is still someone the organiser agreed to.
- **The portal runs one plus-one write at a time across the guest table** (`GuestTable.tsx`), its reload included, so a reload never lands over a write that finished after it read, and a household's write never races one of its members'.
  - The check runs **inside the write batch**, which D1 commits as one transaction: the UPDATE and the DELETE each carry it, and a read of the plus-ones still in scope ends the batch and decides the answer. A plus-one named or renamed while the organiser confirms cannot slip between the check and the delete, and a plain turn-off cannot commit over a plus-one named before it.
  - Why a list and not a flag: this delete sits outside the change history — no preview, no revert — so it must never reach someone the organiser did not see. The portal sends the plus-ones its confirmation showed — see [[#The portal]].
  - The body refuses any key it does not know with a `400`, so a misspelled confirmation is an error rather than "confirms nobody", refused as `plus_one_named` on every retry.
- `404 guest_not_found` / `family_not_found` for a row outside the wedding or in the host-preview household; `409 plus_one_cannot_invite` on a plus-one's own row.
- The name route corrects the name of the plus-one `:guestId` brought (`404 plus_one_not_found` if none). It is the one organiser write to a plus-one's own row, there so a name can be put right after the deadline has locked the household out (Art. 16).

### The household owns the plus-one

Behind the household session cookie, like `POST /api/rsvp`, with no Turnstile for the same reason: the cookie came from a Turnstile-gated claim. A per-IP limiter (20 a minute, as on the guest registry writes) caps the write rate: naming and removing in a loop would otherwise spend the D1 write quota every wedding shares. `:guestId` is the member bringing the plus-one.

| Route | Body | Answer |
|---|---|---|
| `PUT /api/plus-one/:guestId` | `{ firstName, lastName? }` | `{ plusOne: { guestId, firstName, lastName, plusOneOf, eventIds }, created, dietaryCleared, answersCleared }` |
| `DELETE /api/plus-one/:guestId` | — | `{ removed }` (idempotent) |

`PUT` names the plus-one, or renames the one already named. **A rename that changes the name clears the plus-one's dietary answers, their answers to the couple's questions ([[cire-rsvp-questions]]) and the consent records** (every `rsvp_answers` row of theirs, and `dietary`, `dietary_presets`, `dietary_consent_at`, `dietary_consent_version`, an organiser's attester `dietary_attested_by_osn_profile_id`, and the three `host_attested_*` columns) in the same D1 batch as the name — on every such rename, not only when the read before it saw answers, since a reply can land in between — and answers `dietaryCleared: true` when there were dietary answers to clear and `answersCleared: true` when there were answers to questions; each reply's status stays. The household may be naming a different person — or a second device, still showing no plus-one, "adds" one over whoever is there — and the answers and the household's attestation were about the person before. The organiser's name correction is a spelling fix and clears nothing, meals and answers included. Refusals, in the order they are checked:

| Status | `error` | When |
|---|---|---|
| 403 | `Unauthorized` | The session's household row is gone |
| 403 | `Preview sessions cannot change plus-ones` | The organiser's host preview |
| 403 | `rsvp_closed` | The RSVP deadline has passed — same predicate and instant as the RSVP write ([[cire-rsvp-deadline]]) |
| 404 | `guest_not_found` | `:guestId` is not in this household |
| 409 | `plus_one_cannot_invite` | `:guestId` is itself a plus-one |
| 403 | `plus_one_not_allowed` | No permission (`PUT` only — taking a plus-one back needs none) |
| 409 | `guest_capacity` | Naming one would pass the guest cap the wedding's plan tier gives it ([[cire-entitlements]]) |
| 429 | — | The per-IP limiter's budget is spent |

Names are trimmed and at most 100 characters each. They may not contain control, format or separator characters (Unicode `Cc`, `Cf`, `Zl`, `Zp` — zero-width spaces, direction marks and overrides among them — save the zero-width joiner and non-joiner some scripts need) or the letters that render blank. A first name must contain a letter or digit, so it cannot look blank.

**Each guest write reads its whole context in one statement** — the household, the deadline, the inviter, their plus-one with invitations, and the wedding's tier, which sets its guest cap — so naming costs that read and one batch (the guarded insert, the invitations, the change row and the read-back); renaming costs the read and one batch of four (clear any dietary answers, clear any answers to questions, log the change, write the name and return it; the first three act only when the name differs); removing costs the read and one batch of four (log the change, delete, then settle the household's answers and the consent records under them, [[cire-rsvp-questions#A no removes the answers]]). Only a save's read carries the check for dietary answers on file; answers to questions are counted from what the batch deleted.

**Each household write logs one change** for the organisers — `plus_one_added`, `plus_one_renamed` or `plus_one_removed` in the RSVP change log ([[cire-rsvp-changes]]), keyed on the guest who brought the plus-one, with no event. The row rides the batch that makes the change and is written only when that change happens: a double submit whose insert is skipped, a rename to the same name, and a plus-one already gone log nothing. The organiser's writes (the name correction, a permission switch that removes plus-ones) log nothing.

**Naming is one D1 batch, and it checks its rules inside the insert.** The guest row is an `INSERT … SELECT` from the inviter's row, which writes nothing unless, at that moment, the inviter is in the session's household, has permission, is not a plus-one, and the wedding has room for one more guest under the cap its tier gives it (`roomForOneMoreGuest` in `cire/api/src/services/tiers.ts`, which reads the tier as a scalar subquery in the same statement). D1 runs batches one at a time, so an organiser's revoke or another household's naming that commits first is seen by the one that commits second. When the insert writes nothing and the read-back finds no plus-one, a fresh read decides the answer: `403 plus_one_not_allowed` or `409 guest_capacity`. The insert is the only cap check a naming makes; no count runs ahead of it. The insert is also skipped by the one-per-guest index when a plus-one already exists (`ON CONFLICT DO NOTHING`, untargeted, since a conflict target cannot name a partial index; the row's id is a fresh UUID, so that index is the only thing it can meet), and the invitation copy reads the inviter's `guest_events` joined to the row that insert just wrote; the change row is written only if that row is there. So a double submit that raced past the read copies nothing and fails nothing; the read-back at the end of the batch returns whichever plus-one won.

### The reply

`POST /api/rsvp` stamps a plus-one's rows `consent_source = 'inviter_attested'`: the household typed them, and a plus-one never holds the household's code or sees the invite. So the household's tick for a plus-one's dietary requirements, meal choice and answers is not the plus-one's consent but the household's **attestation** that they agreed, in its own words and under its own version:

- The wording and version live together in `@cire/dietary` as `PLUS_ONE_RSVP_ATTESTATION` (`cire/dietary/src/attestation.ts`), which both the invite and the API read. `cire/dietary/tests/attestation.test.ts` pins the two together.
- Each reply may carry `dietaryAttestation`: the version of the words the sheet showed. A plus-one's dietary data is stored only when it is that constant's or `PLUS_ONE_DIETARY_ATTESTATION`'s, the older words for dietary requirements alone, which a page loaded before the newer ones still sends. Only the first lets an answer be stored. Anything else — no attestation, or words from another build of the invite — answers `422 plus_one_dietary_unavailable`. So does the older one over a reply with answers that an organiser's own record covers, with none of the household's before it ([[cire-rsvp-questions#Consent]]). The guest site and the API deploy separately, so this is what keeps a copy change from being stamped with a version whose words were not on screen. The general consent gate (`dietaryConsent`) runs first.
- **The reply also carries `dietaryAttestedName`**: the full name the sheet showed. The invite sends it with every reply of a plus-one's. Any name sent is checked, whatever the status, and one that differs from the plus-one's row answers `409 plus_one_changed`, and the sheet asks for a reload. A page opened before the household renamed its plus-one still holds the old person's answers, and without this a save from it would stamp a fresh attestation on the new person's row, or clear what they gave.
- **A reply with no name is refused the same way where a name is needed**: when it stores dietary data, ticks the newer words, or gives or clears an answer, and when the plus-one holds dietary requirements or answers at that event, since the reply would replace or delete them. With none of these it goes through. A save that names one guest and event twice is judged by its last entry, so a reply the same save takes back checks nothing.
- The route checks the name against its own read, then tests it again inside the write: the reply's upsert stores the status only while the row carries the name, and otherwise fails, and with it the D1 batch it rides in (`RsvpInput.attestedName` in `cire/api/src/services/rsvp.ts`). So a rename from a second device that commits between the read and the save refuses the whole save with the same `409 plus_one_changed`, change-log row included. One named reply per plus-one goes first, so the save's first batch tests every attested name and a rename made before the save began stores nothing of it. Only a rename that lands between two batches of one long save (more than 49 statements) can leave the earlier batches committed.
- The row is stamped with the version of the attestation the reply named, never the guest's own consent version, and only by a save that names the plus-one.
- A status-only reply needs no attestation.

**The organiser's recording route takes a plus-one's dietary data only under an organiser's plus-one attestation** (`ORGANISER_PLUS_ONE_RSVP_ATTESTATION`, which the portal shows, or the older `ORGANISER_PLUS_ONE_DIETARY_ATTESTATION`, in `@cire/dietary`), which speaks of the plus-one, and keeps the household's dietary answer on a status-only yes or maybe ([[#The RSVP table]]). The guest wording on a plus-one's reply gets `422 plus_one_dietary_unavailable`; a name the row no longer carries gets `409 plus_one_changed`, as on the invite, on any reply that sends one. A reply without a name goes through unless it carries dietary data, or gives or clears an answer. See the organiser-attested variant in [[dpia/cire-guest-data]].

**"Current" consent** — the boolean the invite seeds its box from (`consentCurrent`) — means the record was made by the writer the box speaks for, against the words it shows now (`isConsentCurrent`): a member's row counts only as `guest` with the version of `GUEST_RSVP_CONSENT`, a plus-one's only as `inviter_attested` with that of `PLUS_ONE_RSVP_ATTESTATION`, the two wordings the invite shows. A record of the older dietary-only words is not current, and an organiser's recording never opens the box ticked. The claim payload and the RSVP read-back both answer through it.

The couple sees a plus-one's change the way they see any edited reply: in the RSVP table and the guest list. There is no separate notice.

---

## The portal

The organiser portal sets the permission on the **Households** tab (`GuestTable`), not in the guest editor. The permission routes write at once, while the editor stages every edit behind undo, discard and a preview, which an immediate switch would bypass; and a viewer co-host sees the Households tab but not the editor.

| Who | Sees |
|---|---|
| Owner or editor | A **+1** column (its hidden head "Plus-one") with a switch per guest, and on each household's bar "+1 N/M" (hidden words "Plus-ones: N of M") with **Allow everyone** and **Allow no one** as icon buttons named by those words; on a narrow panel a switch labelled "+1" in each guest's block, and the two as "Everyone may bring a +1" and "No one may bring a +1" in the household's "⋯" menu |
| Viewer | The same switches, read-only (focusable and announced as read-only, at full contrast); no household buttons |

- A plus-one's row sits straight after the guest who brought them (the organiser list arrives in `sort_order`, so the portal places them by the link), marked "+1 · <inviter's first name>" on the muted line under their name (the full "Plus-one of <inviter's full name>" is hidden text, for a screen reader), with no switch. A plus-one is "+1" on screen, never written out.
- The column is hidden when the API sends no `plusOneAllowed`: the portal can reach a tier before the API that serves the field.
- **One write at a time across the table.** While a permission write, or a reload that goes with it, is in flight, any other switch or household button pressed does nothing and stays as it was, so a reload never paints over a newer write and a household write never races one of its members'. Only the switches the write covers show it (read-only and busy), so a write re-renders those rows and not the whole roster.
- **Turning permission off over a named plus-one** opens a confirmation naming each plus-one it removes and whose they are, taken from the whole list rather than the rows a search shows. It opens on Cancel. On yes the portal sends `removePlusOnes` as the confirmation's own snapshot — each plus-one's id and stored first and last name, captured when it opened — never a list read again at that moment, which would echo whatever is current and defeat the API's check.
- A `409 plus_one_named` — to a plain turn-off over a plus-one named since the list loaded, or to a confirmation gone stale because the household named, swapped or renamed a plus-one meanwhile — reloads the list and opens the confirmation again, noting that the household changed its plus-ones.
- A confirmed plus-one the household has already taken back is not an error: the API removes the rest and reports how many it removed.
- The rows are reconciled into a store keyed by household code and guest id, so a write updates a row in place and focus stays on the switch that was pressed.

The switch is `@shared/ui`'s `Switch` ([[component-library]]).

---

## The RSVP table

The organiser portal's **RSVPs** tab (`RsvpView`) lists a plus-one like any guest, with four additions:

- **The marker.** On the muted line under the plus-one's name, "+1 · <inviter's first name>" (`plusOneShort`), never wrapping; the full "Plus-one of <inviter's full name>" (`plusOneMarker`) is hidden text, the words the Households tab hides too. When the API names no inviter (an older API, or none found) the line reads "+1" and the hidden words "Plus-one of another guest".
- **The provenance badge.** On the same line, an icon named **Household-entered** (`users-round`) marks a reply the household gave for its plus-one (`inviter_attested`), apart from **Host-entered** (`user-round-pen`) on an organiser's reply. A guest's or household's reply whose status a host changed since also carries **Host-updated** (`pencil-line`, the view's `statusRecordedByHost`). Each icon's name is hidden text and its explanation a tooltip, shown on hover and on keyboard focus; the view bar's "What the reply icons mean" key names them all for a host who cannot hover. A guest's own reply carries none.
- **Search.** The marker is part of what a word matches, so "plus-one" lists every plus-one and the inviter's name finds the guest they brought.
- **Sort.** The API orders the replies and the guests still to answer as two lists, each with a plus-one straight after the guest who brought them, and the table opens with the replies first (the Status sort). The Household sort keeps that order inside each household, so a plus-one follows their inviter when both have replied or neither has; when only one has, the reply comes first. Sorted by Guest, a plus-one files under their own surname, and the marker is what still names their inviter ([[cire-rsvp-table#Sorting]]).

Recording a reply for a plus-one offers the same dietary picker, free text and questions of the couple's as for any guest, holding what is stored; the household's questions are asked on a member's reply alone. Left as they are, the form says the stored requirements stay. Once the organiser edits the requirements or gives an answer, an unticked box appears with the organiser's plus-one wording ("I confirm the plus-one consented…"), and the save carries that wording's version. Every save of a plus-one's reply carries their full name. Under the box, and only on a plus-one's reply, a line asks the organiser to pass on the notice the plus-one may never see: "Share our privacy notice with them: cireweddings.com/privacy", linked to that page in a new tab; the page leads to the guests' notice ([[cire-landing#Privacy pages]]). The line is not part of the attested wording, so it carries no version.

A save that leaves the dietary fields alone names neither of them. **A body with neither `dietary` nor `dietaryPresets` is status-only** for every guest, and the route then writes the status alone (`rsvpService.recordStatus`), or the status and the `answers` the body carries ([[cire-rsvp-questions#One reply, for an organiser]]). For a plus-one:

| Stored reply | After an organiser's status-only yes or maybe |
|---|---|
| The household's, with dietary answers or a consent record | Status changed; `dietary`, `dietary_presets`, `dietary_consent_at`, `dietary_consent_version` and `consent_source = 'inviter_attested'` kept, and a host's attestation beside them |
| The household's, with neither | Status changed; `consent_source = 'organiser_attested'` |
| None | A new row, `organiser_attested`, no dietary data |

**A no deletes the plus-one's dietary needs, meal choice and answers, with the consent records**, as any no does, and the row turns `organiser_attested`: no answer of the household's ever stands on a plus-one's record ([[cire-rsvp-questions#A no removes the answers]]). `recordStatus` takes every no, whatever the body holds. A plus-one's maybe may delete the household's answers, when nobody else of it may come. The route refuses either until the organiser has confirmed what goes ([[cire-rsvp-questions#The save]]).

So a row with dietary needs keeps the household's attestation, and the household's box on the invite still opens ticked for it while that names the current words. On such a row `consent_source` names the dietary data's basis, not who wrote the status. While no host has attested anything on it, the badge stays **Household-entered** beside a **Host-updated**, and the CSV's **Recorded By** says **Household (status by organiser)**. `rsvps.recorded_by_osn_profile_id` records which organiser changed it last (every organiser save sets it; a household's write clears it), and every save that gives no dietary answer, on any reply, also writes a `host_status_set` row to the change log naming the organiser, in the same batch, which lasts 90 days whatever is written over the reply after. The overview card, the "New" badges and the digest leave those rows out ([[cire-rsvp-changes#Organiser status saves]]). An organiser's own dietary answer also names its attester, in `dietary_attested_by_osn_profile_id`, or in `host_attested_by_osn_profile_id` beside the household's record, and a status-only yes or maybe keeps either. See [[dpia/cire-guest-data]].

On a yes or a maybe, a body naming either dietary field is a dietary edit and replaces the status and the dietary answer. When it carries dietary data, the organiser's attestation under their plus-one version is stored: as the row's one record, stamped `organiser_attested`, or beside the household's where it holds one, and the badge is then **Host-entered** ([[cire-rsvp-questions#Two records on one reply]]). On a plus-one the attested name is tested inside the write itself (`RsvpInput.attestedName`, the guard the invite's save uses, through `rsvpService.recordReply`), so a household rename committed after the portal loaded refuses the save with `409 plus_one_changed` rather than storing the answer under the new name (`reply_changed`, when the save names its `basis` and the rename lands between its read and its write). An empty one clears the household's answer. The household's box on the invite then opens unticked over the organiser's answer, so a household re-submitting must tick its own attestation for it or clear it.

The host and the API deploy separately. The form opens on `GET …/guests/:guestId/rsvps/:eventId` and sends the RSVP wording's version, which an API without them answers with a refusal, so the API goes to production first. Against such an API the form says the questions could not be loaded, and a member's yes or maybe can still be saved by its status.

The table lists replies before the guests who have not answered, so a plus-one and their inviter sit together only when both have replied or neither has; the marker names the inviter either way.

---

## Reads

| Read | Carries |
|---|---|
| Claim payload `members[]` (`claim.ts`) | `plusOneAllowed`, `plusOneOf`; a plus-one is listed straight after the member who brought them, placed by the link rather than by `sort_order` |
| `GET …/guests` (`OrganiserGuestRow`) | `plusOneAllowed`, `plusOneOf` |
| `GET …/rsvps` (per-event view) | `plusOneOf` and `plusOneOfName` (the inviter's full name) on responded and unresponded entries; within each list a plus-one sits straight after their inviter. The name is joined from the inviter's own row, held to the plus-one's household, so a reply kept after the household was dropped from the event still names them and a link outside the household names no one |
| `GET …/rsvps.csv` | One row per guest, a plus-one's straight after their inviter's. **Plus-one Of** (the inviter's full name, blank otherwise) is the last column, after **Recorded By**, which says **Household** when any of the plus-one's replies is the household's, or **Household (status by organiser)** once an organiser has set the status of one of those since (**Organiser** still outranks both) |
| `GET …/guests.csv` (the roster report, not the round-trip export) | A plus-one's row straight after their inviter's, with **Plus-one Of** appended after **Code Status** |

### Counting

A named plus-one is a guest row with invitations, so every read that counts guests counts them: the per-event tallies behind `GET …/rsvps` (`invited` once named, `attending` once they say so), the household guest counts, the events export's **Invited Guests**, the rows of both guest CSVs, and the guest cap. Permission alone creates no row and counts toward nothing. The per-event `attending` tally is the attending count a per-head figure reads.

`weddings.guest_count_estimate` is a number the organiser types in Settings; nothing derives it, so a plus-one does not move it.

---

## On the invite

The claim and welcome panel (`LoginSection`, [[cire-invite-designs]]) carries the household's plus-one prompt, `PlusOnePrompt`, in both design packs. It is its own lazy chunk, warmed with the account link and rendered only for a household with a permitted member or a named plus-one, never in host preview.

- **Naming.** Each permitted member gets a first and last name form (100 characters each, as the API allows). In a household each form is labelled "Ana's guest"; a guest on their own is spoken to directly.
- **A named plus-one** shows with "Change name" and "Remove". Removing asks first, naming the person, since their replies go too, and says when the household's own answers go with them because nobody else is coming. A rename warns what it clears — dietary requirements, or those with the meal choice and answers ([[cire-rsvp-questions]]) — and says when it did. The page goes by the name: when the plus-one the API returns is not the one it showed, it drops its copy of their dietary requirements, answers and consent, whatever the flags in the response say, so a rename sent twice leaves nothing of the person before. An "add" answered `created: false` (another device named someone first) says so, shows the name that stands, and says what that cleared. Removing a guest the member may no longer bring removes their row; the prompt stays for that household and carries the confirmation, with focus on its heading.
- **The deadline.** Past the RSVP deadline the prompt shows named plus-ones without controls and offers nothing else, like the rest of the invite.
- **Art. 14.** The prompt asks the household to share the privacy notice with their guest, who never sees the invite; the notice (`cire/ui/src/guest-privacy-notice.astro`, the same text on the guest site's `/privacy` and at cireweddings.com/privacy/guests, which cireweddings.com/privacy — the address an organiser reads out by phone — links to) has a section for a person a guest brings — where their details came from (the guest bringing them, or a host who records their reply, dietary requirements, meal choice and answers for them, whose confirmation is then what is stored), the basis for each, and how to correct, withdraw or delete them without a code.
- **State.** The prompt makes the request and hands the page an update (`onPlusOneChange`); the pack applies it to its claim result, so the Respond dialog, the greeting and every card read the one copy. The pure updates are in `cire/invites/src/components/plus-one-updates.ts`, which loads with the prompt; `plus-one.ts` holds only what every invite page asks (who is a plus-one, who was invited).
- **The Respond dialog** lists a plus-one after the member who brought them, labelled as their guest. One box covers the household and its plus-ones together: the members' own consent, then a sentence that says the household confirms the plus-ones it names agreed too. A box for plus-ones alone shows the attestation's whole sentence. Each row still records its own words, the guest's or the attestation's ([[cire-rsvp-questions#The one tick]]).
- **The greeting** counts the members the couple invited: a guest on their own who names a plus-one is still greeted by name.
- **An event's guest policy** never contradicts the permission. An organiser may set an event's plus-one preset to "By invitation" or "Welcome" ([[cire-guest-event-editor]]); that is wording, and `plus_one_allowed` stays the only thing that lets a member name anyone. The claim sends the preset `welcome` only to a household with a member who is invited to that event and has `plusOneAllowed`, and `null` to any other (`buildInvite` in `cire/api/src/services/claim.ts`); the details sheet applies the same rule again (`guestPolicyLines` in `cire/invites/src/components/event-details.ts`), and shows nothing about plus-ones to any other household. "Plus-ones by invitation" is true for everyone and sent and shown to all. Host preview's household is never allowed one, so the preview never shows "Welcome".
- **Completeness.** `hasHouseholdResponded` (the Respond button's tick) and the sheet's celebration leave plus-ones out, so naming a guest after answering never takes a tick back. The prompt says plainly while a named guest still has an event unanswered.
- **Account linking** does not take a plus-one's seat: the invite does not offer it ("Which guest are you?" is asked of people holding the code), and `POST /api/account/link` refuses it (`403 plus_one_seat`). A plus-one seat already linked stays listed so its Unlink is reachable.

---

## The change pipeline

A plus-one is the household's data, not the organiser's sheet. The reconcile pipeline ([[cire-guest-event-editor]]) — spreadsheet upload, editor save, revert — never matches, edits or removes one on its own account:

- **The round-trip export** (`state-export.ts`, every fidelity including the checkpoint snapshot) leaves plus-ones out, so export → re-import → diff still changes nothing.
- **The diff** (`import.ts diffAgainstDb`) matches only the organiser's guests. A desired row that names a plus-one's id is dropped before matching. The organiser editor leaves plus-ones out of its drafts anyway (`cire/host/src/lib/guest-event-draft.ts`): a draft carrying the id of a plus-one removed since would otherwise be refused as stale, with no concurrent edit to explain it.
- **A removed guest takes their plus-one**, named in the plan's removals, its RSVP-loss warnings and a warning of its own ("Removing guest Bo also removes their plus-one Sam.").
- **A plus-one's invitations follow the inviter's.** Their desired events are the inviter's desired events, so the plan adds and drops their links with the inviter's. The preview's count of guests invited to no event counts such an inviter once, and never their plus-one.
- **Plus-ones hold places under the guest cap** in the preview's arithmetic, as they do at apply time. The apply's guest inserts check the cap as they write, as a naming does, so a plus-one named while a change is being applied is counted: the change's batch that would pass the cap is refused ([[cire-entitlements#Guest cap]]).
- **An events revert** that re-creates an event re-invites each live plus-one wherever it re-invites their inviter.

### Not carried

- A revert, or a spreadsheet first-name change without an id (a remove + create), re-creates a guest **without** their permission and without the plus-one that went with them.
- Plus-ones named after a checkpoint **survive** a revert to it.

---

## Rollback

Migration 0066 only adds. Dropping the columns means rebuilding `guests`, and under D1's always-on foreign keys dropping `guests` cascades into `rsvps`, `guest_events` and `guest_account_links` — so in practice it is not undone. A Worker rolled back past this change, once plus-ones exist, treats them as ordinary guests: they re-enter the editor draft and the round-trip export.

---

## Observability

| Metric | Attributes |
|---|---|
| `cire.plus_one.changed` | `action`: `added` \| `renamed` \| `removed`; `actor`: `guest` \| `organiser` |
| `cire.plus_one.blocked` | `reason`: `preview` \| `deadline` \| `not_allowed` \| `capacity` |
| `cire.plus_one.permission.set` | `scope`: `guest` \| `household`; `allowed`: `on` \| `off` |
| `cire.rsvp.blocked` | gains `reason = plus_one_dietary`: a plus-one's dietary data without the current attestation |

`cire.rsvp.upserted` counts a plus-one's reply as a `guest` write, and an organiser's status-only one as `organiser`. Spans: `cire.rsvp.recordStatus` (that write, and an organiser's every no), `cire.plus_one.save`, `.remove`, `.renameAsOrganiser`, `.setGuestPermission`, `.setHouseholdPermission`. No log line carries a name.

---

## Files

| Concern | File |
|---|---|
| Columns | `cire/db/src/schema.ts` (`guests`, `rsvps.consent_source`), `cire/db/migrations-archive/0066_plus_ones.sql`, `cire/api/src/db/setup.ts` |
| Service | `cire/api/src/services/plus-one.ts` |
| Routes | `cire/api/src/routes/plus-one.ts`, `cire/api/src/routes/organiser-plus-one.ts` |
| Bodies | `cire/api/src/schemas/plus-one.ts` |
| Reply provenance | `cire/api/src/routes/rsvp.ts`, `cire/api/src/services/rsvp.ts` |
| Organiser recording | `cire/api/src/routes/organiser-rsvp.ts`, `cire/api/src/services/organiser-rsvp.ts` |
| Reads | `cire/api/src/services/claim.ts`, `cire/api/src/services/rsvp-export.ts`, `cire/api/src/services/table-export.ts` |
| Pipeline | `cire/api/src/services/import.ts`, `state-export.ts`, `revert.ts` |
| Editor draft | `cire/host/src/lib/guest-event-draft.ts` |
| Portal controls | `cire/host/src/components/GuestTable.tsx`, `cire/host/src/lib/plus-one-permission.ts` |
| RSVP table | `cire/host/src/components/RsvpView.tsx`, `cire/host/src/lib/rsvp-filter.ts`, `cire/host/src/lib/osn.ts` (`CIRE_MARKETING_URL`, the privacy link's origin) |
| Attestation wording and version | `cire/dietary/src/attestation.ts` |
| Consent version and "current" | `cire/api/src/services/rsvp.ts` (`dietaryConsentVersionFor`, `isConsentCurrent`) |
| Guest capture | `cire/invites/src/components/PlusOnePrompt.tsx`, `plus-one.ts`, `plus-one-updates.ts`, `LoginSection.tsx`, `RsvpPanel.tsx`, `frames/{classic,gala}/InvitePage.tsx` |
| Privacy notice | `cire/ui/src/guest-privacy-notice.astro`, rendered by `cire/invites/src/pages/privacy.astro` and `cire/landing/src/pages/privacy/guests.astro` |
