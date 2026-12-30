# An amount of money as text and as a number: reading what someone typed,
# writing the amount back for a field, and printing it. A law set about a form
# that takes money imports this file as its sets import kit.bend; it names no
# product, and takes the currency's decimals and the largest amount allowed as
# arguments. amount_spec.bend says what a typed amount is worth, and
# amount_proof.bend has the lemmas.
#
# An amount is a whole number of its currency's smallest unit. Text is held
# from its last character to its first, and digits from the units up, so a
# list's head is the digit worth least; a test that drives real text reverses
# it. Arithmetic is on whole numbers: code that divides or multiplies in
# floating point does something this model leaves out. The laws hold for
# numbers of any size; a compiled model.mjs throws on one over 2^48 - 1.

import Base

# One character as a reader of amounts tells them apart: a digit, the decimal
# point, white space, or anything else.
type Ch is Data:
  Digit{d: Nat}
  Point{}
  Blank{}
  Other{}

# What reading a text answers: the amount in smallest units, or why there is
# none. Nothing typed; not a plain number; more decimals than the currency has;
# over the limit.
type Read is Data:
  Stored{minor: Nat}
  Missing{}
  NotPlain{}
  TooFine{}
  TooHigh{}

# Digits
# ------

# The number `ds` writes, units first.
def value(ds: +List<Nat>) -> Nat:
  match ds:
    case Nil{}:
      0n
    case d <> rest:
      Nat.add(d, Nat.mul(value(rest), 10n))

def some(ds: +List<Nat>) -> Bool:
  match ds:
    case Nil{}:
      False{}
    case d <> rest:
      True{}

def zeros(ds: +List<Nat>) -> Bool:
  match ds:
    case Nil{}:
      True{}
    case d <> rest:
      Nat.is_eq(d, 0n) && zeros(rest)

def count(ds: +List<Nat>) -> Nat:
  match ds:
    case Nil{}:
      0n
    case d <> rest:
      1n+count(rest)

def join(ds: +List<Nat>, es: +List<Nat>) -> +List<Nat>:
  match ds:
    case Nil{}:
      es
    case d <> rest:
      d <> join(rest, es)

# `k` zeros written after `ds`.
def padded(k: Nat, ds: +List<Nat>) -> +List<Nat>:
  match k:
    case 0n:
      ds
    case 1n+p:
      0n <> padded(p, ds)

# Reading
# -------

def unblank(t: +List<Ch>) -> +List<Ch>:
  match t:
    case Nil{}:
      Nil{}
    case Digit{d} <> rest:
      Digit{d} <> rest
    case Point{} <> rest:
      Point{} <> rest
    case Blank{} <> rest:
      unblank(rest)
    case Other{} <> rest:
      Other{} <> rest

def all_blank(t: +List<Ch>) -> Bool:
  match t:
    case Nil{}:
      True{}
    case Digit{d} <> rest:
      False{}
    case Point{} <> rest:
      False{}
    case Blank{} <> rest:
      all_blank(rest)
    case Other{} <> rest:
      False{}

# The run of digits `t` starts with, and what follows it.
def lead(t: +List<Ch>) -> +List<Nat>:
  match t:
    case Nil{}:
      Nil{}
    case Digit{d} <> rest:
      d <> lead(rest)
    case Point{} <> rest:
      Nil{}
    case Blank{} <> rest:
      Nil{}
    case Other{} <> rest:
      Nil{}

def after(t: +List<Ch>) -> +List<Ch>:
  match t:
    case Nil{}:
      Nil{}
    case Digit{d} <> rest:
      after(rest)
    case Point{} <> rest:
      Point{} <> rest
    case Blank{} <> rest:
      Blank{} <> rest
    case Other{} <> rest:
      Other{} <> rest

def capped(within: Bool, n: Nat) -> Read:
  match within:
    case True{}:
      Stored{n}
    case False{}:
      TooHigh{}

def limited(+limit: Nat, +n: Nat) -> Read:
  capped(Nat.is_le(n, limit), n)

def sized(fits: Bool, +limit: Nat, +decimals: Nat, +fraction: +List<Nat>, +whole: +List<Nat>) -> Read:
  match fits:
    case True{}:
      limited(limit, value(padded(Nat.sub(decimals, count(fraction)), join(fraction, whole))))
    case False{}:
      TooFine{}

def judged(plain: Bool, +limit: Nat, +decimals: Nat, +fraction: +List<Nat>, +whole: +List<Nat>) -> Read:
  match plain:
    case True{}:
      sized(Nat.is_le(count(fraction), decimals), limit, decimals, fraction, whole)
    case False{}:
      NotPlain{}

# `ds` is the run of digits the text ends with; `rest` is what stands before it.
def parted(rest: +List<Ch>, +limit: Nat, +decimals: Nat, +ds: +List<Nat>) -> Read:
  match rest:
    case Nil{}:
      judged(some(ds), limit, decimals, Nil{}, ds)
    case Digit{d} <> more:
      NotPlain{}
    case Point{} <> +more:
      judged((some(ds) || some(lead(more))) && all_blank(after(more)), limit, decimals, ds, lead(more))
    case Blank{} <> +more:
      judged(some(ds) && all_blank(more), limit, decimals, Nil{}, ds)
    case Other{} <> more:
      NotPlain{}

def trimmed(+t: +List<Ch>, +limit: Nat, +decimals: Nat) -> Read:
  match t:
    case Nil{}:
      Missing{}
    case c <> rest:
      parted(after(c <> rest), limit, decimals, lead(c <> rest))

# Typed text to smallest units, at most `limit`, in a currency with `decimals`
# decimals: white space around it is dropped, and it must then be digits with
# at most one point, and at least one digit.
def read(+limit: Nat, +decimals: Nat, t: +List<Ch>) -> Read:
  trimmed(unblank(t), limit, decimals)

# Writing
# -------

def marks(ds: +List<Nat>) -> +List<Ch>:
  match ds:
    case Nil{}:
      Nil{}
    case d <> rest:
      Digit{d} <> marks(rest)

# `fraction`, a point, and `whole` before them.
def pointed(fraction: +List<Nat>, whole: +List<Nat>) -> +List<Ch>:
  match fraction:
    case Nil{}:
      Point{} <> marks(whole)
    case d <> rest:
      Digit{d} <> pointed(rest, whole)

# The last `k` digits of `n`, and `n` without them.
def low(k: Nat, +n: Nat) -> +List<Nat>:
  match k:
    case 0n:
      Nil{}
    case 1n+p:
      Nat.mod(n, 10n) <> low(p, Nat.div(n, 10n))

def high(k: Nat, n: Nat) -> Nat:
  match k:
    case 0n:
      n
    case 1n+p:
      high(p, Nat.div(n, 10n))

# Every digit of `n`, and none for zero; `fuel` is at least `n`.
def digits(fuel: Nat, +n: Nat) -> +List<Nat>:
  match fuel:
    case 0n:
      Nil{}
    case 1n+f:
      match n:
        case 0n:
          Nil{}
        case 1n+p:
          Nat.mod(1n+p, 10n) <> digits(f, Nat.div(1n+p, 10n))

def or_zero(ds: +List<Nat>) -> +List<Nat>:
  match ds:
    case Nil{}:
      0n <> Nil{}
    case d <> rest:
      d <> rest

# `n` as it is written, with "0" for zero.
def numeral(+n: Nat) -> +List<Nat>:
  or_zero(digits(n, n))

def short_or_full(is_whole: Bool, fraction: +List<Nat>, whole: +List<Nat>) -> +List<Ch>:
  match is_whole:
    case True{}:
      marks(whole)
    case False{}:
      pointed(fraction, whole)

# An amount as a field shows it: every decimal, or none for a whole amount.
def shown(+decimals: Nat, +n: Nat) -> +List<Ch>:
  short_or_full(zeros(low(decimals, n)), low(decimals, n), numeral(high(decimals, n)))

# An amount as it is printed: always every decimal, and no point in a currency
# with none. Signs, commas and words are left out.
def printed(+decimals: Nat, +n: Nat) -> +List<Ch>:
  match decimals:
    case 0n:
      marks(numeral(n))
    case 1n+p:
      pointed(low(1n+p, n), numeral(high(1n+p, n)))
