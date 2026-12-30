---
title: Package price laws
tags: [systems, cire, vendors, money, testing]
related:
  - "[[cire-vendors]]"
  - "[[cire-gift-payout-laws]]"
  - "[[account-deletion-laws]]"
  - "[[testing-patterns]]"
last-reviewed: 2026-12-30
---

# Package price laws

The rules of a vendor package's price ([[cire-vendors#Photos and packages]]) written as a small model in [Bend](https://bend-lang.org/) 2, with 17 laws proved about the model, and tests that run the same amounts and the same saves through the model and through the vendor portal's code and fail when the two disagree. The laws say four things: a typed price is stored exactly, the stored price is the one couples read, saving the form with nothing changed changes no price, and once a save is answered the stored prices are the ones on the form. The set lives beside the form, in [`cire/vendor/laws/package-price/`](../../cire/vendor/laws/package-price/). How an amount is read and written is a model of its own in [`tools/bend/`](../../tools/bend/), for any law set about money; [[account-deletion-laws]] says how a set is laid out, run and changed.

> [!important] What a proof shows here
> A proof shows a law holds in **the model**, over every amount, every number of decimals, every limit and every list of packages. It says nothing about the TypeScript by itself. The agreement tests are what tie the model to the code, and they check only the cases they run. A law is as true of the code as the model is faithful to it.

## How it fits together

```mermaid
flowchart LR
  A["tools/bend/amount.bend<br/>one amount: read, shown, printed"] ==> L["LAWS.bend + PROOF.bend<br/>(17 laws)"]
  S["tools/bend/amount_spec.bend<br/>what a typed amount is worth"] ==> L
  R["tools/bend/amount_proof.bend<br/>the lemmas"] ==> L
  P["package.bend<br/>the form's packages"] ==> L
  V["saving.bend<br/>which saves carry them"] ==> L
  A ==> M["model.mjs"]
  P ==> M
  V ==> M
  M ==> T["cire/vendor/tests/laws/"]
```

| File | Holds |
|---|---|
| `tools/bend/amount.bend` | Reading typed text to a currency's smallest unit, showing an amount in a field, printing it. It names no product, and takes the decimals and the limit as arguments |
| `tools/bend/amount_spec.bend`, `amount_proof.bend` | What a plain amount is and what it is worth; the lemmas, with the ones a set calls marked `# Theorem:` |
| `package.bend` | The packages as the form opens on them and sends them, and each currency's decimals |
| `saving.bend` | Whether a save carries the packages, and what the form knows of the stored ones after it |
| `SPEC.bend`, `LAWS.bend` | What the laws about the form mean, and the 17 laws |
| `proof_package.bend`, `proof_saving.bend`, `PROOF.bend` | The proofs about the form and its saves; `PROOF.bend` fills each law |
| `model.bend`, `model.mjs`, `model.d.mts` | The three models compiled for the agreement tests, committed, and their types |

A price is a whole number of its currency's smallest unit. Text is a list of characters from the last to the first, so a digit's place is its distance from the point; the test reverses each string. The model's defs and the code they follow:

| Model | The code |
|---|---|
| `amount:read` | `readAmount` ([`package-amount.ts`](../../cire/vendor/src/lib/package-amount.ts)), with its four refusals: nothing typed, no plain number, too many decimals, too high |
| `amount:shown` | `amountText`, in the same file: what the form's box shows for a stored price |
| `amount:printed` | The digits and point of `priceWords` ([`package-price.ts`](../../cire/places/src/package-price.ts)), which the couple's portal and the vendor's preview print |
| `decimals_of` | `decimalsOf` ([`amount.ts`](../../cire/places/src/amount.ts)): ISO 4217's decimals, or two for a code on no list |
| `currency_in`, `open`, `save` | `createPackageDrafts` ([`ListingPackages.tsx`](../../cire/vendor/src/components/ListingPackages.tsx)): the form's one currency, what each box opens with, and `read()`, which a save sends |
| `same`, `sends` | `samePackages` and `changed`, in the same file: a save carries the packages when they differ from the ones the form knows to be stored, and always while it does not know |
| `kept` | cire-api: a save with packages replaces the stored ones, and one without leaves them alone |
| `step` | `take`, `forget` and `startAnew`, and the calls to them in `handleSave` ([`ListingEditor.tsx`](../../cire/vendor/src/components/ListingEditor.tsx)): what the form knows after an edit, an answered save, a lost one, and a listing found gone |

## The laws

| Law | Says | Kept in the code by | Agreement test |
|---|---|---|---|
| `typed_price_stored_exactly` | A price is stored only from a plain amount: digits with at most one point, no more decimals than the currency has, at most the limit. It is stored as exactly the number typed | `readAmount` joins the digits typed, adds the zeros left out and reads the result as one whole number; it never multiplies | "is stored as exactly the number typed", "is refused when it is no plain number", and both draws of typed text, one of them also against whole-number arithmetic |
| `plain_price_taken` | Every plain amount in range is taken | The `PLAIN` pattern, and a limit that lets the limit itself through | "is stored as exactly the number typed", with the limit in 0, 2 and 3 decimals |
| `extra_decimals_refused` | More decimals than the currency has is refused, never rounded, even when they are zeros | The count of the digits after the point, before anything is read as a number | "with more decimals than its currency has is refused, never rounded" |
| `over_limit_refused` | A price over the limit is refused, never lowered to it | `MAX_AMOUNT` | "over the limit is refused, never lowered to it" |
| `same_text_same_number` | Text left in the box while the vendor picks another currency is the same number in both, or is refused | `read()` takes the decimals of the currency now chosen | "one text in two currencies", "another currency picked with the amount left as it was" |
| `shown_price_reads_back` | What the form shows for a stored price reads back as that price | `amountText`: every decimal, or none for a whole amount | "is shown in the form as the model shows it, and reads back as the same price" |
| `printed_price_reads_back` | What a couple reads for a stored price reads back as that price | `priceWords` divides by the same power of ten and prints as many decimals | "is printed to a couple as the model prints it", in browsers that give every currency 0 and 2 decimals |
| `printed_with_its_decimals` | A couple reads exactly the currency's number of decimals | `priceWords` names both the least and the most decimals, so the browser's own count is not used | same |
| `written_in_digits` | A price is shown and printed in the digits 0 to 9 and at most a point | `String` and `toFixed`, which write no exponent below 10^21 | both of the two above |
| `no_two_prices_shown_alike` | Two prices in one currency never show the same in the form | The two laws on reading back | "is never shown or printed like the price next to it, at either end of the range" |
| `no_two_prices_printed_alike` | Two prices in one currency never read the same to a couple | same | same |
| `untouched_form_changes_no_price` | A form opened and saved untouched sends, when it sends anything, the prices that were saved: amount, currency, kind, order and number | `draftOf` and `read()` | "sends the prices that were saved", "does what the model does on listings drawn from a fixed seed", "saves over the wire what it was given" |
| `untouched_form_saves` | Prices in one currency and in range are never refused by an untouched save | same | same |
| `other_currency_asked_for_again` | Prices in two currencies are not saved until the vendor writes again the ones not in the form's | `draftOf` opens an amount in another currency empty, and `read()` answers `null` for an empty amount | "is not saved while a price is in another currency" |
| `answered_save_stores_the_form` | When the form knows what is stored, or the save carries the packages, the stored prices after an answered save are the ones on the form | `changed` leaves out only packages equal to the known ones | "stores the prices the form shows, after any edits and any saves answered, lost or finding the listing gone" |
| `unsure_save_sends` | While the form does not know what is stored, every save carries the packages, an empty list included | `forget`, called for a save whose answer was lost, and for a save to a listing the form did not open on | same, and "sends the packages after one whose answer was lost" |
| `save_left_out_changes_no_price` | A save that leaves the packages out changes no stored price | The body has no `packages`, and cire-api then writes none | same as the first |

Beside the last three, `proof_saving.bend` proves a theorem, `walk_stores_the_form`: a form that opens on what is stored stores what it shows with its next answered save, after any run of edits and of saves answered, lost or finding the listing gone, when nobody else changes the packages meanwhile.

Each law about an amount holds for any number of decimals and any limit, so for the code's 0, 2 and 3 decimals and its limit of 9,000,000,000,000. Which decimals a currency has is a fact and not a law: `cire/places/tests/amount.test.ts` holds the table to ISO 4217, and the agreement test holds the two for a code on no list.

The agreement test is [`package-price.test.ts`](../../cire/vendor/tests/laws/package-price.test.ts) for the functions and [`package-price-form.dom.test.tsx`](../../cire/vendor/tests/laws/package-price-form.dom.test.tsx) for the form, which it opens on a stored listing and reads back untouched, 1,500 drawn listings among them, and saves whole twice. The amounts it tries ([`package-price-amounts.ts`](../../cire/vendor/tests/laws/package-price-amounts.ts)) are the first thousand, both ends of the range, each side of every power of ten and of two, amounts whose division is not exact in binary, and 6,000 drawn from a fixed seed, a thousand of them just under the limit, for each number of decimals.

The last three laws have a test of their own, [`package-price-saves.dom.test.tsx`](../../cire/vendor/tests/laws/package-price-saves.dom.test.tsx). It opens the whole form over a stand-in for cire-api that keeps a listing, and takes 40 walks of 14 steps from eight fixed seeds: a package added, removed or priced again, and a save that is answered, lost with or without being stored, or finds the listing gone. After each step the stored prices, the boxes and whether the save carried packages are the model's.

**Past the form**, [`cire/api/tests/routes/vendor-package-price.test.ts`](../../cire/api/tests/routes/vendor-package-price.test.ts) sends amounts to cire-api over HTTP and compares the number sent with the number answered, stored and read again, and checks that an amount over the limit, below zero or not whole is refused. It uses no model: what it checks is that a number comes back as itself.

## Why floating point is safe here

The model divides whole numbers. `amountText` and `priceWords` divide by a power of ten in floating point, and only then print a fixed number of decimals. The result is the same digits for every price in range:

- Both numbers divided are exact: the largest price, 9,000,000,000,000, is below 2^53, about 9,007,000,000,000,000.
- One division is off by at most 1 part in 2^53. For the largest price that is a thousandth of a smallest unit, and `toFixed` and `Intl.NumberFormat` choose the nearest decimal, so they would need half a unit to choose another.
- `amountText` drops the decimals when the quotient is whole. A quotient that is not whole is at least one smallest unit from a whole number, far more than the error, so none is taken for whole.

`readAmount` reads one whole number from digits. A number of up to 2^53 is read exactly, and a larger one cannot round down to the limit. A limit raised past 2^52, or an amount multiplied or added in floating point before it is printed, would need this argument again.

## What the proofs and the test do not show

- **JavaScript's numbers**, as above: the argument is on this page and pressed by the test's amounts, and is not a proof.
- **The words around a price.** The currency's sign or code, the commas and the "From" or "per person" are not in the model. The test reads the digits out of `priceWords` in English (Australia); a language that groups or writes digits another way is not tried.
- **The whole of the form.** A package's name and description, the limit of six, and what the form does with an answer that comes after it has moved on (`take`) are not modelled; [`ListingPackages.drafts.dom.test.tsx`](../../cire/vendor/tests/components/ListingPackages.drafts.dom.test.tsx) covers the last. A package added, moved or removed is an edit to any other list in the saving model, which does not say how the form makes it. The model's region stands for the currency of a form whose packages have no price yet, which no price takes.
- **Two writers at once.** In the saving model a lost save was stored or never will be, and nobody else changes the packages. A save with no answer that is stored after a later one, and a colleague's change between two saves, are outside it: the last write stands.
- **Numbers past 2^48.** The laws hold for any, but the compiled model stops at one over 2^48 - 1. The test counts that as too high, which such an amount is, and checks that the code refuses it.
- **Two copies of the limit.** The form's `MAX_AMOUNT` and cire-api's `Minor` ([`schemas/vendors.ts`](../../cire/api/src/schemas/vendors.ts)) are separate constants. Each test holds its own side to 9,000,000,000,000.
- **D1.** cire-api's test runs on bun:sqlite, not on D1's own engine.
- **Which checker said so, and the compiler.** As for the deletion sets ([[account-deletion-laws#What the proofs and the tests do not show]]).
- **Cases not run.** A disagreement on an amount the test does not try goes unseen.

## Running it

```bash
bash tools/bend/bend.sh prove cire/vendor/laws/package-price   # ALL PROOFS CHECK
bun run --cwd tools/bend check                                 # every set, and each model.mjs against a fresh build
bunx --bun vitest run --project 'unit*' tests/laws             # in cire/vendor
bun test --preload ./tests/test-helpers/metrics-harness.ts tests/routes/vendor-package-price.test.ts   # in cire/api
```

After any change to `package.bend`, `saving.bend` or `tools/bend/amount.bend`, rebuild and stage `model.mjs` (`bun run --cwd tools/bend build`); CI's `Bend proofs` job fails when it is not byte for byte what `model.bend` builds. `amount.bend` may be read by other sets, so a change to it is proved in all of them. A law changes only by the owner's decision.
