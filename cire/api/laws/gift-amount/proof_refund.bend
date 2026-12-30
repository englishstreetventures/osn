# Lemmas about refunds: each notice keeps what is recorded between what it was
# and the gift.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount_proof.bend as P
import ./gift.bend as M
import ./SPEC.bend as Spec

def min_le_l(+a: Nat, +b: Nat) -> K.T(Nat.is_le(Nat.min(a, b), a)):
  match a:
    case 0n:
      Unit{}
    case 1n+p:
      match b:
        case 0n:
          Unit{}
        case 1n+q:
          min_le_l(p, q)

def min_le_r(+a: Nat, +b: Nat) -> K.T(Nat.is_le(Nat.min(a, b), b)):
  match a:
    case 0n:
      P.zero_le(b)
    case 1n+p:
      match b:
        case 0n:
          Unit{}
        case 1n+q:
          min_le_r(p, q)

def le_min(+c: Nat, +a: Nat, +b: Nat, v: K.T(Nat.is_le(c, a)), w: K.T(Nat.is_le(c, b))) -> K.T(Nat.is_le(c, Nat.min(a, b))):
  match c:
    case 0n:
      P.zero_le(Nat.min(a, b))
    case 1n+r:
      match a:
        case 0n:
          Empty.absurd(K.T(Nat.is_le(1n+r, Nat.min(0n, b))), v)
        case 1n+p:
          match b:
            case 0n:
              Empty.absurd(K.T(Nat.is_le(1n+r, Nat.min(1n+p, 0n))), w)
            case 1n+q:
              le_min(r, p, q, v, w)

def le_max_r(+a: Nat, +b: Nat) -> K.T(Nat.is_le(b, Nat.max(a, b))):
  match a:
    case 0n:
      K.le_refl(b)
    case 1n+p:
      match b:
        case 0n:
          Unit{}
        case 1n+q:
          le_max_r(p, q)

def max_le(+a: Nat, +b: Nat, +c: Nat, v: K.T(Nat.is_le(a, c)), w: K.T(Nat.is_le(b, c))) -> K.T(Nat.is_le(Nat.max(a, b), c)):
  match a:
    case 0n:
      w
    case 1n+p:
      match b:
        case 0n:
          v
        case 1n+q:
          match c:
            case 0n:
              Empty.absurd(K.T(Nat.is_le(Nat.max(1n+p, 1n+q), 0n)), v)
            case 1n+r:
              max_le(p, q, r, v, w)

# One notice
# ----------

def noted_within(+row: Nat, +back: Nat, +said: Maybe<&2, Nat>, w: K.T(Nat.is_le(back, row))) -> K.T(Nat.is_le(M.noted(row, back, said), row)):
  match said:
    case None{}:
      w
    case Some{+n}:
      min_le_l(row, Nat.max(back, n))

def noted_kept(+row: Nat, +back: Nat, +said: Maybe<&2, Nat>, w: K.T(Nat.is_le(back, row))) -> K.T(Nat.is_le(back, M.noted(row, back, said))):
  match said:
    case None{}:
      K.le_refl(back)
    case Some{+n}:
      le_min(back, row, Nat.max(back, n), w, K.le_max_l(back, n))

def noted_full(+row: Nat, +back: Nat, +said: Maybe<&2, Nat>, +n: Nat, e: {said == Some{n} : Maybe<&2, Nat>}, w: K.T(Nat.is_le(n, row)))
  -> K.T(Nat.is_le(n, M.noted(row, back, said))):
  %Equal.sym(Maybe<&2, Nat>, said, Some{n}, e) : K.T(Nat.is_le(n, M.noted(row, back, _)))
  le_min(n, row, Nat.max(back, n), w, le_max_r(back, n))

def noted_stated(+row: Nat, +back: Nat, +said: Maybe<&2, Nat>, +x: Nat, v: K.T(Nat.is_le(back, x)), w: K.T(Spec.says_at_most(said, x)))
  -> K.T(Nat.is_le(M.noted(row, back, said), x)):
  match said:
    case None{}:
      v
    case Some{+n}:
      P.le_le(Nat.min(row, Nat.max(back, n)), Nat.max(back, n), x, min_le_r(row, Nat.max(back, n)), max_le(back, n, x, v, w))

# Every notice
# ------------

def within(+notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +back: Nat, w: K.T(Nat.is_le(back, row)))
  -> K.T(Nat.is_le(M.refunded(notices, row, iso, stripe, back), row)):
  match notices:
    case Nil{}:
      w
    case +figure <> +rest:
      within(rest, row, iso, stripe, M.noted(row, back, M.from_stripe(iso, stripe, figure)), noted_within(row, back, M.from_stripe(iso, stripe, figure), w))

def grows(+notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +back: Nat, +w: K.T(Nat.is_le(back, row)))
  -> K.T(Nat.is_le(back, M.refunded(notices, row, iso, stripe, back))):
  match notices:
    case Nil{}:
      K.le_refl(back)
    case +figure <> +rest:
      +next = M.noted(row, back, M.from_stripe(iso, stripe, figure))
      P.le_le(back, next, M.refunded(rest, row, iso, stripe, next), noted_kept(row, back, M.from_stripe(iso, stripe, figure), w),
        grows(rest, row, iso, stripe, next, noted_within(row, back, M.from_stripe(iso, stripe, figure), w)))

def falls_never(+earlier: +List<Nat>, +later: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +back: Nat, +w: K.T(Nat.is_le(back, row)))
  -> K.T(Nat.is_le(M.refunded(earlier, row, iso, stripe, back), M.refunded(Spec.then(earlier, later), row, iso, stripe, back))):
  match earlier:
    case Nil{}:
      grows(later, row, iso, stripe, back, w)
    case +figure <> +rest:
      falls_never(rest, later, row, iso, stripe, M.noted(row, back, M.from_stripe(iso, stripe, figure)), noted_within(row, back, M.from_stripe(iso, stripe, figure), w))

def short_never(+earlier: +List<Nat>, +figure: Nat, +later: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +n: Nat, +back: Nat,
  +e: {M.from_stripe(iso, stripe, figure) == Some{n} : Maybe<&2, Nat>}, +v: K.T(Nat.is_le(n, row)), +w: K.T(Nat.is_le(back, row)))
  -> K.T(Nat.is_le(n, M.refunded(Spec.then(earlier, figure <> later), row, iso, stripe, back))):
  match earlier:
    case Nil{}:
      +next = M.noted(row, back, M.from_stripe(iso, stripe, figure))
      P.le_le(n, next, M.refunded(later, row, iso, stripe, next), noted_full(row, back, M.from_stripe(iso, stripe, figure), n, e, v),
        grows(later, row, iso, stripe, next, noted_within(row, back, M.from_stripe(iso, stripe, figure), w)))
    case +first <> +rest:
      short_never(rest, figure, later, row, iso, stripe, n, M.noted(row, back, M.from_stripe(iso, stripe, first)), e, v, noted_within(row, back, M.from_stripe(iso, stripe, first), w))

def over_never(+notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +x: Nat, +back: Nat, v: K.T(Nat.is_le(back, x)), +w: K.T(Spec.all_at_most(notices, iso, stripe, x)))
  -> K.T(Nat.is_le(M.refunded(notices, row, iso, stripe, back), x)):
  match notices:
    case Nil{}:
      v
    case +figure <> +rest:
      +said = M.from_stripe(iso, stripe, figure)
      over_never(rest, row, iso, stripe, x, M.noted(row, back, said),
        noted_stated(row, back, said, x, v, K.and_l(Spec.says_at_most(said, x), Spec.all_at_most(rest, iso, stripe, x), w)),
        K.and_r(Spec.says_at_most(said, x), Spec.all_at_most(rest, iso, stripe, x), w))

# From no refund recorded
# -----------------------

def within_gift(+notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat)
  -> {Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), row) == True{} : Bool}:
  K.to_eq(Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), row), within(notices, row, iso, stripe, 0n, P.zero_le(row)))

def never_falls(+earlier: +List<Nat>, +later: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat)
  -> {Nat.is_le(M.refunded(earlier, row, iso, stripe, 0n), M.refunded(Spec.then(earlier, later), row, iso, stripe, 0n)) == True{} : Bool}:
  K.to_eq(Nat.is_le(M.refunded(earlier, row, iso, stripe, 0n), M.refunded(Spec.then(earlier, later), row, iso, stripe, 0n)),
    falls_never(earlier, later, row, iso, stripe, 0n, P.zero_le(row)))

def never_short(+earlier: +List<Nat>, +figure: Nat, +later: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +n: Nat,
  +e: {M.from_stripe(iso, stripe, figure) == Some{n} : Maybe<&2, Nat>}, low: {Nat.is_le(n, row) == True{} : Bool})
  -> {Nat.is_le(n, M.refunded(Spec.then(earlier, figure <> later), row, iso, stripe, 0n)) == True{} : Bool}:
  K.to_eq(Nat.is_le(n, M.refunded(Spec.then(earlier, figure <> later), row, iso, stripe, 0n)),
    short_never(earlier, figure, later, row, iso, stripe, n, 0n, e, P.holds(Nat.is_le(n, row), low), P.zero_le(row)))

def never_over_stripe(+notices: +List<Nat>, +row: Nat, +iso: Nat, +stripe: Nat, +x: Nat, stated: {Spec.all_at_most(notices, iso, stripe, x) == True{} : Bool})
  -> {Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), x) == True{} : Bool}:
  K.to_eq(Nat.is_le(M.refunded(notices, row, iso, stripe, 0n), x),
    over_never(notices, row, iso, stripe, x, 0n, P.zero_le(x), P.holds(Spec.all_at_most(notices, iso, stripe, x), stated)))
