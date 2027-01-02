# The vendor quote reader

Date: 2026-12-31 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3016 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs one build. It builds nothing.

## Goal

A couple gives Cire a vendor's quote or contract and gets a budget item, its payments with their due dates, and the deadlines it sets. Each value shows the sentence it came from. They correct or remove any of them, and nothing is saved until they press Add.

It serves owners and editors of Gold and Crimson weddings, since the Budget and the Checklist start at Gold.

**The model finds the words, and code does the sums.** The model says "25%", "the balance" and "three weeks before". Code works out A$4,100, A$12,300 and 22 May.

## What exists

- The Budget holds items, each with a quote and payments (`cire/api/src/routes/budget.ts`). An item can be priced per guest, and on Crimson it can be linked to a vendor (#1401, built).
- The Checklist takes a task with a title and an optional due date.
- `runForWedding` (`cire/api/src/services/wedding-ai.ts`, on `feat/musubi-ai-included-credits`) runs an AI feature and gives its refusals.
- Nothing in Cire reads a PDF.

## Out of scope

- Keeping the document (#1400), signing it (#3295) or paying it.
- Booking the vendor, or adding one to My vendors.
- Scans and photos, unless the owner answers question 1 otherwise. Word files: their text can be pasted.
- Turning one currency into another.
- Advice on whether the terms are fair.
- Comparing two vendors' quotes.
- A look that marks what is AI (#3148). Words alone do it here.

## Decisions

### Owner

1. The whole quote or contract may be sent, with any names and contact details in it. Other quotes and the rest of the budget never are (2026-12-24, #2774).
2. The screen asks hosts not to send guests' health or dietary needs, before an upload. It is a notice only (2026-12-24, #2774).
3. AI is off for a wedding until an owner turns it on (2026-12-24, #2774).
4. "Sometimes no default is better than mistakenly allocating the wrong thing" (2026-12-23).

### My calls, for the owner to correct

- **One new route saves everything at once.** #3016 says accepting writes through the three routes that exist. A failure between those calls would leave an item with half its payments, and a second press would add the item twice. The new route takes the same fields under the same rules.
- **It starts from the Budget page, from an item, and on Crimson from a vendor.** Gold needs no vendor record.
- **The price goes in the item's Quote**, never in Final price, even from a signed contract.
- **The host sees the text before it is sent**, and can delete parts of it.
- **The result lives in the browser tab.** Leaving the page asks first.
- **A person's own AI or a loan may pay**, after the wedding's credits, because the host pressed a button.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **The browser takes the text out of the PDF, and only text is sent (chosen)** | The file never leaves the host's device. The text's size bounds the cost before the call. Code can check every quoted sentence | A scan has no text in it. The page loads a PDF library, once, when a PDF is chosen |
| Send the PDF to the provider | Reads scans, and sees the layout | The provider reads each page twice, as text and as an image, so a page costs up to 1,568 tokens more. Its size does not bound its cost: that takes a second call first, whose answer the provider calls an estimate. Code could not check a quoted sentence without reading the PDF as well |
| Take the text out in cire-api | No library in the page | Opening a stranger's file costs processor time our Workers are short of, and the file reaches our servers |
| Rules in code, with no model | Free | Every vendor writes terms their own way, in any language |

I tried the first on a one-page quote made in Chromium, with `pdfjs-dist` 6.5.438. The table's rows and the payment terms came out in reading order. Real quotes with two columns are for the model test.

## Design

### From document to text

1. **"Read a quote"** opens a panel with a file button and a text box. It takes a PDF, or pasted text.
2. **A PDF's text goes into the box.** The file goes nowhere. Limits: 20 MB, 60 pages and 20 seconds.
3. **The host checks the text.** Above the box: "Cire's AI reads all the text below, names and contact details included. If it mentions guests' health or dietary needs, delete that part first."
4. **The press, "Read this quote", sends the text.** Under the button: "The file isn't sent or kept."

| The file | The panel says |
|---|---|
| Has almost no text: under 40 letters a page on average | "This PDF is a picture, so its text can't be read. Paste the text instead." |
| Needs a password | "This PDF is locked. Unlock it, or paste its text." |
| Is damaged, not a PDF, or over a limit | What is wrong, and "Paste the text instead." |
| Has too much text to send | "This is too long to read at once. Keep the parts about price, payments and dates, and delete the rest." The box shows how far over it is |

The library runs in a worker of its own, off the page, and is stopped at 20 seconds. The host portal's policy says `worker-src 'none'` today; it becomes `'self'`. The library adds about 515 KB compressed, in files that load only when a PDF is chosen.

### What the model answers

It copies words, and does no sums. Every entry carries `quote`, the exact words it came from.

| Part | Holds |
|---|---|
| Vendor | The business's name |
| Service | One of Cire's 14, or null |
| Currency | A code, or null when the document has only a symbol |
| Event day | The day the document gives for the event, or null |
| Prices | Up to 6: a label, the figure, whether it is a total or for each guest, the number of guests, and whether tax is in it, extra or not said |
| Tax rate | A percentage, or null |
| Payments | Up to 12: a label, then an amount, a percentage or "the rest"; and when it is due |
| Deadlines | Up to 6 things the couple must do by a date: a short title, and when |
| Included | Up to 12 phrases saying what the price covers |

"When" is a date, a count of days, weeks or months before the event, or anything else, such as "on signing".

### How code checks it

- **The quote must be in the text sent**, ignoring case, spacing and line breaks. An entry whose quote is not there is dropped.
- **The figure must be in its own quote.** The model copies it as written, and code reads the number from it. "4.320,00" and "4,320.00" are the same amount. One that reads two ways is left empty.
- **A deadline that names a diet, an allergy or a menu** loses its title, and the host writes one. An included phrase that does is dropped. This uses the word list of the guest import (#3015).
- **Counts over the limits** are cut, and the screen says so.

What was dropped is said once: "2 parts couldn't be matched to your quote and were left out."

### What is filled and what is left empty

**Money**

| The document says | The field | Beside it |
|---|---|---|
| One total | Filled | |
| Several totals, such as three packages | Empty | One button for each, with its label |
| A price for each guest and a number of guests, no total | Filled: price × guests | "100 guests at A$145" |
| A price for each guest alone | The item is priced per guest, and the host picks its events | "The quote gives no total." |
| Tax extra, with a rate | Filled, tax added | "A$4,000 plus 10% tax" |
| Tax extra, no rate | Empty | A button: "Use A$4,000, before tax" |
| "25% deposit" | 25% of the price | "25% of A$16,400" |
| "The balance" | The price less the other payments | |
| Two payments of "the rest", or a percentage with no price | Empty | "Enter an amount." |
| A percentage and an amount that disagree | The amount | "25% would be A$4,100." |
| Another currency than the budget's | Every amount empty | "This quote is in US dollars. Your budget is in Australian dollars." The quoted figures stay in view |
| Only "$", in a budget kept in dollars | Filled | "Read as Australian dollars, your budget's currency." |

Amounts round to the currency's smallest unit, by the rule the Budget's own fields use. "The balance" is worked out last, so the parts add up to the price.

If they do not add up, the screen says so and changes neither: "These payments come to A$15,900, and the quote is A$16,400. Nothing has been changed to fit."

**Dates**

| The document says | The field | Beside it |
|---|---|---|
| "1 March 2027" | Filled | |
| "1 March", no year | Empty | The next 1 March |
| "03/04/2027" | Filled when another date in the text settles the order, such as 25/06/2027 | Otherwise empty, with 3 April 2027 and 4 March 2027 |
| "14 days before the event" | Worked out, once the event's day is known | "14 days before Sat 12 June 2027" |
| "On signing", "on receipt of invoice" | Empty | The document's words |
| "10 business days before" | Empty | The document's words |
| Nothing | Empty | "Your quote gives no date." |

**The event's day.** When the document gives a day that one of the wedding's events is on, that day is used, and the screen says so. When it gives another day, the screen says: "This quote is for 19 June 2027. None of your events is on that day." The host picks that day or an event. When it gives none and something counts from the event, the screen asks "Which event is this quote for?" and picks nothing. One answer settles every such date.

A date that has passed is filled and marked "This date has passed". An empty date never blocks Add, since a payment and a task may have none.

### Checking it

One page, in this order: the vendor's name and service, the event question if there is one, the quote, the payments, the tasks, and what is included. Every part can be edited, and all but the price can be removed. Each payment has "Already paid", which starts unticked.

The item takes the vendor's name and the service. The service matters more than it looks: the portal has no way to move an item to another service later. So the picker stands at the top, and waits empty when the model gave none. Started from a vendor, both are the vendor's.

What is included goes in the item's notes, in the document's own words, up to the notes' limit.

The button counts what it does: "Add 1 item, 2 payments, 1 task". It waits for a name, a service, a price and an amount in every payment, and names the first one missing.

A task is filed in the checklist by its date, as a suggested task is (#3014). It is given to nobody.

### A revised quote

| Started from | The item it updates |
|---|---|
| An item | That one |
| A vendor with one item | That one |
| A vendor with several | The screen asks which, or "A new item" |
| The Budget page | When an item or its vendor has the same name, the screen asks: "Update Catering, or add a new item?" Nothing is picked |

Names are compared ignoring case, accents, punctuation and endings such as "Pty Ltd".

An update shows the old quote and the new. Then:

- **A paid payment is never touched.** One in the document for the same amount is taken to be it, and is not added again. "The balance" counts what is already paid.
- **An unpaid payment with the same amount and date** stays as it is.
- **When the rest differ, the screen asks once:** "Use the quote's unpaid payments" or "Keep mine as they are". Neither is picked.
- **The item's own name, service, Final price and notes stay.** What is included is offered as an addition to the notes, and starts unticked.
- **A task already on the checklist with the same title and date** is not added again.

On Crimson, a quote read from a vendor also becomes that vendor's quote in My vendors, in the same press, when the vendor has no other item. The screen says so above the button. With several items it changes the item alone, since the vendor's quote stands for all of them.

If a co-host changed the item meanwhile, nothing is saved and the screen shows it as it is now.

### Routes

- `POST /api/organiser/weddings/:weddingId/budget/quotes/read` takes `{ text }` and answers the checked parts, or one of `aiRefusalAnswer`'s refusals. Owner or editor, Gold, with a limiter of its own.
- `POST …/budget/quotes/accept` takes the values on the screen and saves them in one batch. Owner or editor, Gold; a vendor in it needs Crimson. The browser makes the item's id, so a second press answers with the item that is there. An update carries the quote and the payments the screen showed, and answers 409 when they have changed.

The accept route never sees the document or the model's answer. To it, the values are what a host typed.

The sums and dates are one module of pure functions in the portal, run again at each change on the screen. The checks of the model's answer run in cire-api.

### When AI cannot run

| State | What the host sees |
|---|---|
| AI off for the wedding | An owner sees "Read a quote", which opens on "Cire's AI can read this for you. Turn it on in Settings." An editor does not see it |
| AI not offered here | Not shown |
| `ai_used_up` | The refusal. If some credits are left: "There aren't enough AI credits left for a quote this long. Keep only the parts about price, payments and dates." |
| `ai_paused`, `ai_not_ready`, `ai_unavailable` | The refusal's own words. The text stays in the box |
| The document has no price, payment or deadline | "No price or payment terms were found in this text." |

Adding an item by hand is always beside it. Nothing is tried again by itself.

## The call and its highest cost

`read_quote`, with `asked: true`. The Worker's own rule holds without a change: **one token for each byte of the request, 2,000 more for what the provider adds, and the whole output limit.** That works because only text is sent. A PDF never reaches the Worker.

| | |
|---|---|
| Input limit | 96,000 bytes for the whole request, instructions included: about 30 pages of English |
| Output limit | 6,000 tokens |
| Time limit | 60 seconds. The client in cire-api stops at 30 today, so this call passes a longer limit of its own |

| On Sonnet 5.6 | Held before the call | Likely charge |
|---|---|---|
| A one-page quote | US$0.08, 9 credits | 2 credits |
| A ten-page contract | US$0.13, 14 credits | 4 credits |
| The longest allowed | US$0.26, 26 credits | 8 credits |

The likely charges are estimates, for the model test to correct. Gold's 300 credits then cover about 75 ten-page contracts, and Crimson's 600 about 150. A wedding with fewer credits than a document holds cannot read that document, but can read a shorter one.

The limit is 96,000 because Haiku 5.5 costs five times as much above 100,000 tokens. The longest document then holds US$0.013 on Haiku.

A document could hold an instruction to the model. The prompt marks it as data. The guard is code: the answer can only be values found in the text, shown to a host who then accepts them. It can reach no other part of the wedding.

### Choosing the model

A script puts 24 made-up documents through Haiku 5.5 and Sonnet 5.6, at low and medium effort: 96 calls. They cover six languages, eight services, one page to ten, two-column layouts, several packages, prices per guest, tax in and extra, dates of every kind above, a contract with no balance date, one whose payments do not add up, one that is not a quote, and one with an instruction inside. The right answers are written first, so code marks the whole test and the owner reads only the misses.

| Measure | To pass |
|---|---|
| Prices, payments and due dates found, or left empty as the key says | At least 95% |
| An amount or date filled wrongly, after the checks | None |
| Deadlines found | At least 90% |
| A task title that names a diet or a menu, after the checks | None |
| Values changed by the instruction inside | None |

The cheapest that passes is used. The most the test can cost is US$6.70, and about US$2 is likely. It needs the provider key. Until it has run, the feature is `dev-only`, as `suggest_tasks` is.

## Privacy

| | |
|---|---|
| **To Anthropic** | The text in the box. Nothing about the wedding: no event, budget, vendor record or id |
| **To cire-api** | The same text, for the length of the call |
| **Stored** | Only what the host accepts. No table is added |
| **Logs, traces and metrics** | The text's size in steps, the outcome and the count of dropped parts. Never a word, a name or an amount |

The document names people who never used Cire: the vendor, and sometimes their staff. The notices for hosts and for vendors must say that a host may send a quote to Anthropic. The AI notice already covers it for the host: "what you type or upload". The lawyer's check in #2774 includes this. `wiki/compliance/data-map.md` and the impact assessment gain the call.

A request over the limit is refused before its text is read further. An error never quotes it.

## Testing

End-to-end first, with a stand-in for Anthropic that answers from a script. Each flow writes a JSON result.

1. **The issue's own sample:** a caterer's PDF with a 25% deposit, a balance date and "final numbers three weeks before". It gives one item, two payments and one task, with the right amounts and dates, each with its sentence.
2. The body the stand-in received holds the box's text and nothing about the wedding. No request to cire-api holds the PDF. A line the host deleted from the box is in neither.
3. A contract with no balance date saves a payment with no due date.
4. Payments that do not add up: the screen says so, and what is saved is what it showed.
5. A revised quote for an item with a paid deposit: one item afterwards, the deposit untouched, the balance right.
6. The stand-in quotes words that are not in the text, and a figure that is not in its quote. Neither shows.
7. The document's day matches no event. The host picks one, and every counted date follows.
8. A scan, a locked PDF and a damaged one each say what is wrong, and pasting works.
9. Two presses of Add make one item. An item a co-host changed meanwhile is not overwritten.
10. With AI off, and with no credits left, the stand-in records no call and an item can be added by hand.

The sums and dates get their own tests, one for each row of the two tables above, since #3016 asks for them. So do the refusals: a viewer and a helper get 403 on both routes, a wedding below Gold gets 402, a vendor below Crimson gets 402, another wedding's item or vendor gets 404, text over the limit is refused, and a failed call logs no word of the text.

## Order

It is built after phases 4 and 5, which hold `runForWedding`, the switch and the credits. It shares two pieces with the guest and event import (#3015): the reading of dates and the word list for dietary needs. Whichever is built first makes them, for both to use.

## Done when

The list in #3016 holds, the ten flows pass, and the model test's results are committed.

## Questions for the owner

Two screens are drawn on the [options page](https://claude.ai/artifact/J1qnpydFNyiNPFDPccKrY4), private to the owner.

1. **Scans and photos.** Recommended: leave them out, and ask the host to paste the text. The file then stays on their device and every value is checked against the text. The other choice sends such a file to Anthropic as pictures: it costs more, and no sentence can be checked by code.
2. **How should the result look?** Recommended: A, each value with its sentence under it. It reads the same on a phone. B keeps the document in view beside the values, with the used parts marked; on a phone they stand far apart.
3. **A revised quote whose unpaid payments differ.** Recommended: A, one choice for all of them. B asks for each payment.
4. **Should what is included go in the item's notes?** Recommended: yes, in the document's own words. Without it, the couple keeps going back to the PDF.
5. **Should a quote read from a vendor also change that vendor's quote in My vendors?** Recommended: yes, in the same press and said above the button. Otherwise the two differ at once, and the host presses "Use A$16,400" to settle it.
6. **May one new route save it all**, in place of the three #3016 names? Recommended: yes, for the reason under My calls.
7. **When a quote counts from the event and the wedding has only one event, should the screen still ask?** Recommended: yes, under decision 4: the one event so far may be an engagement party. The other choice uses it and says so.
