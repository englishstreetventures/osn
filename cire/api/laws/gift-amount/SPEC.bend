# What the laws say about a gift, written without the model's own helpers, so
# the model cannot weaken them.

import Base
import ../../../../tools/bend/amount_spec.bend as Typed
import ./gift.bend as M

# Every digit is one from 0 to 9.
def small(ds: +List<Nat>) -> Bool:
  match ds:
    case Nil{}:
      True{}
    case d <> rest:
      Nat.is_lt(d, 10n) && small(rest)

def small_digits(p: Typed.Typed) -> Bool:
  match p:
    case Typed.Whole{before, whole, after}:
      small(whole)
    case Typed.Pointed{before, whole, fraction, after}:
      small(fraction) && small(whole)

# The number typed with its point left out: "12.345" is 12345.
def unpointed(+p: Typed.Typed) -> Nat:
  Typed.worth(Typed.decimals_typed(p), p)

# What a gift of `n` meets: the least and the most its currency takes.
def limits(+least: Nat, +most: Nat, +n: Nat) -> M.Read:
  Bool.pick(M.Read, Nat.is_lt(n, least), M.TooLow{},
    Bool.pick(M.Read, Nat.is_gt(n, most), M.TooHigh{}, M.Taken{n}))

# `ns`, then `ms`.
def then(ns: +List<Nat>, ms: +List<Nat>) -> +List<Nat>:
  match ns:
    case Nil{}:
      ms
    case n <> rest:
      n <> then(rest, ms)

def says_at_most(said: Maybe<&2, Nat>, +x: Nat) -> Bool:
  match said:
    case None{}:
      True{}
    case Some{n}:
      Nat.is_le(n, x)

# None of Stripe's notices says more than `x` of the row's smallest unit.
def all_at_most(notices: +List<Nat>, +iso: Nat, +stripe: Nat, +x: Nat) -> Bool:
  match notices:
    case Nil{}:
      True{}
    case figure <> rest:
      says_at_most(M.from_stripe(iso, stripe, figure), x) && all_at_most(rest, iso, stripe, x)
