# Suggested checklist tasks

Date: 2026-12-24 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3014 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs one build. It builds nothing.

## Goal

The checklist offers up to three tasks that fit this wedding, each with the fact behind it. The starter checklist is the same for everyone; this notices that a wedding has a Mehndi, or that the ceremony and the reception are in different places.

It serves owners and editors of Gold and Crimson weddings, since the checklist starts at Gold.

**It comes after AI included with Cire's plans (#3019).** Nobody asks for these suggestions, so only included AI may pay for them. That build brings the credits and the switch.

## Out of scope

- Changing, ordering or completing tasks. The command box (#3018) does that.
- Suggestions anywhere but the checklist.
- Legal paperwork. Its deadlines depend on a country Cire does not hold, and the starter checklist already says to check them.
- Anything about guests, food or dietary needs.
- A look that marks what is AI: englishstreetventures/osn#3148.

## Decisions

### Owner, 2026-12-24 (#2774)

1. Cire may send event names and dates, venue names, vendor categories and whether each is booked, the wedding's month, and task titles. It never sends guests, replies, dietary needs, notes or amounts.
2. AI is off until an owner turns it on.

### Owner, 2026-12-25

3. Suggestions sit above the list: "Above the list, we should figure out a nice aesthetic for how to easily visually communicate what an AI powered feature is but we'll have to figure out how we want that visual language to look later". So this build marks the block with words alone.
4. Cire may store up to three suggestions before a host accepts one, apart from the checklist. They are deleted once added, dismissed or replaced, or when AI is turned off.
5. At most 30 sets for a wedding, ever. The rest of its credits stay for features a host asks for.

### My calls, for the owner to correct

- **A set is worked out when an owner or editor opens the checklist**, not after each change to an event. The parent note has the person whose change caused it name the call. Here it is the person who opened the checklist.
- **Our code writes the reason, not the model.** The model picks from a closed list; code checks the pick against the wedding's facts and writes the sentence.
- **A place number is sent, never an address.** To suggest transport, the model must know that two events are in different places. Code compares the addresses and sends 1, 2, 3.
- **A dismissed suggestion does not come back** for that event and kind of task, even in other words.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **When the checklist opens, if the facts changed and a day has passed (chosen)** | Nothing is spent for a wedding nobody looks at. Ten edits in an evening cost one set | The first visit after a change waits a few seconds for the block |
| After each change to an event or vendor | Ready before the visit | Spends on weddings nobody opens, and a set worked out halfway through an edit is wrong |
| Every night for every changed wedding | No wait | Spends the same way, and a change made today shows tomorrow |

Rules with no model were considered too: "two addresses, so transport" needs no AI. They cannot tell what a Mehndi, a Tea Ceremony or a Sangeet needs, and couples name events in any language. The model reads the names, and rules check what it picks.

## Design

### When a set is worked out

`GET /api/organiser/weddings/:weddingId/task-suggestions` answers what is stored and `due`, whether a new set should be asked for. It spends nothing. When `due` is true the portal calls `POST …/task-suggestions/refresh`, which works out the set and answers it. The checklist loads without waiting for either.

A set is due when all of these hold:

- AI is on, the wedding is Gold or Crimson, and the caller is an owner or editor;
- the wedding has an event or a vendor;
- the facts differ from the last set's: a SHA-256 of the events, vendor categories and month, and not of the task titles, so adding a task does not spend;
- no set has started in the last 24 hours;
- fewer than 30 have started.

`task_suggestion_runs` has one row for each wedding: `facts_hash`, `started_at` and `sets`. The refresh claims its turn with one conditional write that repeats the last three rules, before it calls the Worker. Two hosts who open the checklist together therefore pay for one set, and the other keeps what is stored. A run that fails counts as the day's try and as one of the 30, and clears `facts_hash`, so the next day tries again. A call the Worker refuses before the model runs gives back its place among the 30, but still counts as the day's try.

### What is sent

One JSON object, and nothing else about the wedding:

| Field | From | Limit |
|---|---|---|
| `month` | `weddings.wedding_month` | |
| `events[]`: `ref`, `name`, `date`, `venue`, `place` | `events` | 30 events, the earliest first; names and venues cut at 120 characters |
| `vendors[]`: `category`, `booked` | `vendors`, one row for each of the 14 categories in use | 14 |
| `tasks[]`: titles | `tasks`, open and done | 100 titles, open ones first, cut at 120 characters |
| `closed[]`: kind, `ref` or category | dismissed and added suggestions | 60 |

`ref` is `e1`, `e2` and so on, made for this call. `place` is a number: events whose address is the same, after trimming and lower-casing, share one. An event with no address has none. No id, address, time of day, vendor name, assignee, note or amount is sent.

The input limit is 13,000 bytes with the prompt and the schema counted. When a wedding is over it, code drops done titles first, then open ones from the furthest time window, and never an event.

Event names and task titles are a host's own words, and could hold an instruction to the model. The prompt marks them as data. The real guard is the next step: the most a hostile title can do is change which checked suggestion appears, and its title.

### What comes back

Up to three of:

| Field | Values |
|---|---|
| `title` | Up to 120 characters |
| `kind` | `supplier`, `travel`, `prepare`, `confirm` |
| `category` | One of the 14 vendor categories, for `supplier` and `confirm`; else null |
| `event`, `event_to` | Refs from this call, or null |

The schema's own field descriptions hold no example names. Code drops a suggestion that fails its check, and shows the rest:

| Kind | Must be true | The reason Cire writes | Usual time |
|---|---|---|---|
| `supplier` for an event | The event exists, and no vendor of that category is booked, unless the category is `other` | "You have an event called Mehndi on Friday 10 September 2027." | By category, below |
| `supplier` for the wedding | No vendor of that category is booked. Never `other` | "No photographer is booked." | By category, below |
| `travel` | Both events exist, and both have a place, and the places differ | "The Ceremony and the Reception are at different addresses." | 90 days before the earlier event |
| `prepare` | The event exists | As for a supplier's event | 30 days before the event |
| `confirm` | A vendor of that category is booked | "Your florist is booked." | 14 days before |

Suppliers' usual times, in days before: venue 365; catering, photography and videography 270; music, celebrant, florals, décor and attire 180; everything else 90. The table is one constant beside `STARTER_OFFSET_DAYS`.

Code also drops a suggestion that repeats something:

- its title matches a task's, open or done, once case, accents, spaces and punctuation are ignored;
- its key (kind, category and events) was added or dismissed before;
- a starter task already covers it, from a small table: `book-venues` covers a venue supplier and `plan-outfits` covers attire, for example.

A task that says the same in quite different words can still get through. The prompt has the titles to avoid that, and the model test below counts how often it happens.

If none is left, the block is not drawn. Three weak suggestions are worse than none.

### Dates

The model sends no date. Code counts the usual time back from the suggestion's own event, or, with no event, from the wedding's anchor day (`weddingAnchorDay`). It does this each time the suggestion is read, so a moved event moves the date.

| Case | Due date | The row says |
|---|---|---|
| The day is today or later | That day | "Due 14 March 2027" |
| The day has passed | None | "No due date. The usual time for this has passed." |
| No event and no month to count from | None | "No due date until you add an event or a wedding month." |

The task's time window comes from the usual time, since every task must have one.

### What is stored

| Table | Columns |
|---|---|
| `task_suggestions` | `id`, `wedding_id`, `title`, `kind`, `category`, `event_id`, `event_to_id`, `created_at`. At most three for a wedding |
| `task_suggestion_answers` | `wedding_id` and `key` (primary key), `answer` (`added` or `dismissed`), `answered_at` |
| `task_suggestion_runs` | `wedding_id` (primary key), `facts_hash`, `started_at`, `sets` |

All go with the wedding, by foreign key. A suggestion goes with its event. Neither the reason nor the date is stored: both are worked out from facts that may change. No table holds what was sent, or which host answered.

A new set replaces the old one in one batch, and only if AI is still on. A failed run leaves the old set in place. Turning AI off deletes the suggestions in the same batch as the switch. The answers stay, so turning it on again does not bring a dismissed one back.

### Adding and dismissing

Both routes need an owner or editor, Gold, and AI on, use the per-person limit the task routes use, and tell other open checklists to refresh (`signals.tasksChanged`).

- **Add:** `POST …/task-suggestions/:id/add` works out the date again, inserts an ordinary task (`due_source` `manual`), writes the answer and deletes the suggestion, in one batch. The insert depends on the suggestion still being there, so two hosts who press together add one task. #3014 says suggestions are added through `POST /tasks`. A route of its own is needed for that single batch, and it shares the insert.
- **Dismiss:** `POST …/task-suggestions/:id/dismiss` writes the answer and deletes the suggestion.
- **Undo:** the toast for each says "Undo" for five seconds, as deleting a task does (`lib/undo-delete.ts`). A dismissal is sent only once the toast has gone. An added task is sent at once, and undoing it calls `POST …/task-suggestions/:id/undo-add`, which deletes the task if nobody has changed it, removes the answer and puts the suggestion back.

If the suggestion is gone, both answer 404 `suggestion_gone` and the portal reads the list again.

### On the screen

A block above the add-task form, as the owner chose from working versions ([options page](https://claude.ai/artifact/UwwjS6g2yhSEH9JdN5q3w1), private to the owner):

- an `Eyebrow`, "Suggested for this wedding", over the rows, in the portal's card;
- on each row the title, the reason, the date line, then "Add" and a quiet "Dismiss", each named with its task for a screen reader;
- on a phone the buttons drop under the words.

The block grows open through `Reveal` when a set arrives. If the host is typing in the form or has a row open, it waits until they finish, so nothing moves under them. After a press, focus goes to the next row's "Add", or to the form when none is left. The words "Suggested for" are the only mark. No icon or colour says AI until the owner has chosen one.

Everything that stops a set (AI off, no credits left, a limit, the Worker down) looks the same: no block, no error, and the checklist as it is today. The AI part of Settings is where a host learns that credits have run out.

| Caller | Answer |
|---|---|
| Viewer or helper | 403 |
| Below Gold | 402, as the checklist's other routes |
| AI off for the wedding | `GET` answers an empty list. `refresh` answers 403 `ai_off_for_wedding` |
| Owner or editor | The list |

### The call

`suggest_tasks` joins the Worker's features, with `asked: false` and a fresh random `callId` each time. A failed call is not sent again. Its limits are 13,000 bytes in and 4,000 tokens out. On Sonnet 5.6 that holds US$0.07, 7 credits, until the call ends, and a usual set costs about US$0.017, 2 credits. A wedding with fewer than 7 credits left gets no new set. Thirty usual sets cost about 51 credits, a sixth of Gold's 300.

### Choosing the model

Before the feature is built, a script runs 24 made-up weddings through Haiku 5.5, Sonnet 5.6 and Opus 5.6, at low and medium effort. They cover several cultures and languages, one event and ten, no month, a wedding two weeks away, a full checklist, and titles that try to give the model orders. For each it counts:

| Measure | To pass |
|---|---|
| Suggestions that survive the checks in code | At least 80% |
| Weddings that should get a suggestion for a named event and do | At least 90% |
| Suggestions a person marks as a repeat of a task in other words | At most 5% |
| Suggestions a person marks as wrong or insulting for that event | None |
| Suggestions about food, diet or a guest | None |

The cheapest that passes is used. If none does, the prompt is changed and the test runs again, and the result goes to the owner. The weddings, the outputs and the counts are committed. At the prices above the whole test costs under US$10. It needs the provider key, which the owner adds.

The Worker's price table holds Haiku only, so the chosen model's price is added with it. On Sonnet 5.6 thinking cannot be turned off and counts towards the output limit, and an answer can stop with `schema_enforcement_failed`, which is a failed run.

### Privacy

The notice in Settings covers what is sent. `wiki/compliance/data-map.md` and `retention.md` gain the three tables, and the wedding's export gains the suggestions and answers. Event and venue names can hint at a couple's religion or origin. The notice says wedding details are sent, an owner chooses it, and the build checks the wording of the impact assessment in `wiki/compliance/dpia/cire-guest-data.md` for that point.

## Testing

End-to-end first, with a stand-in for Anthropic that answers from a script. Each flow writes a JSON result.

1. A Gold wedding with a "Mehndi" and two events at different addresses is offered a task for each, and each reason names its fact. The body the stand-in received holds the listed fields and no others: no address, guest, note, amount or vendor name.
2. A host adds one and dismisses one. After a reload, and for a second host, neither is offered again. Undo reverses each.
3. The stand-in answers an unknown event, a booked category, a repeated title, two events at one address and a title over the limit. None is shown.
4. A suggestion whose usual time has passed is added with no due date, and its row says so. Moving an event moves the date on a suggestion that waits.
5. Two hosts open the checklist at once, and the stand-in receives one call. A second visit that day sends none, and nor does a visit after the thirtieth set.
6. AI off, no credits, a daily limit and a Worker that is down each leave the checklist as it is today, with no error.
7. Turning AI off removes what was waiting.

Refusals that need their own tests: a viewer and a helper get 403 on every route, and a wedding below Gold gets 402; a suggestion's id from another wedding answers 404; a set that arrives after AI is turned off is not stored.

## Done when

The list in #3014 holds, the seven flows pass, and the model test's results are committed.

## Questions for the owner

Each has an answer the build will use unless you change it.

1. **May the place number be sent?** It says that two events are at different addresses, never what the addresses are. Recommended: yes, because the transport suggestion in #3014 needs it. If no, code alone suggests transport, in fixed words, and the model is told nothing about places.
2. **Should a dismissed suggestion stay away for ever?** Recommended: yes, for that event and kind of task. If no, it could return when the event's date or place changes.
3. **Will you read the model test's 24 made-up weddings, and the suggestions made for them, before a model is chosen?** Recommended: yes, since a person must judge what would insult a couple. If no, the session that builds this judges them, and may miss some.
