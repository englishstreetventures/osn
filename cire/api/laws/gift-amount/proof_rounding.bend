# Lemmas about rounding a typed amount.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ../../../../tools/bend/amount_proof.bend as P
import ./gift.bend as M
import ./SPEC.bend as Spec

# What is left over below one unit once a typed number, plus half a unit, is
# cut to whole units: the last digit cut off, moved by 5, and those before it.
def last_left(d: Nat) -> Nat:
  Nat.mod(Nat.add(d, 5n), 10n)

def left(j: Nat, +ds: +List<Nat>) -> Nat:
  match j:
    case 0n:
      match ds:
        case Nil{}:
          0n
        case d <> rest:
          last_left(d)
    case 1n+i:
      match ds:
        case Nil{}:
          0n
        case d <> rest:
          Nat.add(d, Nat.mul(left(i, rest), 10n))

def no_less(+n: Nat, w: K.T(Nat.is_lt(n, 0n))) -> Empty:
  match n:
    case 0n:
      w
    case 1n+p:
      w

# One digit cut off: the number and 5 is ten times the amount, and a rest
# under ten.
def one_cut(+d: Nat, +n: Nat, w: K.T(Nat.is_lt(d, 10n)))
  -> {Nat.add(Nat.add(d, Nat.mul(n, 10n)), 5n) == Nat.add(last_left(d), Nat.mul(M.carry(Nat.is_le(5n, d), n), 10n)) : Nat}
    & K.T(Nat.is_lt(last_left(d), 10n)):
  match d:
    case 0n:
      (P.add_comm(Nat.mul(n, 10n), 5n), Unit{})
    case 1n:
      (Equal.cong(Nat, Nat, x => 1n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 2n:
      (Equal.cong(Nat, Nat, x => 2n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 3n:
      (Equal.cong(Nat, Nat, x => 3n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 4n:
      (Equal.cong(Nat, Nat, x => 4n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 5n:
      (Equal.cong(Nat, Nat, x => 5n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 6n:
      (Equal.cong(Nat, Nat, x => 6n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 7n:
      (Equal.cong(Nat, Nat, x => 7n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 8n:
      (Equal.cong(Nat, Nat, x => 8n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 9n:
      (Equal.cong(Nat, Nat, x => 9n+x, Nat.add(Nat.mul(n, 10n), 5n), 5n+Nat.mul(n, 10n), P.add_comm(Nat.mul(n, 10n), 5n)), Unit{})
    case 10n+e:
      Empty.absurd({Nat.add(Nat.add(10n+e, Nat.mul(n, 10n)), 5n) == Nat.add(last_left(10n+e), Nat.mul(M.carry(Nat.is_le(5n, 10n+e), n), 10n)) : Nat}
        & K.T(Nat.is_lt(last_left(10n+e), 10n)), no_less(e, w))

# d and ten times a rest under T is a rest under ten T.
def lt_ten(+a: Nat, +b: Nat, w: K.T(Nat.is_lt(a, b))) -> K.T(Nat.is_le(Nat.add(10n, Nat.mul(a, 10n)), Nat.mul(b, 10n))):
  match a:
    case 0n:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(10n, 0n)), w)
        case 1n+q:
          P.zero_le(Nat.mul(q, 10n))
    case 1n+p:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(Nat.add(10n, Nat.mul(1n+p, 10n)), 0n)), w)
        case 1n+q:
          lt_ten(p, q, w)

def lt_plus(+d: Nat, +m: Nat, +a: Nat, w: K.T(Nat.is_lt(d, m))) -> K.T(Nat.is_lt(Nat.add(d, a), Nat.add(m, a))):
  match d:
    case 0n:
      match m:
        case 0n:
          Empty.absurd(K.T(Nat.is_lt(a, a)), w)
        case 1n+q:
          %P.add_comm(a, q) : K.T(Nat.is_lt(a, 1n+_))
          P.lt_add(a, q)
    case 1n+p:
      match m:
        case 0n:
          Empty.absurd(K.T(Nat.is_lt(Nat.add(1n+p, a), a)), w)
        case 1n+q:
          lt_plus(p, q, a, w)

# a < b and b <= c give a < c.
def lt_le(+a: Nat, +b: Nat, +c: Nat, v: K.T(Nat.is_lt(a, b)), w: K.T(Nat.is_le(b, c))) -> K.T(Nat.is_lt(a, c)):
  match a:
    case 0n:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_lt(0n, c)), v)
        case 1n+q:
          match c:
            case 0n:
              Empty.absurd(K.T(Nat.is_lt(0n, 0n)), w)
            case 1n+r:
              Unit{}
    case 1n+p:
      match b:
        case 0n:
          Empty.absurd(K.T(Nat.is_lt(1n+p, c)), v)
        case 1n+q:
          match c:
            case 0n:
              Empty.absurd(K.T(Nat.is_lt(1n+p, 0n)), w)
            case 1n+r:
              lt_le(p, q, r, v, w)

def small_step(+d: Nat, +r: Nat, +u: Nat, v: K.T(Nat.is_lt(d, 10n)), w: K.T(Nat.is_lt(r, u))) -> K.T(Nat.is_lt(Nat.add(d, Nat.mul(r, 10n)), Nat.mul(u, 10n))):
  lt_le(Nat.add(d, Nat.mul(r, 10n)), Nat.add(10n, Nat.mul(r, 10n)), Nat.mul(u, 10n), lt_plus(d, 10n, Nat.mul(r, 10n), v), lt_ten(r, u, w))

# One more digit cut off: ten times what held for the digits before it.
def more_cut(+d: Nat, +n: Nat, +h: Nat, +r: Nat, +a: Nat, e: {Nat.add(n, h) == Nat.add(r, a) : Nat})
  -> {Nat.add(Nat.add(d, Nat.mul(n, 10n)), Nat.mul(h, 10n)) == Nat.add(Nat.add(d, Nat.mul(r, 10n)), Nat.mul(a, 10n)) : Nat}:
  %Equal.sym(Nat, Nat.add(Nat.add(d, Nat.mul(n, 10n)), Nat.mul(h, 10n)), Nat.add(d, Nat.add(Nat.mul(n, 10n), Nat.mul(h, 10n))), P.add_assoc(d, Nat.mul(n, 10n), Nat.mul(h, 10n)))
    : {_ == Nat.add(Nat.add(d, Nat.mul(r, 10n)), Nat.mul(a, 10n)) : Nat}
  %Equal.sym(Nat, Nat.add(Nat.add(d, Nat.mul(r, 10n)), Nat.mul(a, 10n)), Nat.add(d, Nat.add(Nat.mul(r, 10n), Nat.mul(a, 10n))), P.add_assoc(d, Nat.mul(r, 10n), Nat.mul(a, 10n)))
    : {Nat.add(d, Nat.add(Nat.mul(n, 10n), Nat.mul(h, 10n))) == _ : Nat}
  %P.ten_add(n, h) : {Nat.add(d, _) == Nat.add(d, Nat.add(Nat.mul(r, 10n), Nat.mul(a, 10n))) : Nat}
  %P.ten_add(r, a) : {Nat.add(d, Nat.mul(Nat.add(n, h), 10n)) == Nat.add(d, _) : Nat}
  Equal.cong(Nat, Nat, x => Nat.add(d, Nat.mul(x, 10n)), Nat.add(n, h), Nat.add(r, a), e)

# The same for the sum and for what is left, from both for the digits before.
def cut_more(+d: Nat, +i: Nat, +rest: +List<Nat>, w: K.T(Nat.is_lt(d, 10n)),
  before: {Nat.add(A.value(rest), Typed.tens(i, 5n)) == Nat.add(left(i, rest), Typed.tens(1n+i, M.rounded(1n+i, rest, d))) : Nat}
    & K.T(Nat.is_lt(left(i, rest), Typed.tens(1n+i, 1n))))
  -> {Nat.add(Nat.add(d, Nat.mul(A.value(rest), 10n)), Nat.mul(Typed.tens(i, 5n), 10n))
      == Nat.add(Nat.add(d, Nat.mul(left(i, rest), 10n)), Nat.mul(Typed.tens(1n+i, M.rounded(1n+i, rest, d)), 10n)) : Nat}
    & K.T(Nat.is_lt(Nat.add(d, Nat.mul(left(i, rest), 10n)), Nat.mul(Typed.tens(1n+i, 1n), 10n))):
  (e, l) = before
  (more_cut(d, A.value(rest), Typed.tens(i, 5n), left(i, rest), Typed.tens(1n+i, M.rounded(1n+i, rest, d)), e),
    small_step(d, left(i, rest), Typed.tens(1n+i, 1n), w, l))

# Lemma: `1 + j` digits cut off a number. The number and half a unit are the
# rounded amount, moved up, and what is left; what is left is under one unit.
def cut_sum(+j: Nat, +ds: +List<Nat>, +cut: Nat, +w: K.T(Spec.small(ds)), +v: K.T(Nat.is_lt(j, A.count(ds))))
  -> {Nat.add(A.value(ds), Typed.tens(j, 5n)) == Nat.add(left(j, ds), Typed.tens(1n+j, M.rounded(1n+j, ds, cut))) : Nat}
    & K.T(Nat.is_lt(left(j, ds), Typed.tens(1n+j, 1n))):
  match j:
    case 0n:
      match ds:
        case Nil{}:
          Empty.absurd({Nat.add(0n, 5n) == Nat.add(0n, Typed.tens(1n, M.rounded(1n, Nil{}, cut))) : Nat} & K.T(Nat.is_lt(0n, 10n)), v)
        case +d <> +rest:
          one_cut(d, A.value(rest), K.and_l(Nat.is_lt(d, 10n), Spec.small(rest), w))
    case 1n+i:
      match ds:
        case Nil{}:
          Empty.absurd({Nat.add(0n, Typed.tens(1n+i, 5n)) == Nat.add(0n, Typed.tens(2n+i, M.rounded(2n+i, Nil{}, cut))) : Nat} & K.T(Nat.is_lt(0n, Typed.tens(2n+i, 1n))), v)
        case +d <> +rest:
          cut_more(d, i, rest, K.and_l(Nat.is_lt(d, 10n), Spec.small(rest), w),
            cut_sum(i, rest, d, K.and_r(Nat.is_lt(d, 10n), Spec.small(rest), w), v))
