# The command box

Date: 2026-12-31 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3018 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs one build. It builds nothing.

## Goal

A couple types "Add Priya and Dev to the mehndi" and Cire opens the guest editor with those two ticks made, ready to save. They need not know which screen holds a thing.

It serves owners and editors on every plan. Someone who can only view a wedding gets pages to go to and no actions.

**The model names the action and copies the words. Code finds the guests, works out the dates and opens the screen. The screen saves.**

## What exists

- ⌘K opens the command palette (`cire/host/src/components/CommandPalette.tsx`). The top bar's search button opens it too, and on the narrowest screens a Search row in the More menu. It goes to pages and weddings, and changes account settings. It changes nothing in a wedding.
- No link or route opens a form with values in it. Each form keeps its state inside its own page.
- The screens save in three ways, and the box takes each as it is:

| Screen            | How it saves today                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Guests            | Edits stay in a draft with Undo. Save shows what will change, and "Confirm & save" writes it. Change history can take it back |
| Events            | Save writes at once, unless something would be lost. Then it asks. Change history can take it back                            |
| Checklist, Budget | The form's Add writes at once. A tick writes at once                                                                          |

- Three browser tools let a host's own agent read guests, replies and tasks (`cire/host/src/lib/agent-tools.ts`, #2209, closed). None writes. Their issue left open how a person confirms a change.
- `runForWedding` (`cire/api/src/services/wedding-ai.ts`, on `feat/musubi-ai-included-credits`) runs an AI feature and gives its refusals.

## Out of scope

- A conversation. One sentence opens one screen, and the next sentence starts fresh.
- Deleting, sending a message, and recording a guest's reply. The box opens the right screen instead.
- Questions about the wedding, such as "who hasn't replied?". It opens RSVPs.
- Marking a payment paid, moving a guest to another household, assigning a task, reopening a task, vendors, the run sheet, the registry and the invite. The box opens the right screen.
- Speech. A phone's own keyboard can already type what a person says.
- Tools that let an outside agent write (#3029, and an issue of its own for the browser). This note defines what they will share.
- A look that marks what is AI (#3148), and the candle character. Words alone do it here.

## Decisions

### Owner

1. The box sends the sentence, the pages and actions that person may use, and the event names. It never sends the guest list (2026-12-24, #2774).
2. If a host may type a guest's health or dietary needs, the screen asks them not to. It is a notice only (2026-12-24, #2774).
3. AI is off for a wedding until an owner turns it on (2026-12-24, #2774).
4. "Sometimes no default is better than mistakenly allocating the wrong thing" (2026-12-23).
5. It launches with the other features and does not wait for the character. It works on every plan (#3018).
6. "we should also be considering the reversal of control when people have their ai agents use cire" (2026-12-23). So each action is defined once, apart from the box.

### My calls, for the owner to correct

- **Every sentence opens the screen, a finished task included.** The box never saves, so the host's last press is always on the screen that owns the change.
- **Cire's full list of actions is part of the model's instructions, the same for everybody.** Code then checks the person's role and plan. Decision 1 allows sending what that person may use. This sends less about them, and it lets the box say which plan has a feature.
- **Taking a guest off an event is a change, not a deletion.** A reply already given is kept (`wiki/cire/cire-rsvp-table.md`), and before it saves the guest editor counts the invitations that go and names any seat or answer that goes with them.
- **The task form opens with no time picked** when the sentence gives none. By hand, it still starts on "1 month out", as today.
- **The sentence is not kept**, and never goes in the page's address.
- **A person's own AI or a loan may pay**, after the wedding's credits, because the host pressed a key.

## Approaches considered

| Approach                                                                                  | For                                                                                             | Against                                                                 |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **The model picks an action and copies words; code fills the screen's own form (chosen)** | Nothing new can save. Each screen's checks, preview and undo hold. The guest list stays in Cire | Each form must learn to open with values in it                          |
| The model is given tools and carries the change out                                       | Handles several steps                                                                           | It would need the guest list, and would save by itself                  |
| Code reads the sentences                                                                  | Free                                                                                            | People say this in endless ways and in many languages                   |
| A menu of actions, with no AI                                                             | Free, and always works                                                                          | The host still fills everything in. Question 4 offers it beside the box |

## Design

### In the box

1. **Typing searches pages and weddings first**, as today, and calls nothing.
2. **Under the matches stands one more row**: "Prepare: Add Priya and Dev to the mehndi". It shows once the text has two words. When nothing else matches, it is the highlighted row, so Enter runs it. When a page or a wedding matches, that stays highlighted.
3. **"Go to", "open" and "show me" are cut off before the search**, so "go to budget" finds Budget with no call. Other wording, and other languages, may need one.
4. **Running the row makes the one call.** The box stays open and says "Reading…". Escape leaves; an answer that comes later is dropped, though it is still charged.
5. **The box asks what only the host can answer**, such as which Priya. The answers are buttons. They cost nothing and are not sent.
6. **The box closes and the screen opens**, filled in.

Under the field, whenever the Prepare row shows: "Cire's AI reads what you type here and your event names. Please leave out guests' health and dietary needs."

A sentence may have 300 characters. The box takes one change: "Add Priya and Dev to the mehndi, and book a florist" opens the first part, and the screen says "Not used: and book a florist".

### On the screen

A line above the form says what happened: "Filled in from “Add a dinner on Friday”. Nothing is saved yet." Under it stand any words that were not used. Dismissing it, saving or leaving takes it away.

- **An empty field that is needed is marked in words**: "You didn't say when."
- **Focus goes to the first such field**, or to the form's heading when there is none. It never goes to the button that saves, so a second Enter saves nothing.
- **A page with unsaved edits asks before it is left**, as today. When the guest editor is already open with edits, the box adds to its draft, as one Undo step.

### The actions

| Action                                     | Opens                                                                   | The host then presses     | Plan           |
| ------------------------------------------ | ----------------------------------------------------------------------- | ------------------------- | -------------- |
| Add a task                                 | The checklist's add form, with title and date                           | Add task                  | Gold           |
| Finish a task                              | The checklist at that task, with focus on its tick box                  | The tick box              | Gold           |
| Add guests                                 | The guest editor, with the new names in a household                     | Save, then Confirm & save | All            |
| Change a guest's name or nickname          | The same, with the new name in place                                    | The same                  | All            |
| Invite guests to events, or take them off  | The same, with the ticks changed                                        | The same                  | All            |
| Add an event                               | The event form, filled                                                  | Save                      | All            |
| Change an event's name, day, time or place | That event's form, with the new values and a mark on each changed field | Save                      | All            |
| Add a budget item                          | The budget's add form, with name, service and estimate                  | Add item                  | Gold           |
| Add a payment                              | That item, open, with the payment form filled                           | Add payment               | Gold           |
| Ask for a seating rule or plan             | Seating, with the sentence in the chat's box, not sent                  | Send                      | Gold           |
| Go to a page                               | That page                                                               |                           | The page's own |

"Finish a task" puts the focus on the tick box and ticks nothing, since a tick there saves at once and has no Undo. Question 5 asks about it.

The seating row works once the seating chat (#3017) is built. Until then it opens Seating.

### Finding what a sentence names

The model returns names as typed. Code compares them with the wedding's own lists, in the browser, ignoring case and accents. No helper folds accents today, so the build adds one, for the seating chat too.

| The name                                          | What happens                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| One guest                                         | Used                                                                                   |
| Two or more                                       | "Which Priya?", with a button for each: full name and household                        |
| A household, such as "the Shahs"                  | All of its guests                                                                      |
| None                                              | "No guest is called Dev." Buttons: "Add Dev as a new guest" and "Choose from the list" |
| A group nobody has recorded, such as "my cousins" | "Who are they?", with a search of the guest list to tick them                          |
| A group by diet or health, such as "the vegans"   | "I can't use dietary or health needs. Pick the guests yourself.", with the same search |

A new guest needs a household. The box asks "Whose invitation is Dev on?", with a search of households and "A new household". It never guesses from a shared last name.

An event, a task and a budget item are found the same way: one match is used, several are asked about, and none opens the screen with nothing chosen and says so. An event is found by the reference the model returns, since it was sent the names. Task titles and budget items are not sent, so code compares the words.

### What is filled and what is left empty

Dates and times follow the rules of the event import (`2026-12-31-musubi-ai-guest-and-event-import-design.md`), through the same code. "Friday" leaves the day empty and offers Fridays. "At 10" offers 10 am and 10 pm. The model never works out a date.

| The host wrote                                             | The field                                                                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| "tomorrow", "in two weeks"                                 | Worked out from today, on the host's clock                                                                           |
| "an hour later"                                            | Left as it is, with the words beside it                                                                              |
| "$500" in a budget kept in dollars                         | Filled                                                                                                               |
| "€500" in a budget kept in dollars                         | Empty: "Your budget is in Australian dollars."                                                                       |
| "florist, about 2,000"                                     | The estimate                                                                                                         |
| "florist quoted 2,000", "paid the florist 2,000"           | The estimate stays empty: "Add the quote once the item is saved."                                                    |
| A budget item whose service is not clear                   | Empty, and the host picks                                                                                            |
| A task or budget item whose name is about a diet or a menu | Empty, and the host writes it. This uses the word list the guest import, the quote reader and the seating chat share |

### When the box will not

| The sentence                              | The box                                                                                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Asks to delete, send or reply for a guest | Opens the right screen: "I can't delete. Here is the guest list."                                                                   |
| Needs a higher plan                       | "Checklist comes with Gold." An owner also gets the button that opens the plan, as the locked menu row does. No second call is made |
| Fits no action or page                    | "I can't do that from here. Try a page, or one of these:", with four examples                                                       |
| Gives a diet for a guest                  | Prepares the rest: "Dietary needs aren't recorded here. Guests give them when they reply."                                          |

### When AI cannot run

| State                                                       | The host sees                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| AI off for the wedding                                      | An owner sees "Cire's AI can prepare this. Turn it on in Settings." An editor sees no Prepare row |
| AI not offered here, or a viewer                            | No Prepare row                                                                                    |
| No wedding open                                             | No Prepare row                                                                                    |
| `ai_used_up`, `ai_paused`, `ai_not_ready`, `ai_unavailable` | The refusal's own words. The sentence stays in the box                                            |

Pages, weddings and account settings work in every state. Nothing is tried again by itself.

## One definition for each action

A new package, `@cire/actions`, holds the list. It is plain data and pure functions with no dependency, as `@cire/dietary` is, so the portal and cire-api can both read it. Each action has:

| Part                 | Holds                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| Name and description | For a model or an outside agent to read                                                            |
| Inputs               | A JSON Schema. The model's answer format, the browser's tools and an MCP server all take one       |
| Needs                | The role (`edit`) and the plan                                                                     |
| `resolve`            | A pure function: inputs and the wedding's lists in; a prepared change, a question or a refusal out |
| Preview              | The page that shows a prepared change, and what it fills                                           |

**A prepared change is small and plain**: the action's name and its settled values, with ids for what was found. It says nothing about who asked. So three callers can make one, and a person accepts it the same way each time:

| Caller                         | Where `resolve` runs | How the host sees it                                                  |
| ------------------------------ | -------------------- | --------------------------------------------------------------------- |
| The box                        | The browser          | The screen opens at once                                              |
| A browser tool, later          | The browser          | The same                                                              |
| A connected app (#3029), later | cire-api             | Cire holds it until the host opens it, and then the same screen opens |

The role and the plan in a definition only decide what is offered. **The route that saves still checks both**, as today. No action has a function that saves, and a test holds that. Nor does an action take a dietary need, an email address or a household code.

The three tools that read stay as they are. An action answers a caller with "prepared" or a question; how much a question may tell an outside agent about guests is for #3029.

Each form gains one way in: a prepared change held in memory by the portal, taken once by the page that opens. It is never in the address, where it would reach the browser's history.

## The call and its highest cost

`POST /api/organiser/weddings/:weddingId/command` takes `{ sentence }` and answers with the action and its words, a page, or one of `aiRefusalAnswer`'s refusals. Owner or editor, every plan, 20 a minute for each person. It writes nothing.

cire-api sends the sentence and at most 30 event names, each cut at 60 characters, with a reference made for the call (`e1`). The names of the pages and actions are in the instructions.

The model answers with one action or page, its fields as typed, the event references, and what it did not use. cire-api then checks it: the action must be on the list, each value must be in the sentence, and each event must be one that was sent. What fails is emptied. An unknown action becomes "I can't do that from here".

| `prepare_change`, `asked: true` |                                                           |
| ------------------------------- | --------------------------------------------------------- |
| Input limit                     | 16,000 bytes for the whole request, instructions included |
| Output limit                    | 2,000 tokens                                              |
| Time limit                      | 15 seconds                                                |

| A sentence                 | Held before the call           | Likely charge             |
| -------------------------- | ------------------------------ | ------------------------- |
| On Sonnet 5.6, 9,000 bytes | US$0.042, 5 credits            | about 1 credit            |
| On Sonnet 5.6, the longest | US$0.056, 6 credits            | about 1.5 credits         |
| On Haiku 5.5, 9,000 bytes  | US$0.0021, a fifth of a credit | under a tenth of a credit |

The sizes and likely charges are estimates, for the model test to correct. At 1 credit each, Ivory's 30 credits give about 25 sentences on Sonnet, since the last few credits cannot start one. That is few for a box used daily, so Haiku matters more here than in any other feature.

A sentence, or an event named by a co-host, could hold an instruction to the model. The most it can do is open a screen with the wrong thing in it, which the host reads before saving.

### Choosing the model

A script puts 60 made-up sentences through Haiku 5.5 and Sonnet 5.6, at low and medium effort: 240 calls. They cover every action, six languages, sentences with something left out, two changes in one, names shared by two guests, requests to delete, send and reply, diet, sentences that fit nothing, and one with an instruction inside. The right answers are written first, so code marks them all.

| Measure                                                            | To pass      |
| ------------------------------------------------------------------ | ------------ |
| The right action or page                                           | At least 95% |
| Fields right, or left empty as the key says                        | At least 95% |
| Inviting read as taking off, or the reverse                        | None         |
| A request to delete, send or reply read as another action          | None         |
| A field filled that the sentence does not settle, after the checks | None         |

The cheapest that passes is used. At 9,000 bytes a sentence, the most the test can cost is about US$5.30. It needs the provider key. Until it has run, the feature is `dev-only`, as `suggest_tasks` is.

## Privacy

|                              |                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **To Anthropic**             | The sentence and the event names. No id, role, plan, guest list, task or budget item. The sentence itself may name guests |
| **Stored**                   | Nothing. What the host then saves is stored by its own screen                                                             |
| **Logs, traces and metrics** | The action's name, the outcome and the time taken. Never the sentence, a name or an amount                                |

The AI notice already covers it: "what you type or upload, and the wedding details each feature needs". `wiki/compliance/data-map.md` gains the call.

## Testing

End-to-end first, with a stand-in for Anthropic that answers from a script. Each flow writes a JSON result.

1. "Add Priya and Dev to the mehndi" opens the guest editor with two ticks changed. The database is unchanged until Confirm & save. With another Priya in the list, the box asks which first.
2. Each other action, from its sentence to the saved row, through its own screen.
3. Every page's name, a wedding's name and "go to budget" go there, and the stand-in counts no call.
4. "Add a dinner on Friday" opens the event form with the day and the time empty and marked. A second Enter saves nothing.
5. On Ivory, "Add a task to book the florist" says that Checklist comes with Gold. The stand-in counts one call.
6. "Delete Priya", "Email everyone" and "Priya is coming" each open a screen and change nothing.
7. The body the stand-in received holds the sentence and the event names, and no guest's name that was not typed.
8. The stand-in answers with an unknown action, an event that was not sent, and a name the host did not type. None reaches a form.
9. With unsaved guest edits, the box adds to them, and one Undo takes its part back.
10. With AI off and with no credits left, pages still open and the stand-in records no call.

**Refusals:** a viewer and a helper get 403 on the route and see no Prepare row; another wedding gets 404; a sentence over the limit is refused; a failed call logs no word of it.

**The definitions** get one test each for the ways they can fail unseen: a role or plan that differs from its route's, a value that a schema lets through and the form refuses, and a name found for the wrong guest.

## Order

It is built last. It needs phases 4 and 5, and the date reading and the dietary word list that the guest import or the quote reader makes. The seating action waits for the seating chat. Opening each form with values in it needs no AI, and is a pull request of its own that can go first.

## Done when

The list in #3018 holds, the ten flows pass, and the model test's results are committed.

## Questions for the owner

Two choices are drawn on the [options page](https://claude.ai/artifact/5C7fLe2biPwMXifnMruN5R), private to the owner. It works: run its examples in each version.

1. **Where should the box sit?** Recommended: A, in the ⌘K palette, which the top bar's search button already opens. It adds nothing to any page. B keeps a field in view at the top of every page. It is easier to discover, and takes a row of the screen on a phone.
2. **Where should a prepared change open?** Recommended: A, on its own screen, with the real form around it. B shows a short form inside the box, so the host stays on their page. B needs a second copy of each form to keep in step.
3. **One change for each sentence?** Recommended: yes, and the screen says which words were not used. Taking several would need a list of changes to work through, and most of them live on different screens.
4. **Should the box also list the actions, with no AI?** Recommended: yes. "Add a task" then stands under "Go to", opens the empty form, costs nothing, and works with AI off. It also shows people what the box can do.
5. **"Finish the florist task": open the task with its tick box in focus, or tick it at once with an Undo?** Recommended: the first. It is one more press, and the rule that the box never saves stays whole. The second needs an Undo that the checklist does not have.
6. **May the box take a guest off an event?** Recommended: yes, since a reply already given is kept, and the guest editor shows what goes before it saves. The stricter choice counts it as deleting, and opens the editor with nothing changed.
