# Lemmas about a guest's text: what it is taken apart into, what the parts are
# worth, and what a gift that is opened had to be.

import Base
import ../../../../tools/bend/kit.bend as K
import ../../../../tools/bend/amount.bend as A
import ../../../../tools/bend/amount_spec.bend as Typed
import ../../../../tools/bend/amount_proof.bend as P
import ./gift.bend as M
import ./SPEC.bend as Spec
import ./proof_rounding.bend as PR
import ./proof_stripe.bend as PS
import ./proof_refund.bend as PF

# A plain amount taken apart
# --------------------------

def parts_of(p: Typed.Typed) -> M.Parts:
  match p:
    case Typed.Whole{before, whole, after}:
      M.Plain{Nil{}, whole}
    case Typed.Pointed{before, whole, fraction, after}:
      M.Plain{fraction, whole}

def parted_whole(+before: Nat, +d: Nat, +rest: +List<Nat>)
  -> {M.parted(Typed.blanks(before, Nil{}), d <> rest) == M.Plain{Nil{}, d <> rest} : M.Parts}:
  match before:
    case 0n:
      {==}
    case 1n+p:
      Equal.cong(Bool, M.Parts, x => M.kept(x, Nil{}, d <> rest), A.all_blank(Typed.blanks(p, Nil{})), True{}, P.all_blank_blanks(p))

def split_whole(+before: Nat, +whole: +List<Nat>, +after: Nat, h: {Typed.any(whole) == True{} : Bool})
  -> {M.split(Typed.text(Typed.Whole{before, whole, after})) == M.Plain{Nil{}, whole} : M.Parts}:
  match whole:
    case Nil{}:
      Empty.absurd({M.split(Typed.text(Typed.Whole{before, Nil{}, after})) == M.Plain{Nil{}, Nil{}} : M.Parts}, P.holds(False{}, h))
    case +d <> +rest:
      %Equal.sym(+List<A.Ch>, A.unblank(Typed.blanks(after, A.Digit{d} <> Typed.put(rest, Typed.blanks(before, Nil{})))), A.Digit{d} <> Typed.put(rest, Typed.blanks(before, Nil{})),
          P.unblank_blanks(after, A.Digit{d} <> Typed.put(rest, Typed.blanks(before, Nil{}))))
        : {M.trimmed(_) == M.Plain{Nil{}, d <> rest} : M.Parts}
      %Equal.sym(+List<A.Ch>, A.after(Typed.put(rest, Typed.blanks(before, Nil{}))), Typed.blanks(before, Nil{}), P.after_digits(rest, before))
        : {M.parted(_, d <> A.lead(Typed.put(rest, Typed.blanks(before, Nil{})))) == M.Plain{Nil{}, d <> rest} : M.Parts}
      %Equal.sym(+List<Nat>, A.lead(Typed.put(rest, Typed.blanks(before, Nil{}))), rest, P.lead_digits(rest, before))
        : {M.parted(Typed.blanks(before, Nil{}), d <> _) == M.Plain{Nil{}, d <> rest} : M.Parts}
      parted_whole(before, d, rest)

def parted_pointed(+before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>,
  h: {(Typed.any(fraction) || Typed.any(whole)) == True{} : Bool})
  -> {M.parted(A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{})), fraction) == M.Plain{fraction, whole} : M.Parts}:
  %Equal.sym(+List<Nat>, A.lead(Typed.put(whole, Typed.blanks(before, Nil{}))), whole, P.lead_digits(whole, before))
    : {M.kept((A.some(fraction) || A.some(_)) && A.all_blank(A.after(Typed.put(whole, Typed.blanks(before, Nil{})))), fraction, _) == M.Plain{fraction, whole} : M.Parts}
  %Equal.sym(+List<A.Ch>, A.after(Typed.put(whole, Typed.blanks(before, Nil{}))), Typed.blanks(before, Nil{}), P.after_digits(whole, before))
    : {M.kept((A.some(fraction) || A.some(whole)) && A.all_blank(_), fraction, whole) == M.Plain{fraction, whole} : M.Parts}
  %Equal.sym(Bool, A.all_blank(Typed.blanks(before, Nil{})), True{}, P.all_blank_blanks(before))
    : {M.kept((A.some(fraction) || A.some(whole)) && _, fraction, whole) == M.Plain{fraction, whole} : M.Parts}
  %P.any_some(fraction) : {M.kept((_ || A.some(whole)) && True{}, fraction, whole) == M.Plain{fraction, whole} : M.Parts}
  %P.any_some(whole) : {M.kept((Typed.any(fraction) || _) && True{}, fraction, whole) == M.Plain{fraction, whole} : M.Parts}
  Equal.cong(Bool, M.Parts, x => M.kept(x, fraction, whole), (Typed.any(fraction) || Typed.any(whole)) && True{}, True{},
    P.and_true(Typed.any(fraction) || Typed.any(whole), h))

def trimmed_pointed(+before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>,
  h: {(Typed.any(fraction) || Typed.any(whole)) == True{} : Bool})
  -> {M.trimmed(A.unblank(Typed.put(fraction, A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{}))))) == M.Plain{fraction, whole} : M.Parts}:
  match fraction:
    case Nil{}:
      parted_pointed(before, whole, Nil{}, h)
    case +d <> +rest:
      +tail = {A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{})) : +List<A.Ch>}
      %Equal.sym(+List<A.Ch>, A.after(Typed.put(rest, tail)), tail, P.after_put(rest, tail))
        : {M.parted(_, d <> A.lead(Typed.put(rest, tail))) == M.Plain{d <> rest, whole} : M.Parts}
      %Equal.sym(+List<Nat>, A.lead(Typed.put(rest, tail)), rest,
          Equal.trans(+List<Nat>, A.lead(Typed.put(rest, tail)), A.join(rest, Nil{}), rest, P.lead_put(rest, tail), P.join_nil(rest)))
        : {M.parted(tail, d <> _) == M.Plain{d <> rest, whole} : M.Parts}
      parted_pointed(before, whole, d <> rest, h)

def split_pointed(+before: Nat, +whole: +List<Nat>, +fraction: +List<Nat>, +after: Nat,
  h: {(Typed.any(fraction) || Typed.any(whole)) == True{} : Bool})
  -> {M.split(Typed.text(Typed.Pointed{before, whole, fraction, after})) == M.Plain{fraction, whole} : M.Parts}:
  %Equal.sym(+List<A.Ch>, A.unblank(Typed.blanks(after, Typed.put(fraction, A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{}))))),
      A.unblank(Typed.put(fraction, A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{})))),
      P.unblank_blanks(after, Typed.put(fraction, A.Point{} <> Typed.put(whole, Typed.blanks(before, Nil{})))))
    : {M.trimmed(_) == M.Plain{fraction, whole} : M.Parts}
  trimmed_pointed(before, whole, fraction, h)

def split_typed(+p: Typed.Typed, h: {Typed.has_digit(p) == True{} : Bool})
  -> {M.split(Typed.text(p)) == M.Plain{P.fraction_of(p), P.whole_of(p)} : M.Parts}:
  match p:
    case Typed.Whole{before, whole, after}:
      split_whole(before, whole, after, h)
    case Typed.Pointed{before, whole, fraction, after}:
      split_pointed(before, whole, fraction, after, h)

# Nothing but a plain amount comes apart
# --------------------------------------

def only_plain(p: M.Parts) -> Data:
  match p:
    case M.Plain{fraction, whole}:
      Unit
    case M.Empty{}:
      Empty
    case M.Odd{}:
      Empty

def kept_plain(+plain: Bool, +fraction: +List<Nat>, +whole: +List<Nat>, w: only_plain(M.kept(plain, fraction, whole))) -> K.T(plain):
  match plain:
    case True{}:
      Unit{}
    case False{}:
      w

def parted_typed(+rest: +List<A.Ch>, +ds: +List<Nat>, +k: Nat, +w: only_plain(M.parted(rest, ds)))
  -> &p: Typed.Typed -> P.is_typed(Typed.blanks(k, Typed.put(ds, rest)), p):
  match rest:
    case Nil{}:
      (Typed.Whole{0n, ds, k}, ({==}, P.some_any(ds, kept_plain(A.some(ds), Nil{}, ds, w))))
    case A.Digit{+d} <> +more:
      Empty.absurd(&p: Typed.Typed -> P.is_typed(Typed.blanks(k, Typed.put(ds, A.Digit{d} <> more)), p), w)
    case A.Point{} <> +more:
      +v = kept_plain((A.some(ds) || A.some(A.lead(more))) && A.all_blank(A.after(more)), ds, A.lead(more), w)
      (Typed.Pointed{P.run(A.after(more)), A.lead(more), ds, k},
        (P.tail_point(k, ds, more, K.and_r(A.some(ds) || A.some(A.lead(more)), A.all_blank(A.after(more)), v)),
          P.either_any(ds, A.lead(more), K.and_l(A.some(ds) || A.some(A.lead(more)), A.all_blank(A.after(more)), v))))
    case A.Blank{} <> +more:
      +v = kept_plain(A.some(ds) && A.all_blank(more), Nil{}, ds, w)
      (Typed.Whole{1n+P.run(more), ds, k},
        (P.tail_blank(k, ds, more, K.and_r(A.some(ds), A.all_blank(more), v)), P.some_any(ds, K.and_l(A.some(ds), A.all_blank(more), v))))
    case A.Other{} <> +more:
      Empty.absurd(&p: Typed.Typed -> P.is_typed(Typed.blanks(k, Typed.put(ds, A.Other{} <> more)), p), w)

def trimmed_typed(+t: +List<A.Ch>, +k: Nat, w: only_plain(M.trimmed(t))) -> &p: Typed.Typed -> P.is_typed(Typed.blanks(k, t), p):
  match t:
    case Nil{}:
      Empty.absurd(&p: Typed.Typed -> P.is_typed(Typed.blanks(k, Nil{}), p), w)
    case +c <> +rest:
      %P.put_lead_after(c <> rest) : &p: Typed.Typed -> P.is_typed(Typed.blanks(k, _), p)
      parted_typed(A.after(c <> rest), A.lead(c <> rest), k, w)

def split_is_typed(+t: +List<A.Ch>, w: only_plain(M.split(t))) -> &p: Typed.Typed -> P.is_typed(t, p):
  %P.run_unblank(t) : &p: Typed.Typed -> P.is_typed(_, p)
  trimmed_typed(A.unblank(t), P.run(t), w)

# What the parts are worth
# ------------------------

def sub_lift(+l: Nat, +k: Nat, +m: Nat, w: K.T(Nat.is_le(l, m))) -> {Nat.add(k, Nat.sub(m, l)) == Nat.sub(Nat.add(k, m), l) : Nat}:
  match l:
    case 0n:
      %Equal.sym(Nat, Nat.sub(m, 0n), m, P.sub_zero(m)) : {Nat.add(k, _) == Nat.sub(Nat.add(k, m), 0n) : Nat}
      Equal.sym(Nat, Nat.sub(Nat.add(k, m), 0n), Nat.add(k, m), P.sub_zero(Nat.add(k, m)))
    case 1n+q:
      match m:
        case 0n:
          Empty.absurd({Nat.add(k, Nat.sub(0n, 1n+q)) == Nat.sub(Nat.add(k, 0n), 1n+q) : Nat}, w)
        case 1n+c:
          %Equal.sym(Nat, Nat.add(k, 1n+c), 1n+Nat.add(k, c), P.add_succ(k, c)) : {Nat.add(k, Nat.sub(c, q)) == Nat.sub(_, 1n+q) : Nat}
          sub_lift(q, k, c, w)

# An amount worth `n` in one unit, moved up, is what it is worth in the finer.
def worth_up(+k: Nat, +m: Nat, +p: Typed.Typed, w: K.T(Nat.is_le(Typed.decimals_typed(p), m)))
  -> {Typed.tens(k, Typed.worth(m, p)) == Typed.worth(Nat.add(k, m), p) : Nat}:
  match p:
    case Typed.Whole{before, +whole, after}:
      P.tens_tens(k, m, Typed.number(whole))
    case Typed.Pointed{before, +whole, +fraction, after}:
      +l = Typed.length(fraction)
      +f = Typed.number(fraction)
      +n = Typed.number(whole)
      %Equal.sym(Nat, Typed.tens(k, Nat.add(Typed.tens(Nat.sub(m, l), f), Typed.tens(m, n))), Nat.add(Typed.tens(k, Typed.tens(Nat.sub(m, l), f)), Typed.tens(k, Typed.tens(m, n))), P.tens_add(k, Typed.tens(Nat.sub(m, l), f), Typed.tens(m, n)))
        : {_ == Nat.add(Typed.tens(Nat.sub(Nat.add(k, m), l), f), Typed.tens(Nat.add(k, m), n)) : Nat}
      %Equal.sym(Nat, Typed.tens(k, Typed.tens(Nat.sub(m, l), f)), Typed.tens(Nat.add(k, Nat.sub(m, l)), f), P.tens_tens(k, Nat.sub(m, l), f))
        : {Nat.add(_, Typed.tens(k, Typed.tens(m, n))) == Nat.add(Typed.tens(Nat.sub(Nat.add(k, m), l), f), Typed.tens(Nat.add(k, m), n)) : Nat}
      %Equal.sym(Nat, Typed.tens(k, Typed.tens(m, n)), Typed.tens(Nat.add(k, m), n), P.tens_tens(k, m, n))
        : {Nat.add(Typed.tens(Nat.add(k, Nat.sub(m, l)), f), _) == Nat.add(Typed.tens(Nat.sub(Nat.add(k, m), l), f), Typed.tens(Nat.add(k, m), n)) : Nat}
      %sub_lift(l, k, m, w)
        : {Nat.add(Typed.tens(Nat.add(k, Nat.sub(m, l)), f), Typed.tens(Nat.add(k, m), n)) == Nat.add(Typed.tens(_, f), Typed.tens(Nat.add(k, m), n)) : Nat}
      {==}

# iso is what it is over the fewer of the two, and that.
def over_min(+iso: Nat, +stripe: Nat) -> {Nat.add(Nat.sub(iso, stripe), Nat.min(iso, stripe)) == iso : Nat}:
  match iso:
    case 0n:
      {==}
    case 1n+a:
      match stripe:
        case 0n:
          P.add_zero(1n+a)
        case 1n+b:
          Equal.trans(Nat, Nat.add(Nat.sub(a, b), 1n+Nat.min(a, b)), 1n+Nat.add(Nat.sub(a, b), Nat.min(a, b)), 1n+a,
            P.add_succ(Nat.sub(a, b), Nat.min(a, b)),
            Equal.cong(Nat, Nat, x => 1n+x, Nat.add(Nat.sub(a, b), Nat.min(a, b)), a, over_min(a, b)))

def worth_row(+iso: Nat, +stripe: Nat, +p: Typed.Typed, w: K.T(Nat.is_le(Typed.decimals_typed(p), Nat.min(iso, stripe))))
  -> {Typed.tens(Nat.sub(iso, stripe), Typed.worth(Nat.min(iso, stripe), p)) == Typed.worth(iso, p) : Nat}:
  Equal.trans(Nat, Typed.tens(Nat.sub(iso, stripe), Typed.worth(Nat.min(iso, stripe), p)), Typed.worth(Nat.add(Nat.sub(iso, stripe), Nat.min(iso, stripe)), p), Typed.worth(iso, p),
    worth_up(Nat.sub(iso, stripe), Nat.min(iso, stripe), p, w),
    Equal.cong(Nat, Nat, x => Typed.worth(x, p), Nat.add(Nat.sub(iso, stripe), Nat.min(iso, stripe)), iso, over_min(iso, stripe)))

# The number typed, its point left out, is its digits run together.
def unpointed_value(+p: Typed.Typed) -> {Spec.unpointed(p) == A.value(A.join(P.fraction_of(p), P.whole_of(p))) : Nat}:
  match p:
    case Typed.Whole{before, +whole, after}:
      P.number_value(whole)
    case Typed.Pointed{before, +whole, +fraction, after}:
      %Equal.sym(Nat, Nat.sub(Typed.length(fraction), Typed.length(fraction)), 0n, P.sub_self(Typed.length(fraction)))
        : {Nat.add(Typed.tens(_, Typed.number(fraction)), Typed.tens(Typed.length(fraction), Typed.number(whole))) == A.value(A.join(fraction, whole)) : Nat}
      %P.number_value(A.join(fraction, whole))
        : {Nat.add(Typed.number(fraction), Typed.tens(Typed.length(fraction), Typed.number(whole))) == _ : Nat}
      Equal.sym(Nat, Typed.number(A.join(fraction, whole)), Nat.add(Typed.number(fraction), Typed.tens(Typed.length(fraction), Typed.number(whole))), P.number_join(fraction, whole))

# The limits
# ----------

def least_flip(+least: Nat, +n: Nat) -> {Bool.not(Nat.is_le(least, n)) == Nat.is_lt(n, least) : Bool}:
  match least:
    case 0n:
      match n:
        case 0n:
          {==}
        case 1n+q:
          {==}
    case 1n+p:
      match n:
        case 0n:
          {==}
        case 1n+q:
          least_flip(p, q)

def most_flip(+n: Nat, +most: Nat) -> {Bool.not(Nat.is_le(n, most)) == Nat.is_gt(n, most) : Bool}:
  match n:
    case 0n:
      match most:
        case 0n:
          {==}
        case 1n+q:
          {==}
    case 1n+p:
      match most:
        case 0n:
          {==}
        case 1n+q:
          most_flip(p, q)

def under_cases(+within: Bool, +n: Nat) -> {M.under(within, n) == Bool.pick(M.Read, Bool.not(within), M.TooHigh{}, M.Taken{n}) : M.Read}:
  match within:
    case True{}:
      {==}
    case False{}:
      {==}

def held_cases(+enough: Bool, +within: Bool, +n: Nat, +most: Nat, e: {within == Nat.is_le(n, most) : Bool})
  -> {M.over(enough, most, n) == Bool.pick(M.Read, Bool.not(enough), M.TooLow{}, Bool.pick(M.Read, Bool.not(within), M.TooHigh{}, M.Taken{n})) : M.Read}:
  match enough:
    case True{}:
      %e : {M.under(_, n) == Bool.pick(M.Read, Bool.not(within), M.TooHigh{}, M.Taken{n}) : M.Read}
      under_cases(within, n)
    case False{}:
      {==}

def held_limits(+least: Nat, +most: Nat, +n: Nat) -> {M.held(least, most, n) == Spec.limits(least, most, n) : M.Read}:
  %least_flip(least, n) : {M.over(Nat.is_le(least, n), most, n) == Bool.pick(M.Read, _, M.TooLow{}, Bool.pick(M.Read, Nat.is_gt(n, most), M.TooHigh{}, M.Taken{n})) : M.Read}
  %most_flip(n, most) : {M.over(Nat.is_le(least, n), most, n) == Bool.pick(M.Read, Bool.not(Nat.is_le(least, n)), M.TooLow{}, Bool.pick(M.Read, _, M.TooHigh{}, M.Taken{n})) : M.Read}
  held_cases(Nat.is_le(least, n), Nat.is_le(n, most), n, most, {==})
