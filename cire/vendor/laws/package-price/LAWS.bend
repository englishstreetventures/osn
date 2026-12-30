# The laws of a vendor package's price: what a vendor types is stored exactly,
# the stored price is the one couples read, saving the form with nothing
# changed changes no price, and a save leaves the prices out only when the form
# knows that they are stored. Each is a claim about the model in package.bend,
# saving.bend and tools/bend/amount.bend, which follow the vendor portal's code;
# wiki/cire/cire-package-price-laws.md names the code that keeps each one and
# the agreement test that ties the model to it. PROOF.bend proves every law.
#
# A price is a whole number of its currency's smallest unit. Every law holds
# for a currency with any number of decimals and for any limit, so for the
# code's 0, 2 and 3 decimals and its limit of 9,000,000,000,000.
# A law here changes only by the owner's decision.

import Base
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ./package.bend as M
import ./saving.bend as S
import ./SPEC.bend as Spec

# Typing a price
# --------------

# LAW: a price is stored only from a plain amount, and as exactly the number
# typed: digits with at most one point, no more decimals than the currency has,
# at most the limit, the whole part and the decimals each kept in full.
law typed_price_stored_exactly:
  for limit: Nat
  for decimals: Nat
  for t: +List<A.Ch>
  for minor: Nat
  for taken: {A.read(limit, decimals, t) == A.Stored{minor} : A.Read}
  exs p: Typed.Typed
  Typed.kept(limit, decimals, t, minor, p)

# LAW: every plain amount with no more decimals than its currency has, and
# worth no more than the limit, is taken.
law plain_price_taken:
  for limit: Nat
  for decimals: Nat
  for p: Typed.Typed
  for digit: {Typed.has_digit(p) == True{} : Bool}
  for fine: {Nat.is_le(Typed.decimals_typed(p), decimals) == True{} : Bool}
  for low: {Nat.is_le(Typed.worth(decimals, p), limit) == True{} : Bool}
  {A.read(limit, decimals, Typed.text(p)) == A.Stored{Typed.worth(decimals, p)} : A.Read}

# LAW: a price with more decimals than its currency has is refused, never
# rounded.
law extra_decimals_refused:
  for limit: Nat
  for decimals: Nat
  for p: Typed.Typed
  for digit: {Typed.has_digit(p) == True{} : Bool}
  for extra: {Nat.is_gt(Typed.decimals_typed(p), decimals) == True{} : Bool}
  {A.read(limit, decimals, Typed.text(p)) == A.TooFine{} : A.Read}

# LAW: a price over the limit is refused, never lowered to it.
law over_limit_refused:
  for limit: Nat
  for decimals: Nat
  for p: Typed.Typed
  for digit: {Typed.has_digit(p) == True{} : Bool}
  for fine: {Nat.is_le(Typed.decimals_typed(p), decimals) == True{} : Bool}
  for high: {Nat.is_gt(Typed.worth(decimals, p), limit) == True{} : Bool}
  {A.read(limit, decimals, Typed.text(p)) == A.TooHigh{} : A.Read}

# LAW: a text left in the box while the vendor picks another currency is the
# same number in both, each in its own smallest unit, or is refused.
law same_text_same_number:
  for t: +List<A.Ch>
  for limit: Nat
  for decimals: Nat
  for minor: Nat
  for other_limit: Nat
  for other_decimals: Nat
  for other_minor: Nat
  for taken: {A.read(limit, decimals, t) == A.Stored{minor} : A.Read}
  for other_taken: {A.read(other_limit, other_decimals, t) == A.Stored{other_minor} : A.Read}
  {Typed.tens(other_decimals, minor) == Typed.tens(decimals, other_minor) : Nat}

# Reading a stored price
# ----------------------

# LAW: what the form shows for a stored price reads back as that price.
law shown_price_reads_back:
  for limit: Nat
  for decimals: Nat
  for minor: Nat
  for low: {Nat.is_le(minor, limit) == True{} : Bool}
  {A.read(limit, decimals, A.shown(decimals, minor)) == A.Stored{minor} : A.Read}

# LAW: what a couple reads for a stored price reads back as that price.
law printed_price_reads_back:
  for limit: Nat
  for decimals: Nat
  for minor: Nat
  for low: {Nat.is_le(minor, limit) == True{} : Bool}
  {A.read(limit, decimals, A.printed(decimals, minor)) == A.Stored{minor} : A.Read}

# LAW: a couple reads a price with exactly its currency's decimals.
law printed_with_its_decimals:
  for decimals: Nat
  for minor: Nat
  {Typed.decimals_after(A.printed(decimals, minor), 0n) == decimals : Nat}

# LAW: a price is shown and printed in the digits 0 to 9 and at most a point.
law written_in_digits:
  for decimals: Nat
  for minor: Nat
  {(Typed.written_in_digits(A.shown(decimals, minor)) && Typed.written_in_digits(A.printed(decimals, minor))) == True{} : Bool}

# LAW: two different prices in one currency never show the same in the form.
law no_two_prices_shown_alike:
  for decimals: Nat
  for m: Nat
  for n: Nat
  for alike: {A.shown(decimals, m) == A.shown(decimals, n) : +List<A.Ch>}
  {m == n : Nat}

# LAW: two different prices in one currency never read the same to a couple.
law no_two_prices_printed_alike:
  for decimals: Nat
  for m: Nat
  for n: Nat
  for alike: {A.printed(decimals, m) == A.printed(decimals, n) : +List<A.Ch>}
  {m == n : Nat}

# The form
# --------

# LAW: opening the form and saving it untouched changes no price, no currency
# and no kind of price, and adds or drops none: what is sent, when anything is,
# is what was saved.
law untouched_form_changes_no_price:
  for limit: Nat
  for table: +List<M.Entry>
  for region: Nat
  for saved: +List<Maybe<&2, M.Price>>
  for sent: +List<Maybe<&2, M.Price>>
  for save: {M.untouched(limit, table, region, saved) == Some{sent} : Maybe<&2, +List<Maybe<&2, M.Price>>>}
  {sent == saved : +List<Maybe<&2, M.Price>>}

# LAW: packages whose prices are in one currency and in range are never
# refused when the form is saved untouched.
law untouched_form_saves:
  for limit: Nat
  for table: +List<M.Entry>
  for region: Nat
  for saved: +List<Maybe<&2, M.Price>>
  for one: {Spec.one_currency(saved) == True{} : Bool}
  for low: {Spec.within(limit, saved) == True{} : Bool}
  {M.untouched(limit, table, region, saved) == Some{saved} : Maybe<&2, +List<Maybe<&2, M.Price>>>}

# LAW: packages with prices in two currencies are not saved until the vendor
# writes again the ones that are not in the form's: no amount is carried from
# one currency to another.
law other_currency_asked_for_again:
  for limit: Nat
  for table: +List<M.Entry>
  for region: Nat
  for saved: +List<Maybe<&2, M.Price>>
  for two: {Spec.one_currency(saved) == False{} : Bool}
  {M.untouched(limit, table, region, saved) == None{} : Maybe<&2, +List<Maybe<&2, M.Price>>>}

# Which saves carry the packages
# ------------------------------
#
# A save may leave the packages out, and then the API leaves the stored ones
# alone. `known` is what the form knows to be stored, or none when it does not
# know: a save whose answer was lost may have changed it.

# LAW: when the form knows what is stored, or the save sends the packages, the
# stored prices after an answered save are the ones the form shows.
law answered_save_stores_the_form:
  for shown: +List<Maybe<&2, M.Price>>
  for known: Maybe<&2, +List<Maybe<&2, M.Price>>>
  for stored: +List<Maybe<&2, M.Price>>
  for sure: {known == Some{stored} : Maybe<&2, +List<Maybe<&2, M.Price>>>} | {S.sends(shown, known) == True{} : Bool}
  {S.kept(shown, known, stored) == shown : +List<Maybe<&2, M.Price>>}

# LAW: while the form does not know what is stored, every save sends the
# packages, a form with none included.
law unsure_save_sends:
  for shown: +List<Maybe<&2, M.Price>>
  {S.sends(shown, None{}) == True{} : Bool}

# LAW: a save that leaves the packages out changes no stored price.
law save_left_out_changes_no_price:
  for shown: +List<Maybe<&2, M.Price>>
  for known: Maybe<&2, +List<Maybe<&2, M.Price>>>
  for stored: +List<Maybe<&2, M.Price>>
  for left_out: {S.sends(shown, known) == False{} : Bool}
  {S.kept(shown, known, stored) == stored : +List<Maybe<&2, M.Price>>}
