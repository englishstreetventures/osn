# The laws of a money gift's amount: what a guest types, what they are shown,
# what Stripe charges, what the couple's row holds and what a refund records
# are one amount of money. Each is a claim about the model in gift.bend and
# tools/bend/amount.bend, which follow cire's code;
# wiki/cire/cire-gift-amount-laws.md names the code that keeps each one and the
# agreement tests that tie the model to it. PROOF.bend proves every law.
#
# An amount is a whole number of its currency's smallest unit. A currency is
# two numbers, `iso` and `stripe`: the decimals its amounts are kept and shown
# in, and the decimals of the figure Stripe takes. Every law holds for any two,
# and for any least and most a currency takes, so for every currency in the
# code's tables. A law here changes only by the owner's decision.

import Base
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ./gift.bend as M
import ./SPEC.bend as Spec

# What is typed
# -------------

# LAW: an amount typed with no more decimals than its currency can be charged
# in is taken as exactly the number typed, or refused as under the least or
# over the most.
law typed_exactly:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for p: Typed.Typed
  for digit: {Typed.has_digit(p) == True{} : Bool}
  for fine: {Nat.is_le(Typed.decimals_typed(p), Nat.min(iso, stripe)) == True{} : Bool}
  {M.read(least, most, iso, stripe, Typed.text(p)) == Spec.limits(least, most, Typed.worth(iso, p)) : M.Read}

# LAW: an amount typed with `1 + j` decimals more is rounded to the nearest
# that can be charged, half-way going up: the number typed and half a unit is
# `units` whole ones and a rest smaller than one.
law typed_finer_rounds_half_up:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for p: Typed.Typed
  for j: Nat
  for digit: {Typed.has_digit(p) == True{} : Bool}
  for small: {Spec.small_digits(p) == True{} : Bool}
  for finer: {Typed.decimals_typed(p) == Nat.add(1n+j, Nat.min(iso, stripe)) : Nat}
  exs units: Nat
  exs rest: Nat
  {M.read(least, most, iso, stripe, Typed.text(p)) == Spec.limits(least, most, Typed.tens(Nat.sub(iso, stripe), units)) : M.Read}
    & ({Nat.add(Spec.unpointed(p), Typed.tens(j, 5n)) == Nat.add(rest, Typed.tens(1n+j, units)) : Nat}
    & {Nat.is_lt(rest, Typed.tens(1n+j, 1n)) == True{} : Bool})

# LAW: nothing but a plain amount is ever sent to Stripe: digits with at most
# one point and at least one digit, and white space around them or none.
law only_plain_amounts_sent:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for t: +List<A.Ch>
  for gift: M.Gift
  for given: {M.give(least, most, iso, stripe, t) == Some{gift} : Maybe<&2, M.Gift>}
  exs p: Typed.Typed
  {t == Typed.text(p) : +List<A.Ch>} & {Typed.has_digit(p) == True{} : Bool}

# LAW: no gift under the least or over the most its currency takes is ever
# sent to Stripe or given a row.
law only_within_limits_sent:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for t: +List<A.Ch>
  for row: Nat
  for shown: +List<A.Ch>
  for figure: Nat
  for given: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}
  {(Nat.is_le(least, row) && Nat.is_le(row, most)) == True{} : Bool}

# One amount
# ----------

# LAW: the amount the guest is shown is exactly the row's.
law shown_is_the_row:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for t: +List<A.Ch>
  for row: Nat
  for shown: +List<A.Ch>
  for figure: Nat
  for given: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}
  {A.read(most, iso, shown) == A.Stored{row} : A.Read}

# LAW: Stripe charges exactly the row's amount of money: the figure over ten to
# the power `stripe` is the row over ten to the power `iso`.
law stripe_charges_the_row:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for t: +List<A.Ch>
  for row: Nat
  for shown: +List<A.Ch>
  for figure: Nat
  for given: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}
  {Typed.tens(iso, figure) == Typed.tens(stripe, row) : Nat}

# LAW: when Stripe says the figure was paid, it is read as the row's amount.
law paid_is_the_row:
  for least: Nat
  for most: Nat
  for iso: Nat
  for stripe: Nat
  for t: +List<A.Ch>
  for row: Nat
  for shown: +List<A.Ch>
  for figure: Nat
  for given: {M.give(least, most, iso, stripe, t) == Some{M.Gift{row, shown, figure}} : Maybe<&2, M.Gift>}
  {M.from_stripe(iso, stripe, figure) == Some{row} : Maybe<&2, Nat>}

# LAW: any figure of Stripe's that is read at all is read as the same money.
law stripe_figure_is_the_same_money:
  for iso: Nat
  for stripe: Nat
  for figure: Nat
  for minor: Nat
  for said: {M.from_stripe(iso, stripe, figure) == Some{minor} : Maybe<&2, Nat>}
  {Typed.tens(iso, figure) == Typed.tens(stripe, minor) : Nat}

# Refunds
# -------

# LAW: whatever notices Stripe sends, in whatever order, no refund recorded is
# more than the gift.
law refund_within_the_gift:
  for notices: +List<Nat>
  for row: Nat
  for iso: Nat
  for stripe: Nat
  {Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), row) == True{} : Bool}

# LAW: later notices never lower the refund recorded.
law refund_never_falls:
  for earlier: +List<Nat>
  for later: +List<Nat>
  for row: Nat
  for iso: Nat
  for stripe: Nat
  {Nat.is_le(M.refunded(earlier, row, iso, stripe, 0n), M.refunded(Spec.then(earlier, later), row, iso, stripe, 0n)) == True{} : Bool}

# LAW: a refund Stripe states, up to the whole gift, is never recorded short.
law refund_never_short:
  for earlier: +List<Nat>
  for figure: Nat
  for later: +List<Nat>
  for row: Nat
  for iso: Nat
  for stripe: Nat
  for minor: Nat
  for said: {M.from_stripe(iso, stripe, figure) == Some{minor} : Maybe<&2, Nat>}
  for within: {Nat.is_le(minor, row) == True{} : Bool}
  {Nat.is_le(minor, M.refunded(Spec.then(earlier, figure <> later), row, iso, stripe, 0n)) == True{} : Bool}

# LAW: a refund is never recorded as more than Stripe has stated.
law refund_never_over_stripe:
  for notices: +List<Nat>
  for row: Nat
  for iso: Nat
  for stripe: Nat
  for x: Nat
  for stated: {Spec.all_at_most(notices, iso, stripe, x) == True{} : Bool}
  {Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), x) == True{} : Bool}
