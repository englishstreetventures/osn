# A money gift's amount, from the text a guest types to the row the couple
# read: read and rounded to what the currency can be charged, held to the
# currency's limits, sent to Stripe in Stripe's own decimals, turned back when
# Stripe says it was paid or given back, and kept as a refund. It follows
# readGift, toStripeAmount and fromStripeAmount in cire/places/src and the
# writes in cire/api/src/services/registry.ts.
#
# Text, digits and amounts are as in tools/bend/amount.bend. A currency is two
# numbers: `iso`, the decimals its row and its printed amount have, and
# `stripe`, the decimals of the figure Stripe takes.

import Base
import ../../../../tools/bend/amount.bend as A

# What reading a guest's text answers: the gift in the currency's smallest
# unit, or why there is none.
type Read is Data:
  Taken{minor: Nat}
  Missing{}
  NotPlain{}
  TooLow{}
  TooHigh{}

# Rounding
# --------

# One more unit where the first digit cut off is 5 or over.
def carry(up: Bool, n: Nat) -> Nat:
  match up:
    case True{}:
      1n+n
    case False{}:
      n

# `ds` without its last `k` digits, `cut` being the digit cut off before them.
def rounded(k: Nat, +ds: +List<Nat>, cut: Nat) -> Nat:
  match k:
    case 0n:
      carry(Nat.is_le(5n, cut), A.value(ds))
    case 1n+p:
      match ds:
        case Nil{}:
          0n
        case d <> rest:
          rounded(p, rest, d)

# `n` moved up by `k` tens.
def raised(k: Nat, n: Nat) -> Nat:
  match k:
    case 0n:
      n
    case 1n+p:
      Nat.mul(raised(p, n), 10n)

# The digits of a plain amount in units of `decimals` decimals: exactly, or
# rounded where more were typed.
def units(fits: Bool, +decimals: Nat, +fraction: +List<Nat>, +whole: +List<Nat>) -> Nat:
  match fits:
    case True{}:
      A.value(A.padded(Nat.sub(decimals, A.count(fraction)), A.join(fraction, whole)))
    case False{}:
      rounded(Nat.sub(A.count(fraction), decimals), A.join(fraction, whole), 0n)

# Taking a text apart
# -------------------

# A text's digits after the point and before it, or why it has none to read:
# nothing typed, or no plain number.
type Parts is Data:
  Plain{fraction: +List<Nat>, whole: +List<Nat>}
  Empty{}
  Odd{}

def kept(plain: Bool, fraction: +List<Nat>, whole: +List<Nat>) -> Parts:
  match plain:
    case True{}:
      Plain{fraction, whole}
    case False{}:
      Odd{}

# `ds` is the run of digits the text ends with; `rest` is what stands before it.
def parted(rest: +List<A.Ch>, +ds: +List<Nat>) -> Parts:
  match rest:
    case Nil{}:
      kept(A.some(ds), Nil{}, ds)
    case A.Digit{d} <> more:
      Odd{}
    case A.Point{} <> +more:
      kept((A.some(ds) || A.some(A.lead(more))) && A.all_blank(A.after(more)), ds, A.lead(more))
    case A.Blank{} <> +more:
      kept(A.some(ds) && A.all_blank(more), Nil{}, ds)
    case A.Other{} <> more:
      Odd{}

def trimmed(+t: +List<A.Ch>) -> Parts:
  match t:
    case Nil{}:
      Empty{}
    case c <> rest:
      parted(A.after(c <> rest), A.lead(c <> rest))

def split(t: +List<A.Ch>) -> Parts:
  trimmed(A.unblank(t))

# Reading
# -------

def under(within: Bool, n: Nat) -> Read:
  match within:
    case True{}:
      Taken{n}
    case False{}:
      TooHigh{}

def over(enough: Bool, +most: Nat, +n: Nat) -> Read:
  match enough:
    case True{}:
      under(Nat.is_le(n, most), n)
    case False{}:
      TooLow{}

def held(+least: Nat, +most: Nat, +n: Nat) -> Read:
  over(Nat.is_le(least, n), most, n)

def judged(p: Parts, +least: Nat, +most: Nat, +up: Nat, +decimals: Nat) -> Read:
  match p:
    case Plain{+fraction, +whole}:
      held(least, most, raised(up, units(Nat.is_le(A.count(fraction), decimals), decimals, fraction, whole)))
    case Empty{}:
      Missing{}
    case Odd{}:
      NotPlain{}

# A guest's text as a gift, in a currency with `iso` decimals that Stripe
# takes in `stripe` decimals: rounded to the fewer of the two, since Stripe can
# charge nothing finer, then written in the row's own decimals.
def read(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, t: +List<A.Ch>) -> Read:
  judged(split(t), least, most, Nat.sub(iso, stripe), Nat.min(iso, stripe))

# Stripe's figure
# ---------------

# What Stripe is sent for a gift of `minor`.
def to_stripe(+iso: Nat, +stripe: Nat, minor: Nat) -> Nat:
  A.high(Nat.sub(iso, stripe), raised(Nat.sub(stripe, iso), minor))

def whole_only(whole: Bool, n: Nat) -> Maybe<&2, Nat>:
  match whole:
    case True{}:
      Some{n}
    case False{}:
      None{}

# Stripe's figure in the row's smallest unit, or nothing where it is no whole
# number of them.
def from_stripe(+iso: Nat, +stripe: Nat, +figure: Nat) -> Maybe<&2, Nat>:
  whole_only(A.zeros(A.low(Nat.sub(stripe, iso), figure)),
    raised(Nat.sub(iso, stripe), A.high(Nat.sub(stripe, iso), figure)))

# A gift
# ------

# A gift as it is opened: the row's amount, the amount the guest is shown, and
# the figure Stripe is sent.
type Gift is Data:
  Gift{row: Nat, shown: +List<A.Ch>, figure: Nat}

def opened(r: Read, +iso: Nat, +stripe: Nat) -> Maybe<&2, Gift>:
  match r:
    case Taken{+minor}:
      Some{Gift{minor, A.printed(iso, minor), to_stripe(iso, stripe, minor)}}
    case Missing{}:
      None{}
    case NotPlain{}:
      None{}
    case TooLow{}:
      None{}
    case TooHigh{}:
      None{}

# Pressing the button with `t` typed. None is no row and no call to Stripe.
def give(+least: Nat, +most: Nat, +iso: Nat, +stripe: Nat, t: +List<A.Ch>) -> Maybe<&2, Gift>:
  opened(read(least, most, iso, stripe, t), iso, stripe)

# Money given back
# ----------------

def noted(+row: Nat, +back: Nat, said: Maybe<&2, Nat>) -> Nat:
  match said:
    case None{}:
      back
    case Some{n}:
      Nat.min(row, Nat.max(back, n))

# The refund recorded on a gift of `row` after Stripe's notices, the first one
# first, where `back` was recorded before them. A notice is the whole amount
# given back so far, in Stripe's decimals.
def refunded(notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +back: Nat) -> Nat:
  match notices:
    case Nil{}:
      back
    case figure <> rest:
      refunded(rest, row, iso, stripe, noted(row, back, from_stripe(iso, stripe, figure)))
