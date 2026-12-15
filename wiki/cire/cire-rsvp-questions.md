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
last-reviewed: 2026-12-16
---
# Cire RSVP questions and meal choices

A couple may ask their guests questions with the RSVP, per event: a meal choice, a pick from a list, a yes or no, or free text. The answers ride the reply they belong to, and the couple reads them back as a list, as meal counts and as files for the caterer.

The invite asks them on its RSVP form ([[#The form on the invite]]). **The portal has no page to write one yet**, so a couple's questions reach the database through the API alone, and [[cire-rsvp-table]] shows no answer.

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
- Taking a guest off an event deletes their answers there with the invitation, by cascade. Two things have no invitation to cascade from, so every change to the guest list or the schedule ends on two statements for them, in one batch (`settleUninvited` in `cire/api/src/services/rsvp-answers.ts`): the household answers at an event nobody of the household may come to any more ([[#A no removes the answers]]) are deleted, and at an event that asks questions, an un-invited reply, or a no, with nothing left under its consent record loses the record. Both find their rows by what is stored, so a change that failed part-way is finished by the next one. The change's preview warns how many answers it deletes, leaving out those of a household whose remaining members have all said no, which the couple cannot see.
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
| `GET /rsvp-questions?event=` | The event's questions, retired ones too, with options, answer counts and how many answers chose a retired option |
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
| 422 | `consent_required` | The reply carries no tick on the wording that names answers |
| 422 | `dietary_consent_outdated` | A member's dietary-only tick over an answered reply whose consent an organiser recorded (see [[#Consent]]); the invite asks for a reload |
| 422 | `plus_one_dietary_unavailable` | The same for a plus-one's reply |
| 409 | `plus_one_changed` | The save gives or clears a plus-one's answer, ticks for them, or declines for them while they hold answers there, and `dietaryAttestedName` is not the name their row carries; or it declines for them and gives a wrong name ([[cire-plus-ones#The reply]]) |
| 400 | `too_many_answers` | The answers and their replies do not fit one D1 batch |

A refused save writes nothing, the replies included. The answers and the replies they ride commit in the save's first batch, and the insert tests the wedding's tier, the question, its `rev`, the option and the consent again inside the statement. So a couple who edits a question between the read and the write gets the same `question_changed`, not an answer to words the guest never saw. An answer sent back as it is stored is not written again, and is not refused because the couple has since changed the question or taken the dish off, so a household can still save its other replies. Sent back with a no from the guest it is about, it is refused.

An organiser recording a reply (`PUT …/guests/:guestId/rsvps/:eventId`) may send `answers` for that guest and their household, under the same rules. Giving one below Gold is 402 `payment_required`, and a dietary-only attestation over an answered reply whose consent the household recorded is 422 `dietary_attestation_outdated`.

A submit of one reply runs **6** statements without answers and **8** with a person and a household answer; each further reply adds one, and a save that clears a household answer adds one for the household's other replies. A save that holds a no runs **3** more, however many noes it holds, as long as they fit one D1 batch.

*Measured 2026-12-16 — `bun test tests/routes/rsvp.test.ts -t "runs the statements it ran before"` in `cire/api`, every statement of one `POST /api/rsvp` counted*

The organiser's route reads the answers in its guest read, so they add no read. The claim runs **8**, with questions or without.

*Measured 2026-12-15 — `recordStatements` (`cire/api/tests/test-helpers.ts`) around one `POST /api/claim` for a two-guest household, every statement of the request counted*

## A no removes the answers

**A no deletes that guest's answers at that event**, whoever records it: the household, or an organiser with a status alone or a full reply. So a guest can withdraw their answers by changing the reply. Nothing brings them back; a guest who comes after all answers again.

**The household's answers at the event go once nobody of it may come**: every member invited has said no, and no plus-one is attending. A member who is undecided or has not answered keeps them. A plus-one keeps them only by attending. The test reads the save's own replies over the stored ones. It also runs when a plus-one is removed, by the household or by an organiser's permission switch, and after a change to the guest list ([[#The shape]]).

| After | The guest's answers | The household's answers | Who sees what is left |
|---|---|---|---|
| A no | Deleted | Deleted once nobody may come | — |
| A maybe, which an organiser records (the invite does not offer it) | Kept | Kept | The household. The couple sees the household's only while someone attends |

- **A consent record left with nothing under it goes too**, on the no and on any other no of the household there. An organiser's status-only no keeps the reply's dietary needs, and the record with them.
- **The deletes commit with the no.** They are in its D1 batch (`declineStatements`), so a save refused for any reason deletes nothing. In a save too long for one batch, all its replies to an event someone declines are in one batch with that event's deletes, save the one reply per plus-one that goes first to test their name. An event with more than 47 such replies takes several, and the household's answers go with the last.
- **A no for a plus-one is checked against the name it was shown under**, since it deletes what they hold ([[cire-plus-ones#The reply]]).
- The change log counts the no once, as a change of status ([[cire-rsvp-changes]]).

## Consent

**One tick covers dietary needs, meals and every answer.** `@cire/dietary` (`cire/dietary/src/attestation.ts`) holds the four wordings that say so, each with its own version: the guest's, the household's for a plus-one, and the organiser's for a guest and for a plus-one. The older dietary-only wordings stay valid for dietary needs, but an answer is stored only under the version that names answers (`consentCoversAnswers`).

- A guest's save says which wording it showed, in `consentVersion`. Without it the tick stamps the dietary-only version.
- A household answer needs the tick of a **member's** reply, never only the plus-one's.
- **One test decides whether a reply's record covers answers**: the version must be the one its own writer (`consent_source`) ticks for that person, a guest or a plus-one. Every writer and every reader asks it (`consentCovers`, the SQL twin of `consentCoversAnswers`).
- A reply that keeps an answer keeps its consent record, even when a later save ticks nothing.
- **A tick on the wording that names answers stamps the reply it is on**, a member's or a plus-one's, over answers the save does not change. So a household's fresh tick replaces the record an organiser made.
- **The invite's box opens ticked only on a record of the words it shows**: `consentCurrent`, on each reply of the claim and of a save, is true only for a record made by that box's own writer under the version that names answers (`isConsentCurrent` in `cire/api/src/services/rsvp.ts`).
- **A dietary-only tick never takes the record from under an answer.** Over a record the same kind of writer made, the save stores the dietary needs and the record stays. Over one another kind of writer made, it is refused with 422, since keeping the record would put one person's tick under another's. A reply with no answer takes the tick as it comes.
- **The record goes with the last thing it stood for.** Clearing the last answer from a reply with no dietary needs drops the record, and clearing a household answer does so for each of the household's replies to that event, in the save or not (`dropSpentConsent`). A no does the same ([[#A no removes the answers]]).
- A household that renames its plus-one to another name clears that person's answers and dietary needs. The same name sent again clears nothing. The organiser's name correction keeps both. Both writes say what they did, in `dietaryCleared` and `answersCleared`.

## The form on the invite

`RsvpPanel` asks the questions inside the event sheet ([[cire-invite-designs#The event sheet]]), in both design packs. `rsvp-answers.ts` holds every rule below as plain functions over one value, `AnswerForm`; `RsvpPanel.tsx` keeps the state and the save, and `RsvpQuestions.tsx` draws what those functions return.

### What is asked, and of whom

- **A guest who is coming is asked every person question**, under their dietary requirements. A guest who is not coming, or has not answered, is asked nothing.
- **The household is asked its questions once**, in a group headed "For your household" after the last guest. They open once someone is coming and a member the couple invited has answered, since the API takes such an answer only beside that member's reply.
- **Nothing is required.** Each question says "Optional" and takes a "Clear" once it holds an answer. A save with no question answered goes through.
- **Yes or no is two radios, a choice or a meal one radio per option, text one field.** A question with no option left to choose is not asked.

### Answers on file

| The answer on file | The form shows |
|---|---|
| To a question still asked | The control, holding the answer |
| A choice the couple took off | "Fish is no longer on offer. Please choose again.", and no choice chosen. Left alone, the old choice stays on file |
| To a question no longer asked | The question and the answer in words, with Clear and then Undo |
| The household's, while nobody is coming yet | The same: words, Clear and Undo |

- **A no says what it removes** before it is saved: "Saving this reply removes Bo's meal choice and answers." The household's line follows the API's own test ([[#A no removes the answers]]), through `nobodyMayCome`.
- **A question the page cannot read is left out, and never costs the guest the invite.** `readQuestions` and `readAnswers` keep only what is well formed and of a kind this build knows.

### The one tick

One box covers dietary needs, meals and answers for everyone with something to be stored. It names them, in the words of `GUEST_RSVP_CONSENT`, with `PLUS_ONE_RSVP_ATTESTATION`'s short second sentence for the plus-ones. A box that covers plus-ones alone shows the attestation's whole sentence.

- **The tick belongs to the people it named.** When somebody without a current record joins them, the box unticks. It never ticks itself again.
- **It opens ticked only when every person it names has a current record** (`consentCurrent`).
- **No save leaves with something held and the box unticked.** The form stays open and says whom the tick is for.
- **What the save removes asks for no tick**: a no, or an answer cleared. Nor does a household answer the guest left as it was.
- A household answer given or changed here needs one member's agreement: the member answering, else one the box already names, else the first who is coming, else the first who has answered.

### What a save sends

- **Every answer on show for a guest who is coming, changed or not.** The API does not check an unchanged one, and one that another device removed is put back or refused, rather than lost in silence.
- A household answer goes when it was given or changed here, or when the box names a member.
- An answer to a question no longer asked is only ever cleared. Below Gold the claim carries no questions, so only clears go.
- A plus-one's no carries the name on the page, because it deletes what they hold.

### When the page is behind

- **The couple changed a question** (409 `question_changed`): the page reads the invite again through the session it already holds (`createQuestionsReread` in `claim-session.ts`), puts the new questions under the open form and keeps what was typed. The guest is asked to check and save again. Only the questions, the answers and each reply's `consentCurrent` are taken from that read; the household, its members and its replies keep what the page had. A read is dropped when a save, a plus-one's change or a sign-out happened meanwhile.
- **Another device changed an answer**: the save lands, and the form compares what came back with what it had on show. If they differ it stays open, shows what is on file and names each answer: "this answer was removed while this page was open. Please add it again."

### After RSVPs close

The form shows what is on file in words, with no control and no Clear. One line in the box's place says what is shared and whom to ask ([[cire-rsvp-deadline]]). Answers the couple cannot see carry a note instead: those behind a maybe, and the household's while nobody is coming.

The host preview asks the same questions and sends nothing.

## What the couple reads

Every reader the couple has asks the same two questions in SQL (`personAnswerShows`, `householdAnswerShows` in `cire/api/src/services/rsvp-answers.ts`):

- **A person answer shows** only while that guest's reply is `attending` and holds consent that covers answers ([[#Consent]]).
- **A household answer shows** only while an invited member attends and a reply of a member who is not a plus-one holds consent that covers answers.

The answers behind a maybe stay in the database, and the couple sees them again once the guest attends. Until then no reader of theirs prints or counts them. A no leaves none ([[#A no removes the answers]]). The host's own preview household, a household whose invite was withdrawn, and another wedding's guests are in no reader.

`GET …/rsvp-answers?event=` returns the answers and, when the event asks a live meal question, its buckets. Every attending guest is in one:

| Bucket | Holds |
|---|---|
| `confirmed` | Each live dish, with how many guests chose it |
| `needsReview` | Guests whose dish the couple has taken off the menu, by name |
| `noChoice` | Guests who have not chosen, or whose reply holds no consent that covers answers, by name |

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

The answers go with the guest data: the daily sweep deletes both tables before the replies, one year after the wedding's last event ([[retention]]). Deleting a guest, a household, an event or the wedding takes them by cascade. The questions are the couple's own content and stay with the wedding. Every change to an answer counts as `reply_edited` in the RSVP change log, which stores no answer ([[cire-rsvp-changes]]).

## Observability

| Metric | Attributes |
|---|---|
| `cire.rsvp.answer.saved` | `kind`, `writer` |
| `cire.rsvp_question.changed` | `action`, `kind` |
| `cire.rsvp_question.refused` | `reason` |
| `cire.rsvp.blocked` | `reason` holds `answer_invalid`, `question_changed`, `consent_required`, `consent_outdated` and `too_many_answers` beside the replies' own |

Spans: `cire.rsvp_question.*` (one per write and the list), `cire.rsvp.answers.validate`, `cire.rsvp.answers.loss`, `cire.rsvp-answers.view`, `cire.rsvp-export.answersCsv`, `cire.catering.csv`, `cire.catering.totalsCsv`. No log line, span or metric carries a prompt, a label, an answer or a name, and the logger redacts `textValue` and `text_value` by key.

## Where it lives

| Concern | Where |
|---|---|
| Limits and text rules | `cire/dietary/src/questions.ts` |
| Consent wordings and versions | `cire/dietary/src/attestation.ts` |
| Question routes and service | `cire/api/src/routes/rsvp-questions.ts`, `cire/api/src/services/rsvp-questions.ts` |
| Answer checks, writes and the visibility rule | `cire/api/src/services/rsvp-answers.ts` |
| The answers read and file | `cire/api/src/services/rsvp-answers-view.ts` |
| What the invite's form shows, covers and sends | `cire/invites/src/components/rsvp-answers.ts` |
| The form and its controls | `cire/invites/src/components/RsvpPanel.tsx`, `cire/invites/src/components/RsvpQuestions.tsx` |
| Reading the invite again | `cire/invites/src/components/claim-session.ts` |
| Catering files | `cire/api/src/services/catering-export.ts` |
| Meal and dietary cells, guest order | `cire/api/src/services/meal-choices.ts` |
| End-to-end proof | `tools/e2e/tests/flows/cire-seating.flow.ts`, which answers on the form as a guest and reads the answers as the couple. It leaves its files in `e2e-artifacts/cire-rsvp-questions/` and its shots in `e2e-artifacts/screenshots/cire-rsvp-questions/` |
