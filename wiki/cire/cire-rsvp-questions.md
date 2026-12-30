---
title: Cire RSVP questions and meal choices
tags: [systems, cire, rsvp, guests, organiser, compliance]
related:
  - "[[cire]]"
  - "[[cire-auth]]"
  - "[[cire-plus-ones]]"
  - "[[cire-rsvp-changes]]"
  - "[[cire-rsvp-deadline]]"
  - "[[cire-rsvp-table]]"
  - "[[cire-seating]]"
  - "[[cire-entitlements]]"
  - "[[cire-invite-designs]]"
  - "[[dpia/cire-guest-data]]"
  - "[[retention]]"
last-reviewed: 2026-12-31
---
# Cire RSVP questions and meal choices

A couple may ask their guests questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. The answers ride the reply they belong to, and the couple reads them back as a list, as meal counts and as files for the caterer.

The couple writes them in the host portal, under Guests → Questions ([[#The page that writes them]]). The invite asks them on its RSVP form ([[#The form on the invite]]), and a host records a guest's answers from the RSVPs table ([[#The form a host records in]]). The table itself shows no answer yet ([[cire-rsvp-table]]).

---

## The shape

Four tables (`cire/db/src/schema.ts`, migration `20261215031733_rsvp_questions.sql`):

| Table | Row | Key |
|---|---|---|
| `rsvp_questions` | One question at one event | `id`; foreign key `(event_id, wedding_id)` to `events` |
| `rsvp_question_options` | One option of a choice or meal question | `id`; `(question_id, id)` unique, so an answer cannot name another question's option |
| `rsvp_answers` | One guest's answer to a **person** question | `(question_id, guest_id)`; foreign key `(guest_id, event_id)` to `guest_events` |
| `rsvp_household_answers` | One household's answer to a **household** question | `(question_id, family_id)` |

- A question has a `kind` (`text`, `single_choice`, `yes_no`, `meal`) and a `scope` (`person`, `household`). Neither changes after it is made. A meal is always per person, and only a choice or a meal takes options.
- An event has **at most one live meal question**, by a partial unique index. That question is what "Meal" means in every count and file.
- An answer holds exactly one of an option, a text or a yes or no (a CHECK), and `answered_by`: `guest` (about themself), `household` (a member about another of its people, or for the household) or `organiser`.
- Taking a guest off an event deletes their answers there with the invitation, by cascade. Two things have no invitation to cascade from, so every change to the guest list or the schedule ends on two statements for them, in one batch (`settleUninvited` in `cire/api/src/services/rsvp-answers.ts`): the household answers at an event nobody of the household may come to any more ([[#A no removes the answers]]), or where no member's reply holds consent that covers them, are deleted, and at an event that asks questions, an un-invited reply, or a no, with nothing left under its consent record loses the record. Both find their rows by what is stored, so a change that failed part-way is finished by the next one. The change's preview warns how many answers it deletes, those of a household left with only noes or with no consent that covers them included, though the couple cannot see them.
- No answer row names an OSN profile. Who recorded a reply is on the reply (`rsvps.recorded_by_osn_profile_id`).

### Limits

`cire/dietary/src/questions.ts` holds them, so the apps can read the same numbers:

| Limit | Value |
|---|---|
| Live questions per event, the meal included | 6 |
| Questions per event, retired ones included | 30 |
| Live options per question | 8 |
| Options per question, retired ones included | 20 |
| Prompt / option label / text answer | 200 / 80 / 300 characters |
| Answers in one save | 400 |

Text is NFKC-folded and trimmed before the length check. It is refused when it holds a character nobody can see (`hasHiddenCharacter`), newlines included, or when nothing in it can be seen (`hasVisibleText`), as with joiners or variation selectors alone. Emoji alone are text. Nothing judges what a question asks: a couple may ask about health or faith, which is why every answer sits behind consent (see [[#Consent]]).

## The organiser's questions

All under `/api/organiser/weddings/:weddingId`. The reads take any co-host with the `member` capability at any tier, and share a per-user limiter of 60 a minute. The writes take an editor on a Gold wedding, behind a per-user limiter of their own, also 60 a minute ([[cire-auth]], [[cire-entitlements]]). A write body over 32 KB gets 413 `Payload too large`, counted as the bytes arrive, so one that declares no length is cut off at the bound (`readBoundedJson` in `cire/api/src/lib/bounded-json.ts`).

| Route | Does |
|---|---|
| `GET /rsvp-questions?event=` | The event's questions, retired ones too, with options and what the page needs to know of the answers (below) |
| `POST /rsvp-questions` | Adds a question, with its first options |
| `PUT /rsvp-questions/order` | Sets the order |
| `PATCH /rsvp-questions/:questionId` | Changes the prompt |
| `PUT /rsvp-questions/:questionId/retired` | Retires it, or brings it back |
| `DELETE /rsvp-questions/:questionId` | Deletes one nobody has answered |
| `POST …/options`, `PATCH`, `PUT …/retired`, `DELETE …/options/:optionId` | The same for an option |
| `GET /rsvp-answers?event=` | The answers and the meal buckets (see [[#What the couple reads]]) |

**Wording with an answer is locked.** Once anyone has answered, the prompt cannot change and the question cannot be deleted (409 `question_answered`), and an option somebody chose cannot be renamed or deleted (409 `option_answered`). The couple retires it and adds another. Otherwise a guest's "Fish" could turn into "Beef" under them.

**`rev` ties an answer to the wording it was given to.** Every change to a prompt or to the options raises the question's `rev`. The claim sends it, each answer sends it back, and an answer to an older `rev` is refused.

**A save that changes nothing is no edit.** Wording already stored raises no `rev`, counts no change in the metrics and is never refused, so the same save sent twice leaves the guests' pages good. A repeated retire keeps the first retirement date.

**The list never says what a hidden answer chose, only that a choice is taken.** Each question has `answerCount`, every answer stored for it, since any one locks its wording. Each option has `chosen`, whether any stored answer picked it, and `shownCount`, how many of those the couple may read ([[#What the couple reads]]); `retiredSelections` adds up `shownCount` over the retired options. No number of all the answers per option leaves the server: set beside the answers the couple sees, it would say what a hidden one holds.

The list reads an event's questions, options and answer counts in **4** statements, and a question or option write reads the one it changed back in its own batch.

## The guest's answers

`POST /api/claim` gives each event its live `questions`, with live options, and the payload the household's own `answers`. `questions` is absent while the wedding is below Gold, and `answers` while it is below Gold and the household holds none. Each answer says whether its question is still `asked`. The household gets every answer it holds on consent that covers answers ([[#Consent]]), whatever the status of the reply behind it and whether or not the question is still asked, so that it can see and clear them. So the answers of a guest recorded as maybe reach the household, though the couple does not see them ([[#What the couple reads]]):

| The answer is to | `asked` | It also carries |
|---|---|---|
| A question on the page | `true` | `retiredLabel`, the old wording, when the couple has taken the chosen option off (`optionRetired: true`) |
| A retired question, or any question once the wedding is below Gold | `false` | `prompt`, the question's wording, and `retiredLabel` for a chosen option |

`POST /api/rsvp` takes `answers` beside `rsvps`. Each names a `questionId`, the guest for a person question, the `rev` shown, and one of `optionId`, `textValue`, `boolValue` or `clear: true`. An answer the save does not name stays as it is. A person answer needs that guest's reply to the event in the same save; a household answer needs some reply to it. **Giving an answer takes a Gold wedding; clearing one does not**, on this route and the organiser's, so whoever gave an answer can take it back at any tier. The body is read to 256 KB at most, and 413 `Payload too large` past that.

| Status | `error` | When |
|---|---|---|
| 409 | `question_changed` | The question or option has changed or been retired since the page loaded, or the save gives an answer while the wedding is below Gold |
| 422 | `answer_invalid` | Another household's guest, a new or changed value for a guest not attending, any value for a guest the save declines, a new or changed household value with nobody attending, a value of the wrong kind, an unknown question |
| 422 | `consent_required` | An answer, or a member's dietary needs, with no tick on the current wording ([[#Consent]]); the invite asks for a reload |
| 422 | `plus_one_dietary_unavailable` | A plus-one's dietary needs without the household's current attestation, or a member's in a save that names no `consentVersion` |
| 409 | `reply_changed` | A part of a reply that `unchanged` names is no longer what is stored |
| 409 | `plus_one_changed` | A plus-one's reply gives a `dietaryAttestedName` that is not the name their row carries, or gives none where one is needed ([[cire-plus-ones#The reply]]) |
| 400 | `too_many_answers` | The answers and their replies do not fit one D1 batch |

**A reply replaces the whole stored reply, so it may say what it left alone.** `unchanged` on an item of `rsvps` holds, for each of `status`, `dietary` and `dietaryPresets` the guest did not touch, the value the page has on file. The route compares each with the reply it reads (no reply on file counts as no status, no text and no presets), and the insert tests that the row still holds what the route read. Any part that differs refuses the whole save with `reply_changed`. A part left out of `unchanged` is not checked: it is the guest's own change, and the last write wins. The organiser's route takes no `unchanged`: it takes the `basis` of the reply its form was opened on ([[#One reply, for an organiser]]).

A refused save writes nothing, the replies included. The answers and the replies they ride commit in the save's first batch, and the insert tests the wedding's tier, the question, its `rev`, the option and the consent again inside the statement. So a couple who edits a question between the read and the write gets the same `question_changed`, not an answer to words the guest never saw. An answer sent back as it is stored is not written again, and is not refused because the couple has since changed the question or taken the dish off, so a household can still save its other replies. Sent back with a no from the guest it is about, it is refused.

A submit of one reply runs **6** statements without answers and **8** with a person and a household answer; each further reply adds one, and a save that clears a household answer adds one for the household's other replies. A save that holds a no runs **3** more, however many noes it holds and whoever they are for, as long as they fit one D1 batch. A plus-one's maybe with no no beside it runs **2** more. A reply checked by `unchanged` runs none.

*Measured 2026-12-16 — `bun test tests/routes/rsvp.test.ts -t "runs the statements it ran before"` in `cire/api`, every statement of one `POST /api/rsvp` counted*

The claim runs **8**, with questions or without.

*Measured 2026-12-15 — `recordStatements` (`cire/api/tests/test-helpers.ts`) around one `POST /api/claim` for a two-guest household, every statement of the request counted*

## The page that writes them

Guests → Questions (`cire/host/src/components/QuestionsView.tsx`), at `#/w/<weddingId>/guests/questions/<eventId>`. An owner, editor or viewer reads it; an owner or editor of a Gold wedding changes it. It shows one event at a time, from the event strip the RSVPs table uses, and moving between the two pages keeps the event.

- **Each question is a row**: its words, its kind, whom it asks, how many have answered, and the choices on offer. Retired ones sit under "No longer asked".
- **Adding asks for the kind and for who answers first**, since neither can change later. A second meal question cannot be started while one is live.
- **Wording and one new choice are saved together** with "Save question", one request after another. A refused one stops those after it and leaves what was typed. Everything else is sent as it is pressed: the order, retiring and restoring, and deleting, which can be undone while its toast is up.
- **What the API would refuse is not offered.** A question someone has answered has no Delete and no field for its words, and a choice someone has chosen the same; the page says to retire it. Under such a choice stands how many answers the couple may read chose it, or "Someone chose this" when they may read none. At a limit, a sentence takes the control's place.
- **A refusal that means the page is behind** (a 404 or a 409) reads the list again, so the row shows the answer that arrived.
- **Writes to one question go one after another**, and a read that a write overtook is made again (`cire/host/src/lib/question-lists.ts`), so the list never falls back to an older state. The view makes that second read as it makes the first: a failure offers "Try again", and an ended session goes to sign-in.
- **An answer that lands late touches only what sent it.** A save that lands once another question is open changes its own row, and leaves the open form and the focus alone. An edit closed and opened again is a new one, so the first one's save does not close it. The focus moves when a form closes only if it was in that form or nowhere. A refusal whose event is no longer on screen is said in a toast that begins with the event's name.
- **When the address names an event, its questions are read at once**, beside the list of events rather than after it.
- Below Gold the list is read only. An owner gets the upgrade offer and an editor is told an owner can upgrade.

## One reply, for an organiser

An editor records what a guest said by phone or on paper, at any tier and after the RSVP deadline. Two routes share one address, `/api/organiser/weddings/:weddingId/guests/:guestId/rsvps/:eventId`: the `GET` is what a form opens on and the `PUT` saves it. Both take `weddingEditor()`, each behind a limiter of its own, 60 a minute per organiser, so opening forms never spends the budget of saves.

### The read

One statement, so every part is of one moment. The answer is `no-store`.

| Field | Holds |
|---|---|
| `name`, `plusOne` | The guest's full name as stored now, which a plus-one's save attests |
| `reply` | `status`, `dietary`, `dietaryPresets` and `consentSource`, or null with no reply. The dietary fields are blank on a no, whatever is stored. `consentSource` is `organiser_attested` once a host has attested any of the reply ([[#Two records on one reply]]) |
| `canAsk`, `questions` | The event's live questions, in order, as the claim sends them. Below Gold `canAsk` is false and the list is empty |
| `answers` | The guest's answers and their household's at this event, those the couple may read ([[#What the couple reads]]), in the order of the questions and the shape the claim sends |
| `hidden` | The kinds held that the couple may not read: `meal`, `answers`, `household_answers`. A kind says that something is kept and never what |
| `removedBy` | What saving each of `declined` and `maybe` would delete: those kinds and `dietary`. It counts what is held, `hidden` kinds included |
| `basis` | 64 hexadecimal characters that stand for the reply as it was read |

**`basis` is an HMAC, since it covers answers the couple may not read.** A plain hash would let a host test a guess at one. The text under it is built by the database (`replyFactColumns`): the name, status, dietary text, picks and the versions of both consent records, then each of the guest's answers by value and, for anyone but a plus-one, the household's. The wedding, guest and event ids go in with it. The key is derived by HKDF from `CIRE_OIDC_CLIENT_SECRET` under an `info` of its own (`cire/api/src/lib/rsvp-basis.ts`). With no secret the read answers 503 `unavailable`; a rotated secret makes every open form's next save a `reply_changed`.

### The save

The body is `status`, the dietary fields with their attestation, and `answers`, `basis` and `confirmedRemoval`, each optional. Refusals come in this order, and a refused save writes and deletes nothing:

| Status | `error` | When |
|---|---|---|
| 404 | `guest_not_found`, `event_not_found` | Not this wedding's, or the host's preview household |
| 409 | `guest_not_invited_to_event` | No invitation to this event |
| 409 | `plus_one_changed` | The body gives a plus-one another name than their row carries. Last in the order, it gives none where their dietary needs or answers need one |
| 409 | `reply_changed` | `basis` is no longer what the reply gives |
| 409 | `removal_unconfirmed` | The save would delete a kind it does not name. `removes` lists every such kind |
| 422 | `answer_invalid` | A no with dietary needs |
| 422 | `plus_one_dietary_unavailable`, `dietary_attestation_mismatch` | Dietary needs under the attestation for the other kind of guest |
| 402 | `payment_required` | An answer is given below Gold. Clearing one passes |
| 422, 409 | `answer_invalid`, `question_changed`, `consent_required` | By the household's rules ([[#The guest's answers]]), the tick being the organiser's. So a no takes no value of the guest's own, and a maybe no new one |

Before any of these, a body that does not decode is 400, one over 256 KB is 413, and dietary needs on a yes or a maybe are 422 with no tick, and 422 `dietary_attestation_outdated` under any version but the organiser's two current ones.

- **A save that deletes something needs two things: the `basis` it was read under, and each kind in `confirmedRemoval`.** So what goes is exactly what the organiser was shown. A kind the same save takes away by `clear` is not asked about. A save that deletes nothing needs neither.
- **With `basis`, a save over a newer reply is refused**; without it, a yes or a maybe is written over whatever is stored, answers it would delete excepted (next).
- **The test runs again inside the write.** The batch's first statement adds a row the database must refuse when the text under `basis` has changed since this request read it (`refuseIfMoved` in `cire/api/src/services/reply-basis.ts`), and the whole batch goes with it. With or without `basis`, whatever the save would delete is tested too (`replyAsRead`): a no tests the whole reply, and a no or a plus-one's maybe tests the household's answers it is about to take. Those must be the ones the read found going: none, when somebody else could still come then. So one save by the household that brings its last other no and a new answer refuses the organiser's, and nothing given while a save is on its way goes unseen. A save told that the household's answers go is refused too once somebody else may come. Otherwise a change to another member's reply refuses nothing.
- **A body naming either dietary field replaces both**, so a form that edits one sends both.

| Request | Statements |
|---|---|
| `GET` | 2 |
| `PUT` of a yes or a maybe, status alone | 4 |
| … with dietary needs | 3 |
| … of any no, its test inside the write included | 8 |
| Answers given beside it | 1 more for the guest's own, however many, and 1 for the household's |
| The test inside the write, on a yes or a maybe with `basis` | 1 more |
| A plus-one's maybe | 3 more, its test included, with `basis` or without |

*Measured 2026-12-24 — `recordStatements` (`cire/api/tests/test-helpers.ts`) around one request each in `cire/api/tests/routes/organiser-rsvp.test.ts`, the role gate's statement counted and the session's lookup not*

### The form a host records in

It opens in the column beside the guests on RSVPs ([[cire-rsvp-table#The event's controls and panel]]), in the guest's block where there is no column, or under their name on the Answers page ([[#The page that shows them]]) (`cire/host/src/components/RecordReplyForm.tsx`). What it shows and sends is decided in `cire/host/src/lib/record-reply.ts`, and `cire/host/src/lib/reply-editor.ts` reads and saves.

- **From the table it opens at once on the row's own reply, and the read follows.** The Answers page holds no reply, so there the form is drawn once the read lands. A part the host has not touched takes what the read brings; a part they have touched keeps what they typed.
- **Attending** shows the dietary needs, the guest's questions and, unless the guest is a plus-one, the household's. **Maybe** shows the dietary needs and no question, and says when the guest's own answers stay on file out of sight. **Declined** shows neither. On those two, a member's form still shows the household's answers the couple may see, in words, each with Clear.
- **The organiser's one box** comes up when the save would store something new: an edited dietary need, or an answer given or changed. It always opens unticked, and a further new value unticks it. A clear needs no box.
- **A save sends only what the host changed**, with the `basis` of the read.
- **A save that deletes something asks first.** The dialog names the kinds in `removedBy` and no others, and opens with the focus on Cancel. A refusal that names more kinds opens it again with the longer list.
- **With no read, only a member's yes or maybe can be saved**, with dietary needs. A no, or any reply of a plus-one, waits for "Try again", since nothing could say what it deletes or whom it is about.
- **`reply_changed` reads the reply again**, keeps what was typed, and says which parts the host left alone have changed. A change among answers the host may not see is never described. When everything the save sent is what is stored, an earlier try had landed, and the form closes as saved.
- **A plus-one renamed since the page loaded** stops the form: a reply typed for one person is never saved for another.
- **A save goes on when another guest's form closes this one.** Landed, it changes its own row and leaves the open form and the focus alone. Refused, or in need of a confirmation nobody can now give, it is lost, and a toast names the guest and says why, or to open the form and record it again. When the connection goes before the answer, the save may have landed, so the toast says it may not have been saved and to open the form to check.

## A no removes the answers

**A no deletes that guest's answers and their dietary needs at that event**, whoever records it: the household, or an organiser. So a guest can withdraw them by changing the reply, and a declined reply holds neither. Nothing brings them back; a guest who comes after all answers again. An organiser confirms first what goes ([[#The form a host records in]]).

**The household's answers at the event go once nobody of it may come**: every member invited has said no, and no plus-one is attending. A member who is undecided or has not answered keeps them. A plus-one keeps them only by attending. The test reads the save's own replies over the stored ones, and runs for a no and for a plus-one's maybe. It also runs when a plus-one is removed, by the household or by an organiser's permission switch, and after a change to the guest list ([[#The shape]]). Those last two also delete a household answer once no member's reply to the event holds consent that covers it, since nobody could then see it or clear it.

| After | The guest's answers | The household's answers | Who sees what is left |
|---|---|---|---|
| A no | Deleted | Deleted once nobody may come | — |
| A maybe, which an organiser records (the invite does not offer it) | Kept, like the dietary needs | Kept, unless it is a plus-one's and nobody else may come | The household. The couple sees the household's only while someone attends, and of the rest learns only the kinds ([[#The read]]) |

- **A no keeps its consent records only while one of them covers an answer still held**, which can only be the household's, on a member's reply. A record of an older wording, which named dietary needs alone, covers none. A record left with nothing under it also goes from any other no of the household there, and from a reply there by a member no longer invited. If such a record named answers, or a host's stood beside it, `consent_source` then says who wrote that reply.
- **The daily run does the same for every stored no** (`sweepDeclinedDietary` in `cire/api/src/services/maintenance-sweeps.ts`): it empties the dietary needs of any that still holds some and drops each record with nothing left under it. On a reply of any status it also clears a host's record that has no first record to stand beside ([[#Two records on one reply]]). An older Worker, live while a release lands or after a rollback, may still write such rows. Until the run, the couple's reads leave a no's dietary needs out.
- **The deletes commit with the no.** They are in its D1 batch (`declineStatements`), so a save refused for any reason deletes nothing. In a household's save too long for one batch, all its replies to an event someone stays away from are in one batch with that event's deletes, save the one reply per plus-one that goes first to test their name. An event with more than 47 such replies takes several, and the household's answers go with the last.
- **A no for a plus-one is checked against the name it was shown under**, since it deletes what they hold ([[cire-plus-ones#The reply]]).
- The change log counts the no once, as a change of status ([[cire-rsvp-changes]]).

## Consent

**One tick covers dietary needs, meals and every answer.** `@cire/dietary` (`cire/dietary/src/attestation.ts`) holds the four wordings that say so, each with its own version: the guest's, the household's for a plus-one, and the organiser's for a guest and for a plus-one. Dietary needs and answers are stored only under these four (`consentCoversAnswers`).

- **A save names the wording it showed, and any other than the current one is refused with 422, writing nothing.** A member's is `consentVersion`, one for the whole save; a plus-one's and an organiser's is `dietaryAttestation` on the reply. A reply that brings no dietary need and no answer needs no version. A no drops the dietary needs sent with it, so it needs one only to carry a household answer.
- **Each refusal carries a code its page has words for.** They ask for a reload, except the portal's for `consent_required`, which ask the host to confirm that the guest, or the plus-one, consented, and point at the box. A member's dietary needs under an old version answer `consent_required`. A save that names no `consentVersion` comes from a page older than the field, whose only words for a 422 that ask for a reload are those for `plus_one_dietary_unavailable`, so it gets that code. The page keeps what was typed until it is reloaded.
- **A reply stored under an older wording stays as it is**: its version, its dietary needs, and where they show, the RSVPs table and `catering.csv` among them. It covers no answer. The writer's own tick on the current wording, over dietary needs or an answer, replaces it; an organiser's over a guest's or household's goes beside it ([[#Two records on one reply]]). What each older version said is in [[data-map#The older RSVP consent wordings]].
- A household answer needs the tick of a **member's** reply, never only the plus-one's.
- **One test decides whether a reply's records cover answers**: the first record's version must be the one its own writer (`consent_source`) ticks for that person, a guest or a plus-one, or the version of a host's record beside it the one an organiser ticks. Every writer and every reader asks it (`consentCovers`, the SQL twin of `consentCoversAnswers`).
- A reply that keeps an answer keeps its consent records while either covers it, even when a later save ticks nothing. A no is no different ([[#A no removes the answers]]).
- **A tick on the wording that names answers stamps the reply it is on**, a member's or a plus-one's, over answers the save does not change. So a household's fresh tick replaces a record an organiser made and drops one beside its own. An organiser's tick never replaces the household's ([[#Two records on one reply]]).
- **The invite's box opens ticked only on a record of the words it shows**: `consentCurrent`, on each reply of the claim and of a save, is true only for a record made by that box's own writer under the version that names answers, with no host's record beside it (`isConsentCurrent` in `cire/api/src/services/rsvp.ts`). A host's record there means that part of what the box covers rests on the host's word.
- **The records go with the last thing they stood for, together.** Clearing the last answer from a reply with no dietary needs drops both, and clearing a household answer does so for each of the household's replies to that event, in the save or not (`dropSpentConsent`). An answer neither covers does not keep them there.
- A household that renames its plus-one to another name clears that person's answers and dietary needs. The same name sent again clears nothing. The organiser's name correction keeps both. Both writes say what they did, in `dietaryCleared` and `answersCleared`.

### Two records on one reply

A host may add a dietary need or an answer to a reply that holds the guest's or household's own consent. Both records are then kept, so the couple can show what the guest agreed to themselves and what a host said they agreed to (owner decision, 2026-12-24).

| Record | Columns on `rsvps` | Made by |
|---|---|---|
| The first | `dietary_consent_at`, `dietary_consent_version`, `consent_source`, `dietary_attested_by_osn_profile_id` | Whoever ticked first |
| A host's, beside it | `host_attested_at`, `host_attested_version`, `host_attested_by_osn_profile_id` (migration `20261224010629_rsvp_host_attestation`) | The last host to tick over a first record the guest or household made |

| The tick | The first record | The host's beside it |
|---|---|---|
| A host's, over a first record the guest or household made | Stays as it is | Is this tick, in place of an earlier host's |
| A host's, with no first record or one a host made | Is this tick | None |
| The guest's or household's, on the wording that names answers | Is this tick | Goes |

- **Both ways a host saves follow one rule** (`hostTickSet` in `cire/api/src/services/rsvp-answers.ts`), with dietary needs or without.
- **A reply's data is covered when either record covers it.** Neither says which value it was ticked for.
- **They stay or go together**: both while either stands for something the reply still holds, neither once nothing is left.
- **A host's record stands only beside a first one.** Every save keeps this, a plus-one's rename clears both, and the daily run clears a host's record left alone.
- **What the couple is told is one source.** `consentSource`, in the table's view, the read of one reply and the answer to a save, is `organiser_attested` while a host's record stands beside the first (`restsOnWordOf`), so the badge says **Host-entered** and the CSV's **Recorded By** says **Organiser**. The column `consent_source` still names who made the first record.

## The form on the invite

`RsvpPanel` asks the questions inside the event sheet ([[cire-invite-designs#The event sheet]]), in both design packs. `rsvp-answers.ts` holds the rules for what is shown and whom the tick covers, and `rsvp-save.ts` those for what a save sends and what it is compared with, all as plain functions over one value, `AnswerForm`. `RsvpPanel.tsx` keeps the state, and `RsvpQuestions.tsx` draws what those functions return.

**The form holds only what the guest changed.** Everything else it shows is read from the page's copy of what is on file, as that copy changes. So a fresh copy reaches each part the guest left alone and keeps what they typed. Typing a value back to what is on file is no change.

### What is asked, and of whom

- **A guest who is coming is asked every person question**, under their dietary requirements. A guest who is not coming, or has not answered, is asked nothing.
- **The household is asked its questions once**, in a group headed "For your household" after the last guest. They open once someone is coming and a member the couple invited has answered, since the API takes such an answer only beside that member's reply.
- **Nothing is required.** Each question says "Optional" and takes a "Clear" once it holds an answer. A save with no question answered goes through.
- **Yes or no is two radios, a choice or a meal one radio per option, text one field.** A question with no option left to choose is not asked.

### Answers on file

| The answer on file | The form shows |
|---|---|
| To a question still asked | The control, holding the answer |
| A choice the couple took off | "Fish is no longer on offer. Please choose again.", and no choice chosen. Left alone, the old choice stays on file. Once the guest chooses or clears, the line goes from sight and keeps its room until the save |
| To a question no longer asked | The question and the answer in words, with Clear and then Undo |
| The household's, while nobody is coming yet | The same: words, Clear and Undo |

- **A no says what it removes** before it is saved: "Saving this reply removes Bo's meal choice and answers." The household's line follows the API's own test ([[#A no removes the answers]]), through `nobodyMayCome`.
- **A question the page cannot read is left out, and never costs the guest the invite.** `readQuestions` and `readAnswers` keep only what is well formed and of a kind this build knows.

### The one tick

One box covers dietary needs, meals and answers for everyone with something to be stored. It names them, in the words of `GUEST_RSVP_CONSENT`, with `PLUS_ONE_RSVP_ATTESTATION`'s short second sentence for the plus-ones. A box that covers plus-ones alone shows the attestation's whole sentence.

- **A tick made here belongs to the people it named.** It stands for whatever they go on to change. When somebody who needs one joins them, the box unticks. It never ticks itself again.
- **A tick that came from a record stands for what is on file, and nothing new.** It drops at the first value given or changed for a person it covers, dietary requirements included. A clear is not a new value.
- **It opens ticked only when every person it names has a current record** (`consentCurrent`) and nothing new is held for them.
- **No save leaves with something held and the box unticked.** The form stays open and says whom the tick is for, in the action bar above Save ([[cire-invite-designs#The event sheet]]).
- **What the save removes asks for no tick**: a no, or an answer cleared. Nor does a household answer the guest left as it was.
- A household answer given or changed here needs one member's agreement: the member answering, else one the box already names, else the first who is coming, else the first who has answered.

### What a save sends

- **Only the replies the guest touched**: a changed status, dietary requirements or answer, or a tick that newly covers the person. Another device may have changed every other reply, so none of them is sent.
- **Within a reply, only the answers given, changed or cleared here.** The reply itself is stored whole, so it carries `unchanged` for each part the guest left alone ([[#The guest's answers]]).
- A household answer given or changed here brings the reply of the member whose agreement it needs ([[#The one tick]]). One only cleared goes with any reply already sent, or brings one.
- An answer to a question no longer asked is only ever cleared. Below Gold the claim carries no questions, so only clears go.
- A plus-one's reply always carries the name on the page ([[cire-plus-ones#The reply]]).
- **Save with nothing changed writes nothing.** The page reads the invite again and compares. If what is on file is what was on show, the form says "Saved" and closes, as any save does. If not, it stays open and says what changed.

### When the page is behind

After every save the form compares the replies and answers that came back with what it had on show. If anything differs, the sheet stays open, shows what is on file, and says so above Save in one sentence for each person and thing: "Bo's reply was changed to Attending while this page was open. Please check it." A household answer that went because nobody is coming says that, and does not ask for it again.

| What happened | What the form does |
|---|---|
| A part left alone was changed elsewhere (409 `reply_changed`) | Reads the invite again, keeps what was typed, says what moved and asks for a second save |
| The couple changed a question (409 `question_changed`) | The same, with the new questions under the open form |
| An answer no longer fits (422 `answer_invalid`) | The same. If nothing left alone has moved, it asks for a reload |
| The save's outcome is not known: no response within 30 seconds, a 5xx, or a 200 that does not hold the replies sent | Reads the invite once. If everything sent is on file, the save counts as landed. If not, it keeps what was typed and says the save did not go through. If that read fails as well, a 200 counts as landed and the rest do not. It never sends the save again by itself |
| The sheet was closed during a save | The save goes on, and the page takes its replies and answers. A toast says how it ended, in the words the open form would use, and a landed one is said aloud as any other is ([[rsvp-dwell-and-saved-announcement]]). A household that has signed out meanwhile is shown and told nothing |
| A save brought answers that do not fit the questions the page has | Reads the invite again, once for each such answer |

The re-read goes through the session the page already holds (`createInviteSync` in `claim-session.ts`), so it spends no claim.

- **It takes the questions, the answers and the replies, statuses included.** Who is answering, who is in the household and the events keep what the page had.
- **A plus-one's data is taken only under the name the page shows.** Anyone else there was given theirs under another name, so the page keeps its own copy.
- **A newer read stops an older one**, and each ends after 8 seconds. A read is dropped when a save, a plus-one's change or a sign-out happened meanwhile.
- **Saves from one page go one at a time**, so an older one never lands over a newer one.

A plus-one renamed while their form is open drops what was typed and ticked for them there; the tick still stands for the others it named.

### After RSVPs close

The form shows what is on file in words, with no control and no Clear. One line in the box's place says what is shared and whom to ask ([[cire-rsvp-deadline]]). Answers the couple cannot see carry a note instead: those behind a maybe, and the household's while nobody is coming.

The host preview asks the same questions and sends nothing.

## What the couple reads

Every reader the couple has asks the same two questions in SQL (`personAnswerShows`, `householdAnswerShows` in `cire/api/src/services/rsvp-answers.ts`):

- **A person answer shows** only while that guest's reply is `attending` and holds consent that covers answers ([[#Consent]]).
- **A household answer shows** only while an invited member attends and a reply of a member who is not a plus-one holds consent that covers answers.

The answers behind a maybe stay in the database, and the couple sees them again once the guest attends. Until then no reader of theirs prints them, and the read of one reply names the kinds kept (`hidden`, [[#The read]]). The Questions page counts them in two places: a question's number of answers includes them, and a choice only they chose is marked as taken, without a number, since its words are locked. So where few answers are hidden, the couple can work out that a hidden one took that choice. A no leaves none ([[#A no removes the answers]]). The host's own preview household, a household whose invite was withdrawn, and another wedding's guests are in no reader; for a withdrawn household the read of one reply names the kinds and shows no answer.

`GET …/rsvp-answers?event=` returns the answers and, when the event asks a live meal question, its buckets. Every attending guest is in one:

| Bucket | Holds |
|---|---|
| `confirmed` | Each live dish, with how many guests chose it |
| `needsReview` | Guests whose dish the couple has taken off the menu, by name |
| `noChoice` | Guests who have not chosen, or whose reply holds no consent that covers answers, by name |

### The page that shows them

The Answers tab of Guests (`cire/host/src/components/AnswersView.tsx`), at `#/w/<weddingId>/guests/answers/<eventId>`. An owner, editor or viewer reads it, at any tier. It takes its event from the same strip as RSVPs and Questions, and moving between the three keeps the event.

- **The meal comes first**: each live dish with its count and who chose it, then who must choose again and who has not chosen. Together they add up to the guests coming. Every other question follows in the couple's order, and retired ones with an answer come last, in a group of their own.
- **It reads the questions and the answers in two requests**, side by side. A change between the two leaves an answer to a question or a choice the other does not hold, so it reads both once more; when they still differ it shows what it has and says that answers are changing.
- **An editor of a Gold wedding opens a waiting guest's reply in place**, from "Edit reply". The person keeps their place in the list until the form closes, whatever a newer read says, and the counts are read again after a save. The saved reply is folded into the replies the portal shares (`applySavedReply`), which are read again only when it cannot be. The form closes when the host loses the right to edit.
- **The search matches names and households and never changes a count.**
- **An owner downloads the three files below from one menu.** It says that a file holds every event, and that the first two stop at 4,000 rows.
- Coming back to the tab reads the event again once the last read is old enough (`RETURN_FRESH_MS`). A 403 or 404 takes every answer off the screen and drops the shared replies, and no read already out may put one back; `event_not_found` clears that event alone. When the portal drops them first, or a reply is refused with 403 or a 404 that names no guest or event, the page reads the event again.

### The files

Owners only, at any tier, so a couple who leaves Gold can still take their answers away. Each spends one of the shared ten exports a minute ([[cire-development#CSV exports]]) and is cut at 4,000 rows, with a log line when the cut bites.

| File | One row per |
|---|---|
| `rsvp-answers.csv` | Answer, live questions first. A retired option prints as "Fish (removed)" |
| `catering.csv` | Attending guest and event: table, meal, dietary needs |
| `catering-totals.csv` | Event and count: attending, each dish, each dish to review, no choice |
| `seating.csv` | Seat, with Meal, Dietary and Dietary Notes after RSVP ([[cire-seating]]) |

- **Meal** is blank at an event that asks no meal and for a guest not attending, and `No choice` for an attending guest who has not picked.
- **Dietary** holds the picks and **Dietary Notes** the guest's own words. Both are blank without a consent record. The check is in the query, so the Worker never holds a need it may not print.
- A plus-one's row follows the guest who brought them.
- **The wedding download holds the first three too**, the answers as `rsvp-question-answers.csv`, since `questions.csv` there is the invite's FAQ.

## Leaving Gold

Nothing is deleted. Guests stop seeing the questions and keep their own answers, which they can clear and cannot change. The organiser's question writes answer 402, as does an answer they give for a guest, and the couple still reads and exports what they have. `grant-tier.ts --lower` refuses a wedding that holds answers unless the operator passes `--allow-answers` ([[cire-entitlements#Changing a wedding's tier by hand]]).

## Retention and deletion

A no takes its answers and dietary needs at once, and the daily run clears any a no still holds ([[#A no removes the answers]]). The rest goes with the guest data: the daily sweep deletes both tables before the replies, one year after the wedding's last event ([[retention]]). Deleting a guest, a household, an event or the wedding takes them by cascade. The questions are the couple's own content and stay with the wedding. Every change to an answer counts as `reply_edited` in the RSVP change log, which stores no answer ([[cire-rsvp-changes]]).

## Observability

| Metric | Attributes |
|---|---|
| `cire.rsvp.answer.saved` | `kind`, `writer` |
| `cire.rsvp_question.changed` | `action`, `kind` |
| `cire.rsvp_question.refused` | `reason` |
| `cire.rsvp.blocked` | `reason` holds `answer_invalid`, `question_changed`, `consent_required`, `reply_changed` and `too_many_answers` beside the replies' own |

Spans: `cire.rsvp_question.*` (one per write and the list), `cire.maintenance.sweepDeclinedDietary`, `cire.organiser-rsvp.read` and `.record`, `cire.rsvp.answers.validate`, `cire.rsvp.answers.loss`, `cire.rsvp-answers.view`, `cire.rsvp-export.answersCsv`, `cire.catering.csv`, `cire.catering.totalsCsv`. No log line, span or metric carries a prompt, a label, an answer or a name, and the logger redacts `textValue` and `text_value` by key. An organiser's refused save logs a fixed line: `organiser rsvp: the reply changed since it was read` at warning, `organiser rsvp: a removal was not confirmed` at info, being a question and no fault.

## Where it lives

| Concern | Where |
|---|---|
| Limits and text rules | `cire/dietary/src/questions.ts` |
| Consent wordings and versions | `cire/dietary/src/attestation.ts` |
| What a save leaves in the consent records | `consentSet` in `cire/api/src/services/rsvp.ts`, `hostTickSet` and `dropSpentConsent` in `cire/api/src/services/rsvp-answers.ts` |
| Question routes and service | `cire/api/src/routes/rsvp-questions.ts`, `cire/api/src/services/rsvp-questions.ts` |
| Answer checks, writes and the visibility rule | `cire/api/src/services/rsvp-answers.ts` |
| The answers read and file | `cire/api/src/services/rsvp-answers-view.ts` |
| One reply for an organiser: the read, the save and their refusals | `cire/api/src/routes/organiser-rsvp.ts`, `cire/api/src/services/organiser-rsvp.ts` |
| What a save would delete, and the test inside its write | `cire/api/src/services/reply-basis.ts` |
| The key and hash behind `basis` | `cire/api/src/lib/rsvp-basis.ts` |
| What the invite's form shows, and whom its tick covers | `cire/invites/src/components/rsvp-answers.ts` |
| What a save sends, and what it is compared with | `cire/invites/src/components/rsvp-save.ts` |
| The form and its controls | `cire/invites/src/components/RsvpPanel.tsx`, `cire/invites/src/components/RsvpQuestions.tsx` |
| Reading the invite again | `cire/invites/src/components/claim-session.ts` |
| The page that writes the questions | `cire/host/src/components/QuestionsView.tsx`, with `QuestionForm.tsx` for a new one and `QuestionEditor.tsx` for a change |
| Its requests and the words of each refusal | `cire/host/src/lib/rsvp-questions-api.ts` |
| Its lists, and the order of reads and writes | `cire/host/src/lib/question-lists.ts` |
| The form a host records a reply in | `cire/host/src/components/RecordReplyForm.tsx`, `cire/host/src/lib/record-reply.ts`, `cire/host/src/lib/reply-editor.ts` |
| The page that shows the answers | `cire/host/src/components/AnswersView.tsx`, with `AnswerReply.tsx` for the reply opened in it |
| Its request, and how questions and answers become sections | `cire/host/src/lib/rsvp-answers-api.ts`, `cire/host/src/lib/answer-sections.ts` |
| Catering files | `cire/api/src/services/catering-export.ts` |
| Meal and dietary cells, guest order | `cire/api/src/services/meal-choices.ts` |
| End-to-end proof | `tools/e2e/tests/flows/cire-seating.flow.ts`, which writes the questions on the portal's page, answers them on the invite as a guest, reads the answers as the couple, and records a meal and then a no for a guest as a host. It leaves its files in `e2e-artifacts/cire-rsvp-questions/` and its shots in `e2e-artifacts/screenshots/cire-rsvp-questions/` |
