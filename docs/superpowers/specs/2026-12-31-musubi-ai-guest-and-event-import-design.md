# Guest and event import

Date: 2026-12-31 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3015 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs one build. It builds nothing.

## Goal

A couple brings the guest list they already have, whatever its columns are called, and sets up their events by typing a few lines. Both open for them to check, and nothing is saved until they accept it.

It serves owners and editors on every plan. It is the main AI feature a free wedding can use, so it has to be cheap, and it has to work when the credits are gone.

There are two features here. They share a rule: **the model reads words, and code does the rest.** For a guest list it reads the headings, never a row. For events it reads the lines, and never picks a date.

## What exists

- Guests → Edit → import takes Cire's own CSV and WithJoy's two files (englishstreetventures/osn#1289, `cire/api/src/services/withjoy.ts`). A WithJoy file is translated into a Cire sheet, matched to the guests already there, and previewed with questions. Any other heading is refused.
- `POST /changes/preview` and `/changes/apply` save every guest and event change, and `ChangeHistory` reverts it.
- `runForWedding` (`cire/api/src/services/wedding-ai.ts`, on `feat/musubi-ai-included-credits`) runs an AI feature and gives its refusals.

## Out of scope

- A guest list written as free text. It would send whatever the couple wrote about each person.
- Replies, seats, plus-one permission, addresses, phone numbers, tags. Cire's own import does not take them either.
- Making an event out of a column. A guests change has no say over the schedule.
- Changing or deleting events by description. The command box (#3018) does that.
- The first-time setups for Events (#2972) and Guests (#1309). They can place these two screens once they exist.
- A look that marks what is AI (#3148). Words alone do it here.

## Decisions

### Owner

1. For a guest list Cire sends the column headings and never a cell from any row. For events it sends the lines the host typed, and never the guest list (2026-12-24, #2774).
2. If a host may type a guest's health or dietary needs, the screen asks them not to. It is a notice only (2026-12-24, #2774).
3. AI is off for a wedding until an owner turns it on (2026-12-24, #2774).
4. "Sometimes no default is better than mistakenly allocating the wrong thing" (2026-12-23).
5. For WithJoy files: a household takes its guests' surnames; a later upload keeps what was changed in Cire, and sets invitations only for guests who are new or invited to nothing; a guest grouped differently is asked about (2026-12-28 and 29, #1289).

### My calls, for the owner to correct

- **Decision 5 holds for every spreadsheet**, not only WithJoy's. A second upload of any file then behaves one way.
- **Cire tries its own list of headings first** and asks the model only when some are left. "First name" and "Surname" cost nothing.
- **The host says which row holds the headings.** Many sheets have a title above them or no headings at all, and then the first row is a guest.
- **An email column can be matched**, since Cire's own sheet has one. Apply asks for the same tick it asks for today.
- **A draft event keeps the host's own words** for its name and venue. "Mum's" stays "Mum's" until they change it.
- **Drafts live in the browser tab** and are not stored. Leaving the page asks first.
- **A person's own AI or a loan may pay**, after the wedding's credits, because the host pressed a button.

## Approaches considered

**Guest list**

| Approach | For | Against |
|---|---|---|
| **The model matches headings; code moves rows (chosen)** | No guest reaches the provider. The host can check ten matches at a glance | A heading that says little ("Col 3") stays unmatched |
| The model reads the whole sheet | Handles any layout | Sends names, addresses and dietary needs, which decision 1 rules out |
| A longer list of headings in code, with no model | Free | Misses other languages and "Coming to church?" |

**Events**

| Approach | For | Against |
|---|---|---|
| **The model finds each part and quotes the words it came from; code checks the quote and works out the date (chosen)** | An invented value fails the check. Each empty field is a decision, not a miss | The host fills some dates by hand |
| The model returns finished dates | Fewer empty fields | It would guess which Friday, and the guess would look deliberate |

## Design: the guest list

### From file to preview

1. **Choose a file, or paste cells** copied from Excel, Numbers or Google Sheets. Commas, semicolons and tabs are all read as separators. Today's caps stand: 1 MB and 5,000 rows, and now 60 columns.
2. **A Cire or WithJoy file goes on as today.** It never reaches the steps below or the model.
3. **"Which row holds your headings?"** The first five rows are shown, and none is picked. Under them: "Cire's AI reads the headings and nothing else in your file."
4. **Match columns.** The host presses the button. The headings that will be sent are on the screen above it.
5. **The match opens**, one row for each column. The host changes any of them.
6. **The questions the matches raise** stand under it.
7. **Preview** shows what every import shows today, and the questions about guests already in Cire. Apply saves.

### Matching

Cire's own list matches the usual names for each field, ignoring case, accents and punctuation. If it matches every heading, no call is made. Otherwise every heading is sent, since each one helps to read the others, except:

- one that names a diet, an allergy or a health need, by a word list in the languages the model test covers. It is never sent;
- a row that looks like a guest's. If any cell in the chosen row holds an `@`, a date, or six digits or more, the row is refused: "Row 4 looks like a guest, not headings. Pick another row."

A row of bare names passes that check. The screen shows it before the press, and that is the guard: code cannot tell a name from a heading.

The model answers, for each heading, one of these:

| Match | Notes |
|---|---|
| Full name, first name, last name, nickname, email | Each for guest 1 to 6 of the row, so `Partner` and `Child 1` are guests 2 and 3 |
| Household | Says who belongs together. It does not name the household (decision 5) |
| Invited to one event | An event of this wedding |
| Not used | With the reason, where there is one |

Code drops a match that names an unknown column or event, and drops both of two columns matched to one field of one guest. A dropped match opens empty, marked "Pick one", and Preview waits for it. Whatever the model marks as dietary starts as Not used.

The host can match any column to anything on the list, or to Not used. The one exception is a column the word list caught: it has no menu, and says "Dietary needs aren't imported. Ask for them in the RSVP, where guests agree to share them."

Preview needs a full name or a first name for guest 1.

### The questions

Each is asked only when the file raises it. None starts with an answer, unless the table says so.

| Question | When | Answers |
|---|---|---|
| **Who shares an invitation?** | No household column | "Each row is a household" · "Guests with the same last name" · or pick a column above. The first two say how many households they make |
| **How do longer names split?** | A full name of three words or more | "First word is the first name" · "Last word is the last name" · "Keep the whole name as the first name". Three names from the file show each. Asked once for the file |
| **One guest or more?** | A name cell such as `Tom & Jess Baker` | For each cell: "Tom Baker and Jess Baker" · "One guest" · "Leave out" |
| **What does "maybe" mean?** | A value in an event's column that is neither a yes nor a no | For each value, with its count: "Invited" · "Not invited" |

The rules under them:

- A name of two words is split without asking. One word is a first name. `Baker, Tom` is read as last name first. A title such as `Dr` is left out and listed.
- A partner with no last name gets none. It is not copied from the row.
- A row with no name, or with `+1` for one, is left out and listed by its number, as in a WithJoy file. A partner cell that says `+1` makes no guest.
- A row with an empty household cell is a household of its own.
- In an event's column the usual words for yes start as Invited, and those for no as Not invited. Both are shown with their counts and can be changed. An empty cell starts as Not invited only when the column holds nothing but yes and empty cells. Otherwise it is asked about too.
- `Accepted`, `declined` and the like are replies and are asked about: a guest who declined was invited. A line says: "Cire takes who is invited, not who replied. Guests reply on their Cire invite."
- A column with more than 12 different values is probably not about an invitation. The screen says so and asks for another match.
- A wedding with no events cannot match a column to one. The screen says to add events first, and links there.

### What is sent and stored

| | |
|---|---|
| **To the model** | `headings[]`: `ref` (`c1`, `c2`, made for this call) and the heading, cut at 60 characters, at most 60. `events[]`: `ref` and name, cut at 60, at most 30. Nothing else: no row, count, file name, sheet name or wedding detail |
| **To cire-api** | The match route takes headings alone, so no code in it can send a cell. The preview route takes the whole file, as it does for WithJoy |
| **Stored** | The translation alone, as a Cire sheet, marked `sheet: "matched"` in the change's summary. No unused column, dietary ones included, reaches D1, R2 or a log |

Event names are not on the owner's list for this feature, though they are for two others. Question 1 asks. If the answer is no, `events[]` goes, the model says only "an invitation", and the host picks the event for each such column unless its heading is an event's exact name.

### Routes

- `POST /api/organiser/weddings/:weddingId/guest-columns/match` takes `{ headings }` and answers `{ matches }`, or one of `aiRefusalAnswer`'s refusals. Owner or editor, with a limiter of its own.
- `POST …/changes/preview` takes `columns` beside `guestsCsv`: the heading row, the matches and the answers. Without it, a file that is neither Cire's nor WithJoy's gets 200 with its first rows and no `changeId`, and nothing is stored. Today it gets 422. A `columns` that leaves something open gets the questions back the same way.
- Apply does not change. It reads the stored translation.

The translation goes through the matching that WithJoy's template has, which needs no guest ID.

## Design: events from a few lines

### The box

"Describe events" stands beside "Spreadsheet" on the Events page, and in its empty state. It opens a text box, up to 2,000 characters, over this line: "Cire's AI reads what you type here. Please leave out guests' names, health and dietary needs." The example in the empty box is: "Mehndi on Friday at Mum's, church at 10 on Saturday, then dinner".

The press sends the text, and nothing about the wedding or its other events.

### What comes back

Up to 12 events. Each part is a value and the exact words it came from:

| Part | Values |
|---|---|
| Name, venue, address | The host's words |
| Day | A weekday, a day, a month, a year, each or null |
| Start, end | An hour, a minute, and `am`, `pm`, `24h` or `unsaid` |
| Left over | Words that fitted nowhere |

Code looks for each quote in what the host typed, ignoring case and spacing. A part whose quote is not there is emptied. The screen lists what was left over, under "Not used".

### What is filled and what is left empty

| The host wrote | The field | Beside it |
|---|---|---|
| "12 June 2027" | Filled | |
| "12 June" or "Saturday 12 June", no year | Empty | The next 12 June, unless it falls on another weekday than the one typed |
| "Friday" | Empty | The Fridays of the wedding's month, when it has one |
| "Friday 12 June 2027", which is a Saturday | Empty | "12 June 2027 is a Saturday." |
| "12/6/2027" | Empty | 12 June 2027 · 6 December 2027 |
| "2pm", "14:00", "noon" | Filled | |
| "at 10" | Empty | 10 am · 10 pm |
| Nothing | Empty | "You didn't say when." |

So no date comes from the wedding's month. The month only decides which Fridays are offered, and the host presses one. A day that has passed is never offered. Every date and time is worked out in code.

### The drafts

All of them stand on one page, over the schedule. Each has a name, a date, a start, an end, a venue, an address and a city, and Remove. An empty field that the event needs is marked in words, "Pick a date", and not by colour alone. The city is never filled: the host picks it, and the event then takes that city's time zone, as in the event form. Until then the draft says which clock it is on.

A draft with the name of an event already in the schedule says "You already have an event called Mehndi." It is not added unless the host ticks it.

"Add 3 events" waits for a name, a date and a start in each, and names the first thing it waits for. It then saves one change, `scope: "events"`, that holds the schedule as loaded and the new events. One revert takes all of them back. If someone else changed the schedule meanwhile, the drafts stay and the page offers what the event form offers today.

## When AI cannot run

| State | Guest list | Events |
|---|---|---|
| AI off for the wedding | Every step works by hand: Cire's own list matches what it can, and the host picks the rest. An owner also reads "Cire's AI can match the rest. Turn it on in Settings." | An owner sees "Describe events", which opens on that line and a link. An editor does not see it |
| AI not offered here | By hand, with no such line | Not shown |
| `ai_used_up`, `ai_paused`, `ai_not_ready`, `ai_unavailable` | By hand, under the refusal's own words | The refusal, and the text stays in the box. Add event is beside it |

Nothing is tried again by itself. The host presses again.

## The two calls

| | `match_guest_columns` | `read_events` |
|---|---|---|
| `asked` | true | true |
| Input limit | 16,000 bytes | 10,000 bytes |
| Output limit | 3,000 tokens | 4,000 tokens |
| Held on Sonnet 5.6 | US$0.066, 7 credits | US$0.064, 7 credits |
| A usual call on Sonnet 5.6 | about 1 credit | about 1 credit |
| Held on Haiku 5.5 | US$0.0033 | US$0.0032 |

The usual figures are estimates. Ivory's 30 credits then cover more than 20 usual calls on Sonnet, though the last 6 credits cannot start one, and far more on Haiku.

Headings, event names and typed lines are a host's own words and could hold an instruction to the model. The prompt marks them as data. The guard is code: the most a hostile heading can do is change a match the host then reads.

### Choosing the model

A script puts 30 made-up heading rows and 24 made-up descriptions through Haiku 5.5 and Sonnet 5.6, at low and medium effort. They cover six languages, sheets with 3 columns and with 40, two partners' columns, dietary headings in each language, vague headings, and descriptions with every row of the table above. The right answers are written first, so code marks the whole test and the owner reads only the misses.

| Measure | To pass |
|---|---|
| Headings matched as the key says, or left empty | At least 97% |
| Headings matched wrongly | At most 1% |
| Dietary headings matched to a field | None |
| Event parts found | At least 95% |
| Event parts filled that the text does not settle, after the checks | None |

The cheapest that passes is used. The most the test can cost is US$7.38, and about US$1 is likely. It needs the provider key. Until it has run, both features are `dev-only`, as `suggest_tasks` is.

## Privacy

The AI notice covers both: "what you type or upload, and the wedding details each feature needs". `wiki/compliance/data-map.md` gains what each call sends. No table is added. Logs and metrics carry counts and outcomes, never a heading, a value, a name or a typed word.

## Testing

End-to-end first, with a stand-in for Anthropic that answers from a script. Each flow writes a JSON result.

1. A sheet headed `Name`, `Partner`, `Side`, `Coming to church?` opens with each match shown. The host changes one, settles "maybe", picks how guests group, and applies. The guests, households and invitations are right.
2. The body the stand-in received for that sheet holds the headings and the event names, and no cell of any row. A `Dietary` heading is not in it, and the preview says why the column is not used.
3. A sheet with a title row, and one with no headings whose first row holds an email address. The first works from row 2. The second sends nothing.
4. The stand-in answers an unknown column, an unknown event, and two columns for one field. Each opens empty and Preview waits.
5. "Mehndi on Friday at Mum's, church at 10 on Saturday, then dinner" opens three drafts with no date and no start. The host presses a Friday and "10 am", fills the rest, and adds all three. Change history reverts them as one.
6. The stand-in quotes words the host did not type. The field is empty.
7. With AI off, and with no credits left, the same sheet is matched by hand and applied, and the stand-in records no call.
8. The sheet of flow 1 is uploaded again after a co-host renamed a household and took an invitation away. Both changes stay.

Refusals that need their own tests: a viewer and a helper get 403 on the match route; the route refuses a heading over its limits and a row that looks like a guest's; a stored translation holds no unused column.

## Done when

The list in #3015 holds, the eight flows pass, and the model test's results are committed.

## Questions for the owner

The two screens are drawn on the [options page](https://claude.ai/artifact/AWGFc7yh4GEeejkoJpQDUo), private to the owner.

1. **May the names of the wedding's events be sent with the headings?** Recommended: yes. The owner already allows it for suggested tasks and the command box (#2774). Without them, "Coming to church?" cannot find the event called Ceremony, and the host picks it by hand.
2. **How should the match look?** Recommended: A, one row for each column of the file, so nothing in it goes unexplained. B lists Cire's fields and asks for a column for each. It is shorter for a wide sheet, but unused columns are only a line at the end.
3. **How should draft events open?** Recommended: A, all on one page, since the gaps in one are often settled by its neighbour. B opens them one at a time in the full event form.
4. **Should matching by hand work with AI off or used up?** Recommended: yes. It costs the build one more path, and no couple is then stopped by a heading. Without it, they rename their columns, as today.
5. **Excel files.** Recommended: CSV files and pasted cells now, and `.xlsx` as an issue of its own, since it needs a new library to read a file someone else made. The other choice is to read `.xlsx` from the start.
6. **Should "no" in an event's column start as Not invited?** Recommended: yes, shown with its count. The stricter choice leaves it unanswered, because in some sheets "no" is a reply.
7. **Should "church at 10" leave the time empty and offer 10 am and 10 pm?** Recommended: yes, under decision 4. The other choice fills 10 am and marks it.
