# The Musubi AI Worker: balances, limits and lending

Date: 2026-12-22 · Status: approved by the owner, 2026-12-23 · Issue: englishstreetventures/osn#2771 · Epic: englishstreetventures/osn#2770

This note designs the first of four builds. It builds nothing.

## Goal

One Worker makes every AI model call for our products, checks who is paying before the call, and records what it cost after. A person brings their own Musubi AI to any product, can lend it to a group such as a wedding, and a product can fund some AI itself. Cire's suggested checklist tasks are the first feature to use it.

## The four builds

They ship behind one flag and are turned on together (owner).

1. **This one.** The Worker, its ledger, limits and lending. It has no screens.
2. **Musubi billing** (englishstreetventures/osn#2772). Sells the monthly plan and credits, and adds the Musubi page that shows a person's plan, credits, usage, connected products and loans.
3. **Cire's included AI** (englishstreetventures/osn#3019). Each plan funds a fixed amount for a wedding: a small one on Ivory, under strict limits, and larger ones on Gold and Crimson.
4. **Cire's five features.** Suggested tasks (#3014) come first. Guest and event import (#3015), the quote reader (#3016) and the seating chat (#3017) follow in any order. The command box (#3018) comes last, because it opens changes the others have made safe.

Builds 2 and 3 each get their own spec, and so does each feature in build 4. The size of the plan, the credit packs, the included amounts and the free limits are the owner's to set in builds 2 and 3. Nothing here depends on the numbers.

## Decisions

### Owner, 2026-12-22

1. AI and its billing belong to Musubi, in the way OpenCode and OpenRouter work, and Cire's AI features draw on it.
2. Musubi sells a monthly plan with an allowance, and prepaid credits on top.
3. "Each person brings their own, like a person would bring their own pen to a class." A person can also let others use theirs, and then "the owner's ink is used".
4. Cire's premium plans include some AI. The amount has to be worked into pricing.
5. The included AI, personal plans, credits and lending ship together.
6. Balances, limits and lending live in the AI Worker, not in the billing Worker or at OpenRouter.
7. The seating planner gets a regular chat interface.
8. A candle character may come later. It is not part of these builds.

### Owner, 2026-12-23

9. The launch is five features: suggested tasks, guest and event import, the quote reader, the seating chat and the command box. The box does not wait for the candle.
10. Ivory, the free plan, gets some AI, with strict limits.
11. An empty field beats a mistaken one, because it is easier to notice.
12. Reading guests' text replies is ruled out, because they can hold dietary needs.

### My calls, for the owner to correct

- **Included AI is one fixed amount for the wedding's whole life.** Gold and Crimson are bought once, so an amount that came back every month would have no end to its cost.
- **A free wedding is held to three limits:** its own amount, which never refills; one limit shared by all the free weddings one person owns; and one daily limit for all free weddings together. The second is needed because a person can make many weddings. The third bounds the cost of someone who also makes many profiles.
- **A suggestion nobody asked for spends included AI only.** It never touches a person's own AI or a loan.
- **Payment order:** the wedding's included AI, then the person's own, then AI lent to the wedding. With several loans, the oldest pays first.
- **One call has one payer.** The first source that can cover the call's highest possible cost pays for all of it.
- **Within a person's own AI**, the plan's allowance is spent before credits. The allowance does not roll over. Credits do not reset.
- **A person approves each product once, on Musubi, with a monthly limit.** Cire cannot approve itself.
- **A loan goes to a group, not to a named person,** and has its own monthly limit. The lender can see who used it and how much, never what they wrote. They can end it at any time.
- **Only a wedding's owners and editors can spend.** Viewers and helpers cannot.
- **The Worker picks the model for each feature.** A product cannot ask for a costlier one.
- **The provider is Anthropic, called directly.** Each feature's model is chosen in build 4, by testing.

## Approaches considered

| Approach | Why, or why not |
|---|---|
| **Ledger in the AI Worker** (chosen) | The Worker that makes the call also checks the balance and records the cost, so there is one place where a limit can be enforced. |
| Ledger in the billing Worker | Every AI call would depend on a second Worker, and `@shared/billing` keeps usage counters out on purpose (`wiki/shared/billing.md`). |
| OpenRouter, one capped key per person | Metering comes ready-made, but another company would handle guest names and charge a fee, and we would still write lending and included AI. |

## Design

### Where it lives

A new package, `musubi/ai` (`@musubi/ai`), deployed by the musubi stack beside osn-api with its own D1 database. It has no public route. It holds the only provider key, and `shared/infra/src/secrets/inventory.ts` forbids that key on every other Worker.

It exports one entrypoint class per caller, so a caller's rights come from its binding and not from an argument it sends:

| Entrypoint | Bound by | Can |
|---|---|---|
| `CireAi` | cire-api | Run a Cire feature, ask who would pay, set a wedding's included AI, end a wedding's loans, forget a wedding |
| `AiAccount` | osn-api | Open a wallet, approve a product, make and end a loan, read usage, forget a wallet or a profile |

Musubi's own pages reach `AiAccount` through osn-api, which has already checked who the person is.

### Who is paying, without exposing accounts

A balance belongs to an OSN account, but Cire knows only profile ids, and an account id never leaves OSN (`wiki/osn/identity-model.md` §Privacy Rules).

- osn-api makes a random wallet id for an account the first time that person opens Musubi AI, and keeps the pair in its own database.
- Approving Cire writes a permission that joins the wallet to the **profile** the person uses in Cire.
- When Cire runs a feature it sends that profile id, and the Worker finds the permission. Cire never sees the wallet id, so it cannot tell that two profiles share one.

This matches how apps are enabled per profile, and it needs no call back to osn-api.

### Data

| Table | Holds |
|---|---|
| `wallets` | One row per account that has opened Musubi AI: the wallet id and a date |
| `funds` | Something that can be spent: a plan period, a wallet's credits, or a wedding's included AI |
| `fund_changes` | Each addition or removal, unique by its source, so a purchase notice sent twice adds once |
| `permissions` | A wallet's approval for a product and profile. With a group, it is a loan. Holds the monthly limit and when it ended |
| `free_use` | How much free AI a profile's weddings have spent in total. It outlives a deleted wedding, so deleting one gives nothing back |
| `calls` | One row per model call: product, feature, model, who ran it, group, fund, permission, amount held, amount charged, tokens in and out, outcome |

- **No prompt and no answer is stored**, in a table, a log or a trace.
- Amounts are whole numbers of millionths of a US dollar at the provider's list price. What a plan or pack costs in AUD, and how much it buys, is set by build 2.
- A balance is worked out from `funds` and `calls`, never kept as a second number that could disagree.
- After 90 days a call loses its profile and group ids and keeps its amounts.

### One call

`run({ callId, profile, group, feature, input, asked })`. cire-api has already checked that the profile is an owner or editor of that wedding. `asked` is false for a suggestion nobody requested, and then only included AI is tried.

1. **Check the request.** The feature must belong to Cire, and the input must be within the feature's size limit.
2. **Work out the highest possible cost**, counting one token for each byte of input and the feature's full output limit.
3. **Hold that amount** on the first source that can cover it, in payment order. The check and the hold are one database statement, so two people cannot both take the last of a balance. A permission's monthly limit counts holds too, and so do the limits on free weddings, which the same statement checks.
4. **Call the model.** The provider receives the feature's input and no profile, account or wedding id.
5. **Charge the real cost** and release the rest of the hold.

The answer is the model's output with `paidBy: "included" | "own" | "shared"`, or an error. Like the billing Worker's calls, it never throws.

| Error | When | Charged |
|---|---|---|
| `no_payer` | No included AI, approval or loan exists | Nothing |
| `limit_reached` | A source exists but cannot cover the call, or a limit on free weddings is reached and nothing else can pay | Nothing |
| `too_large` | The input is over the feature's limit | Nothing |
| `rate_limited` | More than 20 calls a minute from one profile | Nothing |
| `ai_off` | The flag is off, or the day's spending cap is reached | Nothing |
| `duplicate` | The `callId` was used before | Nothing more |
| `declined` | The model refused | What the provider bills us |
| `unavailable` | The provider failed or timed out | What the provider reports as used, otherwise nothing |

- A hold ends by itself after ten minutes, so a Worker that stops mid-call does not lock a balance.
- If a real cost is ever above its hold, the real cost is charged and an error is logged.
- One daily spending cap covers all products. It limits the damage from a bug or abuse.
- Answers arrive whole, not streamed. The seating chat has to wait for the solver before it can say what moved.

### Endings

| Event | What happens |
|---|---|
| A lender ends a loan | The next call cannot use it. One already running finishes |
| A lender leaves the wedding | Cire tells the Worker, and their loans to it end |
| A wedding is deleted | Its included AI and loans are removed, and its id is cleared from `calls`. What it spent still counts in its owner's `free_use` |
| A profile is deleted | Its permissions end, its `free_use` row is removed, and its id is cleared from `calls` |
| An account is deleted | Its wallet, funds and permissions are removed. osn-api retries until the Worker confirms, as it does for organisation billing |

### Links to the later builds

- **Build 2** adds and removes funds as people buy, renew and get refunds. This build includes the functions it will call, and a script that adds funds on dev only.
- **Build 3** calls `setIncluded(wedding, amount, owner, free)`, which sets the total and says whether the limits on free weddings apply. Repeating it changes nothing, and an upgrade raises the amount and lifts those limits.
- **Suggestions nobody asked for** still name the person whose change set them off, so every call has a profile. Work that runs with nobody there, such as a weekly note, is not covered.

## Privacy and compliance

- `wiki/compliance/subprocessors.md` gains the provider's row, and `wiki/compliance/data-map.md` the six tables.
- Production stays off until the owner has accepted the provider's data processing agreement and confirmed that it does not train on API data. Retention goes in the same row: Claude Opus 5.6, for one, requires 30 days.
- No feature adds emails, replies or dietary answers to what it sends. A contract or sentence a person supplies can still contain them, and englishstreetventures/osn#2774 has to settle that first. Each feature's own spec lists exactly what it sends.

## Out of scope

Screens, prices, Stripe, the solver, room images, streaming, bringing your own provider key, and products other than Cire.

## Testing

End-to-end tests run the real Worker and database against a local stand-in for the provider, and save a JSON record of each run. They prove that:

1. a paid call is answered and charged its real cost;
2. a call with no payer is refused before the provider is contacted;
3. of two calls made at once with money for one, exactly one runs;
4. included AI pays first, then the person's own, then a loan;
5. a loan stops at its monthly limit, and at once when ended;
6. a repeated `callId` is not charged twice;
7. a provider failure releases the hold;
8. no prompt or answer text appears in the database, logs or traces;
9. `CireAi` cannot approve a product, make a loan, or read a wallet id;
10. deleting a wedding, a profile and an account each remove what the table above says;
11. a suggestion nobody asked for is refused once included AI runs out, although the person has their own AI and a loan;
12. several free weddings owned by one person stop at the person's limit, a new one after a deletion adds nothing, and all free weddings stop at the daily limit while a Gold wedding still runs.

Test 3 also runs on the D1 tier, because its answer depends on how D1 orders writes. The same tier records how many rows a balance check reads.

## Done when

- The Worker deploys to dev from the musubi stack with the flag off.
- The twelve tests pass.
- With the flag on for dev and funds added by the script, cire-api makes one real model call through its binding, and the charge matches the provider's reported usage.
