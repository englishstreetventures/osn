# Cire onboarding, phase 4: WithJoy files

**Goal:** a couple uploads WithJoy's import template or its "Export All Guests" file to the Guests import as it is, sees what will come across and what will not, and gets their households and guests. A later file updates the same guests and undoes nothing the couple did in Cire.

**Spec:** `docs/superpowers/specs/2026-12-22-cire-wedding-onboarding-design.md`, Part 2, Guests. **Issue:** #1289. Its three comments of 2026-11-23 correct its body, and the owner's decisions of 2026-12-28 (issuecomment-8153535700) and 2026-12-29 (issuecomment-8154041425) win over both. **Branch:** `feat/cire-withjoy-import`, base `origin/main` a0b6b31ba or later. **After this:** phase 5, the Guests setup (#1309), opens the same upload and preview.

## Global Constraints

- Headers match without regard to case or the ` (Optional)` suffix.
- A `Party` is a household. In the template, guests with none who share a `Name on Envelope` are one. Any other guest with no `Party` is a household of one.
- `ID` maps to `guests.external_id`, so a second import updates.
- Only `RSVP` and `RSVP / <event>` columns are events. Replies, contact details, tags and question answers are not imported, and the preview says so.
- No real guest data in a fixture, an issue or a pull request. Every name, address and ID in a test is made up.
- An event the wedding does not have is reported, never dropped in silence.
- What the file holds and Cire does not import is never stored: not in D1, not in R2, not in a log.
- When it is not certain that a guest in the file and a guest in Cire are one person, the preview asks. Nobody gets another person's reply or invite code, or joins a household, on a guess.
- A Cire guests sheet reads as it does today, except for the same-name households in Task 3.
- No migration, no new route, no new dependency, no new organiser sign-in in the E2E suite.

## Decided

By the owner:

- 2026-11-23: both the template and the export ship.
- 2026-12-28, who is invited: "Main: all, others: replied (Recommended)". The couple picks which Cire event is the main one, and everyone in the file is invited to it. For a side event only guests who replied, yes or no, are invited, and the preview says how many had no reply.
- 2026-12-28, a household's name: "their surnames is good, you shouldn't need to specify for two separate Smith families because that's only a welcome family and that would instantly let the guests know that there's another Smith family based on the behaviour." Two Smith households are both "Smith".
- 2026-12-28, a second upload: "Keep Cire's changes (Recommended)". Guests' names are updated and new guests added. Household names, nicknames and invitations set in Cire stay. Imported households missing from the file are deleted only after the tick that Cire's own sheets need today.
- 2026-12-29, a second upload's invitations: "Only invite new guests (Recommended)". The file invites guests who are new to Cire and guests who are invited to nothing yet. The preview names a guest the file has at an event they are not invited to in Cire.
- 2026-12-29, a guest who is with other people in WithJoy than in Cire: "flag it and ask the user to move them or keep them where they are".
- 2026-12-29, a shared envelope name: "Only in the template (Recommended)".

By this plan; each can be undone:

1. **The file is translated into a Cire guests sheet, and only the translation is stored.** Emails, phone numbers, addresses, tags and answers never reach R2.
2. **The change's stored summary says the sheet came from WithJoy** (`sheet: "withjoy"`), written by the server beside `matchByName`. No column or body field can claim it.
3. **One step before the diff works out who each guest is.** It gives each household and guest the id of its row in Cire, that row's nickname, household name and invitations, and hands the diff a sheet with ids. The diff's own matching does not change, so Cire's sheets and the editor cannot be affected, and the branch for #3121 meets few edits.
4. **Who a guest is and where they go are two questions.** *Same guest, or someone new?* has nothing selected, and Apply waits for it: both wrong answers do harm. *Keep, or move?* has Keep selected, because it changes nothing, and Apply does not wait.
5. **A moved guest keeps their row**: reply, answers, seat, email address, plus-one and linked account. That is a new ability of the diff, and a revert uses it too, or it would undo a move by deleting the guest.
6. **A household with nobody in it is never deleted by a WithJoy upload**, so one that a move empties stays, and the preview says so. Deleting it would delete its gifts. An upload that wanted it gone would also refuse to apply until the couple agreed.
7. **An ID whose first name has changed asks who it is.** The couple may have corrected a name or typed another person over the row, and the file does not say which. One wrong guess hands a reply, dietary answers and an email address to a stranger; the other deletes them. A name that matches with nothing beside it to back it up asks the same. A changed surname alone is the same guest: people marry.
8. **The picker for the main event shows for the template too.** The template has no event columns, and without the picker every guest in it would be invited to nothing.
9. **Apply does not wait for the main event.** A couple may have no events yet. A later upload adds the invitations, since those guests are invited to nothing.
10. **A reply Cire cannot read refuses the file** with its row and column: it could say "not invited". It ends in `Accept` or `Decline`, or it is blank.
11. **A guest with no first name is left out, and the preview gives the row.** A first name that is only a plus sign and a number, such as `+1`, counts as none. WithJoy's help lists a missing first name as an error in its own import, but nobody has seen how its export writes an unnamed plus-one, and one such row must not stop the whole file.
12. **A file is WithJoy's when it has all four of `First Name`, `Last Name`, `Party` and `Name on Envelope`** and none of `Family Name` and `Guest First Name`. It is an export when it has `ID`, else the template.
13. **The formula scan covers only the cells that are stored**: first name, last name and ID. A phone number starts with `+`, and it is never stored.
14. **Picks are collected and sent once**, with an Update preview button. Each preview parses the file, writes two objects and a row, and a file can ask 50 questions.
15. **A change old enough to have lost its before-image cannot be reverted onto a WithJoy sheet.** The sheet does not say what the wedding looked like. The portal already hides the button for such a change; the API answers as it does when there is no earlier import.

## What the code says today

Checked on `origin/main` a0b6b31ba.

| Claim | Where |
|---|---|
| `guests.external_id` exists and nothing writes it but a `NULL` | `cire/db/src/schema.ts:137`, `cire/api/src/services/plus-one.ts:186` |
| An upload's guests are grouped by `Family Name` and its `Family ID` is ignored; only a before-image groups by `Family ID` | `cire/api/src/services/spreadsheet.ts:917`, `:1010` |
| Cire's own download gives each household its own `Family ID` | `services/state-export.ts:336` |
| Two households of one name: the diff's map keeps the last, the second sheet row finds it taken and is created, the first is removed | `services/import.ts:803`, `:819-842` |
| The scan refuses any cell that starts with `=`, `+`, `-` or `@` once trimmed | `spreadsheet.ts:363`, `guest-event-validation.ts:28` |
| A household or guest with an id is matched by it before any name | `import.ts:819-842`, `:926-951` |
| A guest whose id is in another household is counted as unresolved and created again | `import.ts:932` |
| A matched household takes the sheet's name only when matched by id | `import.ts:826` |
| Removals are written before households are created, and deleting a household deletes its guests | `import.ts:1628-1680`, `schema.ts:130` |
| Apply parses the stored sheet again and diffs again, after checking the head | `routes/organiser-changes.ts:198-222`, `:523-560` |
| A revert with no before-image replays the earlier upload's stored sheet, and does not read its summary | `services/revert.ts:80`, `:437-444` |
| A before-image carries each guest's id, and restores with `emails: "restore"` | `services/state-export.ts:324`, `revert.ts:283-360` |
| What ties a guest to a household: `guests`, `guest_account_links` (one account once in a household), `sessions.member_guest_id`, `rsvp_changes`, `rsvps.submitted_by_guest_id` | `schema.ts:130`, `:1164`, `:1180`, `:1110`, `:1023`, `:967` |
| The invite shows who sent a reply by first name, and does not check that they share a household; the organisers' view does | `services/claim.ts:365-371`, `services/rsvp.ts:527`, `:561`; `services/rsvp-export.ts:216-219` |
| A session with no member, in a household with one guest who can be chosen, becomes that guest | `routes/claim.ts:283-291`, `services/claim.ts:243-245` |
| Other writes that end a household's access delete its sessions | `services/regenerate-code.ts:104`, `services/family-deactivate.ts:55` |
| Every apply ends by deleting a household's own answers when nobody left may come or left consent, and the warning for it counts only removals | `import.ts:1787`, `services/rsvp-answers.ts:1301-1322`, `:1358-1364` |
| Apply refuses an upload that deletes a household until the exact count is confirmed; a guest removed from a household that stays needs no tick | `routes/organiser-changes.ts:592-612`, `services/changes.ts:562-574` |
| A guest's order is their index in the sheet, and an invitation to a name the schedule does not have is skipped | `import.ts:952-988`, `:1064-1081` |
| Linking an account reads the seat, then inserts the session's household | `services/account-link.ts:228-290` |
| A batch holds at most 50 statements, and a group is never split | `cire/api/src/db/index.ts:164`, `:192` |
| Replies, answers, seats, the email log and suppressions hang on the guest alone | `schema.ts` (`rsvps`, `rsvp_answers`, `seating_assignments`, `guest_comms_log`, `email_suppressions`) |
| Gifts and a household's own answers hang on the household | `schema.ts:848`, `:889`, `:1754` |
| Deleting a link clears its mark on replies first | `services/linked-account-email.ts` (`clearViaLinkFor`), `services/account-link.ts:390` |
| The invite greets two or more guests with "Welcome, the {familyName} Family", and one by first name | `cire/invites/src/components/LoginSection.tsx:427`, `:449` |
| The preview sends `guestCreates` and `guestUpdates` whole | `routes/organiser-changes.ts:114-124`, `:410-425` |
| The preview's size cap is measured on what is stored | `routes/organiser-changes.ts:325-338` |
| `ImportPanel` is a lazy chunk | `cire/host/src/components/EditWorkspace.tsx:19` |

The branch for #3121 (session `cire-host-events-one-page-by-date`) changes 189 lines of `import.ts`, and `organiser-changes.ts`, `state-export.ts`, `checkpoint.ts`, `ImportPanel.tsx`, `cire-guest-event-editor.md` and the E2E flows. Put new code in new files. Whoever merges second carries the other's change across.

## Files

| File | What it is for |
|---|---|
| `cire/api/src/services/withjoy.ts` (new) | Knows WithJoy's file: is it one, what each column is, the translation, its half of the report |
| `cire/api/src/services/upload-match.ts` (new) | Who each guest in an upload is: `settleWithJoy`, `splitSameName`, and the pure functions under them |
| `cire/api/src/services/guest-move.ts` (new) | The statements that move guests to another household |
| `cire/api/src/services/spreadsheet.ts`, `lib/sheet-headers.ts` | `withJoy` on `parseGuestsCsv`; the two columns; two reasons; `sheetHousehold` on an upload's guest |
| `cire/api/src/schemas/import.ts` | The record fields, `GuestMove`, `externalId` on `GuestCreate` and `GuestUpdate` |
| `cire/api/src/services/changes.ts` | `mainEvent` and `answers` on an upload's body; the translation in `decodeChangeBody` |
| `cire/api/src/services/import.ts` | `settled` families, `guestMoves`, `externalId` |
| `cire/api/src/services/account-link.ts`, `rsvp-answers.ts` | A link takes its household from the guest's row; the answers warning counts moves |
| `cire/api/src/services/claim.ts`, `rsvp.ts` | The sender of a reply is shown only inside the guest's household |
| `cire/api/src/services/state-export.ts`, `revert.ts` | `Guest External ID` in a before-image; moves on restore; decision 15 |
| `cire/api/src/routes/organiser-changes.ts` | The settle step in preview and apply, the report, the size cap on the text sent |
| `cire/api/src/metrics.ts` | Two counters |
| `cire/host/src/components/WithJoyReport.tsx` (new) | The preview's WithJoy part |
| `cire/host/src/components/ImportPanel.tsx`, `ChangePreview.tsx`, `lib/import-errors.ts` | Shows it, previews again after a pick, counts moved guests, the new refusals' words, one help line |
| `tools/e2e/tests/flows/` (one flow that signs a host in already) | The flow |
| `wiki/cire/cire-guest-event-editor.md`, `wiki/compliance/data-map.md` | The format, the matching, moves, and what `external_id` holds |
| `docs/superpowers/plans/2026-12-22-cire-onboarding-phase-5-*.md` | What this phase leaves for the Guests setup |

## WithJoy's columns

Fixed, in the export's order: `Title (Optional), First Name, Last Name, Suffix (Optional), Email (Optional), Phone Number (Optional), Name on Envelope (Optional), Party (Optional), Address Line 1 (Optional), Address Line 2 (Optional), City (Optional), State/Region (Optional), Postal Code (Optional), Country (Optional), Tags (Optional), ID`. The template has the same without `Title`, `Suffix` and `ID`, and nothing after `Tags`. In the export, one column per event and per question follows.

| Column | What Cire does | Reason in the report |
|---|---|---|
| First Name, Last Name | The guest's name, trimmed | |
| Party, Name on Envelope | Who shares a household; not stored | |
| ID | `external_id`, trimmed; blank is none | |
| `RSVP` | The main event, matched by hand | `replies` |
| `RSVP / <name>` | A side event, matched to a Cire event by `normaliseName` | `replies` |
| Title, Suffix | Ignored | `titles` |
| Email, Phone Number, Address Line 1 and 2, City, State/Region, Postal Code, Country | Ignored | `contact` |
| Tags | Ignored | `tags` |
| Any other named column | Ignored | `answers` |

`RSVP / <name>` is `/^rsvp\s*\/\s*(.+)$/i` on the trimmed header. A second column with a fixed header's name is ignored as `answers`.

**A new household's name.** Its guests' last names in file order, each once (compared with `normaliseName`, blanks left out): `Silva`; `Silva & Okafor`; `Silva, Okafor & Lee`. With no last name at all, the first names the same way. If the result is over 200 characters, the first name in it alone. Two households may have the same name.

## Who is who

`settleWithJoy` runs in preview and in apply, after the parse and before the diff. A *row* is a guest in Cire, plus-ones left out unless said. A *full name* is the first and last name through `normaliseName`, and needs both. A guest's *key* is their full name, or their first name when they have no last name.

Two names are compared only when the file's guest has no ID, or the row has none, or the row's ID is nowhere in the file. Two IDs that are both in the file are two people. Each step works on the file guests and rows that the steps before it left.

Where several file guests and rows of one name pair off, the file guests go in file order, those without an ID first. They take the rows that came from an import first; hand-added rows go to the last of them. A guest the couple said is *not* a row never gets that row in any step, and the others pair off around it.

1. **By ID.** The row with the file guest's ID, when the first name agrees. When it does not, *ask*. If two rows hold one ID, the one whose first name agrees is taken, else the older; the other is not compared again. Then a file guest whose answer is `same` has the row the answer names.
2. **The same guests.** A party and a household with exactly the same keys, each as many times. Found when as many parties as households have those keys, and there are two guests or more, or every row in them came from an import. They pair off in order, file order against the households' age: they hold the same names, and the file has nothing else to tell them apart.
3. **In company.** A party and a household that share two guests or more, by ID or by key, one of them at least by ID or full name. Those guests are found. Most shared first. A guest or a row that fits two equally is left for the next steps, and what remains of that company must still share two. A name that more than 50 households hold counts only for a household the party shares something rarer with, or the work would grow with the square of the guests.
4. **By full name alone.** File guests and rows of one full name pair off, and each pair is a question: *ask*. A file guest who would be a plus-one (step 6) comes after the others.
5. **A party's household** is now the one that holds most of its guests, most first, then file order, and each household goes to one party. Then, in this order:
   - In it, a file guest and a row left with the same first name, one of each, are the same guest when one of them has no ID. Rows with the same key go first; the others wait until after the next point.
   - When what is left of a party and what is left of any household have exactly the same keys, *ask*. Without this, a guest with no last name who was put in a household of their own is deleted and made again by the next upload of the same file.
   - When one file guest and one row are left in the party's household and one of them has no ID, *ask*: a corrected first name looks like this.
6. A file guest whose full name is on a plus-one in the party's household is here already and is left out (`plusOnes`). The plus-one counts only when the guest they come with stays, and goes with that guest when they move. Of two file guests of that name, it is the one without an ID, else the last. Step 5 passes over such a guest.
7. Everyone else is new.

*Ask* is the question same guest or someone new (`identity`). `same` takes the row. `new` frees it: its ID, if it had this one, is cleared, and later steps may find it. They may also ask about the same file guest and another row. The `about` of that question carries the rows the couple has ruled out, so no question comes back; there is room for four, and then the guest is new. An answered question stays listed until another takes its place. Until the couple answers, the preview reads it as the same guest, and apply is refused.

**Where they go.**

- A guest found stays in the household they are in, unless the couple moves them.
- A party's *place* is its household, when no guest of another party stays there. Else it is a household whose staying guests are all this party's, the one with most of them, then the older, and no two parties get one. Only a guest whose `identity` is settled makes a household the party's place, but a guest with an open question still counts as staying. Else it is a new one, made only when somebody goes to it. A guest *stays* when their answer is not Move. New guests go to their party's place, and so do the guests who move. So nobody joins people the file has apart from them.
- A guest found in a household that is neither their party's nor its place is *regrouped*, and the couple is asked: keep, or move. The question says who they would join, counting the other answers, and when that is nobody, who is in the way: `Carla is still with Ana`.
- A new guest who starts without the party's guests who are in Cire already is named (`apart`).
- Hand-added guests who are not in the file are kept, and their household with them, unless the couple ticked the existing "remove hand-added" choice. An imported guest who is not in the file goes, and is named (`leaving`), tick or not.
- A household is deleted only when all its guests go this way, with the tick, as today. One that somebody moves out of is kept, and so is one that has no guests in Cire.
- When the wedding already has guests from WithJoy, the new guests are named (`added`). Cire does not remember that a couple deleted a guest, so one who is still in the file comes back, and this is where they see it.

**What they keep.** First and last name come from the file, and the ID is stored. Nickname, order in the household and invitations are the row's own. A guest invited to nothing takes the file's invitations instead. Where the file invites a guest to an event they are not invited to, they are named (`notInvited`).

**What the diff gets.** One household for each that stays or is made, with its row id and Cire name and `settled: true`, which tells the diff not to look for a name. In it, every guest who stays, hand-added ones too, with their row id, and these fields that only the server sets: `sortOrder` (their own, or after the last), `eventIds` for a guest found (ids, since two events can share a name), `externalId`, and `moved` on one the couple moves. Settling the same file with the same answers against the wedding it has just made plans no change. The one exception is a file with two guests of one full name and no ID to tell them apart: the second upload may pair them the other way round, or ask about them again.

## Moving a guest

`diffAgainstDb` plans `guestMoves: { id, firstName, familyId }[]` when a guest's id belongs to another household of the wedding and either the record says `moved` or the option `restore` is set. Only the restore of a before-image sets the option. Anywhere else such an id is handled as today: an editor save is refused as stale, and a Cire sheet's guest is created. A moved guest is in no removal list, and neither is their plus-one. The warnings read a moved guest in their new household, and `answersLoss` counts the household answers a move will delete, so the preview warns of them as it does for a removal.

`guest-move.ts` makes one group of statements, written after the households it needs and before any removal. Each statement takes all the moves as one JSON value, so the group has the same handful of statements for one guest or a thousand:

1. Drop a moved guest's account link when a seat that stays in the new household is linked to that account, or when two moved guests bring one account to it (the first by guest id keeps it). `clearViaLinkFor` goes first, as wherever a link is deleted. A seat that leaves in the same change does not count.
2. Point the other links at the new household. SQLite checks the unique index on household and account row by row, so two guests of one account who swap households collide halfway: give the moving links a value of their own in `osn_account_id` first and put the account back after, all in this batch and without reading it.
3. Delete each session whose member is a moved guest, and each session with no member in a household that a guest leaves. The next visit could make either one the guest left behind. The cost is opening the invite with the code again.
4. Point the `rsvp_changes` rows of the moved guests and their plus-ones at the new household.
5. Point the guests at the new household, with each one's plus-one, found by `plus_one_of_guest_id` when it is written.

The invite's three reads of who sent a reply (`claim.ts:365`, `rsvp.ts:527`, `:561`) also ask that the sender is in the guest's household, as `rsvp-export.ts:216` does. A reply saved while a move commits is then covered too.

Each statement checks that the guest and both households are this wedding's and not the host household. A plan with no move writes what it writes today, in the same order.

`accountLinkService.link` takes the household for its insert from the guest's row, in the statement, and fails as an unknown guest when that is not the session's household. Otherwise a link made while a move commits would stay on the old one.

**Restore.** A before-image's household is found by id, then by its `Family Code`, and never by name. Every row of a before-image has both. Today a name can take another household: with two Smith households and one deleted since, the restore gives one household's code to the other's guests. Finding by code also means that no household the restore makes wants a code that a household it deletes still holds.

What stays with the old household: its invite code, its gifts, and its own answers while somebody there may still give them. The preview says that a moved guest needs their new household's code, and that the old code still opens the old household until the couple gives it a new one.

## Not covered by the spec

- A row blank in first name, last name, party, envelope name and ID is skipped, whatever its other cells hold.
- The same ID on two rows: the file is refused at the second.
- The couple's own question or event named like a formula, or very long: shown cut to 64 characters, never stored.
- A file with 300 question columns: each reason lists at most 20 names, then a count. A list that only informs holds at most 50 names, then a count. A question is always listed, up to the sheet's own row cap.
- A main event named in the request that the schedule no longer has: treated as not picked, and the answer carries the present list.
- A side event the wedding lacks: listed as not in the schedule, with its replies counted.
- A side event matched to the event picked as the main one: left out of the side events, since everyone is invited.
- WithJoy's file and an events sheet sent together: matched to that sheet's events.
- A guest moved out of a household whose invite is turned off: the new household's invite works.
- An answer counts only for the question it was given to. Each question carries `about`, the ids of the row and its household, and the answer brings it back; when a co-host has changed either since, the answer is dropped and the question is asked again. An answer that says Move changes the household itself, so what it says of who the guest is still counts after it. The questions are worked out again from the rows at apply.
- A before-image taken by a Worker rolled back past this change, after a WithJoy import: its revert clears the IDs. The next export then finds the guests by name.

## Failures to test in isolation

One test per line, written before the code. W in `cire/api/tests/services/withjoy.test.ts`; S in `upload-match.test.ts`; M in `guest-move.test.ts`, on the in-memory database the other import tests use; R in `cire/api/tests/routes/organiser-changes-withjoy.test.ts`; D1 in `tests/db/d1-integration.test.ts`.

- W1 the template's headers and the export's are recognised in any case, with and without ` (Optional)`; a file missing one of the four, and one that also has `Family Name`, are not
- W2 guests group by Party; in the template by envelope name when Party is blank; in an export a guest with no Party is alone whatever the envelope says; a blank Party never joins a Party that shares its envelope name
- W3 names: one surname, two, three, none, over 200 characters, two households of one name kept apart
- W4 `Accept` and `Decline` at the end, in any case and spacing, both count as replied; blank does not; `Maybe` refuses the file with its own row and column number
- W5 the main event invites everyone, those who declined too; none picked invites nobody; a picked name the schedule lacks reads as none
- W6 a side event invites only those who replied and counts the rest; one the schedule lacks invites nobody and is listed; one that is the main event is not listed
- W7 every column of the export is either read or listed under its reason; long names cut; the twenty-first is a count
- W8 a phone number starting `+`, an address starting `-` and an answer starting `=` do not refuse the file; a first name, last name or ID starting with one does
- W9 a repeated ID refuses with the file's own row and column; a row with no first name is left out and its file row listed
- W10 the translated text holds no email, phone number, address, tag, answer, Party or envelope name from the file
- S1 step 1: a changed surname keeps the row; a changed first name asks, also when the surname is the same or missing; `same` keeps reply and row; `new` gives the new guest neither nickname, reply nor invite code, names the old one as leaving, and clears the ID of an old one who is hand-added and stays; two rows with one ID do not crash
- S2 step 2: the file `{John Smith, Mary Smith}`, `{John Smith}` uploaded twice plans no change; so does `{Priya, Arun}` with no surnames; two identical households pair in order; one more or one fewer asks; a lone hand-added `{John Smith}` asks and a lone imported one does not
- S3 step 3: Ben deleted and added again in WithJoy, with a new ID beside Ana's old one, keeps his row; a third guest added to a couple keeps the household; every ID in the file changed keeps every household of two
- S4 step 4: `{John Smith, Mary Smith}` asks about `{John Smith}` and about `{John Smith, Jane Smith}`, and Mary joins neither before the answer; `{John Smyth, Guest}` takes neither `{John Smith, Guest}` nor `{Ann Lee, Guest}`; with a template, `{Ana}` and `{Ben, Carla}` against `{Ana, Ben}` and `{Carla}` asks about Ben and deletes nobody
- S5 step 5: Jane's new surname in a template keeps her row beside John's; `Jon` corrected to `John` beside Mary asks, and does not split them; two guests of one first name are not matched by it; a named plus-one is not created again, from a template too
- S6 *place*: `{Ana, Ben new}` and `{Carla}` against `{Ana, Carla}` puts Ben in a new household and names him; with Carla moved, Ben joins Ana; `{Ana, Ben}`, `{Carla}`, `{Dan}` against `{Ana, Carla}`, `{Ben, Dan}` says that Ben would be alone while Carla stays; a guest added later joins the household that is only their party's
- S7 a nickname, a renamed household, an invitation added in Cire and one taken away in Cire all stay, also with two events of one name; a guest invited to nothing gets the file's invitations; the taken-away one is named in `notInvited`
- S8 the same file uploaded twice plans no change the second time, with a hand-added guest between two imported ones
- S9 a template uploaded after an export clears no ID
- S10 a regrouped guest not chosen stays; chosen, they are at their party's place; the emptied household stays and is named, also when its other guest leaves in the same upload, and the next upload neither deletes it nor asks to
- S11 5,000 guests of one name against 5,000 rows of that name settle in time that grows with the number of guests, not its square
- S12 a Cire sheet with two "Smith" households, downloaded and uploaded: nothing changes, at both fidelities; with a surname corrected on the first row of the second, that guest keeps their row; with a third "Smith" added under its own `Family ID`, a third household; with one of the two renamed or deleted in the sheet, the other keeps its own code and guests; with one existing "Smith", the sheet reads as today
- S13 every small case: weddings and files of up to three households and four guests, from three first names, two surnames and none, IDs or none, hand-added or imported, 12,000 drawn from fixed seeds, each settled with every answer. In all of them: the same file and answers again plan no change; a row changes to another first name, or is matched on a full name alone, only after `same`; two guests come to share a household only when the file has them together, they shared it already, or one was moved; and every imported guest who goes is in `leaving`
- M1 a move keeps the guest's reply, answers, seat, email address and its record, nickname, plus-one permission, plus-one and account link, and the log rows follow
- M2 a session whose member is the moved guest is gone, and so is one of the old household with no member; the session of a guest left behind stays
- M3 the account link rule: the seat already in the household keeps it; of two arriving, one does; two guests of one account who swap households both keep theirs, and so does a chain of three; marks on the dropped link's replies are cleared; a link made for a guest who has just moved is refused
- M9 after a move, neither household's invite names a guest of the other as the sender of a reply, nor does one saved as the move commits
- M10 a move that will delete the old household's answers is warned of in the preview, and one that will not is not
- M4 a guest, a target or a source of another wedding, or the host household, is not written
- M5 a revert of an import that moved a guest puts them back in place with their reply, and removes the household the import made
- M6 a revert when the old household has been deleted since makes it again, with its code, and moves the guest there; with another household of the same name in the wedding, older or made since, that one keeps its own code and guests
- M7 an editor save with a guest under another household is refused as stale
- M8 an import then its revert puts `external_id` back as it was; a before-image without the column restores none; a wedding with no IDs writes no such column
- D1 M1, M2, M3 and M9 on Miniflare, with 60 guests moved at once
- R1 the preview's plan and the apply's writes agree for the same file, main event and answers
- R2 the stored object in R2 is the translation, checked for the file's email and phone number
- R3 an upload that already has a `WithJoy ID`, `Person` or `Place` column is refused as an unmatched column; with events of those names it reads as an ordinary Cire sheet, at apply too
- R4 a Cire sheet sent with `mainEvent` or `answers` reads as one sent without them
- R5 the text sent is held to 1 MB with no `content-length`, though its translation is smaller
- R6 the preview's answer holds no WithJoy ID
- R8 an apply with an `identity` question unanswered is refused with its reason, and writes nothing; an answer whose `about` no longer fits is dropped
- R7 a revert with no before-image whose earlier import is WithJoy's is refused, and writes nothing

A viewer is refused by the route's existing test; name it in `NEW-FEAT.md` and write none. No existing test is deleted. Tests whose seeds hold no ID keep their exact before-image headers.

## The panel's states

| When | What shows | Focus | Proof |
|---|---|---|---|
| Preview answers with a WithJoy report | The report above the counts, no main event picked, Keep selected for each regrouped guest, nothing selected for an identity question | Stays on Preview, as today | dom test |
| Preview of a Cire sheet | No report; the panel as today | as today | existing tests |
| The couple changes the main event or an answer | An Update preview button, with a line saying the counts below are from before; Apply waits | Stays on what they used | dom test |
| Update preview is pressed | One request with every pick; the old preview stays, busy, until the answer replaces it | On Update preview, then on the report's heading | dom test, flow |
| A pick is changed back to what the preview shows | Update preview goes and Apply is as it was | Stays | dom test |
| An identity question has no answer | Apply waits, and says that a question is open | | dom test |
| The update fails | The error shows and the preview goes, as when Preview fails today; the picks are kept for the next Preview | On Preview | dom test |
| Another file is chosen, or Reset | The report and the picks go | as today | dom test |
| The wedding has no events | The picker is replaced by a line: add the events, then upload the file again | | dom test |
| A deletion tick or an attestation was given, then the preview is updated | Both ticks are cleared, as for any new preview | | dom test |
| Apply is refused because a co-host changed the wedding | As today; the picks are kept, and an answer the server dropped shows as open again | as today | dom test |

## Tasks

### Task 1: Read the file (`implementer`)

**Files:** `withjoy.ts`, `sheet-headers.ts`, `spreadsheet.ts`, `schemas/import.ts` (record fields), `metrics.ts`, `withjoy.test.ts`.

**Produces:**

```ts
// withjoy.ts
export type IgnoredReason = "contact" | "replies" | "tags" | "titles" | "answers";
export interface WithJoyFileReport {
  readonly kind: "template" | "export";
  readonly households: number;
  readonly guests: number;
  readonly mainEvent: string | null;                    // the Cire event's name, or none picked
  readonly eventOptions: readonly string[];             // the schedule's event names, each once
  readonly sideEvents: readonly {
    readonly name: string;                              // as WithJoy calls it, cut to 64
    readonly matched: string | null;                    // the Cire event's name
    readonly replied: number;
    readonly noReply: number;
  }[];
  readonly ignored: readonly {
    readonly why: IgnoredReason;
    readonly columns: readonly string[];                // at most 20, each cut to 64
    readonly more: number;
  }[];
  readonly unnamedRows: { readonly rows: readonly number[]; readonly more: number }; // rows of the couple's file, at most 20
}
export function translateWithJoy(
  content: string,
  events: readonly { readonly name: string }[],
  picks: { readonly mainEvent: string | null; readonly answers: ReadonlyMap<number, RowAnswer> },
): Effect.Effect<{ readonly csv: string; readonly report: WithJoyFileReport } | null, SpreadsheetParseError>;
// null: not WithJoy's file
export interface RowAnswer {
  readonly person?: "same" | "new";
  readonly place?: "keep" | "move";
  readonly about: string;                               // which question it answers
}
```

- The translated sheet: `Family ID` (`wj-1`, `wj-2` … in file order), `Family Name`, `Guest First Name`, `Guest Last Name`, one column per matched event with `x` for invited, then `WithJoy ID`, `Person` and `Place`, always the last three. One row per guest, in file order. Written with `serialiseCsv`, guard on.
- `answers` is keyed by the translated sheet's row numbers, and an answer is written in its row's `Person` and `Place` cells, with its `about`. The same text always gives the same rows, so the number the preview sent names the same guest.
- A Cire sheet must not be parsed twice: look for `name on envelope` in the text, in any case, before parsing it.
- Errors carry the row and column of the file the couple holds, and `sheet: "guests"`. New reasons on `MalformedSpreadsheetReason`: `"ID must be different on every row"`, `"RSVP must end in Accept or Decline, or be blank"`. They count in `metricImportParseRejected` once.
- `parseGuestsCsv(…, { withJoy: true })` reads the last three columns by position, groups by `Family ID`, and sets `DesiredGuest.externalId` (blank leaves it out), `sheetRow` and `answer`. Without the option nothing changes, except that an upload's guest carries its `Family ID` cell as `sheetHousehold` when it has one.
- These fields, and `DesiredFamily.settled`, are on the parser's records only. `ParsedGuest` and `ParsedFamily`, which decode an editor's body, do not change, so no body can set one.
- Counter `cire.import.guest_sheet.read` with `format: "cire" | "withjoy_template" | "withjoy_export"`. Span `cire.import.translateWithJoy`. No name, header or event in a log or an attribute.

**Check:** `bun run --cwd cire/api test tests/services/withjoy.test.ts tests/services/spreadsheet.test.ts`, `bun run --cwd cire/api typecheck`, and `bun run lint` at the root.

### Task 2: Move a guest, keep an ID (`implementer`)

**Files:** `guest-move.ts`, `import.ts`, `schemas/import.ts` (the plan), `account-link.ts`, `rsvp-answers.ts`, `claim.ts`, `rsvp.ts`, `state-export.ts`, `revert.ts`, `metrics.ts`, `guest-move.test.ts`, `d1-integration.test.ts`.

- "Moving a guest" above, with `settled` honoured in the diff: such a household and its guests are matched by id or created, never by name. `sortOrder` and `eventIds` win over the index and the names when a record has them. An id of an event the change removes is dropped.
- `externalId`: created with it; updated when it is given and differs; left alone when left out; `null` clears it.
- The before-image has `Guest External ID` as its last column, only when some guest holds an ID. Read back, a missing column is `null` for every guest: until this change nobody had one. A Worker rolled back past this change refuses a before-image that has it, on weddings that used WithJoy only; say so in the pull request.
- `GET` answers, downloads at both fidelities and the editor's rows do not show `external_id`. Check what clears or copies a guest's fields (`deletion-replay.ts`, `account-erasure.ts`, `retention.ts`) and treat the ID like the guest's name there.
- Counter `cire.guest.moved` with `via: "upload" | "revert"`, and the count of moves in the log line of an apply.

**Check:** the new tests and the existing `import*.test.ts`, `revert.test.ts`, `state-export.test.ts`, `checkpoint.test.ts`, `account-link*.test.ts` and `rsvp-answers*.test.ts`; `bun run --cwd cire/api test:d1`.

### Task 3: Who is who, and the two routes (`implementer`)

**Files:** `upload-match.ts`, `changes.ts`, `organiser-changes.ts`, `revert.ts`, `upload-match.test.ts`, `organiser-changes-withjoy.test.ts`.

**Produces:** the preview's answer gains `withJoy?: WithJoyReport`; an upload's body gains `mainEvent?: string` (non-blank, at most `MAX_CELL_LENGTH`) and `answers?: ({ row: number } & RowAnswer)[]` (whole numbers above 1, at most `MAX_ROWS`).

```ts
// upload-match.ts
export interface WithJoyReport extends WithJoyFileReport {
  readonly identity: readonly {
    readonly row: number;                 // sent back in `answers`, with `about`
    readonly about: string;
    readonly now: string;                 // the file's guest
    readonly was: string;                 // the guest in Cire
    readonly fileWith: readonly string[]; // who they are with in the file, at most 5
    readonly with: readonly string[];     // who they are with in Cire, at most 5
    readonly answer: "same" | "new" | null;
  }[];
  readonly regrouped: readonly {
    readonly row: number;
    readonly about: string;
    readonly guest: string;
    readonly with: readonly string[];
    readonly fileWith: readonly string[];
    readonly joins: readonly string[];    // who Move would put them with, given the other answers
    readonly inTheWay: readonly string[]; // when joins is empty: who stays with their party
    readonly answer: "keep" | "move";
  }[];
  readonly added: Listed<string>;         // empty when the wedding has no guest from WithJoy yet
  readonly notInvited: Listed<{ readonly guest: string; readonly events: readonly string[] }>;
  readonly leaving: Listed<string>;
  readonly apart: Listed<string>;
  readonly plusOnes: Listed<string>;
  readonly emptied: Listed<string>;
}
type Listed<T> = { readonly items: readonly T[]; readonly more: number }; // at most 50; each name cut to 64
```

- `settleWithJoy` reads the wedding's households, guests and invitations once each, then calls a pure function. These are three reads more than a Cire upload makes, for a file a couple uploads a few times. Sharing the diff's own reads would reorder them in the function #3121 is changing.
- The marker `sheet: "withjoy"` goes in the summary at preview. Apply and `revertImport` read it with a decoder that takes anything else as a Cire sheet.
- Apply refuses a change with an unanswered `identity` question: 422, reason `answers_missing`, as the email attestation does.
- `splitSameName` runs for any other guests upload, and does something only for a household name that the sheet has and two or more of the wedding's households hold. One read finds those names; the rows are read only when there is one. The sheet's household is split by its `Family ID` cells, blank ones together. Each part goes to the household its `Guest ID`s are in, else one not taken yet with exactly the same keys, else the one that shares most keys, the older not taken yet on a tie, else one not taken yet that shares most first names, so that a lone guest whose surname the sheet corrects keeps their row; parts that choose one household are joined; a part that shares none is new. In a part's household, guests are found by `Guest ID`, then full name, then first name, and given their row's id. These households are `settled`. Everything else in the sheet, its invitations and nicknames too, is read as today, and a `Guest ID` of another household is handled as today. It mends a fault that the owner's naming makes common: today a download uploaded again turns two Smith households into one, and each then sees the other's names.
- `RowAnswer` lives in `schemas/import.ts`, since the parser reads it too. In a request body `about` holds at most 200 characters.
- The report's `sideEvents` becomes a `Listed`, matched events first: a file may name thousands of them, and the preview must not send them all back. Counts and invitations still cover every one.
- `translateWithJoy` counts the sheet's format, so it runs once for each guests sheet uploaded, in `decodeChangeBody`, and not when apply or a revert reads the stored one.
- Strip `externalId` from the plan the preview sends.
- Log line of an accepted preview: add `sheet=cire|withjoy_template|withjoy_export` and the counts of each question and answer.

**Check:** the new tests and the existing `organiser-changes*.test.ts`, `changes.test.ts` and `revert.test.ts`; then `bun run --cwd cire/api test:mutation --changed`.

### Task 4: The preview (`designer`)

**Files:** `WithJoyReport.tsx`, `ImportPanel.tsx`, `ChangePreview.tsx`, `import-errors.ts`, their tests. `cire/host/DESIGN.md` governs; no new token and no new shared component. The picker is `@shared/ui`'s `Select` at the form size, and an answer its `RadioGroup`, or what `DESIGN.md` uses for a short choice in a list. No words guess a pronoun.

What it says, in this order. The words may be polished, the facts may not:

1. `From WithJoy: 86 guests in 41 households.`
2. The picker, labelled `Which event is everyone in this file invited to?`, with `Choose an event` first. Its hint: `WithJoy doesn't say who is invited, so Cire invites new guests to the one you pick.`
3. For each side event, one line: `Rehearsal: this file invites new guests who replied on WithJoy (12 replied). 74 did not reply, and the file doesn't say if they are invited.` Or: `Rehearsal isn't in your schedule. Add it under Events, then upload this file again.`
4. The questions, each only when there is one, with names:
   - Identity, another first name: `Jane Smith is John Smith in Cire. Is this the same guest?` The same name: `John Smith is with Mary Smith in this file, and with Jane Smith in Cire. Is this the same guest?` Answers: `Same guest`, `Someone new`. Under them: someone new does not get the reply or the invite of the guest in Cire. Nothing is selected. With three or more of the same-name kind, `All the same guests`.
   - Regrouped: `Ben Lee is with Carla Silva in WithJoy, and with Ana Lee in Cire.` Answers: `Keep with Ana`, `Move to Carla`. Under Move: the reply and seat go along, the guest needs the new household's invite code, and the old code still opens the old household until the couple gives it a new one. When Move joins nobody, it says so and why: `Move to a household of their own: Dan is still with Carla.` With three or more, `Keep all` and `Move all`.
5. What to know, each only when it has something to say, with names:
   - Not invited: `The file has these guests at events they aren't invited to in Cire. Tick them in the guest list if they should be.`
   - Leaving: `Not in this file, so removed with their replies.`
   - Added: `New in this file, so added: …. If you deleted someone from Cire on purpose, take them out of the file too.`
   - Apart: `In a new household, because their WithJoy household is shared with someone else in Cire.`
   - Plus-ones: `Already here as a plus-one, so not added again.`
   - Rows with no first name: `Rows 14 and 30 have no first name, so they are left out.`
   - Emptied: `Nobody is left in the Okafor household. It stays until you delete it.`
6. `What stays behind`, one line per reason with its columns: replies (guests answer on their Cire invite), contact details (Cire does not take them from this file), titles and suffixes, tags, answers to the couple's own questions.
7. `This file never takes an invitation away or changes a household's name.`

- The counts below say how many guests move.
- The help panel's guests half gains one entry: `Coming from WithJoy?` Upload WithJoy's template or its "Export All Guests" file as it is.
- Update preview sends the same text again with every pick, without reading the file again. The table above holds every state.
- The two new reasons get words in `import-errors.ts` that name WithJoy's own column.
- The total bundle budget is at its measured size: set the new figures as `wiki/conventions/bundle-size-guards.md` says.

**Check:** `bun run --cwd cire/host test:run` on the panel's tests, `typecheck`, root `lint`, the panel's browser test, and screenshots at 390 and 1280, light and dark.

### Task 5: The flow, the wiki, the changeset (`implementer`)

- The flow, in one that already signs in a host and has room under two minutes: upload a made-up export with two "Smith" parties, a guest alone, a side event the wedding has and one it lacks, and phone numbers starting `+`; see the report; pick the main event; apply; check the rows for households, IDs and invitations. Take a guest off the main event in the database. Upload a second export with a changed surname, a changed first name, one more guest and one guest regrouped; see both questions and Apply waiting; answer `Same guest` and Move; update the preview; apply; check that every kept guest has the same row and invite code, that the guest taken off is still off and is named, and that the moved guest is in the new household. Artifact: screenshots of both reports, and the checks in `results.json` as booleans and counts, never an id or a code, since two runs must match byte for byte.
- `cire-guest-event-editor.md`: a section "Files from other services", who is who, moves, the same-name split, and the `Guest External ID` column in §4. Fix line 55, which says the `Guest ID` column is `guests.externalId`; it is the row's id. `data-map.md`: a row for `guests.external_id`, and that WithJoy's file itself is not kept.
- The phase 5 outline: `mainEvent`, `answers`, the report, and what it must add for choosing an event for each side event.
- A changeset for `@cire/api`, `@cire/host` and `@tools/e2e`.

**Check:** `bun run test:e2e` for that flow, the wikilink check, and the changeset check in `AGENTS.md`.

## Done when

An organiser drops WithJoy's template or export in the Guests import and it previews, applies and reverts; the preview names every column that stays behind and why, and every event it could not match; a second export updates the same guests, asks about each one it cannot be sure of or who is grouped differently, and undoes nothing set in Cire; the flow passes with its screenshots; the wiki has the format.

## stress-plan

Three rounds, 2026-12-29: 23 findings, then 22, then 13 on the text the second round changed. The first led to three owner questions and a new design; the later two to the steps of "Who is who", its two questions, *place*, and most of "Moving a guest". S13 is there because each round of reading found another case in that section. Rejected, with the fact:

- *A household remade to receive a guest loses its printed code if a household being removed holds it.* It cannot happen once a restore finds a household by code before it makes one; the third round looked for a case and found none.
