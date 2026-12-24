# AI included with Cire's plans

Date: 2026-12-24 · Status: draft, waits for the owner · Issue: englishstreetventures/osn#3019 · Epic: englishstreetventures/osn#2770 · Parent: `2026-12-22-musubi-ai-worker-design.md`

This note designs one build. It builds nothing.

## Goal

An owner turns AI on for a wedding, and the wedding then has a fixed amount of AI to spend, set by its plan. Owners and editors see what is left. When it runs out, AI stops and everything still works by hand.

It serves couples who want help and have no AI plan of their own. It also protects us: free weddings cannot run up a bill.

**This build comes before suggested tasks (#3014).** Suggested tasks run without anyone asking, so only included AI may pay for them, and this build is what gives a wedding included AI and its switch. The outlines had them the other way round; the owner agreed to the change on 2026-12-25.

## Out of scope

- Selling AI: the Musubi plan, credit packs and the Musubi page (#2772).
- Every AI feature. This build ships the switch, the credits and the refusals that features use.
- Refilling a wedding's credits, or selling more for one wedding.
- The question in onboarding (#1294). It uses the route and the notice made here.
- A look that marks what is AI in our products. The owner wants one, and wants it designed later: englishstreetventures/osn#3148.

## Decisions

### Owner, 2026-12-24 (#2774)

1. One credit is US$0.01. A wedding gets credits once, for its whole life: Ivory 30, Gold 300, Crimson 600. Plan prices do not change.
2. One person's free weddings share 60 credits, for ever. All free weddings together may spend US$5 a day, and all AI US$50 a day.
3. AI is off for a wedding until an owner turns it on, after a short notice. Only owners may. No choice is made for them.

### Owner, 2026-12-25

4. AI gets its own part of Settings, under Plan: "Its own part, it should be able to see immediately whether your account has AI enabled and it should be able to tell you." Asked what that meant, the owner chose: the first line says whether AI is on for the wedding and what is left; the next says whether your own Musubi account has AI that takes over. Only you see your own account's line.
5. A wedding gets its credits when an owner turns AI on, not when it is made.
6. This build comes before suggested tasks.
7. Suggestions may be stored before a host accepts them, so the notice's last line becomes "Nothing is added to your wedding until you accept it."

### My calls, for the owner to correct

- **Turning AI off stops every AI feature in that wedding**, including one a host would pay for with their own AI. The switch is about where the wedding's details go, not about who pays.
- **Turning AI off keeps the balance.** Turning it on again does not add to it.
- **An operator lowering a tier lowers the total.** What was spent stays spent, and what is left stops at 0.
- **Deleting a free wedding and making another gives no new allowance.** The new wedding shows its 30 credits, and the 60 its maker has for life still counts what the deleted one spent.
- **Editors see the credits but not the switch. Viewers and helpers see neither.**

## Approaches considered

**When Cire tells the Worker a wedding's amount**

| Approach | For | Against |
|---|---|---|
| **When AI is turned on, then on each change while it is on (chosen)** | A wedding that never uses AI sends nothing, not even its owner's profile | Turning AI on waits for one call |
| When the wedding is made | The credits are there before anyone asks | Sends every wedding's id and owner to a service most of them never use |
| With each AI call | Nothing to repair | Changes the locked `run` contract, and Settings could not show a balance before the first call |

**How a missed call is repaired**

| Approach | For | Against |
|---|---|---|
| **A queue row written with the change (chosen)** | The change and the promise to send it commit together. Phase 2 already does this for endings | One more table |
| Send after the change and hope | Least code | A failed call loses the upgrade's credits until someone complains |
| Compare every wedding each night | No queue | Reads every wedding daily, and an upgrade could wait a day |

## Design

### The switch

Two columns on `weddings`:

| Column | Holds |
|---|---|
| `ai_enabled_at` | When an owner turned AI on. NULL is off, which is what every wedding starts with |
| `ai_notice_version` | The number of the notice that owner was shown |

No column names the owner who pressed it: nothing needs to know, and a profile id kept is one more to erase.

`PUT /api/organiser/weddings/:weddingId/ai` takes `{ on: true, notice: <version> }` or `{ on: false }`, from an owner only. An older notice version answers 409 `notice_changed`, so nobody agrees to words they were not shown. Turning on writes the columns `WHERE ai_enabled_at IS NULL` and the queue row in one batch. A second press changes nothing.

`aiForWedding` is one check in cire-api that every AI feature calls before it calls the Worker: the wedding is live, AI is on, and the caller is an owner or editor. With AI off a feature's route answers 403 `ai_off_for_wedding`.

### The amounts

`cire/api/src/lib/ai-credits.ts` holds `INCLUDED_CREDITS = { ivory: 30, gold: 300, crimson: 600 }` and the size of a credit, 10,000 millionths of a US dollar. The two free limits and the daily cap are the Worker's settings, in `musubi/infra/src/declaration.ts`, one value for each tier of deployment. Production's are 600,000 for each person, 5,000,000 a day for free weddings and 50,000,000 a day in all. Each number has one home, and changing one needs no migration. #3019 asks for "one place"; two are needed because Cire does not import Musubi's code.

A changed amount reaches a wedding at its next change, or when someone next opens its AI setting: Cire compares the total the Worker reports with the plan's and queues the wedding if they differ.

### Telling the Worker

`ai_included_queue` has one row for each wedding that has something to send:

| Column | Holds |
|---|---|
| `wedding_id` | Primary key, with a foreign key that deletes the row with the wedding |
| `queued_at` | Milliseconds. A new change to a queued wedding always moves it forward |
| `failed_at` | When the last send failed, or NULL |

These write the row, in the same batch as their own change, and only where the wedding has AI on:

| Change | Where |
|---|---|
| AI is turned on | the new route |
| An upgrade is paid for, or an operator grants a tier | `tierGrantStatement`, `services/tiers.ts` |
| An unlock code is used | `services/unlock-codes.ts` |
| An operator lowers a tier, after a refund say | the SQL that `grant-tier.ts` prints |
| An owner's seat is added, changed or removed | `services/hosts.ts`, `services/account-erasure.ts` |

A refund by itself changes no tier in Cire, so it changes no credits. The operator who lowers the tier does both.

**One send.** `sendIncluded(weddingId)` notes the time as `asOf`, then reads the queue row, the tier and the owners in one batch, then calls `setIncluded`:

- `group` is the wedding, and `amount` its plan's credits in millionths;
- `free` is true for Ivory alone;
- `owner` is the owner whose seat is oldest (`created_at`, then `id`), which is the person who made the wedding while they are still an owner;
- `asOf` is the time noted. The Worker keeps the state that was read last, whichever call arrives last. This build makes `asOf` required in the Worker's contract.

It deletes the queue row only if `queued_at` has not moved. A wedding that is deleted, or has no owner, is not sent. A wedding is purged seven days after it is deleted, so no send names a purged one.

**Who sends.** The request that made the change, in the background. Turning AI on is the exception: it waits up to five seconds, so the page can show the credits at once. Opening the AI setting, and running an AI feature, first send that wedding's row if it has one. Last, the 04:30 cron sends up to ten that failed, oldest first. That run may start 32 Worker calls and endings use at most 15 of them.

A failed send never fails the request. An upgrade, a new owner or an unlock code succeeds, and the row waits.

**An account that is deleted.** Removing the owner's seat queues the wedding, and the next send names the next owner. A send already on its way when the seat goes can still name the old one. The later send replaces it, because its `asOf` is later.

### What is left

The Worker's contract gets one method, on `CireAi`:

`standing({ profile, group, feature })` answers

| Field | Holds |
|---|---|
| `included` | `{ amount, left }` in millionths, or null when the wedding has none |
| `blocked` | null, or what stops included AI now: `spent`, `owner_limit`, `free_day` or `day` |
| `own` | This profile's own AI for Cire: `ready`, `spent` or `none` |
| `shared` | AI lent to this wedding: `ready`, `spent` or `none` |

It holds nothing and calls no model. `feature` may be null. With a name, `blocked` is worked out for that feature's highest cost, and without one for the smallest cost there is. `whoPays` cannot serve here: it stops at the first payer, so it hides a person's own AI while included AI lasts.

`GET /api/organiser/weddings/:weddingId/ai` answers owners and editors with whether AI is on, the plan's credits, and, when it is on, the standing. `left` is rounded down to whole credits. The answer never carries dollars, a wallet, or anything about the owner's other weddings. When `owner_limit` binds, an editor is told only that the wedding's free AI is used up.

### On the screen

A section headed "AI" sits under Plan in Settings, as the owner chose from working versions ([options page](https://claude.ai/artifact/UwwjS6g2yhSEH9JdN5q3w1), private to the owner). It uses `@shared/ui`'s `Switch`, which `cire/host/DESIGN.md` §4 asks for where a setting saves as it is pressed. From the top:

1. **The switch**, labelled "Use AI in this wedding". An editor sees the words "AI is on for this wedding" or "AI is off. An owner can turn it on."
2. **The wedding's line.**
3. **Your account's line**, to the person signed in, about their own account alone.
4. **The notice**, always there.

| State | The wedding's line |
|---|---|
| Off | "Gold includes 300 credits for this wedding." |
| On | "212 of 300 credits left. They are for the life of this wedding and do not refill." |
| On, first send failed | "AI is on. Your credits are still being added." |
| Used up | "All 300 credits are used. Everything still works by hand." Below Crimson, a button opens the upgrade dialog |
| Used up, and someone's own or shared AI is ready | The same first sentence, then the account's line says what pays now |
| A person's free limit is reached | "The free AI for your weddings is used up. Everything still works by hand.", with the upgrade button |
| The day's free or total limit is reached | "Cire's AI has reached its limit for today. Try again tomorrow." |
| The Worker does not answer | "Couldn't load your credits. Refresh to try again." The switch still works |

| `own` | Your account's line |
|---|---|
| `ready` | "Your Musubi account has its own AI. It takes over when these credits run out." |
| `spent` | "Your own Musubi AI has reached its limit." |
| `none` | "Your Musubi account has no AI of its own." |

The section is drawn with the settings, so whether AI is on shows at once. Only the two lines wait for the Worker, in the outline the portal draws for loading text, so nothing moves when they arrive. The page asks once when it opens and after each change. It does not poll.

When AI is off everywhere (the Worker's flag, or a tier of deployment with no Worker) the section is not drawn.

**The notice, version 1:** "Cire's AI features send what you type or upload, and the wedding details each feature needs, to Anthropic, a company in the United States. It may process them in other countries. Anthropic does not train its models on them and deletes them within 30 days, unless its safety checks flag something, when it can keep it for up to two years. Please leave out guests' health and dietary needs. AI can be wrong, so check what it suggests. Nothing is added to your wedding until you accept it."

The plans' descriptions in `cire/billing/src/products.ts`, the upgrade dialog and `cire/landing/src/lib/plans.ts` say how many credits each plan includes, once a feature that spends them is live.

### When a feature is refused

The Worker refuses before it calls the model, so a refused request costs nothing. Cire turns each answer into one the portal knows:

| Worker | Route | What the host reads |
|---|---|---|
| `limit_reached`, `no_payer` | 402 `ai_used_up` | This wedding's AI is used up |
| `limit_reached` with `blocked` `free_day`, or `ai_off` | 503 `ai_paused` | Cire's AI is paused. Try again later |
| `rate_limited`, `unavailable`, `declined` | 503 `ai_unavailable` | Cire couldn't do that. Try again in a few minutes |

After a refusal Cire asks for `standing` once, to tell the first two rows apart.

A feature can be refused while a few credits are left, because the Worker first holds the most the call could cost. The host then reads "Not enough credits are left for this."

### The alert

#3019 asks for an alert when free weddings reach their daily limit. Nothing reads the Worker's logs today (#501), so a log line is not an alert. When a refusal turns out to be `free_day` or `day`, cire-api inserts a row into `ai_alerts` (`day`, `kind`, primary key on both) with `ON CONFLICT DO NOTHING RETURNING`. The request that gets a row back emails the operator address, `CIRE_OPS_EMAIL`, once for that day and limit. The email names the limit, the day and the tier of deployment, and no wedding or person. The mail reuses the retry in `lib/reconcile-alert-email.ts`. Rows older than 30 days go in the 04:30 run.

### Data kept

| Where | What | How long |
|---|---|---|
| `weddings` | When AI was turned on, and which notice was shown | The wedding's life |
| `ai_included_queue` | A wedding id and two times | Until sent |
| `ai_alerts` | A day and a limit's name | 30 days |

The Worker already holds a wedding's fund with its owner's profile, and phase 2 already exports and erases it. The build updates `wiki/compliance/data-map.md`, `retention.md` and `subprocessors.md`, and the privacy pages, in its own pull request.

## Testing

End-to-end first. Each flow runs on the local stack with a stand-in for Anthropic and writes a JSON result. Until a real feature exists, they call phase 2's `probe`, with amounts small enough to run out.

1. A new Ivory wedding has AI off, and a feature is refused with nothing sent to the Worker.
2. An owner turns AI on, sees 30 credits, and spends them. The next request is refused and the stand-in records no call.
3. Once a person's first two Ivory weddings have spent 60 credits between them, their third is refused although it has spent none. Deleting the first two before making it changes nothing.
4. Free weddings reach the daily limit. A free wedding is refused, a Gold one still works, and one alert email is sent although three requests are refused.
5. An upgrade from Ivory to Gold raises the total to 300 at once and keeps what was spent. The same payment event sent twice adds nothing. The same for an unlock code.
6. The Worker is down during an upgrade. The upgrade succeeds, and the credits arrive when an owner opens the setting. In a second run nobody opens it, and the cron delivers them.
7. The owner who made the wedding leaves. The free limit then counts against the next owner.
8. An editor and an owner open the setting. Each sees their own account's line and not the other's. A viewer's request is refused.

Refusals that need their own tests: only an owner can press the switch; an old notice version is refused; `aiForWedding` refuses a viewer, a helper, a deleted wedding and a wedding with AI off; the `GET` carries no dollars and no profile id; `setIncluded` without `asOf` is refused.

A finding against a locked test goes in a new test file.

## Done when

The list in #3019 holds, read with decision 5 and the reading above of "one place" for the amounts, and the eight flows pass.

## Questions for the owner

Each has an answer the build will use unless you change it.

1. **Should turning AI off also stop a host from using their own Musubi AI in that wedding?** Recommended: yes, because the switch is about where the wedding's details go. If no, the switch covers only included AI, and the notice must be shown to each host who brings their own.
2. **Should an editor see how many credits are left?** Recommended: yes, since they spend them. If no, an editor learns only that AI is used up.
3. **When you lower a tier after a refund, should the credits fall too?** Recommended: yes, never below zero left. If no, a refunded Crimson keeps 600 credits.
