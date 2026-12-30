---
title: Gift amount laws
tags: [systems, cire, payments, testing]
related:
  - "[[cire-registry]]"
  - "[[cire-gift-payout-laws]]"
  - "[[account-deletion-laws]]"
  - "[[cire-budget]]"
  - "[[testing-patterns]]"
last-reviewed: 2026-12-30
---

# Gift amount laws

What a guest types, what the page says they will give, what Stripe charges, what the couple's row holds and what a refund records are one amount of money, in every currency a wedding can use. This page covers how the code keeps that, the twelve laws proved about a model of it in [Bend](https://bend-lang.org/) 2, and the tests that tie the model to the code. The set is in [`cire/api/laws/gift-amount/`](../../cire/api/laws/gift-amount/); [[account-deletion-laws]] says how a set is laid out, run and changed.

> [!important] What a proof shows here
> A proof shows a law holds in **the model**, for any text, any limits and any number of decimals. It says nothing about the TypeScript by itself. The agreement tests are what tie the model to the code, and they check only the cases they run.

## Two tables decide the decimals

An amount is stored as a whole number of its currency's smallest unit. How many decimals that unit has is never read from the browser: `Intl.NumberFormat` gives the forint, the rupiah, the Colombian peso and others no decimals in some browsers and two in others, and a figure turned into minor units with the wrong one is a hundred times too small.

| Table                                           | Where                                                                         | Source                                                         | Test                                                                                                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A currency's decimals: none, three, or else two | `decimalsOf` in [`amount.ts`](../../cire/places/src/amount.ts)                | ISO 4217                                                       | `cire/places/tests/amount.test.ts`, against the dated copy in `tests/iso-4217-minor-units.ts`, with `Intl.NumberFormat` replaced by one that gives every currency no decimals |
| Where Stripe counts otherwise                   | `STRIPE_DECIMALS` in [`gift-amount.ts`](../../cire/places/src/gift-amount.ts) | [Stripe's currencies page](https://docs.stripe.com/currencies) | `cire/places/tests/gift-amount.test.ts`, against the dated copy in `tests/stripe-currencies.ts`                                                                               |

Three currencies differ at Stripe:

| Currency                                      | ISO 4217     | Stripe's figure         | A gift of 5,000                |
| --------------------------------------------- | ------------ | ----------------------- | ------------------------------ |
| Icelandic króna (ISK), Ugandan shilling (UGX) | no decimals  | times 100, ending in 00 | row 5000, `unit_amount` 500000 |
| Malagasy ariary (MGA)                         | two decimals | no decimals             | row 500000, `unit_amount` 5000 |

`toStripeAmount` and `fromStripeAmount` are the only code that turns a gift's row into Stripe's figure and back. Budgets, quotes and the couple's own prices use the first table alone, since none of them goes to Stripe.

## What a guest is offered

`giftAmounts(currency)` gives the three amounts on the buttons, the least and the most. They are 50, 100 and 200, from 5 to 10,000, times a power of ten that brings 50 nearest to A$50: 5,000, 10,000 and 20,000 forints, from 500 to 1,000,000. Dollars, euros and pounds use the numbers as they stand, yen times 100. The Bahraini and Kuwaiti dinars and the Omani rial go down a step, to 5, 10 and 20.

_Measured 2026-12-30 — the powers are picked from that day's rates at `open.er-api.com`, kept to two figures in `cire/places/tests/aud-rates.ts`. A test holds each power to them._

The powers do not follow later rates. A currency that has gained or lost a great deal keeps its power until someone changes the table.

A test holds every least amount above [the least Stripe charges](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts), where Stripe names one, and every most within Stripe's twelve digits. Stripe's currency pages do not name the Iranian rial at all, so the test leaves it out.

## How it fits together

```mermaid
flowchart LR
  A["tools/bend/amount.bend<br/>text and amounts"] ==> G["gift.bend<br/>one gift"]
  G ==> L["LAWS.bend + PROOF.bend<br/>(12 laws)"]
  G ==> M["model.mjs"]
  M ==> T1["cire/api/tests/laws/<br/>gift-amount.test.ts"]
  M ==> T2["cire/invites/tests/laws/<br/>gift-amount.test.tsx"]
```

| File                                     | Holds                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `gift.bend`                              | Reading a typed amount, its rounding and limits, Stripe's figure and back, and a run of refund notices |
| `SPEC.bend`, `LAWS.bend`                 | What the laws mean, written without the model's own helpers, and the 12 laws                           |
| `proof_*.bend`, `PROOF.bend`             | The proofs, by area                                                                                    |
| `model.bend`, `model.mjs`, `model.d.mts` | `gift.bend` compiled for the agreement tests, committed, and its types                                 |

`tools/bend/amount.bend` is a model of typed text and amounts that names no product; [`tools/bend/README.md`](../../tools/bend/README.md) describes it. A currency in the model is two numbers, its decimals and Stripe's, so the laws hold for any table.

| In the model               | The code                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`                     | `readGift` ([`gift-amount.ts`](../../cire/places/src/gift-amount.ts)), which the guest's page and the contribute route both call on the same text                                                                                                                   |
| `give`                     | a press of "Continue to payment": the row and the `unit_amount` that `POST …/registry/contribute` writes and sends ([`registry-guest.ts`](../../cire/api/src/routes/registry-guest.ts), [`stripe.ts`](../../cire/api/src/services/stripe.ts)), and the amount shown |
| `to_stripe`, `from_stripe` | `toStripeAmount`, `fromStripeAmount`                                                                                                                                                                                                                                |
| `refunded`                 | the refund `refundContribution` records after a run of `charge.refunded` events ([`registry.ts`](../../cire/api/src/services/registry.ts))                                                                                                                          |

## The laws

| Law                               | Says                                                                                                                                                      | Kept in the code by                                                                                                 |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `typed_exactly`                   | An amount typed with no more decimals than its currency can be charged in is taken as exactly that number, or refused as under the least or over the most | `roundedMinor` works on the digits typed, never on a floating-point product                                         |
| `typed_finer_rounds_half_up`      | An amount typed with more decimals is rounded to the nearest that can be charged, half-way going up                                                       | The same function: the first digit cut off decides. The rounding is the owner's decision of 30 December 2026        |
| `only_plain_amounts_sent`         | Nothing but digits with at most one point, and white space around them, ever reaches Stripe                                                               | `readGift`'s pattern. A comma, a sign, an exponent or a currency mark is refused, and the page says how to write it |
| `only_within_limits_sent`         | No gift under the least or over the most gets a row or reaches Stripe                                                                                     | `readGift` holds the rounded amount to `giftAmounts`                                                                |
| `shown_is_the_row`                | The amount the guest is shown is exactly the row's                                                                                                        | `formatGiftPrice` prints with `decimalsOf` as both the least and the most decimals.                                 |
| `stripe_charges_the_row`          | Stripe's figure is the row's amount of money                                                                                                              | `toStripeAmount`; for the ariary, `readGift` rounds to whole ariary first, so nothing is cut off                    |
| `paid_is_the_row`                 | When Stripe says the figure was paid, it is read as the row's amount                                                                                      | `settleContribution` compares what was paid with `toStripeAmount` of the row, and logs a warning where they differ  |
| `stripe_figure_is_the_same_money` | Any figure of Stripe's that is read at all is read as the same money                                                                                      | `fromStripeAmount` answers null for a figure that is no whole number of the currency's unit                         |
| `refund_within_the_gift`          | No refund recorded is more than the gift                                                                                                                  | The `min(amount_minor, …)` in `refundContribution`'s own `UPDATE`                                                   |
| `refund_never_falls`              | A later notice never lowers the refund recorded                                                                                                           | The `max(…)` in the same statement                                                                                  |
| `refund_never_short`              | A refund Stripe states, up to the whole gift, is never recorded short                                                                                     | The same statement writes the larger of the two                                                                     |
| `refund_never_over_stripe`        | A refund is never recorded as more than Stripe has stated                                                                                                 | Nothing else writes `refunded_amount_minor`                                                                         |

A law changes only by the owner's decision.

## The agreement tests

Both read the model's texts from [`gift-amount-model.ts`](../../cire/api/tests/laws/gift-amount-model.ts): twenty that are no plain amount, each limit and its neighbours down to half a unit, and amounts drawn from a fixed seed with up to five decimals and stray white space.

- **[In cire-api](../../cire/api/tests/laws/gift-amount.test.ts)**, for every currency `@cire/places` lists: `readGift`, `toStripeAmount`, `fromStripeAmount` and the printed amount give what the model gives. Then, for one currency of each kind (its decimals, Stripe's decimals and its size), gifts go through the real route, a real `createStripeClient` over a stub `fetch`, and the signed webhook: a refused text writes no row and calls nobody, a taken one gives the model's row and figure, and a run of one to four refund notices records what the model records.
- **[On the guest site](../../cire/invites/tests/laws/gift-amount.test.tsx)**, for every currency, in a browser whose `Intl.NumberFormat` gives no currency any decimals: the button, the line under the field and the request body follow the model, and each amount on offer is sent as it is shown.

`cire/invites/turbo.json` names the model and the helpers it borrows from `@cire/api`, so a change to one re-runs the guest site's suite.

`cire-registry-money` gives 5,000 forints end to end ([[testing-patterns#The end-to-end suite]]).

## What the proofs and the tests do not show

- **The tables.** A law holds for any decimals, so it cannot say the forint has two. The table tests do, against copies dated 30 December 2026. When Stripe changes its page, the copy is out of date until someone reads the page again.
- **Three-decimal currencies at Stripe.** Its currencies page names none, so the code sends a dinar figure in thousandths, as ISO 4217 counts it, and nothing here shows that Stripe reads it so. Older guidance of Stripe's did, and asked that the last digit be 0, which would refuse a gift such as 5.125 dinars. No such gift can be made while no Stripe account that takes cards settles in one of these currencies, since cash gifts open only when the account's currency is the wedding's. Settle this with Stripe before that changes.
- **What Stripe does with the figure.** The model stops at the figure sent. The nightly sandbox flow pays one gift in Australian dollars.
- **Which currencies Stripe takes.** An account settles in few of the currencies on the list, and Stripe decides which.
- **The guest's own currency.** Stripe may charge a guest abroad in theirs ([[cire-registry#Money]]); the session's figure and the row stay in the wedding's.
- **Disputes, and the total of several gifts.** A dispute changes a gift's status, not its amount. Totals are sums in SQL.
- **Races.** Two notices at once are not staged; the `UPDATE` reads and writes the row in one statement.
- **The compiled model's size.** It counts below 2^48, so no test types a larger amount. Every most a currency takes is well under that.
- **Other money.** Budgets, quotes, listing prices and plan prices have no set here: englishstreetventures/osn#3270.

## Running it

```bash
bash tools/bend/bend.sh prove cire/api/laws/gift-amount   # ALL PROOFS CHECK
bun run --cwd tools/bend check                            # every set, and each model.mjs against a fresh build
bun test tests/laws/gift-amount.test.ts                   # in cire/api
bun run test tests/laws                                   # in cire/invites
```

After a change to `gift.bend` or `tools/bend/amount.bend`, rebuild and stage `model.mjs` (`bun run --cwd tools/bend build`).
