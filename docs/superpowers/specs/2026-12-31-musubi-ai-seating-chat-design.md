# The seating chat

Date: 2026-12-31 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3017 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs two builds. It builds nothing.

## Goal

A couple says who should sit together, who should be kept apart and who belongs near something in the room. Each wish becomes a rule they can read, change and delete. Then they ask for a plan, see who would sit where, and accept it or not.

It serves owners and editors of Gold and Crimson weddings, since Seating starts at Gold. A viewer reads the rules and changes nothing.

**The model turns a sentence into a rule, and code does the rest.** Code finds the guests, picks the seats and writes every word the chat says.

## What exists

- An event has up to five seating plans. Each has its own tables, room and seats (`wiki/cire/cire-seating.md`).
- `POST /seating/plans/:planId/seats` moves up to 100 guests at once, all or none, and refuses when somebody else has moved one of them (`cire/api/src/services/seating-seats.ts`).
- The page keeps one undo history. A step can already hold several writes (`ArrangeOp`'s `batch`, `cire/host/src/lib/seating-history.ts`).
- The page suggests up to three tables for one household. Nothing seats a whole event, and nothing stores a wish.
- The chart in the browser holds every guest, household, reply, table and place that a solver needs.
- `runForWedding` (`cire/api/src/services/wedding-ai.ts`, on `feat/musubi-ai-included-credits`) runs an AI feature and gives its refusals.

## Out of scope

- Arranging the room: the chat moves guests, never tables.
- Rules about diet, health or age. A host can still pick any guests by hand.
- Saved groups, such as "uni friends", for use in several rules.
- Planning several events at once.
- Rules in a plan's version history (#3221): restoring a version brings back seats, not rules.
- A look that marks what is AI (#3148). Words alone do it here.

## Decisions

### Owner

1. The chat sends what the host typed, the current rules and the table names. It never sends the guest list, who sits where, or stored dietary needs (2026-12-24, #2774).
2. Where a host may type health or dietary needs, the screen asks them not to. It is a notice only (2026-12-24, #2774).
3. AI is off for a wedding until an owner turns it on (2026-12-24, #2774).
4. "Sometimes no default is better than mistakenly allocating the wrong thing" (2026-12-23).
5. It is a regular chat, so that a couple can go back and forth (#3017).

### My calls, for the owner to correct

- **A rule from the chat is a draft until the host presses Add.** The AI notice promises that nothing is added until it is accepted, and #3017 says that Cire saves each rule.
- **The chat's words come from code**, never from the model. So it cannot state something false about a guest, or repeat a diet.
- **The chat itself is not kept.** It lives in the browser tab. The rules are what stays.
- **A rule holds no reason.** If a host types "they had a fight", that is sent, and stored nowhere.
- **Rules never appear in the venue file, on the printed sheet or in the locked card's file.** "Keep apart" is not for a venue to read.
- **Seating by hand is never blocked by a rule.** The rule then shows "Not kept".
- **Households are kept together where possible**, without a rule, after every rule has been met.
- **A plan holds at most 60 rules**, each with at most 20 guests.

## Approaches considered

**Who picks the seats**

| Approach | For | Against |
|---|---|---|
| **The model writes rules, and code solves them (chosen)** | A "must" is checked, not hoped for. Rules last, and can be read without the chat. The guest list stays in Cire | We write a solver |
| The model seats people | No solver | It needs the guest list, which the owner ruled out, and nothing makes it keep a "must" |
| Code reads the sentences | Free | People say this in endless ways and in many languages |

**Where the solver runs**

| Approach | For | Against |
|---|---|---|
| **In the browser, in a background thread (chosen)** | The chart is already there. No processor limit, no load on our Workers, no request to wait for | A slow phone takes longer |
| In cire-api | One place for every caller | Dev allows 10 ms of processor time for a request, and production 30 seconds. See the measurement |

I timed a throwaway solver on this Mac in Node, over 100 made-up rooms of 300 guests and 40 rules that could all hold:

| Work | Time |
|---|---|
| Every rule met, households not yet tidied | median 0.5 ms, longest 7 ms |
| Households tidied as well: 26 split of about 100 | median 86 ms, longest 182 ms |
| 1,000 guests and 60 rules, tidied | median 79 ms, longest 702 ms. Two rooms of 30 had a "must" it could not meet |
| Naming two rules that clash, with the least tidying | median 223 ms, longest 270 ms |

So meeting the rules fits dev's 10 ms, and tidying the households or naming a clash does not. The solver is one module of pure functions, so cire-api can run it in production later, for the command box (#3018) or a person's own agent (#3029).

## Design

### Rules

| Kind | Reads as | How close |
|---|---|---|
| Together | "James Moss and Julie Moss sit at the same table" | The same table, or next to each other |
| Apart | "Yash Rao and Joseph Lin don't sit next to each other" | Not next to each other, or not at the same table |
| Near | "Rose Hale and Arthur Hale sit near the Top table" | Near a thing in the room, or away from it |
| At a table | "The Aziz household sits at Table 4" | That table |

- **Next to** means neighbouring chairs, going round the table. The ends of a top table do not meet. On a long table, neighbours sit on one side.
- **Next to each other, with three or more guests**, means one unbroken run of chairs. **Apart, with three or more**, means every pair.
- **Near** means at one of the closest tables to the thing: a quarter of the tables, rounded up, and never fewer than two. Choosing the rule marks those tables on the floor. **Away** means at none of them. Only tables in the same space count, once a plan has several (#3215).
- **"The front"** is the top table or the stage. With one of them in the room, the rule names it. With both, or neither, the chat asks which table or thing is the front.
- **Must or Prefer** is a switch on every rule. The model proposes it from the words: "can't", "never" and "must" give Must, and everything else gives Prefer. The host sees it on the draft before pressing Add.

A rule belongs to one plan, and copying a plan copies its rules. A plan is a version of the event, so its rules can differ too. A plan with no rules offers "Copy the rules from Plan 1"; rules about a table or a thing are left out of that copy and named.

A guest who declined or was withdrawn makes a rule wait: "Joseph Lin has declined, so this rule is waiting." A guest who leaves the event leaves the rule, and a rule with too few guests left goes. When a table or a thing is deleted, its rules stay and ask for a new place.

Each rule shows whether the seats on screen keep it: "Kept", "Not kept", or "Waiting" until its guests have seats.

A rule can be made without the chat: "Add a rule by hand" opens a form with the kind, the guests, the place and the switch. This works with AI off.

### What is stored

- `seating_rules`: id, wedding, plan, kind, closeness, must or prefer, and the table or room feature it names, if any.
- `seating_rule_guests`: rule and guest. A guest's row goes when the guest leaves the event or is erased.

Rules are deleted with their plan. Their retention is the seating plan's.

### Routes

- `GET …/seating/events/:eventId` gains the plan's rules.
- `POST`, `PATCH` and `DELETE …/seating/plans/:planId/rules` change them. Owner or editor, Gold. Each guest must be invited to the plan's event, and each table or feature must be the plan's. A change names what the page last saw, and answers 409 if it differs.
- `POST …/seating/plans/:planId/chat` takes `{ message, earlier }` and answers with drafts, or one of `aiRefusalAnswer`'s refusals. Owner or editor, Gold, with a limiter of its own. It writes nothing.

A plan's seats go through the route that exists.

### From a sentence to a rule

1. **cire-api sends** the message, up to five earlier messages from this tab, the plan's rules and its table names.
2. **The model answers** with a list of requests. Each is add, change or remove, with a kind, a closeness, Must or Prefer, the names exactly as typed, a place from a fixed list or a table, and for a change the rule's number. It also says whether the host asked for a plan, and whether part of the message was about something the chat cannot do.
3. **cire-api checks it.** A name must be in one of the messages sent, or in the rule being changed. A table or rule must be one that was sent. What fails is dropped, and the chat says that it did not understand part of the message.
4. **The browser finds the guests.** It compares names ignoring case and accents: a full name, a first name, a last name, or a household's name.

| The name matches | The chat |
|---|---|
| One guest or household | Fills it in, with the full name |
| Two or more | Asks "Which James?", with a button for each |
| None, such as "my uni friends" | Asks who they are, with a search of the guest list to tick them |
| A word about diet or health, such as "the vegans" | "I can't use dietary or health needs. Pick the guests yourself.", with the same search |

The host's answer is a press, so it costs no credits and is not sent. The rule keeps the guests and not the phrase.

A change shows the rule before and after, and a removal shows the rule, each behind its own button. One message can hold several requests. Each is a draft of its own, and "Add 3 rules" takes all that have no question left.

For anything else, such as moving the bar, the chat says: "I can only make seating rules and ask for a plan."

### Making a plan

"Show me a plan", or asking for one in the chat, runs the solver on the plan on screen.

**Whom it seats.** Guests who replied yes always. When some have not replied or said maybe, the screen asks before the first plan: "Only guests who said yes (140)" or "Everyone who hasn't said no (212)". Neither is picked. The answer holds while the tab is open. A guest who declined or was withdrawn is never seated.

**Who may move.** A seated guest named in a rule may move for that rule, and nobody else who is seated does. "Also move guests who are already seated" is a switch, and starts off. Where the seated guests are what stops a "must", the answer says so and offers that switch.

**What it aims for, in order:** every Must; the most Prefers; the fewest seated guests moved; the fewest households split; neighbouring chairs for a household. Two guests under a "together" rule are both seated or both left out.

The same chart and rules give the same plan. "Try another" gives a different one.

**What the host sees**

| Result | The screen says |
|---|---|
| A plan | "This plan seats 15 guests and moves 1", who moves from where to where, and which Prefers are not kept. Buttons: Use these seats, Try another, Cancel |
| Not enough chairs | The plan, and "6 guests have no seat: every chair is taken", with their names |
| Rules that cannot all hold | "These two rules can't both hold", with the rules, and nobody moves |
| No plan found, and no proof that none exists | "I couldn't find a plan that keeps all of these", with the rules, and nobody moves |

The two last are kept apart because they are different claims. The first is said only when code has proved it: two rules that contradict each other, a group larger than its table, or too few seats near a place. For the second, the solver takes away one "must" at a time and names the ones without which a plan appears.

The solver stops after five seconds and gives the best plan it has. A plan that breaks a "must" is never shown.

If the tables have never been arranged, "near" uses the places where Cire drew them, and the screen says so.

### Accepting it

1. Pressing "Use these seats" checks the chart again. If it has changed since the plan was made, the plan goes, and the screen offers a new one.
2. The moves go in requests of up to 100 guests, ordered so that each chair is empty by the time somebody takes it. A ring of guests who swap goes in one request. A ring of more than 100 first takes one guest off their chair.
3. All of them are one Undo step.
4. If a request is refused part way, the rest stop: "100 of 240 guests were seated. Undo takes them back." Undo then covers what was saved.

A plan for 300 guests costs about 1,500 of the 20,000 rows a wedding may write to its seating in a day (`MAX_LAYOUT_ROWS_PER_DAY`). If the day's allowance cannot hold it all, nothing is sent.

### Screens

The rules and the chat share the column beside the floor with the guest list, as two tabs: Guests and Rules. The plan is drawn on the floor before it is saved, with a thick ring on each chair that changes. The other version of each is on the options page.

On a phone the column stands above the floor, as today, and a plan scrolls into view when it opens. It works in List too, where the plan is shown as tables with names.

Under the message box: "Cire's AI reads what you type here, your rules and your table names. Please leave out guests' health and dietary needs."

The chat's log is a live region. A question moves no focus; its buttons come next in the tab order.

### When AI cannot run

The rules, the form and the plan always work. Only the message box changes:

| State | The host sees |
|---|---|
| AI off for the wedding | An owner sees "Cire's AI can turn what you type into rules. Turn it on in Settings." An editor sees no box |
| AI not offered here | No box |
| `ai_used_up`, `ai_paused`, `ai_not_ready`, `ai_unavailable` | The refusal's own words. The message stays in the box |

Nothing is tried again by itself.

## The call and its highest cost

`seating_rules`, with `asked: true`, so a person's own AI or a loan may pay after the wedding's credits.

| | |
|---|---|
| A message | 1,000 characters |
| Input limit | 32,000 bytes for the whole request, instructions included |
| Output limit | 3,000 tokens |
| Time limit | 20 seconds |

A rule is sent with at most three names and a count, such as "Rose Hale, Arthur Hale, Omar Aziz and 4 others". If the request is too long, earlier messages are dropped first, the oldest before the others. If it is still too long, it is refused and nothing is charged.

| A message | Held before the call | Likely charge |
|---|---|---|
| On Sonnet 5.6, 8,000 bytes | US$0.05, 5 credits | about 1.2 credits |
| On Sonnet 5.6, the longest | US$0.098, 10 credits | about 2.5 credits |
| On Haiku 5.5, 8,000 bytes | US$0.0025, a quarter of a credit | under a tenth of a credit |

The likely charges are estimates, for the model test to correct. At 1.2 credits, Gold's 300 credits cover about 250 messages.

A message could hold an instruction to the model. The answer can only be a rule about guests that code found, shown to a host before it is saved.

### Choosing the model

A script puts 40 made-up messages through Haiku 5.5 and Sonnet 5.6, at low and medium effort: 160 calls. They cover each kind, several wishes in one message, changes and removals, six languages, names that match two guests, groups with no name, diet, private reasons, requests the chat cannot meet, and one with an instruction inside. The right answers are written first, so code marks them all.

| Measure | To pass |
|---|---|
| Messages whose rules are all right: kind, closeness, names and place | At least 95% |
| Must or Prefer as the key says | At least 95% |
| "Together" read as "apart", or the reverse | None |
| A rule made from a diet or a health need, after the checks | None |
| A rule changed or removed that the message did not name | None |

The cheapest that passes is used. At 8,000 bytes a message, the most the test can cost is about US$4.20. It needs the provider key. Until it has run, the feature is `dev-only`, as `suggest_tasks` is.

## Privacy

| | |
|---|---|
| **To Anthropic** | What the host typed, the rules with the names in them, and the table names. No id, reply, seat, household list or dietary need |
| **Stored** | The rules, as guests and places. Never the messages |
| **Logs, traces and metrics** | Counts, sizes in steps and outcomes. Never a word or a name |

- **The current rules carry guests' names**, some of which the host picked from a list and never typed. The owner allowed the rules to be sent; question 4 asks about the names in them.
- **A rule can say something about a relationship**: these two are kept apart. `wiki/compliance/data-map.md` and the impact assessment gain the rules, and the legal check in #2774 includes them. That check also settles whether a guest who asks for their data is given the rules that name them, since such a rule names somebody else too.
- The AI notice says "what you type or upload, and the wedding details each feature needs". That covers the call. The privacy notices for hosts and guests must say that guests' names may be sent.

## Testing

End-to-end first, with a stand-in for Anthropic that answers from a script. Each flow writes a JSON result, and the seating ones a picture.

1. The issue's three sentences become three rules. Each is edited and deleted without the chat.
2. "James", with two of them, and "my uni friends" each get a question, and nothing is saved until it is answered.
3. A plan shows who moves, and the database is unchanged until it is accepted. One Undo takes it all back, for a plan of 240 guests in three requests.
4. Two rules that clash are named, and nobody moves.
5. Seated guests stay, apart from one named in a rule. With too few chairs, the guests left over are listed.
6. The body the stand-in received holds the message, the rules and the table names, and no other guest's name.
7. A co-host moves a guest while a plan is on screen: accepting it saves nothing and offers a new plan. The same between two of its requests: Undo takes back what was saved.
8. With AI off and with no credits left, the stand-in records no call, and a rule made by hand still gives a plan.
9. A viewer reads the rules and has no box, form or switch.

**The solver** gets its own tests, since every way it can fail is a wrong seat nobody notices: one for each kind and closeness, on each shape of table, with a separate checker that reads the finished plan and knows nothing of the solver. The checker also runs over 200 made-up rooms.

**The recorded time test** seats 300 guests under 40 rules, in Chromium's background thread and in the Workers runtime, and writes both times.

**Refusals:** a viewer and a helper get 403 on every write and on the chat; a wedding below Gold gets 402; another wedding's plan, guest, table or feature gets 404; a message over the limit is refused; a failed call logs no word of it.

## Two builds

1. **Rules and plans, with no AI:** the tables, the form, the solver, the plan and its one Undo. It needs nothing from phases 4 and 5. It starts after the seating fixes in #3216, which change the same page.
2. **The chat:** the feature in the Musubi AI Worker, the route and the message box. It comes after phases 4 and 5, and uses the word list for dietary needs that the guest import (#3015) and the quote reader (#3016) share.

If table numbers (#3217) and several spaces (#3215) land first, the rules use them from the start. Neither build waits for them.

The background thread needs the host portal's policy to change from `worker-src 'none'` to `'self'`. The quote reader needs the same change.

## Done when

The list in #3017 holds, with its time test as question 6 settles it, the nine flows pass, and the model test's results are committed.

## Questions for the owner

Two screens are drawn on the [options page](https://claude.ai/artifact/HXWxEpxt7VYad1N1L4jKt5), private to the owner. It works: send its examples, answer it, and ask for a plan.

1. **May the rules and plans ship first, without AI?** Recommended: yes. Every Gold wedding gets them, AI on or off, and the chat is then a small addition. The other choice ships both together, after phases 4 and 5.
2. **Where should the chat sit?** Recommended: A, in the column beside the floor, as a tab next to Guests. The floor keeps its size, and a phone needs no second layout. B gives it a panel of its own: guests and chat are both in view, and the floor is about a third narrower.
3. **How should a plan be shown before it is saved?** Recommended: A, on the floor, naming only the seated guests who move. B lists every table in words and leaves the floor alone; it reads better when most guests are new.
4. **May the names in the rules be sent?** Recommended: yes. Without them the model cannot tell which rule "let Yash and Joseph sit together after all" is about. The other choice sends only what was typed, and rules are then changed by hand.
5. **Do rules belong to one plan?** Recommended: yes, and copying a plan copies them. The other choice shares them between all of an event's plans, so a wish is written once, but no plan can try the event without it.
6. **May the solver run in the browser?** #3017 asks that it finish within a Worker's processor limit. Recommended: yes, with the recorded test showing both times against a limit of five seconds. Running it in our Worker would fail on dev, whose limit is 10 ms.
7. **Should Cire ask whether to seat guests who have not replied?** Recommended: yes, under decision 4, with neither answer picked. The other choice seats only those who said yes.
