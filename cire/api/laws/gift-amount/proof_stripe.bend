# Lemmas about Stripe's figure: moving an amount up by tens and cutting it
# back is the same amount, and either way it is the same money.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ../../../../tools/bend/amount_proof.bend as P
import ./gift.bend as M

def raised_tens(+k: Nat, +n: Nat) -> {M.raised(k, n) == Typed.tens(k, n) : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      Equal.cong(Nat, Nat, x => Nat.mul(x, 10n), M.raised(p, n), Typed.tens(p, n), raised_tens(p, n))

# Ten times n, over ten
# ---------------------

def go_tens(+n: Nat, +d: Nat) -> {Nat.divmod.go(Nat.mul(n, 10n), 9n, d, 0n) == (Nat.add(n, d), 0n) : Nat & Nat}:
  match n:
    case 0n:
      {==}
    case 1n+p:
      Equal.trans(Nat & Nat, Nat.divmod.go(Nat.mul(p, 10n), 9n, 1n+d, 0n), (Nat.add(p, 1n+d), 0n), (1n+Nat.add(p, d), 0n),
        go_tens(p, 1n+d),
        Equal.cong(Nat, Nat & Nat, x => (x, 0n), Nat.add(p, 1n+d), 1n+Nat.add(p, d), P.add_succ(p, d)))

def ten_divmod(+n: Nat) -> {Nat.divmod(Nat.mul(n, 10n), 10n) == (n, 0n) : Nat & Nat}:
  Equal.trans(Nat & Nat, Nat.divmod.go(Nat.mul(n, 10n), 9n, 0n, 0n), (Nat.add(n, 0n), 0n), (n, 0n),
    go_tens(n, 0n), Equal.cong(Nat, Nat & Nat, x => (x, 0n), Nat.add(n, 0n), n, P.add_zero(n)))

def ten_div(+n: Nat) -> {Nat.div(Nat.mul(n, 10n), 10n) == n : Nat}:
  Equal.cong(Nat & Nat, Nat, x => Pair.fst(Nat, Nat, x), Nat.divmod(Nat.mul(n, 10n), 10n), (n, 0n), ten_divmod(n))

def ten_mod(+n: Nat) -> {Nat.mod(Nat.mul(n, 10n), 10n) == 0n : Nat}:
  Equal.cong(Nat & Nat, Nat, x => Pair.snd(Nat, Nat, x), Nat.divmod(Nat.mul(n, 10n), 10n), (n, 0n), ten_divmod(n))

def high_tens(+k: Nat, +n: Nat) -> {A.high(k, Typed.tens(k, n)) == n : Nat}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.div(Nat.mul(Typed.tens(p, n), 10n), 10n), Typed.tens(p, n), ten_div(Typed.tens(p, n))) : {A.high(p, _) == n : Nat}
      high_tens(p, n)

def low_tens(+k: Nat, +n: Nat) -> {A.zeros(A.low(k, Typed.tens(k, n))) == True{} : Bool}:
  match k:
    case 0n:
      {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.mod(Nat.mul(Typed.tens(p, n), 10n), 10n), 0n, ten_mod(Typed.tens(p, n)))
        : {(Nat.is_eq(_, 0n) && A.zeros(A.low(p, Nat.div(Nat.mul(Typed.tens(p, n), 10n), 10n)))) == True{} : Bool}
      %Equal.sym(Nat, Nat.div(Nat.mul(Typed.tens(p, n), 10n), 10n), Typed.tens(p, n), ten_div(Typed.tens(p, n)))
        : {A.zeros(A.low(p, _)) == True{} : Bool}
      low_tens(p, n)

# A gift that can be charged
# --------------------------

# Such a gift is `u` of the coarser of the two units.
def figure_of(+iso: Nat, +stripe: Nat, +u: Nat)
  -> {A.high(Nat.sub(iso, stripe), Typed.tens(Nat.sub(stripe, iso), Typed.tens(Nat.sub(iso, stripe), u))) == Typed.tens(Nat.sub(stripe, iso), u) : Nat}:
  match iso:
    case 0n:
      {==}
    case 1n+a:
      match stripe:
        case 0n:
          high_tens(1n+a, u)
        case 1n+b:
          figure_of(a, b, u)

def sent(+iso: Nat, +stripe: Nat, +u: Nat)
  -> {M.to_stripe(iso, stripe, Typed.tens(Nat.sub(iso, stripe), u)) == Typed.tens(Nat.sub(stripe, iso), u) : Nat}:
  %Equal.sym(Nat, M.raised(Nat.sub(stripe, iso), Typed.tens(Nat.sub(iso, stripe), u)), Typed.tens(Nat.sub(stripe, iso), Typed.tens(Nat.sub(iso, stripe), u)),
      raised_tens(Nat.sub(stripe, iso), Typed.tens(Nat.sub(iso, stripe), u)))
    : {A.high(Nat.sub(iso, stripe), _) == Typed.tens(Nat.sub(stripe, iso), u) : Nat}
  figure_of(iso, stripe, u)

def turned_back(+iso: Nat, +stripe: Nat, +u: Nat)
  -> {M.from_stripe(iso, stripe, Typed.tens(Nat.sub(stripe, iso), u)) == Some{Typed.tens(Nat.sub(iso, stripe), u)} : Maybe<&2, Nat>}:
  +j = Nat.sub(stripe, iso)
  +k = Nat.sub(iso, stripe)
  %Equal.sym(Bool, A.zeros(A.low(j, Typed.tens(j, u))), True{}, low_tens(j, u))
    : {M.whole_only(_, M.raised(k, A.high(j, Typed.tens(j, u)))) == Some{Typed.tens(k, u)} : Maybe<&2, Nat>}
  %Equal.sym(Nat, A.high(j, Typed.tens(j, u)), u, high_tens(j, u))
    : {Some{M.raised(k, _)} == Some{Typed.tens(k, u)} : Maybe<&2, Nat>}
  Equal.cong(Nat, Maybe<&2, Nat>, x => Some{x}, M.raised(k, u), Typed.tens(k, u), raised_tens(k, u))

# iso + (stripe - iso) is stripe + (iso - stripe).
def two_ways(+iso: Nat, +stripe: Nat) -> {Nat.add(iso, Nat.sub(stripe, iso)) == Nat.add(stripe, Nat.sub(iso, stripe)) : Nat}:
  match iso:
    case 0n:
      Equal.trans(Nat, Nat.sub(stripe, 0n), stripe, Nat.add(stripe, 0n), P.sub_zero(stripe), Equal.sym(Nat, Nat.add(stripe, 0n), stripe, P.add_zero(stripe)))
    case 1n+a:
      match stripe:
        case 0n:
          P.add_zero(1n+a)
        case 1n+b:
          Equal.cong(Nat, Nat, x => 1n+x, Nat.add(a, Nat.sub(b, a)), Nat.add(b, Nat.sub(a, b)), two_ways(a, b))

def same_money(+iso: Nat, +stripe: Nat, +u: Nat)
  -> {Typed.tens(iso, Typed.tens(Nat.sub(stripe, iso), u)) == Typed.tens(stripe, Typed.tens(Nat.sub(iso, stripe), u)) : Nat}:
  P.tens_swap(iso, Nat.sub(stripe, iso), stripe, Nat.sub(iso, stripe), u, two_ways(iso, stripe))

# Any figure that is read
# -----------------------

def amount_of(said: Maybe<&2, Nat>) -> Nat:
  match said:
    case None{}:
      0n
    case Some{n}:
      n

def some_only(said: Maybe<&2, Nat>) -> Data:
  match said:
    case None{}:
      Empty
    case Some{n}:
      Unit

def no_none(+n: Nat, e: {None{} == Some{n} : Maybe<&2, Nat>}) -> Empty:
  %Equal.sym(Maybe<&2, Nat>, None{}, Some{n}, e) : some_only(_)
  Unit{}

def whole_of(+whole: Bool, +n: Nat, +m: Nat, e: {M.whole_only(whole, n) == Some{m} : Maybe<&2, Nat>}) -> K.T(whole) & {n == m : Nat}:
  match whole:
    case True{}:
      (Unit{}, Equal.cong(Maybe<&2, Nat>, Nat, amount_of, Some{n}, Some{m}, e))
    case False{}:
      Empty.absurd(Empty & {n == m : Nat}, no_none(m, e))

# A figure ending in the noughts it must end in is what is before them, moved up.
def figure_whole(+j: Nat, +figure: Nat, z: K.T(A.zeros(A.low(j, figure)))) -> {Typed.tens(j, A.high(j, figure)) == figure : Nat}:
  Equal.trans(Nat, Nat.add(0n, Typed.tens(j, A.high(j, figure))), Nat.add(Typed.number(A.low(j, figure)), Typed.tens(j, A.high(j, figure))), figure,
    Equal.cong(Nat, Nat, x => Nat.add(x, Typed.tens(j, A.high(j, figure))), 0n, Typed.number(A.low(j, figure)),
      Equal.sym(Nat, Typed.number(A.low(j, figure)), 0n, P.zeros_number(A.low(j, figure), z))),
    P.split_low(j, figure))

def read_parts(+iso: Nat, +stripe: Nat, +figure: Nat, +minor: Nat,
  parts: K.T(A.zeros(A.low(Nat.sub(stripe, iso), figure))) & {M.raised(Nat.sub(iso, stripe), A.high(Nat.sub(stripe, iso), figure)) == minor : Nat})
  -> {Typed.tens(iso, figure) == Typed.tens(stripe, minor) : Nat}:
  (z, e) = parts
  +u = A.high(Nat.sub(stripe, iso), figure)
  %figure_whole(Nat.sub(stripe, iso), figure, z) : {Typed.tens(iso, _) == Typed.tens(stripe, minor) : Nat}
  %e : {Typed.tens(iso, Typed.tens(Nat.sub(stripe, iso), u)) == Typed.tens(stripe, _) : Nat}
  %Equal.sym(Nat, M.raised(Nat.sub(iso, stripe), u), Typed.tens(Nat.sub(iso, stripe), u), raised_tens(Nat.sub(iso, stripe), u))
    : {Typed.tens(iso, Typed.tens(Nat.sub(stripe, iso), u)) == Typed.tens(stripe, _) : Nat}
  same_money(iso, stripe, u)

def read_same(+iso: Nat, +stripe: Nat, +figure: Nat, +minor: Nat, said: {M.from_stripe(iso, stripe, figure) == Some{minor} : Maybe<&2, Nat>})
  -> {Typed.tens(iso, figure) == Typed.tens(stripe, minor) : Nat}:
  read_parts(iso, stripe, figure, minor,
    whole_of(A.zeros(A.low(Nat.sub(stripe, iso), figure)), M.raised(Nat.sub(iso, stripe), A.high(Nat.sub(stripe, iso), figure)), minor, said))
