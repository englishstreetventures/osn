# What a typed amount is, and what it is worth. A law about reading or writing
# money is stated with these and not with amount.bend's own helpers, so the
# model cannot weaken it.

import Base
import ./amount.bend as M

# A plain amount as someone types it, with white space around it or none:
# digits alone, or digits on either side of a point. Digits are held units
# first, as in amount.bend.
type Typed is Data:
  Whole{before: Nat, whole: +List<Nat>, after: Nat}
  Pointed{before: Nat, whole: +List<Nat>, fraction: +List<Nat>, after: Nat}

def blanks(k: Nat, t: +List<M.Ch>) -> +List<M.Ch>:
  match k:
    case 0n:
      t
    case 1n+p:
      M.Blank{} <> blanks(p, t)

def put(ds: +List<Nat>, t: +List<M.Ch>) -> +List<M.Ch>:
  match ds:
    case Nil{}:
      t
    case d <> rest:
      M.Digit{d} <> put(rest, t)

# The text itself, from its last character to its first.
def text(p: Typed) -> +List<M.Ch>:
  match p:
    case Whole{before, whole, after}:
      blanks(after, put(whole, blanks(before, Nil{})))
    case Pointed{before, whole, fraction, after}:
      blanks(after, put(fraction, M.Point{} <> put(whole, blanks(before, Nil{}))))

def any(ds: +List<Nat>) -> Bool:
  match ds:
    case Nil{}:
      False{}
    case d <> rest:
      True{}

def has_digit(p: Typed) -> Bool:
  match p:
    case Whole{before, whole, after}:
      any(whole)
    case Pointed{before, whole, fraction, after}:
      any(fraction) || any(whole)

def length(ds: +List<Nat>) -> Nat:
  match ds:
    case Nil{}:
      0n
    case d <> rest:
      1n+length(rest)

# How many decimals were typed.
def decimals_typed(p: Typed) -> Nat:
  match p:
    case Whole{before, whole, after}:
      0n
    case Pointed{before, whole, fraction, after}:
      length(fraction)

# The number `ds` writes, units first.
def number(ds: +List<Nat>) -> Nat:
  match ds:
    case Nil{}:
      0n
    case d <> rest:
      Nat.add(d, Nat.mul(number(rest), 10n))

# `n` multiplied by ten, `k` times over.
def tens(k: Nat, n: Nat) -> Nat:
  match k:
    case 0n:
      n
    case 1n+p:
      Nat.mul(tens(p, n), 10n)

# What a typed amount is worth in the smallest unit of a currency with
# `decimals` decimals: the whole part moved up by all of them, plus the
# decimals typed moved up by those left out. In dollars "12.5" is
# 12 x 100 + 5 x 10.
def worth(+decimals: Nat, p: Typed) -> Nat:
  match p:
    case Whole{before, whole, after}:
      tens(decimals, number(whole))
    case Pointed{before, whole, +fraction, after}:
      Nat.add(tens(Nat.sub(decimals, length(fraction)), number(fraction)), tens(decimals, number(whole)))

# How many digits stand after the point of a text, and none where it has none.
def decimals_after(t: +List<M.Ch>, seen: Nat) -> Nat:
  match t:
    case Nil{}:
      0n
    case M.Digit{d} <> rest:
      decimals_after(rest, 1n+seen)
    case M.Point{} <> rest:
      seen
    case M.Blank{} <> rest:
      decimals_after(rest, seen)
    case M.Other{} <> rest:
      decimals_after(rest, seen)

# The text is digits, each one from 0 to 9, and at most the point.
def written_in_digits(t: +List<M.Ch>) -> Bool:
  match t:
    case Nil{}:
      True{}
    case M.Digit{d} <> rest:
      Nat.is_lt(d, 10n) && written_in_digits(rest)
    case M.Point{} <> rest:
      written_in_digits(rest)
    case M.Blank{} <> rest:
      False{}
    case M.Other{} <> rest:
      False{}

# The text `t` is the plain amount `p`, with a digit in it, no more decimals
# than the currency has, worth no more than `limit`, and `minor` is exactly
# what it is worth.
def kept(+limit: Nat, +decimals: Nat, +t: +List<M.Ch>, +minor: Nat, +p: Typed) -> Type:
  {t == text(p) : +List<M.Ch>}
    & ({has_digit(p) == True{} : Bool}
    & ({Nat.is_le(decimals_typed(p), decimals) == True{} : Bool}
    & ({Nat.is_le(worth(decimals, p), limit) == True{} : Bool}
    & {minor == worth(decimals, p) : Nat})))
